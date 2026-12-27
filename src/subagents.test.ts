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
  assignUniqueChildNames,
  clearSubagentCachesForTest,
  discoverFocusedSoloActivity,
  extractPrimaryWorkspacePath,
  extractTaskBrief,
  mapSubagentPhase,
  MAX_TASK_BRIEF_CHARS,
  readTranscriptHeadInfo
} from './subagents'
import {
  cleanDeliverySummary,
  clearTurnActivityCacheForTest,
  extractTurnActivityFromTail,
  MAX_DELIVERY_SUMMARY_CHARS,
  parseTurnActivityFromLines
} from './transcript'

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

    assert.equal(subC.name, 'revisor')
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

describe('transcript & subagents: v0.12.0 turn activity, skills & solo discovery', () => {
  test('parseTurnActivityFromLines extracts JSON-escaped skills, respects USER_INPUT boundary, prioritizes update_steps, and redacts secrets/CommandLine', () => {
    const lines = [
      // Previous turn (must NOT leak skill or step into current turn)
      JSON.stringify({
        step_index: 1,
        type: 'USER_INPUT',
        content: 'Turno anterior'
      }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_OLD',
        tool_calls: [
          {
            name: 'read_file',
            args: {
              Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\old-skill\\SKILL.md')
            }
          },
          {
            name: 'update_steps',
            args: {
              steps: JSON.stringify([{ status: 'in_progress', title: 'Etapa antiga vazada' }])
            }
          }
        ]
      }),
      // Current turn boundary
      JSON.stringify({
        step_index: 3,
        type: 'USER_INPUT',
        content: 'Turno atual'
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_CLAUDE_OPUS_4_5',
        tool_calls: [
          {
            name: 'read_file',
            args: {
              Path: JSON.stringify('C:\\Users\\user\\.gemini\\config\\skills\\orca-cli\\SKILL.md')
            }
          },
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('orca skills get citation-checker --secret-token=XYZ'),
              toolSummary: JSON.stringify('Fetch citation skill')
            }
          },
          {
            name: 'update_steps',
            args: {
              steps: JSON.stringify([
                { status: 'completed', title: 'Ler arquivos' },
                { status: 'in_progress', title: 'Implementar extração de skills e atividade' }
              ])
            }
          }
        ]
      })
    ]

    const info = parseTurnActivityFromLines(lines)
    assert.equal(info.model, 'MODEL_CLAUDE_OPUS_4_5')
    assert.deepEqual(info.activeSkills, ['citation-checker', 'orca-cli'])
    assert.equal(info.currentActivity, 'Implementar extração de skills e atividade')

    // When latest update_steps clears in_progress, fall back to last meaningful tool (never CommandLine)
    const fallbackLines = [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Novo turno' }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_GEMINI_PRO',
        tool_calls: [
          {
            name: 'update_steps',
            args: { steps: JSON.stringify([{ status: 'in_progress', title: 'Passo 1' }]) }
          },
          {
            name: 'edit_file',
            args: { Path: JSON.stringify('D:\\repos\\orca-agy-swarm-panel\\src\\worker.ts') }
          },
          {
            name: 'update_steps',
            args: { steps: JSON.stringify([{ status: 'completed', title: 'Passo 1' }]) }
          }
        ]
      })
    ]
    const fallbackInfo = parseTurnActivityFromLines(fallbackLines)
    assert.equal(fallbackInfo.currentActivity, 'Editing worker.ts')

    // run_command uses toolSummary when present and generic fallback when absent; NEVER exposes CommandLine
    const cmdWithSummary = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('cat D:\\INCOR\\segredos\\keys.env && echo TOP_SECRET'),
              toolSummary: JSON.stringify('Unit test execution')
            }
          }
        ]
      })
    ])
    assert.equal(cmdWithSummary.currentActivity, 'Unit test execution')

    const cmdNoSummary = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('curl -H "Authorization: Bearer supersecret" https://api.local')
            }
          }
        ]
      })
    ])
    assert.equal(cmdNoSummary.currentActivity, 'Running command')

    // Sensitive paths (.env and segredo) must be redacted on read_file / edit_file / write_file
    const envRead = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'read_file',
            args: { Path: JSON.stringify('D:\\repos\\app\\.env.production') }
          }
        ]
      })
    ])
    assert.equal(envRead.currentActivity, 'Reading file')

    const segredoEdit = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'edit_file',
            args: { Path: JSON.stringify('D:\\INCOR\\segredos\\tokens.json') }
          }
        ]
      })
    ])
    assert.equal(segredoEdit.currentActivity, 'Editing file')

    const segredoWrite = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'write_file',
            args: { Path: JSON.stringify('/app/.env') }
          }
        ]
      })
    ])
    assert.equal(segredoWrite.currentActivity, 'Creating file')

    // Cap activeSkills at 3 most recent, deduplicated
    const manySkills = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/skill-a/SKILL.md' } },
          { name: 'read_file', args: { Path: '/skills/skill-b/SKILL.md' } },
          { name: 'read_file', args: { Path: '/skills/skill-c/SKILL.md' } },
          { name: 'read_file', args: { Path: '/skills/skill-d/SKILL.md' } },
          { name: 'read_file', args: { Path: '/skills/skill-b/SKILL.md' } }
        ]
      })
    ])
    assert.deepEqual(manySkills.activeSkills, ['skill-b', 'skill-d', 'skill-c'])
    assert.equal(manySkills.currentActivity, 'Reading skill skill-b')
  })

  test('extractTurnActivityFromTail reads <= 64 KiB tail, caches by (mtimeMs, size), and rejects traversal/ADS', async () => {
    clearTurnActivityCacheForTest()
    const tmpRoot = await createTempDir('agy-tail-activity-')
    const brainRoot = path.join(tmpRoot, 'brain')
    await mkdir(brainRoot, { recursive: true })

    // Reject path traversal and Windows ADS conversation IDs
    const traversal = await extractTurnActivityFromTail(brainRoot, '../escape')
    assert.deepEqual(traversal, {
      model: '',
      activeSkills: [],
      currentActivity: null,
      deliverySummary: null,
      touchedFiles: [],
      stepCount: 0,
      totalTokens: 0,
      hasRecentError: false,
      lastErrorSummary: null,
      lastActivityAtMs: 0
    })
    const ads = await extractTurnActivityFromTail(brainRoot, 'conv:stream')
    assert.deepEqual(ads, {
      model: '',
      activeSkills: [],
      currentActivity: null,
      deliverySummary: null,
      touchedFiles: [],
      stepCount: 0,
      totalTokens: 0,
      hasRecentError: false,
      lastErrorSummary: null,
      lastActivityAtMs: 0
    })

    // Create a > 80 KiB transcript where earlier skill is outside the 64 KiB tail
    const convId = 'conv-tail-1'
    const fillerLine = {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      response: 'x'.repeat(10_000)
    }
    const transcriptPath = await writeTranscript(brainRoot, convId, [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'read_file', args: { Path: '/skills/ancient-skill/SKILL.md' } }]
      },
      fillerLine,
      fillerLine,
      fillerLine,
      fillerLine,
      fillerLine,
      fillerLine,
      fillerLine,
      {
        step_index: 10,
        type: 'USER_INPUT',
        content: 'Atualizar painel'
      },
      {
        step_index: 11,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_TAIL_V1',
        tool_calls: [
          {
            name: 'read_file',
            args: { Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\orca-cli\\SKILL.md') }
          },
          {
            name: 'invoke_subagent',
            args: { Role: JSON.stringify('coder') }
          }
        ]
      }
    ])

    const first = await extractTurnActivityFromTail(brainRoot, convId)
    assert.equal(first.model, 'MODEL_TAIL_V1')
    assert.deepEqual(first.activeSkills, ['orca-cli'])
    assert.equal(first.currentActivity, 'Delegating: coder')

    // Second call hits cache (returns defensive copy)
    const cached = await extractTurnActivityFromTail(brainRoot, convId)
    assert.deepEqual(cached, first)

    // Append a new line -> size changes -> cache invalidates and picks up new activity
    await writeFile(
      transcriptPath,
      JSON.stringify({
        step_index: 12,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_TAIL_V2',
        tool_calls: [{ name: 'call_mcp_tool', args: { ToolName: JSON.stringify('app_dgx_status') } }]
      }) + '\n',
      { encoding: 'utf8', flag: 'a' }
    )

    const updated = await extractTurnActivityFromTail(brainRoot, convId)
    assert.equal(updated.model, 'MODEL_TAIL_V2')
    assert.deepEqual(updated.activeSkills, ['orca-cli'])
    assert.equal(updated.currentActivity, 'MCP: app_dgx_status')
  })

  test('enriches active coordinator and active workers in Parallel and Pure Swarm without reading killed/stopped workers', async () => {
    const tmpRoot = await createTempDir('agy-enrich-active-')
    const slotDir = path.join(tmpRoot, 'slot-enrich')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-enrich')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const wsUris = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const nowMs = Date.UTC(2026, 11, 27, 19, 30, 0)

    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'par-orch',
        title: 'Parallel Enrich Test',
        last_modified_time: '2026-12-27 19:29:55+00:00',
        last_user_input_time: '2026-12-27 19:28:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 0
      },
      {
        conversation_id: 'par-active',
        title: 'Active Coder',
        last_modified_time: '2026-12-27 19:29:58+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'coder',
        spawner_conversation_id: 'par-orch',
        not_fully_idle: 1
      },
      {
        conversation_id: 'par-killed',
        title: 'Killed Worker',
        last_modified_time: '2026-12-27 19:29:10+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'reviewer',
        spawner_conversation_id: 'par-orch',
        killed: 1
      },
      {
        conversation_id: 'par-old-done',
        title: 'Old Done Worker',
        last_modified_time: '2026-12-27 19:20:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'research',
        spawner_conversation_id: 'par-orch',
        not_fully_idle: 0
      }
    ])

    await writeTranscript(brainRoot, 'par-orch', [
      { step_index: 1, type: 'USER_INPUT', content: 'Orquestrar' },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_ORCH',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/orchestration/SKILL.md' } },
          { name: 'invoke_subagent', args: { Role: 'coder' } }
        ]
      }
    ])
    await writeTranscript(brainRoot, 'par-active', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_WORKER_ACTIVE',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/orca-cli/SKILL.md' } },
          {
            name: 'update_steps',
            args: {
              steps: JSON.stringify([{ status: 'in_progress', title: 'Escrevendo parser de atividade' }])
            }
          }
        ]
      }
    ])
    // Killed and stopped workers also have transcripts on disk — they must NOT be enriched!
    await writeTranscript(brainRoot, 'par-killed', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_KILLED',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/should-not-read/SKILL.md' } },
          { name: 'edit_file', args: { Path: 'src/dead.ts' } }
        ]
      }
    ])
    await writeTranscript(brainRoot, 'par-old-done', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_OLD',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/old-done-skill/SKILL.md' } },
          { name: 'edit_file', args: { Path: 'src/old.ts' } }
        ]
      }
    ])

    // Also create a Pure Swarm in the same brainRoot to verify pure swarm enrichment
    const swarmMetaDir = path.join(brainRoot, 'swarm-pure-1', '.system_generated', 'swarm')
    await mkdir(swarmMetaDir, { recursive: true })
    await writeFile(
      path.join(swarmMetaDir, 'swarm.json'),
      JSON.stringify({ version: 1, backend: 'local', swarm_id: 'swarm-pure-1' }),
      'utf8'
    )
    await writeFile(
      path.join(swarmMetaDir, 'members.json'),
      JSON.stringify({
        title: 'Pure Swarm Active',
        members: {
          coordinator: {
            conversation_id: 'swarm-pure-1',
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: projectDir,
            killed: false
          },
          coder: {
            conversation_id: 'swarm-w-active',
            role: 'worker',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace: projectDir,
            killed: false
          },
          retired: {
            conversation_id: 'swarm-w-killed',
            role: 'worker',
            phase: 'KILLED',
            workspace: projectDir,
            killed: true
          }
        }
      }),
      'utf8'
    )
    await writeTranscript(brainRoot, 'swarm-w-active', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_SWARM_FALLBACK',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/pubmed-database/SKILL.md' } },
          { name: 'search_web', args: { query: 'anything' } }
        ]
      }
    ])
    await writeTranscript(brainRoot, 'swarm-w-killed', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'read_file', args: { Path: '/skills/dead-swarm-skill/SKILL.md' } }]
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-enrich',
      displayName: 'EnrichRepo',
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

    const parallelRun = res.swarms.find((s) => s.summary.swarmId === 'par-orch')
    assert.ok(parallelRun)
    const orch = parallelRun.detail.members.find((m) => m.name === 'orchestrator')
    const activeW = parallelRun.detail.members.find((m) => m.conversationId === 'par-active')
    const killedW = parallelRun.detail.members.find((m) => m.conversationId === 'par-killed')
    const oldDoneW = parallelRun.detail.members.find((m) => m.conversationId === 'par-old-done')

    assert.deepEqual(orch?.activeSkills, ['orchestration'])
    assert.equal(orch?.currentActivity, 'Delegating: coder')
    assert.deepEqual(activeW?.activeSkills, ['orca-cli'])
    assert.equal(activeW?.currentActivity, 'Escrevendo parser de atividade')
    assert.equal(killedW?.activeSkills, undefined)
    assert.equal(killedW?.currentActivity, undefined)
    assert.equal(oldDoneW?.activeSkills, undefined)
    assert.equal(oldDoneW?.currentActivity, undefined)

    const pureSwarm = res.swarms.find((s) => s.summary.swarmId === 'swarm-pure-1')
    assert.ok(pureSwarm)
    const swarmActive = pureSwarm.detail.members.find((m) => m.name === 'coder')
    const swarmKilled = pureSwarm.detail.members.find((m) => m.name === 'retired')
    assert.equal(swarmActive?.model, 'MODEL_SWARM_FALLBACK')
    assert.deepEqual(swarmActive?.activeSkills, ['pubmed-database'])
    assert.equal(swarmActive?.currentActivity, 'Searching the web')
    assert.equal(swarmKilled?.activeSkills, undefined)
    assert.equal(swarmKilled?.currentActivity, undefined)

    // Verify enforceSnapshotBudget preserves activeSkills, currentActivity, and soloActivity
    const hugeSnapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: { workspaceId: 'ws-enrich', displayName: 'EnrichRepo', branch: 'main', path: projectDir },
      selectionMode: 'auto',
      selectedSwarmId: parallelRun.summary.swarmId,
      activeSwarmId: parallelRun.summary.swarmId,
      activeSwarm: {
        ...parallelRun.detail,
        narrator: { summary: 'A'.repeat(20_000), raw: { huge: 'B'.repeat(20_000) } }
      },
      soloActivity: {
        conversationId: 'solo-keep',
        title: 'Solo Keep',
        model: 'MODEL_SOLO',
        isWorking: true,
        activeSkills: ['orca-cli'],
        currentActivity: 'Editing panel.ts',
        updatedAtMs: nowMs
      },
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [],
      warnings: []
    }
    const budgeted = enforceSnapshotBudget(hugeSnapshot, 12_000)
    const budgetedActive = budgeted.activeSwarm?.members.find((m) => m.conversationId === 'par-active')
    assert.deepEqual(budgetedActive?.activeSkills, ['orca-cli'])
    assert.equal(budgetedActive?.currentActivity, 'Escrevendo parser de atividade')
    assert.deepEqual(budgeted.soloActivity?.activeSkills, ['orca-cli'])
    assert.equal(budgeted.soloActivity?.currentActivity, 'Editing panel.ts')
  })

  test('discoverFocusedSoloActivity selects focused top-level conversation by priority (running > lastEvent > recent 24h) and ignores other workspaces', async () => {
    const tmpRoot = await createTempDir('agy-solo-discovery-')
    const slotDir = path.join(tmpRoot, 'slot-solo')
    const brainRoot = path.join(slotDir, 'brain')
    const projectA = path.join(tmpRoot, 'repo-a')
    const projectB = path.join(tmpRoot, 'repo-b')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectA, { recursive: true })
    await mkdir(projectB, { recursive: true })

    const wsA = JSON.stringify([toFileUri(projectA)])
    const wsB = JSON.stringify([toFileUri(projectB)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const nowMs = Date.UTC(2026, 11, 27, 19, 30, 0)

    await createConversationSummariesDb(dbPath, [
      // Other workspace running — must be ignored
      {
        conversation_id: 'solo-other-ws',
        title: 'Other Workspace Chat',
        last_modified_time: '2026-12-27 19:29:59+00:00',
        workspace_uris: wsB,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        not_fully_idle: 1
      },
      // Subagent in workspace A — must be excluded (not top-level)
      {
        conversation_id: 'subagent-not-solo',
        title: 'Subagent',
        last_modified_time: '2026-12-27 19:29:58+00:00',
        workspace_uris: wsA,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        spawner_conversation_id: 'solo-idle-recent',
        not_fully_idle: 1
      },
      // Idle top-level chat in workspace A (newer mtime, not running)
      {
        conversation_id: 'solo-idle-recent',
        title: 'Idle Recent Chat',
        last_modified_time: '2026-12-27 19:29:50+00:00',
        workspace_uris: wsA,
        status: 'CASCADE_RUN_STATUS_IDLE'
      },
      // Running top-level chat in workspace A (slightly older mtime, but live running -> priority 1!)
      {
        conversation_id: 'solo-running-a',
        title: 'Sessão Solo Ativa',
        last_modified_time: '2026-12-27 19:29:00+00:00',
        workspace_uris: wsA,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        not_fully_idle: 1
      }
    ])

    await writeTranscript(brainRoot, 'solo-running-a', [
      { step_index: 1, type: 'USER_INPUT', content: 'Verificar painel' },
      {
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_SOLO_PRO',
        tool_calls: [
          {
            name: 'read_file',
            args: { Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\orca-cli\\SKILL.md') }
          },
          {
            name: 'edit_file',
            args: { Path: JSON.stringify('D:\\repos\\repo-a\\src\\app.ts') }
          }
        ]
      }
    ])

    const workspaceA: FocusedWorkspaceInfo = {
      workspaceId: 'ws-a',
      displayName: 'Repo A',
      branch: 'main',
      path: projectA,
      canonicalPath: canonicalizeFsPath(projectA)
    }

    const solo = await discoverFocusedSoloActivity({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: workspaceA,
      correlation: emptyCorrelation(),
      nowMs
    })

    assert.ok(solo)
    assert.equal(solo.conversationId, 'solo-running-a')
    assert.equal(solo.title, 'Sessão Solo Ativa')
    assert.equal(solo.model, 'MODEL_SOLO_PRO')
    assert.equal(solo.isWorking, true)
    assert.deepEqual(solo.activeSkills, ['orca-cli'])
    assert.equal(solo.currentActivity, 'Editing app.ts')
  })

  test('v0.12.0 regressions: idle Solo clears stale currentActivity and tail expands adaptively past >64 KiB trailing line', async () => {
    const tmpRoot = await createTempDir('agy-v012-reg-')
    const slotDir = path.join(tmpRoot, 'slot-reg')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-reg')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    // 1. Adaptive tail > 64 KiB trailing TOOL_RESULT line still recovers model, skills, and activity
    await writeTranscript(brainRoot, 'conv-huge-tail', [
      { type: 'USER_INPUT', source: 'USER_EXPLICIT', content: 'Audit big file' },
      {
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_ADAPTIVE_PRO',
        tool_calls: [
          {
            name: 'read_file',
            args: { Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\orca-cli\\SKILL.md') }
          },
          {
            name: 'edit_file',
            args: { Path: JSON.stringify('D:\\repos\\repo-reg\\src\\big.ts') }
          }
        ]
      },
      {
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        output: 'Z'.repeat(80 * 1024)
      }
    ])

    const adaptiveInfo = await extractTurnActivityFromTail(brainRoot, 'conv-huge-tail')
    assert.equal(adaptiveInfo.model, 'MODEL_ADAPTIVE_PRO')
    assert.deepEqual(adaptiveInfo.activeSkills, ['orca-cli'])
    assert.equal(adaptiveInfo.currentActivity, 'Editing big.ts')

    // 2. Idle top-level Solo conversation must return currentActivity: null (never stale gerund)
    const wsUri = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const nowMs = Date.UTC(2026, 11, 27, 19, 45, 0)
    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'conv-huge-tail',
        title: 'Solo Concluído',
        last_modified_time: '2026-12-27 19:44:00+00:00',
        workspace_uris: wsUri,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 0
      }
    ])
    const soloIdle = await discoverFocusedSoloActivity({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: {
        workspaceId: 'ws-reg',
        displayName: 'RegRepo',
        branch: 'main',
        path: projectDir,
        canonicalPath: canonicalizeFsPath(projectDir)
      },
      correlation: emptyCorrelation(),
      nowMs
    })
    assert.ok(soloIdle)
    assert.equal(soloIdle.isWorking, false)
    assert.equal(soloIdle.currentActivity, null)
    assert.deepEqual(soloIdle.activeSkills, ['orca-cli'])
  })

  test('v0.13.0: assignUniqueChildNames is case-insensitive and never renames by async title with spaces', () => {
    const initial = assignUniqueChildNames(
      [
        { conversationId: 'aaaa1111-0000', agentName: 'Research', title: '' },
        { conversationId: 'bbbb2222-0000', agentName: 'research', title: 'Deep Code Review' },
        { conversationId: 'cccc3333-0000', agentName: 'Coder', title: 'Fix Auth Flow' },
        { conversationId: 'dddd4444-0000', agentName: 'Tester', title: 'Run Unit Tests' }
      ],
      new Set(['coder'])
    )

    // Case-insensitive collision between "Research" and "research" anchors both deterministically.
    assert.equal(initial.get('aaaa1111-0000'), 'Research-aaaa')
    assert.equal(initial.get('bbbb2222-0000'), 'research-bbbb')
    // Case-insensitive collision with existingNames ('coder' vs 'Coder') avoids duplicate name.
    assert.equal(initial.get('cccc3333-0000'), 'Coder-cccc')
    // Unique agentName keeps its base name without being replaced by title containing spaces.
    assert.equal(initial.get('dddd4444-0000'), 'Tester')
    for (const assignedName of initial.values()) {
      assert.ok(!assignedName.includes(' '), `assigned name must not contain spaces: ${assignedName}`)
    }

    // Adding an async title later does NOT change any assigned member name.
    const afterAsyncTitles = assignUniqueChildNames(
      [
        { conversationId: 'aaaa1111-0000', agentName: 'Research', title: 'Updated Async Title' },
        { conversationId: 'bbbb2222-0000', agentName: 'research', title: 'Another Async Title' },
        { conversationId: 'cccc3333-0000', agentName: 'Coder', title: 'Changed Title' },
        { conversationId: 'dddd4444-0000', agentName: 'Tester', title: 'Renamed Title' }
      ],
      new Set(['coder'])
    )
    assert.deepEqual(afterAsyncTitles, initial)
  })

  test('v0.13.0: hybrid mergedMembers sorts added subagents deterministically and pure swarm populates orchestratorState', async () => {
    const tmpRoot = await createTempDir('agy-v013-order-orch-')
    const sessionDir = path.join(tmpRoot, 'slot-v13')
    const brainRoot = path.join(sessionDir, 'brain')
    const projectDir = path.join(tmpRoot, 'OrderRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 20, 0, 0)
    const wsUris = JSON.stringify([toFileUri(projectDir)])

    // 1. Hybrid swarm with 3 extra invoke_subagent children arriving in reverse mtime order
    const hybridId = 'swarm-hybrid-sort'
    const hybridMeta = path.join(brainRoot, hybridId, '.system_generated', 'swarm')
    await mkdir(hybridMeta, { recursive: true })
    await writeFile(
      path.join(hybridMeta, 'swarm.json'),
      JSON.stringify({ version: 1, backend: 'local', swarm_id: hybridId }),
      'utf8'
    )
    await writeFile(
      path.join(hybridMeta, 'members.json'),
      JSON.stringify({
        title: 'Hybrid Sort Swarm',
        members: {
          coordinator: {
            conversation_id: hybridId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: projectDir,
            killed: false
          },
          'base-worker': {
            conversation_id: 'conv-base-w',
            role: 'worker',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace: projectDir,
            killed: false
          }
        }
      }),
      'utf8'
    )

    // 2. Pure swarm with coordinator running and all workers stopped (finishing synthesis)
    const pureFinishingId = 'swarm-pure-finishing'
    const pureFinishingMeta = path.join(brainRoot, pureFinishingId, '.system_generated', 'swarm')
    await mkdir(pureFinishingMeta, { recursive: true })
    await writeFile(
      path.join(pureFinishingMeta, 'swarm.json'),
      JSON.stringify({ version: 1, backend: 'local', swarm_id: pureFinishingId }),
      'utf8'
    )
    await writeFile(
      path.join(pureFinishingMeta, 'members.json'),
      JSON.stringify({
        title: 'Pure Finishing Swarm',
        members: {
          coordinator: {
            conversation_id: pureFinishingId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace: projectDir,
            killed: false
          },
          worker1: {
            conversation_id: 'conv-pf-w1',
            role: 'worker',
            phase: 'STOPPED',
            workspace: projectDir,
            killed: false
          }
        }
      }),
      'utf8'
    )

    await createConversationSummariesDb(path.join(sessionDir, 'conversation_summaries.db'), [
      {
        conversation_id: hybridId,
        title: 'Hybrid Sort Swarm',
        last_modified_time: '2026-12-27 19:59:50+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'sub-zeta',
        title: 'Zeta Task',
        last_modified_time: '2026-12-27 19:59:59+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'zeta',
        spawner_conversation_id: hybridId,
        not_fully_idle: 1
      },
      {
        conversation_id: 'sub-alpha',
        title: 'Alpha Task',
        last_modified_time: '2026-12-27 19:59:10+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'alpha',
        spawner_conversation_id: hybridId,
        not_fully_idle: 1
      },
      {
        conversation_id: 'sub-mid',
        title: 'Mid Task',
        last_modified_time: '2026-12-27 19:59:30+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'middle',
        spawner_conversation_id: hybridId,
        not_fully_idle: 1
      },
      {
        conversation_id: pureFinishingId,
        title: 'Pure Finishing Swarm',
        last_modified_time: '2026-12-27 19:59:55+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        not_fully_idle: 1
      }
    ])

    const correlation = emptyCorrelation()
    correlation.focusedSessionIds.add(pureFinishingId)
    correlation.liveRunningSessionIds.add(pureFinishingId)

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-order',
      displayName: 'OrderRepo',
      branch: 'main',
      path: projectDir,
      canonicalPath: canonicalizeFsPath(projectDir)
    }

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace,
      correlation,
      nowMs
    })

    const hybrid = res.swarms.find((s) => s.summary.swarmId === hybridId)
    assert.ok(hybrid)
    // Existing members first (coordinator, base-worker), then addedMembers sorted alphabetically.
    assert.deepEqual(
      hybrid.detail.members.map((m) => m.name),
      ['coordinator', 'base-worker', 'alpha', 'middle', 'zeta']
    )

    const pureFinishing = res.swarms.find((s) => s.summary.swarmId === pureFinishingId)
    assert.ok(pureFinishing)
    assert.equal(pureFinishing.detail.isActive, true)
    assert.equal(pureFinishing.detail.orchestratorState, 'running')
  })

  test('v0.13.0: extractTurnActivityFromTail preserves skill read at start of a long > 64 KiB turn', async () => {
    clearTurnActivityCacheForTest()
    const tmpRoot = await createTempDir('agy-long-turn-skill-')
    const brainRoot = path.join(tmpRoot, 'brain')
    await mkdir(brainRoot, { recursive: true })

    const convId = 'conv-long-turn-skill'
    const fillerBlocks = Array.from({ length: 8 }, (_, idx) => ({
      step_index: idx + 3,
      type: 'GENERIC',
      source: 'TOOL_RESULT',
      output: 'F'.repeat(10 * 1024)
    }))

    await writeTranscript(brainRoot, convId, [
      {
        step_index: 0,
        type: 'USER_INPUT',
        content: 'Previous turn'
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'read_file', args: { Path: '/skills/stale-prev-skill/SKILL.md' } }]
      },
      // Current turn starts > 80 KiB before EOF and loads `orca-cli` skill at turn start
      {
        step_index: 2,
        type: 'USER_INPUT',
        content: 'Start long turn with skill'
      },
      {
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_START',
        tool_calls: [
          {
            name: 'read_file',
            args: { Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\orca-cli\\SKILL.md') }
          }
        ]
      },
      ...fillerBlocks,
      // Recent step in the last 64 KiB has model + currentActivity, but NO USER_INPUT and NO skill read
      {
        step_index: 20,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_LATEST',
        tool_calls: [
          {
            name: 'edit_file',
            args: { Path: JSON.stringify('D:\\repos\\proj\\src\\worker.ts') }
          }
        ]
      }
    ])

    const info = await extractTurnActivityFromTail(brainRoot, convId)
    assert.equal(info.model, 'MODEL_LATEST')
    assert.equal(info.currentActivity, 'Editing worker.ts')
    assert.deepEqual(info.activeSkills, ['orca-cli'])
  })

  test('v0.14.0: parseTurnActivityFromLines extracts deliverySummary (send_message priority, PLANNER_RESPONSE fallback, <= 220 chars, secret redaction)', () => {
    // 1. send_message (JSON-escaped args.Message) wins over later PLANNER_RESPONSE.content and earlier turns
    const sendMsgLines = [
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'send_message',
            args: { Message: JSON.stringify('Stale report from previous turn') }
          }
        ]
      }),
      JSON.stringify({ step_index: 2, type: 'USER_INPUT', content: 'Current turn task' }),
      JSON.stringify({
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_DELIVERY',
        tool_calls: [
          {
            name: 'send_message',
            args: { Message: JSON.stringify('Intermediate progress update') }
          },
          {
            name: 'send_message',
            args: {
              Message: JSON.stringify(
                [
                  '## Summary',
                  '1. Arquivos alterados:',
                  '- `src/transcript.ts`: added **deliverySummary** extraction.',
                  '- [src/parser.ts](file:///D:/repos/app/src/parser.ts): preserved field in budget.',
                  '```ts',
                  'const secret = "code block should be stripped";',
                  '```',
                  'All 42 unit tests passed.'
                ].join('\n')
              )
            }
          }
        ]
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        content: 'Short closing acknowledgment that should not override send_message.'
      })
    ]

    const sendInfo = parseTurnActivityFromLines(sendMsgLines)
    assert.equal(
      sendInfo.deliverySummary,
      'src/transcript.ts: added deliverySummary extraction. src/parser.ts: preserved field in budget. All 42 unit tests passed.'
    )
    assert.ok(!sendInfo.deliverySummary.includes('code block should be stripped'))
    assert.ok(!sendInfo.deliverySummary.includes('Arquivos alterados'))

    // 2. Fallback to latest non-empty PLANNER_RESPONSE.content when there is no send_message
    const fallbackLines = [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Check docs' }),
      JSON.stringify({
        step_index: 2,
        type: 'PLANNER_RESPONSE',
        content: 'First draft response.'
      }),
      JSON.stringify({
        step_index: 3,
        type: 'PLANNER_RESPONSE',
        content: 'Summary: Updated README and verified all links.'
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        content: '   '
      })
    ]
    const fallbackInfo = parseTurnActivityFromLines(fallbackLines)
    assert.equal(fallbackInfo.deliverySummary, 'Updated README and verified all links.')

    // 3. Truncates cleanly to <= 220 chars with ellipsis
    const longMsg = `Completed refactoring across modules: ${'validated edge case handling and schema migration '.repeat(8)}`
    const longInfo = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'send_message', args: { message: JSON.stringify(longMsg) } }]
      })
    ])
    assert.ok(longInfo.deliverySummary !== null)
    assert.ok(longInfo.deliverySummary.length <= MAX_DELIVERY_SUMMARY_CHARS)
    assert.ok(longInfo.deliverySummary.endsWith('…'))

    // 4. Redacts .env, D:\INCOR\segredos, and obvious API keys (sk-..., AIza..., ghp_...)
    const secretText = [
      'Checked .env.production and D:\\INCOR\\segredos\\keys.json.',
      'Rotated sk-proj-AbCdEf1234567890, AIzaSyDummyKey1234567890, and ghp_SecretToken12345678 successfully.'
    ].join('\n')
    const redactedInfo = parseTurnActivityFromLines([
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'send_message', args: { Message: JSON.stringify(secretText) } }]
      })
    ])
    assert.ok(redactedInfo.deliverySummary !== null)
    assert.ok(!redactedInfo.deliverySummary.toLowerCase().includes('.env'))
    assert.ok(!redactedInfo.deliverySummary.toLowerCase().includes('segredo'))
    assert.ok(!redactedInfo.deliverySummary.includes('sk-proj-'))
    assert.ok(!redactedInfo.deliverySummary.includes('AIzaSy'))
    assert.ok(!redactedInfo.deliverySummary.includes('ghp_'))
    assert.ok(redactedInfo.deliverySummary.includes('[redacted]'))

    // Only sensitive content -> omitted as null
    assert.equal(cleanDeliverySummary('D:\\INCOR\\segredos\\keys.env'), null)
  })

  test('v0.14.0: completed parallel subagents receive deliverySummary (no stale currentActivity), recent inactive runs are capped, and enforceSnapshotBudget preserves/truncates deliverySummary', async () => {
    clearSubagentCachesForTest()
    const tmpRoot = await createTempDir('agy-delivery-summary-')
    const slotDir = path.join(tmpRoot, 'slot-delivery')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-delivery')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const wsUris = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const nowMs = Date.UTC(2026, 11, 27, 21, 0, 0)

    await createConversationSummariesDb(dbPath, [
      // Active parallel run with 1 running worker + 1 current-turn done worker + 1 older-turn done worker
      {
        conversation_id: 'par-live-orch',
        title: 'Live Delivery Run',
        last_modified_time: '2026-12-27 20:59:55+00:00',
        last_user_input_time: '2026-12-27 20:55:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 1
      },
      {
        conversation_id: 'par-live-running',
        title: 'Still Running',
        last_modified_time: '2026-12-27 20:59:58+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_RUNNING',
        agent_name: 'coder',
        spawner_conversation_id: 'par-live-orch',
        not_fully_idle: 1
      },
      {
        conversation_id: 'par-live-done-curr',
        title: 'Finished This Turn',
        last_modified_time: '2026-12-27 20:58:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'research',
        spawner_conversation_id: 'par-live-orch',
        not_fully_idle: 0
      },
      {
        conversation_id: 'par-live-done-old',
        title: 'Finished Earlier Turn',
        last_modified_time: '2026-12-27 20:40:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'auditor',
        spawner_conversation_id: 'par-live-orch',
        not_fully_idle: 0
      },
      // Recently finished inactive parallel run
      {
        conversation_id: 'par-recent-done-orch',
        title: 'Recent Completed Run',
        last_modified_time: '2026-12-27 20:50:00+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 0
      },
      {
        conversation_id: 'par-recent-done-w1',
        title: 'Finished Worker 1',
        last_modified_time: '2026-12-27 20:49:50+00:00',
        workspace_uris: wsUris,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'par-recent-done-orch',
        not_fully_idle: 0
      }
    ])

    await writeTranscript(brainRoot, 'par-live-running', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_RUNNING',
        tool_calls: [{ name: 'edit_file', args: { Path: JSON.stringify('src/live.ts') } }]
      }
    ])
    await writeTranscript(brainRoot, 'par-live-done-curr', [
      { step_index: 0, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', content: 'Goal: Audit parser.' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_DONE_CURR',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/orca-cli/SKILL.md' } },
          { name: 'edit_file', args: { Path: JSON.stringify('src/parser.ts') } },
          {
            name: 'send_message',
            args: {
              Message: JSON.stringify(
                '1. Arquivos alterados:\n- `src/parser.ts`: preserved deliverySummary in enforceSnapshotBudget.'
              )
            }
          }
        ]
      }
    ])
    await writeTranscript(brainRoot, 'par-live-done-old', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_DONE_OLD',
        tool_calls: [
          {
            name: 'send_message',
            args: { Message: JSON.stringify('Old turn delivery should not be loaded on active run.') }
          }
        ]
      }
    ])
    await writeTranscript(brainRoot, 'par-recent-done-w1', [
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_RECENT_INACTIVE',
        content: 'Completed backend cleanup and verified 100% of tests pass.'
      }
    ])

    const workspace: FocusedWorkspaceInfo = {
      workspaceId: 'ws-delivery',
      displayName: 'DeliveryRepo',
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

    const liveRun = res.swarms.find((s) => s.summary.swarmId === 'par-live-orch')
    assert.ok(liveRun)
    const liveRunning = liveRun.detail.members.find((m) => m.conversationId === 'par-live-running')
    const liveDoneCurr = liveRun.detail.members.find((m) => m.conversationId === 'par-live-done-curr')
    const liveDoneOld = liveRun.detail.members.find((m) => m.conversationId === 'par-live-done-old')

    assert.equal(liveRunning?.currentActivity, 'Editing live.ts')
    assert.equal(liveRunning?.deliverySummary, undefined)

    assert.equal(liveDoneCurr?.inCurrentTurn, true)
    assert.equal(
      liveDoneCurr?.deliverySummary,
      'src/parser.ts: preserved deliverySummary in enforceSnapshotBudget.'
    )
    assert.equal(liveDoneCurr?.currentActivity, undefined)
    assert.equal(liveDoneCurr?.activeSkills, undefined)
    assert.equal(liveDoneCurr?.model, 'MODEL_DONE_CURR')

    assert.equal(liveDoneOld?.inCurrentTurn, false)
    assert.equal(liveDoneOld?.deliverySummary, undefined)

    const inactiveRun = res.swarms.find((s) => s.summary.swarmId === 'par-recent-done-orch')
    assert.ok(inactiveRun)
    assert.equal(inactiveRun.detail.isActive, false)
    const recentW1 = inactiveRun.detail.members.find((m) => m.conversationId === 'par-recent-done-w1')
    assert.equal(recentW1?.deliverySummary, 'Completed backend cleanup and verified 100% of tests pass.')
    assert.equal(recentW1?.currentActivity, undefined)
    assert.equal(recentW1?.model, 'MODEL_RECENT_INACTIVE')

    // Verify enforceSnapshotBudget preserves deliverySummary normally, truncates to <= 120 chars under pressure,
    // and drops deliverySummary before dropping members under extreme pressure.
    const longDelivery = 'D'.repeat(210)
    const memberWithLongDelivery = {
      ...liveDoneCurr!,
      deliverySummary: longDelivery
    }
    const baseSnapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: {
        workspaceId: 'ws-delivery',
        displayName: 'DeliveryRepo',
        branch: 'main',
        path: projectDir
      },
      selectionMode: 'auto',
      selectedSwarmId: liveRun.summary.swarmId,
      activeSwarmId: liveRun.summary.swarmId,
      activeSwarm: {
        ...liveRun.detail,
        members: [liveRun.detail.members[0], memberWithLongDelivery],
        narrator: { summary: 'N'.repeat(1500), raw: { pad: 'R'.repeat(4000) } }
      },
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [liveRun.summary],
      warnings: []
    }

    // Step 1 drops narrator.raw -> deliverySummary preserved verbatim
    const preserved = enforceSnapshotBudget(baseSnapshot, 4000)
    const preservedMember = preserved.activeSwarm?.members.find(
      (m) => m.conversationId === 'par-live-done-curr'
    )
    assert.equal(preservedMember?.deliverySummary, longDelivery)

    // Step 3 pressure -> deliverySummary truncated to <= 120 chars (with ellipsis)
    const pressureSnapshot: SwarmPanelSnapshot = {
      ...baseSnapshot,
      activeSwarm: {
        ...liveRun.detail,
        members: [liveRun.detail.members[0], memberWithLongDelivery],
        narrator: null,
        plan: null
      }
    }
    const fullPressureBytes = Buffer.byteLength(JSON.stringify(pressureSnapshot), 'utf8')
    const truncated = enforceSnapshotBudget(pressureSnapshot, fullPressureBytes - 20)
    const truncatedMember = truncated.activeSwarm?.members.find(
      (m) => m.conversationId === 'par-live-done-curr'
    )
    assert.ok(truncatedMember?.deliverySummary !== undefined)
    assert.ok(truncatedMember.deliverySummary.length <= 120)
    assert.ok(truncatedMember.deliverySummary.endsWith('…'))

    // Step 5 extreme budget -> deliverySummary dropped while keeping members intact
    const truncatedBytes = Buffer.byteLength(JSON.stringify(truncated), 'utf8')
    const extreme = enforceSnapshotBudget(pressureSnapshot, truncatedBytes - 10)
    const extremeMember = extreme.activeSwarm?.members.find(
      (m) => m.conversationId === 'par-live-done-curr'
    )
    assert.ok(extremeMember)
    assert.equal(extremeMember.deliverySummary, undefined)
  })

  test('v0.14.0 regressions: redacts quoted API keys and .env:line, avoids ReDoS, and enriches killed parallel subagents', async () => {
    clearSubagentCachesForTest()

    // 1. Quoted API keys & .env:line / .env#L10 must all be redacted
    const secretLine = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      model: 'MODEL_SEC',
      tool_calls: [
        {
          name: 'send_message',
          args: {
            Message: JSON.stringify(
              'Updated config with OPENAI_API_KEY="sk-proj-AbCdEf1234567890" token:\'ghp_SecretToken123456\' {"api_key":"sk-ant-1234567890"} and checked src/.env:12 and .env.local#L10-L20 cleanly.'
            )
          }
        }
      ]
    })
    const parsedSec = parseTurnActivityFromLines([secretLine])
    assert.ok(parsedSec.deliverySummary)
    assert.equal(parsedSec.deliverySummary.includes('sk-proj-'), false)
    assert.equal(parsedSec.deliverySummary.includes('ghp_Secret'), false)
    assert.equal(parsedSec.deliverySummary.includes('sk-ant-'), false)
    assert.equal(parsedSec.deliverySummary.includes('.env'), false)
    assert.ok(parsedSec.deliverySummary.includes('[redacted]'))

    // 2. Linear-time check on pathological punctuation & unclosed markdown brackets
    const t0 = Date.now()
    const pathoLine = JSON.stringify({
      type: 'PLANNER_RESPONSE',
      content: `${'['.repeat(10_000)} ${'.'.repeat(40_000)}a finished safely.`
    })
    const parsedPatho = parseTurnActivityFromLines([pathoLine])
    assert.ok(Date.now() - t0 < 200)
    assert.ok(parsedPatho.deliverySummary !== null)

    // 3. Killed parallel subagent that sent a delivery still receives deliverySummary
    const tmpRoot = await createTempDir('agy-killed-delivery-')
    const slotDir = path.join(tmpRoot, 'slot-kd')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-kd')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const wsUri = JSON.stringify([toFileUri(projectDir)])
    const dbPath = path.join(slotDir, 'conversation_summaries.db')
    const nowMs = Date.UTC(2026, 11, 27, 22, 55, 0)

    await createConversationSummariesDb(dbPath, [
      {
        conversation_id: 'kd-parent',
        title: 'Killed Subagent Run',
        last_modified_time: '2026-12-27 22:54:50+00:00',
        last_user_input_time: '2026-12-27 22:50:00+00:00',
        workspace_uris: wsUri,
        status: 'CASCADE_RUN_STATUS_IDLE',
        not_fully_idle: 0
      },
      {
        conversation_id: 'kd-child',
        title: 'Killed Worker',
        last_modified_time: '2026-12-27 22:54:00+00:00',
        workspace_uris: wsUri,
        status: 'CASCADE_RUN_STATUS_IDLE',
        agent_name: 'coder',
        spawner_conversation_id: 'kd-parent',
        not_fully_idle: 0,
        killed: 1
      }
    ])

    await writeTranscript(brainRoot, 'kd-child', [
      {
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_KILLED_DELIVERY',
        tool_calls: [
          {
            name: 'send_message',
            args: { Message: JSON.stringify('Delivered full audit report before shutdown.') }
          }
        ]
      }
    ])

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: {
        workspaceId: 'ws-kd',
        displayName: 'KDRepo',
        branch: 'main',
        path: projectDir,
        canonicalPath: canonicalizeFsPath(projectDir)
      },
      correlation: emptyCorrelation(),
      nowMs
    })
    assert.equal(res.swarms.length, 1)
    const killedSub = res.swarms[0].detail.members.find((m) => m.conversationId === 'kd-child')
    assert.ok(killedSub)
    assert.equal(killedSub.killed, true)
    assert.equal(killedSub.deliverySummary, 'Delivered full audit report before shutdown.')
    assert.equal(killedSub.model, 'MODEL_KILLED_DELIVERY')
  })

  test('v0.15.0: parseTurnActivityFromLines extracts touchedFiles (safe/dedup/max 5), stepCount, totalTokens, and error recovery', () => {
    // 1. Touched files across edit_file, write_file, replace_file_content, multi_replace_file_content
    //    with deduplication, max 5 cap, sensitive path exclusion, and USER_INPUT boundary
    const longBase = `${'very_long_component_module_name_segment_1234567890'}.ts`
    const turnLines = [
      // Previous turn (must NOT leak into current turn)
      JSON.stringify({
        step_index: 0,
        type: 'USER_INPUT',
        content: 'Old turn'
      }),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        input_tokens: 9999,
        output_tokens: 8888,
        tool_calls: [
          { name: 'edit_file', args: { Path: JSON.stringify('D:\\repos\\proj\\src\\stale.ts') } },
          { name: 'run_command', args: { toolSummary: JSON.stringify('Old failing cmd') } }
        ]
      }),
      JSON.stringify({
        step_index: 2,
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        exit_code: 2
      }),
      // Current turn boundary
      JSON.stringify({
        step_index: 3,
        type: 'USER_INPUT',
        content: 'New turn'
      }),
      JSON.stringify({
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_V15',
        input_tokens: 1200,
        output_tokens: 300,
        cache_read_tokens: 5000,
        tool_calls: [
          { name: 'edit_file', args: { Path: JSON.stringify('D:\\repos\\proj\\.env.local') } },
          { name: 'write_file', args: { Path: JSON.stringify('D:\\INCOR\\segredos\\keys.json') } },
          { name: 'edit_file', args: { Path: JSON.stringify('C:\\tmp\\evil:ads.txt') } },
          { name: 'edit_file', args: { Path: JSON.stringify('D:\\repos\\proj\\src\\one.ts') } },
          { name: 'write_file', args: { path: JSON.stringify('/repo/src/two.ts') } },
          {
            name: 'replace_file_content',
            args: { TargetFile: JSON.stringify('D:\\repos\\proj\\src\\three.ts') }
          },
          {
            name: 'multi_replace_file_content',
            args: { TargetFile: JSON.stringify('D:\\repos\\proj\\src\\four.ts') }
          },
          { name: 'edit_file', args: { Path: JSON.stringify('D:\\repos\\proj\\src\\five.ts') } },
          { name: 'edit_file', args: { Path: JSON.stringify(`D:\\repos\\proj\\src\\${longBase}`) } },
          // Touch two.ts again -> moves to most recent and stays deduplicated
          { name: 'edit_file', args: { Path: JSON.stringify('src/two.ts') } },
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('SECRET_KEY=sk-proj-ShouldNeverLeak123456 npm test'),
              toolSummary: JSON.stringify('Unit test execution')
            }
          }
        ]
      }),
      JSON.stringify({
        step_index: 5,
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        input_tokens: 400,
        output_tokens: 100,
        exit_code: 1
      })
    ]

    const errInfo = parseTurnActivityFromLines(turnLines)
    assert.equal(errInfo.stepCount, 6)
    assert.equal(errInfo.totalTokens, 2000)
    assert.equal(errInfo.touchedFiles.length, 5)
    assert.equal(errInfo.touchedFiles[0], 'two.ts')
    assert.ok(errInfo.touchedFiles[1].length <= 48)
    assert.ok(errInfo.touchedFiles[1].endsWith('…'))
    assert.deepEqual(errInfo.touchedFiles.slice(2), ['five.ts', 'four.ts', 'three.ts'])
    for (const f of errInfo.touchedFiles) {
      assert.ok(!f.includes('/') && !f.includes('\\') && !f.includes(':'))
      assert.ok(!f.toLowerCase().includes('.env') && !f.toLowerCase().includes('segredo'))
    }
    assert.equal(errInfo.hasRecentError, true)
    assert.equal(errInfo.lastErrorSummary, 'Unit test execution (exit 1)')
    assert.ok(!errInfo.lastErrorSummary.includes('ShouldNeverLeak'))

    // 2. Subsequent command exiting with 0 clears hasRecentError and lastErrorSummary
    const recoveredInfo = parseTurnActivityFromLines([
      ...turnLines,
      JSON.stringify({
        step_index: 6,
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('npm test'),
              toolSummary: JSON.stringify('Retry unit tests')
            }
          }
        ]
      }),
      JSON.stringify({
        step_index: 7,
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        exit_code: 0
      })
    ])
    assert.equal(recoveredInfo.stepCount, 8)
    assert.equal(recoveredInfo.hasRecentError, false)
    assert.equal(recoveredInfo.lastErrorSummary, null)

    // 3. Fallback when toolSummary is absent, redaction of secrets, <= 80 char cap,
    //    stepCount fallback without step_index, and cache_read_tokens fallback
    const fallbackErrorInfo = parseTurnActivityFromLines([
      JSON.stringify({ type: 'USER_INPUT', content: 'Check cache tokens and error fallback' }),
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        cache_read_tokens: 3456,
        tool_calls: [
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('cat D:\\INCOR\\segredos\\token.env')
            }
          }
        ]
      }),
      JSON.stringify({
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        exit_code: 127
      })
    ])
    assert.equal(fallbackErrorInfo.stepCount, 3)
    assert.equal(fallbackErrorInfo.totalTokens, 3456)
    assert.equal(fallbackErrorInfo.hasRecentError, true)
    assert.equal(fallbackErrorInfo.lastErrorSummary, 'Command exited with code 127')

    // Redaction + <= 80 chars truncation on long/sensitive toolSummary
    const longSensitiveSummary = `Verify D:\\INCOR\\segredos\\keys.json sk-proj-AbCdEf1234567890 ${'module '.repeat(15)}`
    const redactedErrInfo = parseTurnActivityFromLines([
      JSON.stringify({
        type: 'PLANNER_RESPONSE',
        tool_calls: [
          { name: 'run_command', args: { toolSummary: JSON.stringify(longSensitiveSummary) } }
        ]
      }),
      JSON.stringify({ type: 'GENERIC', source: 'TOOL_RESULT', exit_code: 1 })
    ])
    assert.equal(redactedErrInfo.hasRecentError, true)
    assert.ok(redactedErrInfo.lastErrorSummary !== null)
    assert.ok(redactedErrInfo.lastErrorSummary.length <= 80)
    assert.ok(!redactedErrInfo.lastErrorSummary.toLowerCase().includes('segredo'))
    assert.ok(!redactedErrInfo.lastErrorSummary.includes('sk-proj-'))
    assert.ok(redactedErrInfo.lastErrorSummary.includes('(exit 1)'))

    // Previous turn error cleared by new USER_INPUT
    const newTurnClean = parseTurnActivityFromLines([
      ...turnLines,
      JSON.stringify({ step_index: 6, type: 'USER_INPUT', content: 'Fresh turn' }),
      JSON.stringify({ step_index: 7, type: 'PLANNER_RESPONSE', content: 'Ready.' })
    ])
    assert.equal(newTurnClean.hasRecentError, false)
    assert.equal(newTurnClean.lastErrorSummary, null)
    assert.deepEqual(newTurnClean.touchedFiles, [])
  })

  test('v0.15.0: discoverSwarms propagates telemetry & backfills updatedAtMs on pure swarm workers, and enforceSnapshotBudget preserves/sheds safely', async () => {
    clearSubagentCachesForTest()
    const tmpRoot = await createTempDir('agy-v015-telemetry-')
    const slotDir = path.join(tmpRoot, 'slot-v15')
    const brainRoot = path.join(slotDir, 'brain')
    const projectDir = path.join(tmpRoot, 'repo-v15')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(projectDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 23, 0, 0)
    const swarmId = 'swarm-v15-pure'
    const metaDir = path.join(brainRoot, swarmId, '.system_generated', 'swarm')
    await mkdir(metaDir, { recursive: true })

    await writeFile(
      path.join(metaDir, 'swarm.json'),
      JSON.stringify({ version: 1, backend: 'local', swarm_id: swarmId }),
      'utf8'
    )
    await writeFile(
      path.join(metaDir, 'members.json'),
      JSON.stringify({
        title: 'Pure Swarm Telemetry',
        members: {
          coordinator: {
            conversation_id: swarmId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: projectDir,
            model: 'MODEL_COORD',
            killed: false
          },
          worker1: {
            conversation_id: 'swarm-v15-w1',
            role: 'worker',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace: projectDir,
            model: 'MODEL_W1',
            killed: false
          }
        }
      }),
      'utf8'
    )

    await writeTranscript(brainRoot, 'swarm-v15-w1', [
      { step_index: 0, type: 'USER_INPUT', content: 'Implement feature' },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_W1',
        input_tokens: 1500,
        output_tokens: 500,
        tool_calls: [
          { name: 'edit_file', args: { Path: JSON.stringify('D:\\repos\\repo-v15\\src\\transcript.ts') } },
          { name: 'write_file', args: { Path: JSON.stringify('D:\\repos\\repo-v15\\src\\parser.ts') } },
          {
            name: 'run_command',
            args: {
              CommandLine: JSON.stringify('npm test'),
              toolSummary: JSON.stringify('Plugin test suite')
            }
          }
        ]
      },
      {
        step_index: 2,
        type: 'GENERIC',
        source: 'TOOL_RESULT',
        exit_code: 1
      }
    ])

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: {
        workspaceId: 'ws-v15',
        displayName: 'RepoV15',
        branch: 'main',
        path: projectDir,
        canonicalPath: canonicalizeFsPath(projectDir)
      },
      correlation: emptyCorrelation(),
      nowMs
    })

    const swarm = res.swarms.find((s) => s.summary.swarmId === swarmId)
    assert.ok(swarm)
    const worker = swarm.detail.members.find((m) => m.name === 'worker1')
    assert.ok(worker)
    assert.deepEqual(worker.touchedFiles, ['parser.ts', 'transcript.ts'])
    assert.equal(worker.stepCount, 3)
    assert.equal(worker.totalTokens, 2000)
    assert.equal(worker.hasRecentError, true)
    assert.equal(worker.lastErrorSummary, 'Plugin test suite (exit 1)')
    // Pure swarm worker had no SQLite row -> updatedAtMs backfilled from transcript mtimeMs
    assert.ok(typeof worker.updatedAtMs === 'number' && worker.updatedAtMs > 0)

    // Verify enforceSnapshotBudget preserves all 5 fields under Step 1 trimming,
    // and drops touchedFiles + lastErrorSummary before dropping members under Step 5 pressure
    const snapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: {
        workspaceId: 'ws-v15',
        displayName: 'RepoV15',
        branch: 'main',
        path: projectDir
      },
      selectionMode: 'auto',
      selectedSwarmId: swarmId,
      activeSwarmId: swarmId,
      activeSwarm: {
        ...swarm.detail,
        narrator: { summary: 'Summary', raw: { huge: 'X'.repeat(4000) } }
      },
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [swarm.summary],
      warnings: []
    }

    const preserved = enforceSnapshotBudget(snapshot, 4000)
    const preservedW = preserved.activeSwarm?.members.find((m) => m.name === 'worker1')
    assert.ok(preservedW)
    assert.deepEqual(preservedW.touchedFiles, ['parser.ts', 'transcript.ts'])
    assert.equal(preservedW.stepCount, 3)
    assert.equal(preservedW.totalTokens, 2000)
    assert.equal(preservedW.hasRecentError, true)
    assert.equal(preservedW.lastErrorSummary, 'Plugin test suite (exit 1)')

    // Tighten budget so Step 5 must shed touchedFiles & lastErrorSummary while keeping worker1 alive
    const tightSnapshot: SwarmPanelSnapshot = {
      ...snapshot,
      activeSwarm: {
        ...swarm.detail,
        narrator: null,
        plan: null
      }
    }
    const tightBytes = Buffer.byteLength(JSON.stringify(tightSnapshot), 'utf8')
    const shed = enforceSnapshotBudget(tightSnapshot, tightBytes - 20)
    const shedW = shed.activeSwarm?.members.find((m) => m.name === 'worker1')
    assert.ok(shedW, 'member should survive when dropping touchedFiles/lastErrorSummary frees enough bytes')
    assert.equal(shedW.touchedFiles, undefined)
    assert.equal(shedW.lastErrorSummary, undefined)
    assert.equal(shedW.hasRecentError, true)
    assert.equal(shedW.stepCount, 3)
    assert.equal(shedW.totalTokens, 2000)
    assert.ok(Buffer.byteLength(JSON.stringify(shed), 'utf8') < tightBytes - 20)
  })
})
