import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, assert, beforeEach, describe, test } from 'orca/testing'
import type { SwarmPanelSnapshot } from './protocol'
import {
  canonicalizeFsPath,
  discoverSwarms,
  type FocusedWorkspaceInfo,
  type SessionCorrelation
} from './discovery'
import { enforceSnapshotBudget } from './parser'
import {
  clearSubagentCachesForTest,
  extractPrimaryWorkspacePath,
  extractTaskBrief,
  mapSubagentPhase,
  MAX_TASK_BRIEF_CHARS,
  readTranscriptHeadInfo
} from './subagents'

interface SqliteStatement {
  run(...params: unknown[]): unknown
}

interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

type DatabaseSyncCtor = new (
  location: string,
  options?: { readOnly?: boolean }
) => SqliteDatabase

let tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function loadTestDatabaseSync(): Promise<DatabaseSyncCtor> {
  const specifier = 'node:sqlite'
  const mod = (await import(specifier)) as { DatabaseSync: DatabaseSyncCtor }
  return mod.DatabaseSync
}

interface SummaryFixtureRow {
  conversation_id: string
  title?: string
  preview?: string
  last_modified_time: string
  last_user_input_time?: string
  workspace_uris?: string
  status?: string
  agent_name?: string
  parent_conversation_id?: string
  spawner_conversation_id?: string
  not_fully_idle?: number
  killed?: number
  has_waiting_steps?: number
}

async function createConversationSummariesDb(
  dbPath: string,
  rows: readonly SummaryFixtureRow[]
): Promise<void> {
  const DatabaseSync = await loadTestDatabaseSync()
  const db = new DatabaseSync(dbPath)
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversation_summaries (
        conversation_id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '',
        preview TEXT NOT NULL DEFAULT '',
        step_count INTEGER NOT NULL DEFAULT 0,
        last_modified_time datetime NOT NULL,
        workspace_uris TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        agent_name TEXT NOT NULL DEFAULT '',
        parent_conversation_id TEXT NOT NULL DEFAULT '',
        nesting_depth INTEGER NOT NULL DEFAULT 0,
        battle_id TEXT NOT NULL DEFAULT '',
        winning_conversation_id TEXT NOT NULL DEFAULT '',
        not_fully_idle numeric NOT NULL DEFAULT 0,
        killed numeric NOT NULL DEFAULT 0,
        last_user_input_time datetime NOT NULL DEFAULT '',
        last_user_input_step_index INTEGER NOT NULL DEFAULT -1,
        app_data_dir TEXT NOT NULL DEFAULT '',
        raw_summary BLOB,
        group_id TEXT NOT NULL DEFAULT '',
        non_top_level numeric NOT NULL DEFAULT 0,
        pinned numeric NOT NULL DEFAULT 0,
        coordinator numeric NOT NULL DEFAULT 0,
        has_waiting_steps numeric NOT NULL DEFAULT 0,
        spawner_conversation_id TEXT NOT NULL DEFAULT ''
      );
    `)
    const insert = db.prepare(`
      INSERT OR REPLACE INTO conversation_summaries (
        conversation_id,
        title,
        preview,
        last_modified_time,
        last_user_input_time,
        workspace_uris,
        status,
        agent_name,
        parent_conversation_id,
        spawner_conversation_id,
        not_fully_idle,
        killed,
        has_waiting_steps
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    for (const row of rows) {
      insert.run(
        row.conversation_id,
        row.title ?? '',
        row.preview ?? '',
        row.last_modified_time,
        row.last_user_input_time ?? '',
        row.workspace_uris ?? '',
        row.status ?? 'CASCADE_RUN_STATUS_IDLE',
        row.agent_name ?? '',
        row.parent_conversation_id ?? '',
        row.spawner_conversation_id ?? '',
        row.not_fully_idle ?? 0,
        row.killed ?? 0,
        row.has_waiting_steps ?? 0
      )
    }
  } finally {
    db.close()
  }
}

async function writeTranscript(
  brainRoot: string,
  conversationId: string,
  lines: readonly Record<string, unknown>[]
): Promise<string> {
  const logsDir = path.join(brainRoot, conversationId, '.system_generated', 'logs')
  await mkdir(logsDir, { recursive: true })
  const transcriptPath = path.join(logsDir, 'transcript.jsonl')
  await writeFile(
    transcriptPath,
    lines.map((l) => JSON.stringify(l)).join('\n') + '\n',
    'utf8'
  )
  return transcriptPath
}

function toFileUri(fsPath: string): string {
  const normalized = fsPath.replace(/\\/g, '/')
  if (/^[A-Za-z]:\//.test(normalized)) {
    return `file:///${encodeURI(normalized)}`
  }
  return `file://${encodeURI(normalized)}`
}

function emptyCorrelation(): SessionCorrelation {
  return {
    focusedSessionIds: new Set<string>(),
    liveRunningSessionIds: new Set<string>(),
    openAgentSessionIds: new Set<string>(),
    lastEventAtBySession: new Map<string, number>(),
    warnings: []
  }
}

beforeEach(() => {
  clearSubagentCachesForTest()
})

afterEach(async () => {
  clearSubagentCachesForTest()
  const dirs = tempDirs
  tempDirs = []
  for (const dir of dirs) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('subagents: helper parsing & phase mapping', () => {
  test('extractPrimaryWorkspacePath prefers real project path over chat-scratch and decodes URIs', () => {
    assert.equal(
      extractPrimaryWorkspacePath(
        JSON.stringify([
          'file:///C:/Users/user/AppData/Roaming/orca/chat-scratch/08a3e5fb',
          'file:///D:/repos/orca-agy-swarm-panel'
        ])
      ),
      'D:/repos/orca-agy-swarm-panel'
    )

    assert.equal(
      extractPrimaryWorkspacePath(
        'file:///Users/alice/Library/Application%20Support/orca/chat-scratch/slot-1, file:///Users/alice/My%20Repo'
      ),
      '/Users/alice/My Repo'
    )

    assert.equal(
      extractPrimaryWorkspacePath('file:///Users/alice/orca/chat-scratch/only-scratch'),
      '/Users/alice/orca/chat-scratch/only-scratch'
    )

    assert.equal(extractPrimaryWorkspacePath(''), null)
    assert.equal(extractPrimaryWorkspacePath('[]'), null)
  })

  test('extractTaskBrief strips SYSTEM_MESSAGE / [Message] envelopes, extracts OBJETIVO/Goal, and bounds <= 140 chars', () => {
    const wrappedPrompt = [
      '<SYSTEM_MESSAGE>',
      '[Message] timestamp=2026-12-27T13:00:00Z sender=parent-1 priority=HIGH content=Contexto:',
      '1. OBJETIVO',
      'Implementar descoberta paralela de `invoke_subagent` via SQLite somente-leitura.',
      '2. ARQUIVOS',
      'src/subagents.ts',
      '</SYSTEM_MESSAGE>'
    ].join('\n')

    const brief1 = extractTaskBrief(wrappedPrompt)
    assert.equal(
      brief1,
      'Implementar descoberta paralela de invoke_subagent via SQLite somente-leitura.'
    )
    assert.ok(brief1.length <= MAX_TASK_BRIEF_CHARS)

    const longGoal = `Goal: ${'Analyze '.repeat(30)}end.`
    const brief2 = extractTaskBrief(longGoal)
    assert.ok(brief2.length <= MAX_TASK_BRIEF_CHARS)
    assert.ok(brief2.endsWith('…'))

    const verbatimWithInlineObj = [
      '<SYSTEM_MESSAGE>',
      '[Message] timestamp=2026-12-27T14:40:01Z sender=parent-1 priority=MESSAGE_PRIORITY_HIGH content=Pedido do usuário (verbatim):',
      '"ficou meio merda.. eu queria algo em estilo de grafo na primeira pag tb, saca?"',
      '',
      '1. OBJETIVO — Renderizar grafo combinado na primeira página',
      'Detalhes adicionais da tarefa.',
      '</SYSTEM_MESSAGE>'
    ].join('\n')
    assert.equal(
      extractTaskBrief(verbatimWithInlineObj),
      'Renderizar grafo combinado na primeira página'
    )

    const verbatimWithBoldInlineObj = [
      'Pedido do usuário (verbatim):',
      '"quero algo em estilo de grafo"',
      '',
      '**1. OBJETIVO — Marcar memberOrigin em discovery e subagents**'
    ].join('\n')
    assert.equal(
      extractTaskBrief(verbatimWithBoldInlineObj),
      'Marcar memberOrigin em discovery e subagents'
    )

    const verbatimWithNextLineObj = [
      'Pedido do usuário (verbatim):',
      '"quero algo em estilo de grafo"',
      '',
      '1. OBJETIVO',
      'Preservar memberOrigin ao clonar SwarmMember.'
    ].join('\n')
    assert.equal(
      extractTaskBrief(verbatimWithNextLineObj),
      'Preservar memberOrigin ao clonar SwarmMember.'
    )

    const verbatimOnlyNoObjective = [
      'Pedido do usuário (verbatim):',
      '"mostrar grafo na primeira pagina mesmo sem estar ao vivo"'
    ].join('\n')
    const briefNoObj = extractTaskBrief(verbatimOnlyNoObjective)
    assert.ok(!briefNoObj.toLowerCase().includes('pedido do usuário'))
    assert.equal(briefNoObj, '"mostrar grafo na primeira pagina mesmo sem estar ao vivo"')

    const verbatimHeaderOnly = extractTaskBrief('Pedido do usuário (verbatim):', 'Fallback title')
    assert.equal(verbatimHeaderOnly, 'Fallback title')
  })

  test('extractTaskBrief cleans EN/PT persona preambles while preserving OBJETIVO, direct tasks, and short-result fallback', () => {
    // Pattern 1: Agent A with parenthesized role, em-dash/hyphen model suffix, and READ-ONLY clause
    assert.equal(
      extractTaskBrief(
        'You are Agent A (Linear Requirements Auditor — Gemini 4 Neon), STRICTLY READ-ONLY.'
      ),
      'Linear Requirements Auditor'
    )
    assert.equal(
      extractTaskBrief(
        '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-27T16:00:00Z sender=parent-1 priority=HIGH content=You are Agent 2 (SQL Safety Reviewer - Claude Opus 5.5), STRICTLY READ-ONLY (do NOT edit files).\n</SYSTEM_MESSAGE>'
      ),
      'SQL Safety Reviewer'
    )

    // Pattern 2: Agent 3 with parenthesized role followed by "performing a strictly READ-ONLY audit..."
    assert.equal(
      extractTaskBrief(
        "You are Agent 3 (Hostile Devil's Advocate / Clinical & Regression Critic — Gemini 4 Neon) performing a strictly READ-ONLY audit of the entire codebase."
      ),
      "Hostile Devil's Advocate / Clinical & Regression Critic"
    )

    // Pattern 3: "You are an independent cross-family ..." + model paren + READ-ONLY clause
    assert.equal(
      extractTaskBrief(
        'You are an independent cross-family Adversarial Code Reviewer (Gemini 4 Neon), STRICTLY READ-ONLY (do NOT edit files, do not commit).'
      ),
      'Adversarial Code Reviewer'
    )

    // Pattern 4: "Act as a ...", "Você é um ...", and "Papel: ..." with restriction clauses
    assert.equal(
      extractTaskBrief(
        'Act as a Senior Database Debugger investigating SQLite write locks.'
      ),
      'Senior Database Debugger investigating SQLite write locks.'
    )
    assert.equal(
      extractTaskBrief(
        'Act as a Senior Database Debugger (Claude Opus 5.5), STRICTLY READ-ONLY (do NOT edit files).'
      ),
      'Senior Database Debugger'
    )
    assert.equal(
      extractTaskBrief(
        'Você é um revisor de código focado em correção e vazamento de dados.'
      ),
      'revisor de código focado em correção e vazamento de dados.'
    )
    assert.equal(
      extractTaskBrief(
        'Papel: Revisor adversarial somente em leitura (NÃO edite arquivos nem faça commit).'
      ),
      'Revisor adversarial'
    )
    assert.equal(
      extractTaskBrief(
        'Papel: Auditor de contratos (STRICTLY READ-ONLY, do NOT edit files)'
      ),
      'Auditor de contratos'
    )

    // Regression (v0.9 review): real task clauses following role/prohibition must NOT be wiped
    assert.equal(
      extractTaskBrief('You are the reviewer: read-only audit of src/panel.ts for XSS'),
      'reviewer: read-only audit of src/panel.ts for XSS'
    )
    assert.equal(
      extractTaskBrief('Act as a senior engineer; do not modify tests, but refactor the parser'),
      'senior engineer; refactor the parser'
    )
    assert.equal(
      extractTaskBrief('Atue como o arquiteto - não edite nada, apenas proponha o plano de migração'),
      'arquiteto - proponha o plano de migração'
    )
    assert.equal(
      extractTaskBrief('You are agent W1 (frontend dev) — implement the dashboard with filters'),
      'frontend dev — implement the dashboard with filters'
    )

    // Regression (v0.9 review): pathological punctuation runs stay linear-time (no ReDoS)
    const t0 = Date.now()
    const pathological = extractTaskBrief(`Role: ${', '.repeat(12_000)}real task`)
    assert.ok(Date.now() - t0 < 200)
    assert.ok(pathological.length > 0)

    // Regression: explicit OBJETIVO / Goal still wins even if preceded by persona preamble
    const personaWithObjective = [
      'You are Agent A (Linear Requirements Auditor — Gemini 4 Neon), STRICTLY READ-ONLY.',
      '',
      '1. OBJETIVO',
      'Verificar cobertura de parse_transcript_head_chunk em src/subagents.ts.'
    ].join('\n')
    assert.equal(
      extractTaskBrief(personaWithObjective),
      'Verificar cobertura de parse_transcript_head_chunk em src/subagents.ts.'
    )

    // Regression: direct task without persona preamble is untouched (including snake_case and read-only terms)
    assert.equal(
      extractTaskBrief(
        'Audit parse_transcript_head_chunk for read-only cache eviction bugs.'
      ),
      'Audit parse_transcript_head_chunk for read-only cache eviction bugs.'
    )

    // Fallback safeguard: keep pre-cleanup string if aggressive stripping leaves < 4 chars
    assert.equal(extractTaskBrief('You are a bot'), 'You are a bot')
    assert.equal(extractTaskBrief('Papel: QA'), 'Papel: QA')
    assert.equal(
      extractTaskBrief('You are an independent strictly read-only.'),
      'You are an independent strictly read-only.'
    )
  })

  test('mapSubagentPhase maps killed, running/busy/not_fully_idle, waiting, and idle/stopped accurately', () => {
    assert.deepEqual(
      mapSubagentPhase({
        status: 'CASCADE_RUN_STATUS_RUNNING',
        killed: 1,
        notFullyIdle: 1,
        hasWaitingSteps: 0
      }),
      { phase: 'killed', killed: true }
    )
    assert.deepEqual(
      mapSubagentPhase({
        status: 'CASCADE_RUN_STATUS_RUNNING',
        killed: 0,
        notFullyIdle: 0,
        hasWaitingSteps: 0
      }),
      { phase: 'working', killed: false }
    )
    assert.deepEqual(
      mapSubagentPhase({
        status: 'CASCADE_RUN_STATUS_IDLE',
        killed: 0,
        notFullyIdle: 1,
        hasWaitingSteps: 0
      }),
      { phase: 'working', killed: false }
    )
    assert.deepEqual(
      mapSubagentPhase({
        status: 'CASCADE_RUN_STATUS_IDLE',
        killed: 0,
        notFullyIdle: 0,
        hasWaitingSteps: 1
      }),
      { phase: 'waiting', killed: false }
    )
    assert.deepEqual(
      mapSubagentPhase({
        status: 'CASCADE_RUN_STATUS_IDLE',
        killed: 0,
        notFullyIdle: 0,
        hasWaitingSteps: 0
      }),
      { phase: 'stopped', killed: false }
    )
  })
})

describe('subagents: parallel run discovery & hybrid swarm merging', () => {
  test('1. discovers pure parallel run with 3 subagents, extracts model & taskBrief, and ignores chat-scratch workspace', async () => {
    const tmpRoot = await createTempDir('agy-parallel-pure-')
    const sessionDir = path.join(tmpRoot, 'slot-1')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'My Project')
    const scratchDir = path.join(tmpRoot, 'AppData', 'Roaming', 'orca', 'chat-scratch', 'slot-1')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })
    await mkdir(scratchDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 14, 0, 0)
    const recentIso = '2026-12-27 13:59:10.1234567+00:00'
    const workspaceUris = JSON.stringify([toFileUri(scratchDir), toFileUri(projectDir)])

    await createConversationSummariesDb(path.join(sessionDir, 'conversation_summaries.db'), [
      {
        conversation_id: 'parent-orch-1',
        title: 'Parallel Refactor Sprint',
        preview: 'Coordinate three parallel workers',
        last_modified_time: recentIso,
        workspace_uris: workspaceUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'sub-a-1',
        title: '',
        preview: 'Fallback preview A',
        last_modified_time: recentIso,
        workspace_uris: workspaceUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-orch-1',
        parent_conversation_id: 'parent-orch-1',
        not_fully_idle: 1
      },
      {
        conversation_id: 'sub-b-2',
        title: '',
        preview: 'Fallback preview B',
        last_modified_time: '2026-12-27 13:58:00+00:00',
        workspace_uris: workspaceUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-orch-1',
        parent_conversation_id: 'parent-orch-1',
        not_fully_idle: 0
      },
      {
        conversation_id: 'sub-c-3',
        title: 'Security Audit',
        preview: 'Audit SQL queries for injection',
        last_modified_time: '2026-12-27 13:57:00+00:00',
        workspace_uris: workspaceUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'revisor',
        spawner_conversation_id: 'parent-orch-1',
        parent_conversation_id: 'parent-orch-1',
        not_fully_idle: 0
      }
    ])

    await writeTranscript(brainRoot, 'parent-orch-1', [
      { step_index: 0, source: 'USER', type: 'USER_INPUT', content: 'Run parallel tasks' },
      { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', model: 'gemini-4-neon-high' }
    ])
    await writeTranscript(brainRoot, 'sub-a-1', [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        content:
          '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-27T13:59:00Z sender=parent-orch-1 content=1. OBJETIVO\nImplementar src/subagents.ts com leitura segura via SQLite.\n</SYSTEM_MESSAGE>'
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        model: 'gemini-4-neon-high',
        content: 'Reading files...'
      }
    ])
    await writeTranscript(brainRoot, 'sub-b-2', [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        content: 'Goal: Write unit tests for workspace URI matching and fallback behavior.'
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        model: 'claude-opus-5-5-high'
      }
    ])
    await writeTranscript(brainRoot, 'sub-c-3', [
      {
        step_index: 0,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        model: 'claude-opus-5-5-high'
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-proj',
      displayName: 'My Project',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs
    })

    assert.equal(res.swarms.length, 1)
    const run = res.swarms[0]
    assert.equal(run.summary.swarmId, 'parent-orch-1')
    assert.equal(run.summary.runKind, 'parallel')
    assert.equal(run.detail.runKind, 'parallel')
    assert.equal(run.summary.title, 'Parallel Refactor Sprint')
    assert.equal(run.summary.isActive, true)
    assert.equal(run.summary.matchesWorkspace, true)
    assert.equal(run.summary.activeWorkerCount, 1)
    assert.equal(run.summary.totalWorkerCount, 3)
    assert.equal(run.detail.totalMessageCount, 0)
    assert.deepEqual(run.detail.messages, [])
    assert.equal(run.detail.narrator, null)
    assert.equal(run.detail.plan?.goalLine, '1 running · 2/3 done')

    // Orchestrator + 3 child workers
    assert.equal(run.detail.members.length, 4)
    const orch = run.detail.members[0]
    assert.equal(orch.name, 'orchestrator')
    assert.equal(orch.role, 'coordinator')
    assert.equal(orch.model, 'gemini-4-neon-high')
    assert.equal(orch.conversationId, 'parent-orch-1')
    assert.equal(orch.memberOrigin, 'parallel')

    const subA = run.detail.members.find((m) => m.conversationId === 'sub-a-1')
    const subB = run.detail.members.find((m) => m.conversationId === 'sub-b-2')
    const subC = run.detail.members.find((m) => m.conversationId === 'sub-c-3')
    assert.ok(subA && subB && subC)

    assert.equal(subA.name, 'coder-suba')
    assert.equal(subA.phase, 'working')
    assert.equal(subA.model, 'gemini-4-neon-high')
    assert.equal(subA.taskBrief, 'Implementar src/subagents.ts com leitura segura via SQLite.')
    assert.equal(subA.memberOrigin, 'parallel')

    assert.equal(subB.name, 'coder-subb')
    assert.equal(subB.phase, 'stopped')
    assert.equal(subB.model, 'claude-opus-5-5-high')
    assert.equal(subB.taskBrief, 'Write unit tests for workspace URI matching and fallback behavior.')
    assert.equal(subB.memberOrigin, 'parallel')

    assert.equal(subC.name, 'Security Audit')
    assert.equal(subC.phase, 'stopped')
    assert.equal(subC.model, 'claude-opus-5-5-high')
    assert.equal(subC.taskBrief, 'Audit SQL queries for injection')
    assert.equal(subC.memberOrigin, 'parallel')

    // Ensure enforceSnapshotBudget preserves runKind, taskBrief, and memberOrigin even when trimming
    const bigSnapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: {
        workspaceId: 'ws-proj',
        displayName: 'My Project',
        branch: 'main',
        path: projectDir
      },
      selectionMode: 'auto',
      selectedSwarmId: run.detail.swarmId,
      activeSwarmId: run.detail.swarmId,
      activeSwarm: run.detail,
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [run.summary],
      warnings: ['W'.repeat(2000)]
    }
    const trimmed = enforceSnapshotBudget(bigSnapshot, 3000)
    assert.equal(trimmed.activeSwarm?.runKind, 'parallel')
    assert.equal(trimmed.recentSwarms[0]?.runKind, 'parallel')
    assert.ok(
      trimmed.activeSwarm?.members.some(
        (m) =>
          m.conversationId === 'sub-a-1' &&
          Boolean(m.taskBrief) &&
          m.memberOrigin === 'parallel'
      )
    )
  })

  test('2. transitions parallel run to isActive: false when all subagents become IDLE/stopped', async () => {
    const tmpRoot = await createTempDir('agy-parallel-idle-')
    const sessionDir = path.join(tmpRoot, 'slot-2')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'RepoB')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 15, 0, 0)
    const dbPath = path.join(sessionDir, 'conversation_summaries.db')
    const wsUris = JSON.stringify([toFileUri(projectDir)])

    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'parent-2',
        title: 'Batch Check',
        last_modified_time: '2026-12-27 14:58:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'worker-1',
        title: 'Lint',
        last_modified_time: '2026-12-27 14:58:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-2',
        not_fully_idle: 1
      },
      {
        conversation_id: 'worker-2',
        title: 'Test',
        last_modified_time: '2026-12-27 14:57:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-2',
        not_fully_idle: 0
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-b',
      displayName: 'RepoB',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    const activeRes = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs
    })
    assert.equal(activeRes.swarms.length, 1)
    assert.equal(activeRes.swarms[0].summary.isActive, true)
    assert.equal(activeRes.swarms[0].summary.activeWorkerCount, 1)

    // Transition worker-1 to IDLE/stopped while parent still has not_fully_idle=1.
    const DatabaseSync = await loadTestDatabaseSync()
    const db = new DatabaseSync(dbPath)
    try {
      db.prepare(
        `UPDATE conversation_summaries
         SET status = 'CASCADE_RUN_STATUS_IDLE',
             not_fully_idle = 0,
             last_modified_time = '2026-12-27 14:59:30+00:00'
         WHERE conversation_id = 'worker-1'`
      ).run()
    } finally {
      db.close()
    }
    // Clear cache in case OS filesystem mtime granularity is coarse within the same test ms.
    clearSubagentCachesForTest()

    const doneRes = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: nowMs + 5000
    })
    assert.equal(doneRes.swarms.length, 1)
    assert.equal(doneRes.swarms[0].summary.isActive, false)
    assert.equal(doneRes.swarms[0].detail.isActive, false)
    assert.equal(doneRes.swarms[0].summary.activeWorkerCount, 0)
    assert.equal(doneRes.swarms[0].detail.plan?.goalLine, '0 running · 2/2 done')
  })

  test('3. hybrid merge enriches native /swarm with extra invoke_subagent children without duplicating members and keeps runKind: swarm', async () => {
    const tmpRoot = await createTempDir('agy-parallel-hybrid-')
    const sessionDir = path.join(tmpRoot, 'slot-3')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'HybridRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 16, 0, 0)
    const swarmId = 'swarm-hybrid-1'
    const metaDir = path.join(brainRoot, swarmId, '.system_generated', 'swarm')
    await mkdir(metaDir, { recursive: true })

    await writeFile(
      path.join(metaDir, 'swarm.json'),
      JSON.stringify({
        version: 1,
        backend: 'local',
        swarm_id: swarmId,
        created_at: '2026-12-27T15:50:00Z'
      }),
      'utf8'
    )
    await writeFile(
      path.join(metaDir, 'members.json'),
      JSON.stringify({
        title: 'Hybrid Swarm',
        members: {
          coordinator: {
            conversation_id: swarmId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: projectDir,
            model: 'gemini-4-neon-high',
            killed: false
          },
          'swarm-worker-1': {
            conversation_id: 'conv-existing-w1',
            role: 'worker',
            phase: 'KILLED',
            workspace: projectDir,
            model: 'gemini-4-neon-high',
            killed: true
          }
        }
      }),
      'utf8'
    )
    await writeFile(
      path.join(metaDir, 'plan.json'),
      JSON.stringify({
        goal: { title: 'Hybrid Swarm', line: 'Combine swarm + subagents' },
        tasks: { 'swarm-worker-1': 'Build core module' },
        threads: []
      }),
      'utf8'
    )

    const wsUris = JSON.stringify([toFileUri(projectDir)])
    await createConversationSummariesDb(path.join(sessionDir, 'conversation_summaries.db'), [
      {
        conversation_id: swarmId,
        title: 'Hybrid Swarm',
        last_modified_time: '2026-12-27 15:59:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      // Duplicate of existing member in members.json -> must NOT be added twice.
      {
        conversation_id: 'conv-existing-w1',
        title: 'swarm-worker-1',
        last_modified_time: '2026-12-27 15:55:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'worker',
        spawner_conversation_id: swarmId,
        killed: 1
      },
      // Brand new invoke_subagent child currently running -> MUST be merged.
      {
        conversation_id: 'conv-extra-sub-1',
        title: '',
        preview: 'Run adversarial security review on diff',
        last_modified_time: '2026-12-27 15:59:30+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'revisor',
        spawner_conversation_id: swarmId,
        not_fully_idle: 1
      }
    ])

    await writeTranscript(brainRoot, 'conv-extra-sub-1', [
      {
        step_index: 0,
        source: 'SYSTEM',
        type: 'SYSTEM_MESSAGE',
        content: 'Goal: Review diff for SQL safety and cache leaks.'
      },
      {
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        model: 'claude-opus-5-5-high'
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-h',
      displayName: 'HybridRepo',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs
    })

    assert.equal(res.swarms.length, 1)
    const hybrid = res.swarms[0]
    assert.equal(hybrid.summary.runKind, 'swarm')
    assert.equal(hybrid.detail.runKind, 'swarm')
    assert.equal(hybrid.summary.totalWorkerCount, 2)
    assert.equal(hybrid.summary.activeWorkerCount, 1)
    assert.equal(hybrid.summary.isActive, true)
    assert.equal(hybrid.hasOpenSession, true)

    // Exactly 3 members: coordinator + swarm-worker-1 (not duplicated!) + extra revisor
    assert.equal(hybrid.detail.members.length, 3)
    const existingCount = hybrid.detail.members.filter(
      (m) => m.conversationId === 'conv-existing-w1'
    ).length
    assert.equal(existingCount, 1)

    const coordinatorMember = hybrid.detail.members.find(
      (m) => m.name === 'coordinator'
    )
    assert.equal(coordinatorMember?.memberOrigin, 'swarm')

    const existingMember = hybrid.detail.members.find(
      (m) => m.conversationId === 'conv-existing-w1'
    )
    assert.equal(existingMember?.taskBrief, 'Build core module')
    assert.equal(existingMember?.memberOrigin, 'swarm')

    const extraMember = hybrid.detail.members.find(
      (m) => m.conversationId === 'conv-extra-sub-1'
    )
    assert.ok(extraMember)
    assert.equal(extraMember.name, 'revisor')
    assert.equal(extraMember.model, 'claude-opus-5-5-high')
    assert.equal(extraMember.phase, 'working')
    assert.equal(extraMember.taskBrief, 'Review diff for SQL safety and cache leaks.')
    assert.equal(extraMember.memberOrigin, 'parallel')

    // Ensure enforceSnapshotBudget preserves distinct swarm/parallel memberOrigin values in hybrid runs
    const hybridSnapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: {
        workspaceId: 'ws-h',
        displayName: 'HybridRepo',
        branch: 'main',
        path: projectDir
      },
      selectionMode: 'auto',
      selectedSwarmId: hybrid.detail.swarmId,
      activeSwarmId: hybrid.detail.swarmId,
      activeSwarm: hybrid.detail,
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [hybrid.summary],
      warnings: ['W'.repeat(2000)]
    }
    const trimmedHybrid = enforceSnapshotBudget(hybridSnapshot, 3000)
    assert.equal(
      trimmedHybrid.activeSwarm?.members.find((m) => m.conversationId === 'conv-existing-w1')
        ?.memberOrigin,
      'swarm'
    )
    assert.equal(
      trimmedHybrid.activeSwarm?.members.find((m) => m.conversationId === 'conv-extra-sub-1')
        ?.memberOrigin,
      'parallel'
    )
  })

  test('4. falls back gracefully when conversation_summaries.db is missing or corrupted', async () => {
    const tmpRoot = await createTempDir('agy-parallel-fallback-')
    const missingBrain = path.join(tmpRoot, 'missing-slot', 'brain')
    const corruptSlot = path.join(tmpRoot, 'corrupt-slot')
    const corruptBrain = path.join(corruptSlot, 'brain')
    await mkdir(missingBrain, { recursive: true })
    await mkdir(corruptBrain, { recursive: true })
    await writeFile(
      path.join(corruptSlot, 'conversation_summaries.db'),
      'NOT A VALID SQLITE DATABASE FILE',
      'utf8'
    )

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: null,
      displayName: null,
      branch: null,
      path: null,
      canonicalPath: null
    }

    const res = await discoverSwarms({
      roots: [
        { source: 'acp', path: missingBrain },
        { source: 'acp', path: corruptBrain }
      ],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: Date.now()
    })

    assert.equal(res.swarms.length, 0)
    assert.equal(res.recentSwarms.length, 0)

    // Also verify readTranscriptHeadInfo safely handles missing/invalid conversation IDs.
    const headMissing = await readTranscriptHeadInfo(missingBrain, 'does-not-exist')
    assert.deepEqual(headMissing, { model: '', taskBrief: '' })
    const headTraversal = await readTranscriptHeadInfo(missingBrain, '../escape')
    assert.deepEqual(headTraversal, { model: '', taskBrief: '' })
  })

  test('5. turn lifecycle via last_user_input_time: separates turns, stays active while orchestrator synthesizes, clears on idle, and never resurrects on solo turn', async () => {
    const tmpRoot = await createTempDir('agy-parallel-turns-')
    const sessionDir = path.join(tmpRoot, 'slot-turns')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'TurnRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const dbPath = path.join(sessionDir, 'conversation_summaries.db')
    const wsUris = JSON.stringify([toFileUri(projectDir)])
    const nowMs = Date.UTC(2026, 11, 27, 17, 10, 0)
    const turn2InputIso = '2026-12-27 17:05:00+00:00'
    const turn2InputMs = Date.UTC(2026, 11, 27, 17, 5, 0)

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-turns',
      displayName: 'TurnRepo',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    // Step 1: 2 children from previous turn (16:50, 16:52), 5 completed in current turn (17:06..17:08),
    // and 1 currently running (17:09) -> isActive: true, orchestratorState: 'waiting'.
    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'parent-turns',
        title: 'Multi-turn Parallel',
        last_modified_time: '2026-12-27 17:09:30+00:00',
        last_user_input_time: turn2InputIso,
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'prev-1',
        title: 'Old Task 1',
        last_modified_time: '2026-12-27 16:50:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'prev-2',
        title: 'Old Task 2',
        last_modified_time: '2026-12-27 16:52:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-done-1',
        title: 'Done 1',
        last_modified_time: '2026-12-27 17:06:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-done-2',
        title: 'Done 2',
        last_modified_time: '2026-12-27 17:06:30+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-done-3',
        title: 'Done 3',
        last_modified_time: '2026-12-27 17:07:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-done-4',
        title: 'Done 4',
        last_modified_time: '2026-12-27 17:07:30+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-done-5',
        title: 'Done 5',
        last_modified_time: '2026-12-27 17:08:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 0
      },
      {
        conversation_id: 'curr-live-6',
        title: 'Live 6',
        last_modified_time: '2026-12-27 17:09:30+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'coder',
        spawner_conversation_id: 'parent-turns',
        not_fully_idle: 1
      }
    ])

    const step1 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs
    })
    assert.equal(step1.swarms.length, 1)
    const run1 = step1.swarms[0]
    assert.equal(run1.summary.isActive, true)
    assert.equal(run1.detail.isActive, true)
    assert.equal(run1.detail.orchestratorState, 'waiting')
    assert.equal(run1.detail.lastUserInputAtMs, turn2InputMs)

    const workers1 = run1.detail.members.filter((m) => m.role !== 'coordinator')
    assert.equal(workers1.length, 8)
    const prevWorkers = workers1.filter((m) => m.conversationId.startsWith('prev-'))
    const currDoneWorkers = workers1.filter((m) => m.conversationId.startsWith('curr-done-'))
    const currLiveWorker = workers1.find((m) => m.conversationId === 'curr-live-6')
    assert.equal(prevWorkers.length, 2)
    assert.ok(prevWorkers.every((m) => m.inCurrentTurn === false && (m.updatedAtMs ?? 0) > 0))
    assert.equal(currDoneWorkers.length, 5)
    assert.ok(
      currDoneWorkers.every(
        (m) => m.inCurrentTurn === true && m.phase === 'stopped' && (m.updatedAtMs ?? 0) > 0
      )
    )
    assert.ok(currLiveWorker)
    assert.equal(currLiveWorker.inCurrentTurn, true)
    assert.equal(currLiveWorker.phase, 'working')
    assert.equal(currLiveWorker.updatedAtMs, Date.UTC(2026, 11, 27, 17, 9, 30))

    // Verify enforceSnapshotBudget preserves updatedAtMs, inCurrentTurn, lastUserInputAtMs, orchestratorState.
    const budgeted = enforceSnapshotBudget(
      {
        generatedAt: nowMs,
        workspace: {
          workspaceId: 'ws-turns',
          displayName: 'TurnRepo',
          branch: 'main',
          path: projectDir
        },
        selectionMode: 'auto',
        selectedSwarmId: run1.detail.swarmId,
        activeSwarmId: run1.detail.swarmId,
        activeSwarm: run1.detail,
        isRecentlyFinished: false,
        showOtherWorkspaces: false,
        recentSwarms: [run1.summary],
        warnings: ['W'.repeat(4000)]
      },
      5500
    )
    assert.equal(budgeted.activeSwarm?.lastUserInputAtMs, turn2InputMs)
    assert.equal(budgeted.activeSwarm?.orchestratorState, 'waiting')
    assert.equal(
      budgeted.activeSwarm?.members.find((m) => m.conversationId === 'curr-live-6')?.inCurrentTurn,
      true
    )
    assert.equal(
      budgeted.activeSwarm?.members.find((m) => m.conversationId === 'prev-1')?.inCurrentTurn,
      false
    )
    assert.equal(
      budgeted.activeSwarm?.members.find((m) => m.conversationId === 'curr-live-6')?.updatedAtMs,
      Date.UTC(2026, 11, 27, 17, 9, 30)
    )

    // Step 2: All current-turn children finished, parent is still CASCADE_RUN_STATUS_RUNNING (not_fully_idle: 1)
    // -> isActive: true, orchestratorState: 'running'.
    const DatabaseSync = await loadTestDatabaseSync()
    {
      const db = new DatabaseSync(dbPath)
      try {
        db.prepare(
          `UPDATE conversation_summaries
           SET status = 'CASCADE_RUN_STATUS_IDLE',
               not_fully_idle = 0,
               last_modified_time = '2026-12-27 17:10:05+00:00'
           WHERE conversation_id = 'curr-live-6'`
        ).run()
        db.prepare(
          `UPDATE conversation_summaries
           SET status = 'CASCADE_RUN_STATUS_RUNNING',
               not_fully_idle = 1,
               last_modified_time = '2026-12-27 17:10:08+00:00'
           WHERE conversation_id = 'parent-turns'`
        ).run()
      } finally {
        db.close()
      }
    }
    clearSubagentCachesForTest()

    const step2 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: nowMs + 10_000
    })
    assert.equal(step2.swarms.length, 1)
    assert.equal(step2.swarms[0].summary.isActive, true)
    assert.equal(step2.swarms[0].detail.isActive, true)
    assert.equal(step2.swarms[0].detail.orchestratorState, 'running')
    assert.equal(step2.swarms[0].summary.activeWorkerCount, 0)

    // Step 3: Parent returns to CASCADE_RUN_STATUS_IDLE (not_fully_idle: 0)
    // -> isActive: false, orchestratorState: 'idle' (ready to clear).
    {
      const db = new DatabaseSync(dbPath)
      try {
        db.prepare(
          `UPDATE conversation_summaries
           SET status = 'CASCADE_RUN_STATUS_IDLE',
               not_fully_idle = 0,
               last_modified_time = '2026-12-27 17:10:25+00:00'
           WHERE conversation_id = 'parent-turns'`
        ).run()
      } finally {
        db.close()
      }
    }
    clearSubagentCachesForTest()

    const step3 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: nowMs + 30_000
    })
    assert.equal(step3.swarms.length, 1)
    assert.equal(step3.swarms[0].summary.isActive, false)
    assert.equal(step3.swarms[0].detail.isActive, false)
    assert.equal(step3.swarms[0].detail.orchestratorState, 'idle')

    // Step 4: User sends a brand new solo message (parent RUNNING with new last_user_input_time after all old subagents)
    // -> hasCurrentTurnChildren === false, isActive: false, orchestratorState: 'idle' (never resurrects old wave!).
    const turn3InputIso = '2026-12-27 17:12:00+00:00'
    {
      const db = new DatabaseSync(dbPath)
      try {
        db.prepare(
          `UPDATE conversation_summaries
           SET status = 'CASCADE_RUN_STATUS_RUNNING',
               not_fully_idle = 1,
               last_user_input_time = ?,
               last_modified_time = '2026-12-27 17:12:05+00:00'
           WHERE conversation_id = 'parent-turns'`
        ).run(turn3InputIso)
      } finally {
        db.close()
      }
    }
    clearSubagentCachesForTest()

    const step4 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: Date.UTC(2026, 11, 27, 17, 12, 10)
    })
    assert.equal(step4.swarms.length, 1)
    const run4 = step4.swarms[0]
    assert.equal(run4.summary.isActive, false)
    assert.equal(run4.detail.isActive, false)
    assert.equal(run4.detail.orchestratorState, 'idle')
    assert.equal(run4.detail.lastUserInputAtMs, Date.UTC(2026, 11, 27, 17, 12, 0))
    const workers4 = run4.detail.members.filter((m) => m.role !== 'coordinator')
    assert.ok(workers4.every((m) => m.inCurrentTurn === false))
  })

  test('6. hybrid merge does not reactivate finished swarm on a new solo turn and tolerates legacy DB schema without last_user_input_time', async () => {
    const tmpRoot = await createTempDir('agy-hybrid-turn-')
    const sessionDir = path.join(tmpRoot, 'slot-h2')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'HybridTurnRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const swarmId = 'swarm-hybrid-done'
    const metaDir = path.join(brainRoot, swarmId, '.system_generated', 'swarm')
    await mkdir(metaDir, { recursive: true })
    await writeFile(
      path.join(metaDir, 'swarm.json'),
      JSON.stringify({ version: 1, backend: 'local', swarm_id: swarmId, created_at: '2026-12-27T16:00:00Z' }),
      'utf8'
    )
    await writeFile(
      path.join(metaDir, 'members.json'),
      JSON.stringify({
        title: 'Finished Hybrid Swarm',
        members: {
          coordinator: {
            conversation_id: swarmId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: projectDir,
            killed: false
          },
          'w-old': {
            conversation_id: 'conv-w-old',
            role: 'worker',
            phase: 'KILLED',
            workspace: projectDir,
            killed: true
          }
        }
      }),
      'utf8'
    )

    const wsUris = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(sessionDir, 'conversation_summaries.db')
    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: swarmId,
        title: 'Finished Hybrid Swarm',
        last_modified_time: '2026-12-27 16:30:05+00:00',
        last_user_input_time: '2026-12-27 16:30:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        not_fully_idle: 1
      },
      {
        conversation_id: 'conv-old-sub',
        title: 'Old Sub',
        last_modified_time: '2026-12-27 16:10:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'revisor',
        spawner_conversation_id: swarmId,
        not_fully_idle: 0
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-h2',
      displayName: 'HybridTurnRepo',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: Date.UTC(2026, 11, 27, 16, 30, 10)
    })
    assert.equal(res.swarms.length, 1)
    assert.equal(res.swarms[0].summary.isActive, false)
    assert.equal(res.swarms[0].detail.isActive, false)
    assert.equal(res.swarms[0].detail.orchestratorState, 'idle')
    const oldSub = res.swarms[0].detail.members.find((m) => m.conversationId === 'conv-old-sub')
    assert.equal(oldSub?.inCurrentTurn, false)

    // Legacy DB without last_user_input_time column still works cleanly.
    const legacySlot = path.join(tmpRoot, 'slot-legacy')
    const legacyBrain = path.join(legacySlot, 'brain')
    await mkdir(legacyBrain, { recursive: true })
    const DatabaseSync = await loadTestDatabaseSync()
    const legacyDb = new DatabaseSync(path.join(legacySlot, 'conversation_summaries.db'))
    try {
      legacyDb.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          last_modified_time datetime NOT NULL,
          workspace_uris TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT '',
          agent_name TEXT NOT NULL DEFAULT '',
          parent_conversation_id TEXT NOT NULL DEFAULT '',
          not_fully_idle numeric NOT NULL DEFAULT 0,
          killed numeric NOT NULL DEFAULT 0
        );
      `)
      legacyDb
        .prepare(
          `INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'legacy-parent',
          'Legacy Run',
          '',
          '2026-12-27 16:30:00+00:00',
          wsUris,
          'CASCADE_RUN_STATUS_IDLE',
          '',
          '',
          1,
          0
        )
      legacyDb
        .prepare(
          `INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          'legacy-child',
          'Legacy Worker',
          'Do legacy task',
          '2026-12-27 16:30:02+00:00',
          wsUris,
          'CASCADE_RUN_STATUS_RUNNING',
          'coder',
          'legacy-parent',
          1,
          0
        )
    } finally {
      legacyDb.close()
    }

    const legacyRes = await discoverSwarms({
      roots: [{ source: 'acp', path: legacyBrain }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: Date.UTC(2026, 11, 27, 16, 30, 10)
    })
    assert.equal(legacyRes.swarms.length, 1)
    assert.equal(legacyRes.swarms[0].summary.isActive, true)
    assert.equal(legacyRes.swarms[0].detail.orchestratorState, 'waiting')
    assert.equal(legacyRes.swarms[0].detail.lastUserInputAtMs, undefined)
  })

  test('7. rejects Go zero time (0001-01-01) and does not stick Finishing when parent status is IDLE with not_fully_idle=1', async (t) => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'agy-subagents-t7-'))
    t.after(async () => {
      await rm(tmpRoot, { recursive: true, force: true })
      clearSubagentCachesForTest()
    })

    const slotDir = path.join(tmpRoot, 'slot-t7')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-t7')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const wsUris = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-t7',
      displayName: 'T7Repo',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    // Case A: Go zero last_user_input_time ('0001-01-01 00:00:00+00:00') must parse as 0 (not year 2001)
    // and must NOT resurrect old finished subagents when parent is RUNNING.
    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'p-go-zero',
        title: 'Go zero timestamp',
        last_modified_time: '2026-12-27 16:40:00+00:00',
        last_user_input_time: '0001-01-01 00:00:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        not_fully_idle: 1
      },
      {
        conversation_id: 'c-old-done',
        title: 'Old Done',
        last_modified_time: '2026-12-27 14:00:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'p-go-zero',
        not_fully_idle: 0
      },
      // Case B: Parent status is IDLE with lagging not_fully_idle=1 and real last_user_input_time
      // must NOT stay stuck in Finishing/isActive=true once all children finished.
      {
        conversation_id: 'p-idle-lag',
        title: 'Idle with not_fully_idle lag',
        last_modified_time: '2026-12-27 16:40:05+00:00',
        last_user_input_time: '2026-12-27 16:39:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'c-done-in-turn',
        title: 'Done In Turn',
        last_modified_time: '2026-12-27 16:39:50+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'p-idle-lag',
        not_fully_idle: 0
      }
    ])

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation: emptyCorrelation(),
      nowMs: Date.UTC(2026, 11, 27, 16, 40, 10)
    })

    const goZero = res.swarms.find((s) => s.summary.swarmId === 'p-go-zero')
    assert.ok(goZero)
    assert.equal(goZero.detail.lastUserInputAtMs, undefined)
    assert.equal(goZero.summary.isActive, false)
    assert.equal(goZero.detail.orchestratorState, 'idle')

    const idleLag = res.swarms.find((s) => s.summary.swarmId === 'p-idle-lag')
    assert.ok(idleLag)
    assert.equal(idleLag.summary.isActive, false)
    assert.equal(idleLag.detail.orchestratorState, 'idle')
  })
})
