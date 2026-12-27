import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  mockHost,
  mountWorker,
  test
} from 'orca/testing'
import type { MemberPhase, SwarmPanelSnapshot } from './protocol'
import {
  classifyBoardMessageKind,
  enforceSnapshotBudget,
  extractBoardScreenshots,
  isRecord,
  MAX_INLINE_BOARD_MESSAGES,
  MAX_SINGLE_MESSAGE_CHARS,
  MAX_SNAPSHOT_BYTES,
  parseBoardJsonl,
  parseMembersJson,
  parseNarratorViewJson,
  parsePlanJson,
  parseSwarmJson,
  safeDecodePath
} from './parser'
import {
  getMemberTranscript,
  readTranscriptTail,
  resolveMemberTranscriptPath,
  TRANSCRIPT_TAIL_HARD_CAP_BYTES,
  TRANSCRIPT_TAIL_MAX_BYTES
} from './transcript'
import {
  collectSessionCorrelation,
  discoverSwarms,
  MAX_RECENT_SWARMS,
  resolveBrainRoots,
  resolveBrainRootsAsync,
  type DiscoveredSwarmRecord,
  type SwarmDiscoveryCache
} from './discovery'
import { clearSubagentCachesForTest } from './subagents'
import * as worker from './worker'

let tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function writeSwarmFixture(options: {
  brainRoot: string
  swarmId: string
  title?: string
  createdAt?: string
  members?: Record<string, unknown>
  plan?: Record<string, unknown>
  boardLines?: string[]
  narrator?: Record<string, unknown>
  mtimeMs?: number
}): Promise<string> {
  const swarmDir = path.join(options.brainRoot, options.swarmId)
  const metaDir = path.join(swarmDir, '.system_generated', 'swarm')
  await mkdir(metaDir, { recursive: true })

  const swarmJsonPath = path.join(metaDir, 'swarm.json')
  await writeFile(
    swarmJsonPath,
    JSON.stringify({
      version: 1,
      backend: 'local',
      swarm_id: options.swarmId,
      created_at: options.createdAt ?? '2026-12-02T12:00:00Z'
    }),
    'utf8'
  )

  const membersPath = path.join(metaDir, 'members.json')
  if (options.members) {
    await writeFile(
      membersPath,
      JSON.stringify({
        title: options.title ?? `Swarm ${options.swarmId}`,
        members: options.members
      }),
      'utf8'
    )
  }

  const planPath = path.join(metaDir, 'plan.json')
  if (options.plan) {
    await writeFile(planPath, JSON.stringify(options.plan), 'utf8')
  }

  const boardPath = path.join(metaDir, 'board.jsonl')
  if (options.boardLines) {
    await writeFile(boardPath, options.boardLines.join('\n'), 'utf8')
  }

  const viewDir = path.join(swarmDir, '.system_generated', 'swarm_view')
  const viewPath = path.join(viewDir, 'view.json')
  if (options.narrator) {
    await mkdir(viewDir, { recursive: true })
    await writeFile(viewPath, JSON.stringify(options.narrator), 'utf8')
  }

  if (options.mtimeMs !== undefined) {
    const dt = new Date(options.mtimeMs)
    const files = [swarmJsonPath, membersPath, planPath, boardPath, viewPath]
    for (const file of files) {
      try {
        await utimes(file, dt, dt)
      } catch {
        // File might not exist in this fixture.
      }
    }
  }

  return swarmDir
}

beforeEach(() => {
  worker.resetWorkerRuntimeForTest()
})

afterEach(async () => {
  worker.deactivate()
  worker.resetWorkerRuntimeForTest()
  const dirs = tempDirs
  tempDirs = []
  for (const dir of dirs) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('discovery: resolveBrainRoots', () => {
  test('resolves macOS, Linux, Windows, env overrides, and extraBrainPaths', () => {
    const macRoots = resolveBrainRoots({
      platform: 'darwin',
      homeDir: '/Users/alice',
      env: {},
      extraBrainPaths: '~/custom/brain-a, /opt/brain-b , ~/custom/brain-a'
    })
    assert.deepEqual(
      macRoots.map((r) => [r.source, r.path]),
      [
        ['acp', path.join('/Users/alice', 'Library', 'Application Support', 'orca', 'antigravity-agy-chat', 'antigravity-acp', 'brain')],
        ['cli', path.join('/Users/alice', '.gemini', 'antigravity-cli', 'brain')],
        ['app', path.join('/Users/alice', '.gemini', 'antigravity', 'brain')],
        ['extra', path.resolve(path.join('/Users/alice', 'custom', 'brain-a'))],
        ['extra', path.resolve('/opt/brain-b')]
      ]
    )

    const linuxRoots = resolveBrainRoots({
      platform: 'linux',
      homeDir: '/home/bob',
      env: {
        XDG_CONFIG_HOME: '/xdg/cfg',
        ANTIGRAVITY_APP_DATA_DIR: '/srv/agy-cli'
      }
    })
    assert.equal(
      linuxRoots[0]?.path,
      path.join('/xdg/cfg', 'orca', 'antigravity-agy-chat', 'antigravity-acp', 'brain')
    )
    assert.equal(linuxRoots[1]?.path, path.join(path.resolve('/srv/agy-cli'), 'brain'))

    const envOverrideRoots = resolveBrainRoots({
      platform: 'win32',
      homeDir: '/Users/win',
      env: {
        ORCA_USER_DATA_PATH: '/custom/orca-data'
      }
    })
    assert.equal(
      envOverrideRoots[0]?.path,
      path.join(path.resolve('/custom/orca-data'), 'antigravity-agy-chat', 'antigravity-acp', 'brain')
    )
  })

  test('discovers isolated Orca agy-sessions/<slot>/brain roots on Windows and ignores slots without brain', async () => {
    const tmpRoot = await createTempDir('agy-sessions-roots-')
    const appData = path.join(tmpRoot, 'Roaming')
    const orcaData = path.join(appData, 'orca')
    const slotABrain = path.join(orcaData, 'agy-sessions', 'slot-aaa', 'brain')
    const slotBBrain = path.join(orcaData, 'agy-sessions', 'slot-bbb', 'brain')
    const slotNoBrain = path.join(orcaData, 'agy-sessions', 'slot-empty')
    await mkdir(slotABrain, { recursive: true })
    await mkdir(slotBBrain, { recursive: true })
    await mkdir(slotNoBrain, { recursive: true })

    const roots = resolveBrainRoots({
      platform: 'win32',
      homeDir: tmpRoot,
      env: { APPDATA: appData }
    })

    const paths = roots.map((r) => r.path)
    assert.ok(paths.includes(slotABrain), 'should include slot-aaa/brain')
    assert.ok(paths.includes(slotBBrain), 'should include slot-bbb/brain')
    assert.ok(!paths.includes(path.join(slotNoBrain, 'brain')), 'should skip slot without brain')
  })
})

describe('parser: defensive parsing & snapshot budget', () => {
  test('decodes %20 paths safely and tolerates malformed percent signs', () => {
    assert.equal(
      safeDecodePath('/Users/alice/Library/Application%20Support/orca/my%20repo'),
      '/Users/alice/Library/Application Support/orca/my repo'
    )
    assert.equal(
      safeDecodePath('/Users/alice/100%working/my%20project'),
      '/Users/alice/100%working/my project'
    )
    assert.equal(
      safeDecodePath('file:///Users/alice/My%20Workspace'),
      '/Users/alice/My Workspace'
    )
  })

  test('parses swarm.json, plan.json, members.json, narrator view.json, and board.jsonl defensively', () => {
    const meta = parseSwarmJson(
      JSON.stringify({ swarm_id: 's-1', created_at: '2026-12-02T10:00:00Z', version: 1 }),
      'fallback-id'
    )
    assert.equal(meta?.swarmId, 's-1')
    assert.equal(meta?.createdAt, '2026-12-02T10:00:00Z')
    assert.equal(parseSwarmJson('{broken', 'fallback-id'), null)

    const plan = parsePlanJson(
      JSON.stringify({
        goal: { title: 'Ship v1', line: 'Build worker and panel' },
        tasks: { 'author-worker': 'Implement backend' },
        threads: [{ id: 't1', title: 'Build', goal: 'Code it', tasks: ['author-worker'] }]
      })
    )
    assert.equal(plan?.goalTitle, 'Ship v1')
    assert.equal(plan?.threads.length, 1)
    assert.equal(plan?.tasks['author-worker'], 'Implement backend')

    const parsedMembers = parseMembersJson(
      JSON.stringify({
        title: 'Demo Swarm',
        members: {
          'author-worker': {
            conversation_id: 'conv-w1',
            role: 'worker',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace_mode: 'share',
            workspace: '/Users/alice/My%20Repo',
            applied_model: 'gemini-4-neon-high',
            last_read_seq: 7,
            wait_since: 5,
            killed: false
          },
          coordinator: {
            conversation_id: 'conv-coord',
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            model: 'gemini-flash',
            killed: false
          },
          'old-worker': {
            conversation_id: 'conv-old',
            role: 'worker',
            phase: 'KILLED',
            killed: true
          }
        }
      })
    )
    assert.equal(parsedMembers.title, 'Demo Swarm')
    assert.equal(parsedMembers.members[0]?.name, 'coordinator')
    assert.equal(parsedMembers.members[0]?.phase, 'waiting')
    assert.equal(parsedMembers.members[1]?.name, 'author-worker')
    assert.equal(parsedMembers.members[1]?.phase, 'working')
    assert.equal(parsedMembers.members[1]?.workspacePath, '/Users/alice/My Repo')
    assert.equal(parsedMembers.members[2]?.phase, 'killed')

    const longText = 'x'.repeat(MAX_SINGLE_MESSAGE_CHARS + 500)
    const boardLines: string[] = [
      JSON.stringify({
        seq: 1,
        agent: 'coordinator',
        kind: 'brief',
        text: '@author-worker JOB: Build backend (ignore email foo@bar.com). Refs #1 #2',
        time: '2026-12-02 21:00:00'
      }),
      '',
      JSON.stringify({
        seq: 2,
        agent: 'author-worker',
        text: '@reviewer [done] Finished #1 and #2',
        time: '2026-12-02 21:05:00'
      }),
      JSON.stringify({
        seq: 3,
        agent: 'monitor',
        text: '@coordinator [stall] Swarm stalled after #2',
        time: '2026-12-02 21:10:00'
      }),
      JSON.stringify({
        seq: 4,
        agent: 'author-worker',
        text: `@coordinator [escalate] Blocked: ${longText}`,
        time: '2026-12-02 21:12:00'
      }),
      '{"seq":5,"agent":"author-worker","text":"partial trailing write'
    ]
    const board = parseBoardJsonl(boardLines.join('\n'))
    assert.equal(board.totalMessageCount, 4)
    assert.equal(board.skippedLines, 1)
    assert.equal(board.messages[0]?.kind, 'brief')
    assert.deepEqual(board.messages[0]?.mentions, ['author-worker'])
    assert.deepEqual(board.messages[0]?.seqRefs, [1, 2])
    assert.equal(board.messages[1]?.kind, 'done')
    assert.equal(board.messages[2]?.kind, 'stall')
    assert.equal(board.messages[3]?.kind, 'escalate')
    assert.equal(board.messages[3]?.truncated, true)
    assert.ok((board.messages[3]?.text.length ?? 0) <= MAX_SINGLE_MESSAGE_CHARS)

    const narrator = parseNarratorViewJson(
      JSON.stringify({
        updated_at: '2026-12-02T13:00:00Z',
        headline: 'Two workers active',
        summary: 'Backend and panel are progressing in parallel.'
      })
    )
    assert.equal(narrator?.headline, 'Two workers active')
    assert.equal(narrator?.updatedAt, '2026-12-02T13:00:00Z')
  })

  test('caps inline board messages at 120 and enforces strictly < 180 KiB snapshot budget', () => {
    const manyLines: string[] = []
    for (let i = 1; i <= 160; i += 1) {
      manyLines.push(
        JSON.stringify({
          seq: i,
          agent: 'author-worker',
          text: `msg-${i} ` + 'A'.repeat(3500),
          time: '2026-12-02 21:00:00'
        })
      )
    }
    const board = parseBoardJsonl(manyLines.join('\n'))
    assert.equal(board.totalMessageCount, 160)
    assert.equal(board.messages.length, MAX_INLINE_BOARD_MESSAGES)
    assert.equal(board.messagesTruncated, true)
    assert.equal(board.messages[0]?.seq, 41)
    assert.equal(board.messages[board.messages.length - 1]?.seq, 160)

    const hugeSnapshot: SwarmPanelSnapshot = {
      generatedAt: Date.now(),
      workspace: { workspaceId: 'ws-1', displayName: 'Repo', branch: 'main', path: '/tmp/repo' },
      selectionMode: 'auto',
      selectedSwarmId: 's-big',
      activeSwarmId: 's-big',
      activeSwarm: {
        swarmId: 's-big',
        title: 'Big Swarm',
        source: 'cli',
        brainRoot: '/tmp/brain',
        createdAt: '2026-12-02T12:00:00Z',
        updatedAtMs: Date.now(),
        isActive: true,
        matchesWorkspace: true,
        plan: null,
        members: [],
        messages: board.messages,
        totalMessageCount: board.totalMessageCount,
        messagesTruncated: board.messagesTruncated,
        narrator: {
          headline: 'Huge',
          summary: 'Summary',
          raw: { extra: 'z'.repeat(4000) }
        },
        screenshots: []
      },
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [],
      warnings: []
    }

    const rawBytes = Buffer.byteLength(JSON.stringify(hugeSnapshot), 'utf8')
    assert.ok(rawBytes > 256 * 1024, `expected fixture > 256 KiB, got ${rawBytes}`)

    const budgeted = enforceSnapshotBudget(hugeSnapshot)
    const finalBytes = Buffer.byteLength(JSON.stringify(budgeted), 'utf8')
    assert.ok(finalBytes < MAX_SNAPSHOT_BYTES, `expected < ${MAX_SNAPSHOT_BYTES}, got ${finalBytes}`)
    assert.ok(finalBytes < 180 * 1024, `expected strictly < 180 KiB, got ${finalBytes}`)
    assert.equal(budgeted.activeSwarm?.messagesTruncated, true)
    assert.ok((budgeted.activeSwarm?.messages.length ?? 0) > 0)
    assert.equal(
      budgeted.activeSwarm?.messages[budgeted.activeSwarm.messages.length - 1]?.seq,
      160
    )
  })
})

describe('transcript: tail-bounded 64 KiB reader', () => {
  test('reads only the last <= 64 KiB of large transcript.jsonl and rejects traversal', async () => {
    const brainDir = await createTempDir('agy-transcript-')
    const convId = 'conv-large-1'
    const logDir = path.join(brainDir, convId, '.system_generated', 'logs')
    await mkdir(logDir, { recursive: true })
    const transcriptPath = path.join(logDir, 'transcript.jsonl')

    // Build a ~220 KiB transcript file.
    const lines: string[] = []
    for (let i = 1; i <= 260; i += 1) {
      lines.push(
        JSON.stringify({
          step_index: i,
          source: 'MODEL',
          type: i % 2 === 0 ? 'PLANNER_RESPONSE' : 'GENERIC',
          status: 'DONE',
          created_at: `2026-12-02T13:00:${String(i % 60).padStart(2, '0')}Z`,
          model: 'gemini-4-neon-high',
          input_tokens: 1000 + i,
          output_tokens: 100 + i,
          thinking: `Thinking about step ${i}`,
          tool_calls: i % 2 === 0 ? [{ name: 'read_file' }, { name: 'edit_file' }] : undefined,
          content: `Created At: 2026-12-02\nStep ${i} output ` + 'P'.repeat(700)
        })
      )
    }
    // Append a trailing incomplete JSON line to confirm tolerance.
    lines.push('{"step_index":261,"source":"MODEL","type":"GENERIC","status":"RUN')
    await writeFile(transcriptPath, lines.join('\n'), 'utf8')

    const tail = await readTranscriptTail(transcriptPath, { limit: 10 })
    assert.ok(tail.fileSize > 180 * 1024)
    assert.ok(tail.bytesRead <= TRANSCRIPT_TAIL_MAX_BYTES)
    assert.equal(tail.truncatedFromTail, true)
    assert.equal(tail.steps.length, 10)
    assert.equal(tail.steps[tail.steps.length - 1]?.stepIndex, 260)
    assert.match(tail.steps[tail.steps.length - 1]?.summary ?? '', /Tools: read_file, edit_file/)
    assert.equal(tail.steps[tail.steps.length - 1]?.inputTokens, 1260)
    assert.equal(tail.steps[tail.steps.length - 1]?.outputTokens, 360)

    // Path traversal rejection.
    assert.equal(resolveMemberTranscriptPath(brainDir, '../escape'), null)
    assert.equal(resolveMemberTranscriptPath(brainDir, 'a/b'), null)
    const badRes = await getMemberTranscript({
      swarmId: 's-1',
      memberName: 'evil',
      brainRoot: brainDir,
      conversationId: '../escape'
    })
    assert.equal(badRes.steps.length, 0)
    assert.ok(badRes.error !== null)

    // Missing transcript file returns friendly error.
    const missingRes = await getMemberTranscript({
      swarmId: 's-1',
      memberName: 'new-worker',
      brainRoot: brainDir,
      conversationId: 'conv-does-not-exist'
    })
    assert.equal(missingRes.steps.length, 0)
    assert.match(missingRes.error ?? '', /not been created/i)
  })
})

describe('worker: CLI / pluginKey resolution', () => {
  test('resolves ORCA_CLI_COMMAND priority and pluginKey from path or plugin list --json', async () => {
    assert.equal(
      worker.resolveOrcaCliCommand({
        env: { ORCA_CLI_COMMAND: '/custom/bin/orca' },
        exists: () => true
      }),
      '/custom/bin/orca'
    )
    assert.equal(
      worker.resolveOrcaCliCommand({
        env: {},
        exists: (p) => p === worker.DEFAULT_ORCA_MAC_CLI
      }),
      worker.DEFAULT_ORCA_MAC_CLI
    )
    assert.equal(
      worker.resolveOrcaCliCommand({
        env: {},
        exists: () => false
      }),
      'orca'
    )
    const expectedWinCli = path.join('C:\\Users\\dev\\AppData\\Local', 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
    assert.equal(
      worker.resolveOrcaCliCommand({
        platform: 'win32',
        homeDir: 'C:\\Users\\dev',
        env: { LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' },
        exists: (p) => p === expectedWinCli
      }),
      expectedWinCli
    )

    const keyFromInstalledPath = await worker.resolveOwnPluginKey({
      modulePath: '/Users/alice/.config/orca/plugins/437204933.agy-swarm-panel/src/worker.ts'
    })
    assert.equal(keyFromInstalledPath, '437204933.agy-swarm-panel')

    const keyFromCli = await worker.resolveOwnPluginKey({
      modulePath: '/Users/alice/Desktop/Code/orca-agy-swarm-panel/src/worker.ts',
      orcaCli: 'orca',
      cliRunner: async (_cmd, args) => {
        assert.deepEqual(args, ['plugin', 'list', '--json'])
        return {
          exitCode: 0,
          stderr: '',
          stdout: JSON.stringify({
            result: {
              plugins: [{ id: 'agy-swarm-panel', pluginKey: '437204933.agy-swarm-panel' }]
            }
          })
        }
      }
    })
    assert.equal(keyFromCli, '437204933.agy-swarm-panel')

    const keyFallback = await worker.resolveOwnPluginKey({
      modulePath: '/Users/alice/Desktop/Code/orca-agy-swarm-panel/src/worker.ts',
      orcaCli: 'orca',
      cliRunner: async () => ({ exitCode: 1, stdout: '', stderr: 'not running' })
    })
    assert.equal(keyFallback, 'local.agy-swarm-panel')
  })
})

describe('worker: integration with mountWorker & mockHost', () => {
  test('correlates workspace + AgY sessions, manages status bar visibility, one-shot auto-open, select, and transcript', async () => {
    const tmpRoot = await createTempDir('agy-worker-int-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'My Workspace')
    const otherWorkspaceDir = path.join(tmpRoot, 'Other Workspace')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(otherWorkspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 14, 0, 0)

    // Historical inactive swarm in focused workspace (all workers killed).
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-history-1',
      title: 'Historical Swarm',
      createdAt: '2026-12-01T10:00:00Z',
      mtimeMs: nowMs - 2 * 60 * 60 * 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-history-1',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: encodeURI(workspaceDir),
          killed: false
        },
        worker1: {
          conversation_id: 'conv-hist-w1',
          role: 'worker',
          phase: 'KILLED',
          killed: true
        }
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@worker1 JOB: Old task',
          time: '2026-12-01 18:00:00'
        })
      ]
    })

    const cliCalls: { cmd: string; args: readonly string[] }[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      modulePath: '/Users/alice/.config/orca/plugins/437204933.agy-swarm-panel/src/worker.ts',
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (cmd, args) => {
        cliCalls.push({ cmd, args })
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-main',
          branch: 'main',
          displayName: 'My Workspace',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-main',
              kind: 'folder',
              name: 'My Workspace',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            },
            {
              id: 'ws-other',
              kind: 'folder',
              name: 'Other Workspace',
              path: otherWorkspaceDir,
              branch: 'dev',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    assert.deepEqual(w.refusals, [])

    // 1. Only historical swarm exists -> statusBar must be hidden, auto-open must NOT fire.
    const initialSnap = await w.request('swarm.getState')
    assert.equal(initialSnap.activeSwarmId, null)
    assert.equal(initialSnap.activeSwarm, null)
    assert.equal(initialSnap.recentSwarms.length, 1)
    assert.equal(initialSnap.recentSwarms[0]?.swarmId, 'swarm-history-1')
    assert.equal(initialSnap.recentSwarms[0]?.matchesWorkspace, true)
    assert.equal(initialSnap.recentSwarms[0]?.isActive, false)
    assert.equal(cliCalls.length, 0)

    const statusCalls1 = host.callsOf('statusBar.update')
    assert.ok(statusCalls1.length >= 1)
    assert.deepEqual(statusCalls1[statusCalls1.length - 1], {
      id: 'swarm-status',
      visible: false
    })

    // 2. Manual selection of historical swarm shows details, still does NOT auto-open or show status bar.
    const manualSnap = await w.request('swarm.select', { swarmId: 'swarm-history-1' })
    assert.equal(manualSnap.selectionMode, 'manual')
    assert.equal(manualSnap.selectedSwarmId, 'swarm-history-1')
    assert.equal(manualSnap.activeSwarm?.title, 'Historical Swarm')
    assert.equal(manualSnap.activeSwarmId, null)
    assert.equal(cliCalls.length, 0)

    // Switch back to auto mode.
    await w.request('swarm.select', { swarmId: null })

    // 3. Now start an active swarm in the focused workspace (with %20-encoded workspace path & AgY session).
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-live-2',
      title: 'Live Build Swarm',
      createdAt: '2026-12-02T13:55:00Z',
      mtimeMs: nowMs - 5000,
      members: {
        coordinator: {
          conversation_id: 'swarm-live-2',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: encodeURI(workspaceDir),
          model: 'gemini-flash',
          killed: false
        },
        'author-worker': {
          conversation_id: 'conv-live-worker',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: encodeURI(workspaceDir),
          applied_model: 'gemini-4-neon-high',
          last_read_seq: 1,
          killed: false
        }
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@author-worker JOB: Build it',
          time: '2026-12-02 21:55:00'
        })
      ]
    })

    // Create worker transcript for live worker.
    const liveLogDir = path.join(brainRoot, 'conv-live-worker', '.system_generated', 'logs')
    await mkdir(liveLogDir, { recursive: true })
    await writeFile(
      path.join(liveLogDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 1,
        source: 'MODEL',
        type: 'PLANNER_RESPONSE',
        status: 'DONE',
        created_at: '2026-12-02T13:58:00Z',
        model: 'gemini-4-neon-high',
        tool_calls: [{ name: 'write_file' }]
      }) + '\n',
      'utf8'
    )

    host.respond('agents.list', {
      agents: [
        {
          terminalId: 'term-1',
          title: 'AgY',
          agent: 'antigravity',
          state: 'working',
          stateStartedAt: nowMs - 10000,
          sessionId: 'swarm-live-2'
        }
      ]
    })

    const liveSnap = await w.request('swarm.refresh')
    assert.equal(liveSnap.activeSwarmId, 'swarm-live-2')
    assert.equal(liveSnap.activeSwarm?.isActive, true)
    assert.equal(liveSnap.activeSwarm?.matchesWorkspace, true)
    assert.equal(liveSnap.activeSwarm?.members.length, 2)

    // Auto-open runs non-blocking after panels.post; wait briefly for its async CLI dispatch and persistence.
    const openDeadline = Date.now() + 1000
    while (
      (cliCalls.length < 1 || !host.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]) &&
      Date.now() < openDeadline
    ) {
      await new Promise((r) => setTimeout(r, 10))
    }

    // Auto-open should have fired ONCE for swarm-live-2 and persisted in storage:own.
    assert.equal(cliCalls.length, 1)
    assert.deepEqual(cliCalls[0]?.args, [
      'plugin',
      'open',
      '437204933.agy-swarm-panel',
      '--panel',
      'swarm'
    ])
    const persistedIds = host.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]
    assert.deepEqual(persistedIds, ['swarm-live-2'])

    // Status bar should now be visible with live worker count.
    const statusCalls2 = host.callsOf('statusBar.update')
    const lastStatus = statusCalls2[statusCalls2.length - 1]
    assert.ok(isRecord(lastStatus))
    assert.equal(lastStatus.visible, true)
    assert.equal(lastStatus.text, 'Swarm 1/1')
    assert.equal(lastStatus.tone, 'accent')

    // 4. Subsequent refreshes and agent.status.changed events must NOT trigger duplicate auto-open.
    await w.request('swarm.refresh')
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-main',
      paneKey: 'pane-1',
      state: 'working',
      receivedAt: nowMs,
      sessionId: 'swarm-live-2'
    })
    assert.equal(cliCalls.length, 1)

    // 5. Fetch member transcript via panel request.
    const transcriptRes = await w.request('swarm.getMemberTranscript', {
      swarmId: 'swarm-live-2',
      memberName: 'author-worker',
      limit: 5
    })
    assert.equal(transcriptRes.error, null)
    assert.equal(transcriptRes.conversationId, 'conv-live-worker')
    assert.equal(transcriptRes.steps.length, 1)
    assert.match(transcriptRes.steps[0]?.summary ?? '', /Tools: write_file/)

    // 6. Commands work cleanly.
    const openCmdRes = await w.command('agySwarm.openPanel')
    assert.deepEqual(openCmdRes, { opened: true, pluginKey: '437204933.agy-swarm-panel' })
    assert.equal(cliCalls.length, 2)

    const refreshCmdRes = await w.command('agySwarm.refresh')
    assert.match(String(refreshCmdRes), /Refreshed AgY Swarm/)

    // 7. Switching to another workspace without an active swarm hides the status bar again.
    host.respond('agents.list', { agents: [] })
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-other',
        branch: 'dev',
        displayName: 'Other Workspace',
        terminals: []
      }
    })
    const otherSnap = await w.request('swarm.getState')
    assert.equal(otherSnap.workspace.workspaceId, 'ws-other')
    assert.equal(otherSnap.activeSwarmId, null)
    assert.equal(otherSnap.activeSwarm, null)

    const statusCalls3 = host.callsOf('statusBar.update')
    assert.deepEqual(statusCalls3[statusCalls3.length - 1], {
      id: 'swarm-status',
      visible: false
    })

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('respects hideStatusBarWhenInactive=false and autoOpenOnSwarmStart=false', async () => {
    const tmpRoot = await createTempDir('agy-worker-settings-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 15, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-no-auto-open',
      title: 'Quiet Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-q1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    const cliCalls: string[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (cmd, args) => {
        cliCalls.push(`${cmd} ${args.join(' ')}`)
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: false,
        pollIntervalMs: 500, // should be clamped to 1000
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-1',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-1',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    assert.equal(cliCalls.length, 0, 'autoOpenOnSwarmStart=false must never open panel')

    // Switch to a workspace with no swarms: hideStatusBarWhenInactive=false keeps it visible.
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-empty',
        branch: 'main',
        displayName: 'Empty',
        terminals: []
      }
    })
    const statusCalls = host.callsOf('statusBar.update')
    const lastStatus = statusCalls[statusCalls.length - 1]
    assert.ok(isRecord(lastStatus))
    assert.equal(lastStatus.visible, true)
    assert.equal(lastStatus.tone, 'neutral')

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('correlates via agent.listSessions, watches board updates, and tears down cleanly on deactivate', async () => {
    const tmpRoot = await createTempDir('agy-worker-watch-')
    const brainRoot = path.join(tmpRoot, 'brain')
    await mkdir(brainRoot, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 16, 0, 0)
    const swarmDir = await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-session-watch',
      title: 'Watched Swarm',
      mtimeMs: nowMs - 2000,
      members: {
        coordinator: {
          conversation_id: 'swarm-session-watch',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          killed: false
        },
        'worker-a': {
          conversation_id: 'conv-wa',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false
        }
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@worker-a JOB: Start watching',
          time: '2026-12-02 22:00:00'
        })
      ]
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: false,
      disableWatchers: false,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 12000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-watch',
          branch: 'main',
          displayName: 'Watch Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-watch',
              kind: 'folder',
              name: 'Watch Repo',
              path: path.join(tmpRoot, 'unrelated-dir'),
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': {
          sessions: [
            {
              sessionId: 'swarm-session-watch',
              agent: 'antigravity',
              title: 'Watched Swarm',
              workspaceId: 'ws-watch',
              hostId: 'local',
              branch: 'main',
              createdAt: nowMs - 5000,
              updatedAt: nowMs - 1000,
              messageCount: 3,
              totalTokens: 500,
              running: true
            }
          ],
          truncated: false
        },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const snap1 = await w.request('swarm.getState')
    assert.equal(snap1.activeSwarmId, 'swarm-session-watch')
    assert.equal(snap1.activeSwarm?.matchesWorkspace, true)
    assert.equal(snap1.activeSwarm?.totalMessageCount, 1)

    // Append a new board message on disk and wait briefly for fs.watch debounce to post swarm.updated.
    const boardPath = path.join(swarmDir, '.system_generated', 'swarm', 'board.jsonl')
    await writeFile(
      boardPath,
      [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@worker-a JOB: Start watching',
          time: '2026-12-02 22:00:00'
        }),
        JSON.stringify({
          seq: 2,
          agent: 'worker-a',
          text: '@coordinator [done] Completed #1',
          time: '2026-12-02 22:01:00'
        })
      ].join('\n'),
      'utf8'
    )

    const deadline = Date.now() + 2000
    while (Date.now() < deadline) {
      const latestPost = w.posts[w.posts.length - 1]
      if (
        latestPost &&
        latestPost.event === 'swarm.updated' &&
        isRecord(latestPost.payload) &&
        isRecord(latestPost.payload.activeSwarm) &&
        latestPost.payload.activeSwarm.totalMessageCount === 2
      ) {
        break
      }
      await new Promise((r) => setTimeout(r, 50))
    }

    const snap2 = await w.request('swarm.getState')
    assert.equal(snap2.activeSwarm?.totalMessageCount, 2)
    assert.equal(snap2.activeSwarm?.messages[1]?.kind, 'done')
    assert.deepEqual(w.refusals, [])

    await w.deactivate()
  })

  test('auto-open persists via storage:own across restarts and never blocks refresh or swarm.getState', async () => {
    const tmpRoot = await createTempDir('agy-worker-storage-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Storage Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 17, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-preseeded',
      title: 'Preseeded Active Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-p1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    // 1. Pre-seeded storage prevents re-opening across worker restart / re-activation.
    const preseededCalls: string[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => nowMs,
      modulePath: '/Users/alice/.config/orca/plugins/437204933.agy-swarm-panel/src/worker.ts',
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (cmd, args) => {
        preseededCalls.push(`${cmd} ${args.join(' ')}`)
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const preseededHost = mockHost({
      storage: {
        [worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]: ['swarm-preseeded']
      },
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-s1',
          branch: 'main',
          displayName: 'Storage Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-s1',
              kind: 'folder',
              name: 'Storage Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w1 = await mountWorker(worker, { host: preseededHost })
    const snapPre = await w1.request('swarm.refresh')
    assert.equal(snapPre.activeSwarmId, 'swarm-preseeded')
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(preseededCalls.length, 0, 'pre-seeded swarmId in storage must not re-open')
    await w1.deactivate()

    // 2. Non-blocking auto-open: slow CLI must NOT block swarm.refresh, panels.post, or swarm.getState;
    //    persisted list stays bounded at MAX_PERSISTED_AUTO_OPENED_IDS (50).
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-slow-open',
      title: 'Slow Open Swarm',
      mtimeMs: nowMs,
      members: {
        worker2: {
          conversation_id: 'conv-p2',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    let resolveSlowCli: (() => void) | null = null
    let slowCliStarted = false
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => nowMs,
      modulePath: '/Users/alice/.config/orca/plugins/437204933.agy-swarm-panel/src/worker.ts',
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => {
        slowCliStarted = true
        await new Promise<void>((resolve) => {
          resolveSlowCli = resolve
        })
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const oldIds: string[] = []
    for (let i = 1; i <= 55; i += 1) {
      oldIds.push(`old-swarm-${i}`)
    }
    oldIds.push('swarm-preseeded')

    const slowHost = mockHost({
      storage: {
        [worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]: oldIds
      },
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-s1',
          branch: 'main',
          displayName: 'Storage Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-s1',
              kind: 'folder',
              name: 'Storage Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w2 = await mountWorker(worker, { host: slowHost })
    // Even while slow CLI has NOT resolved, swarm.getState and swarm.refresh return immediately!
    const fastSnap = await w2.request('swarm.getState')
    assert.equal(fastSnap.activeSwarmId, 'swarm-slow-open')
    const refreshSnap = await w2.request('swarm.refresh')
    assert.equal(refreshSnap.activeSwarmId, 'swarm-slow-open')
    assert.ok(w2.posts.some((p) => p.event === 'swarm.updated'))

    const waitStart = Date.now() + 500
    while (!slowCliStarted && Date.now() < waitStart) {
      await new Promise((r) => setTimeout(r, 10))
    }
    assert.equal(slowCliStarted, true)

    // While CLI is still in flight, swarm-slow-open must NOT yet be persisted in storage:own.
    const savedBeforeOpen = slowHost.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]
    assert.ok(Array.isArray(savedBeforeOpen))
    assert.ok(!savedBeforeOpen.includes('swarm-slow-open'))

    if (resolveSlowCli) {
      resolveSlowCli()
    }

    const persistDeadline = Date.now() + 1000
    while (Date.now() < persistDeadline) {
      const current = slowHost.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]
      if (Array.isArray(current) && current[current.length - 1] === 'swarm-slow-open') {
        break
      }
      await new Promise((r) => setTimeout(r, 10))
    }

    const saved = slowHost.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]
    assert.ok(Array.isArray(saved))
    assert.equal(saved.length, worker.MAX_PERSISTED_AUTO_OPENED_IDS)
    assert.equal(saved[saved.length - 1], 'swarm-slow-open')

    await w2.deactivate()
  })

  test('does not falsely match workspace when agent.listSessions has workspaceId=null, and hard-caps extreme snapshots', async () => {
    const tmpRoot = await createTempDir('agy-worker-strict-ws-')
    const brainRoot = path.join(tmpRoot, 'brain')
    await mkdir(brainRoot, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 18, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-unscoped-session',
      title: 'Unscoped Session Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-u1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          killed: false
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-focused',
          branch: 'main',
          displayName: 'Focused Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-focused',
              kind: 'folder',
              name: 'Focused Repo',
              path: path.join(tmpRoot, 'focused-repo'),
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': {
          sessions: [
            {
              sessionId: 'swarm-unscoped-session',
              agent: 'antigravity',
              title: 'Unscoped',
              workspaceId: null,
              hostId: 'local',
              branch: null,
              createdAt: nowMs - 2000,
              updatedAt: nowMs - 1000,
              messageCount: 1,
              totalTokens: 10,
              running: true
            }
          ],
          truncated: false
        },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const snap = await w.request('swarm.getState')
    assert.equal(snap.activeSwarmId, null)
    assert.equal(snap.recentSwarms[0]?.matchesWorkspace, false)
    await w.deactivate()

    // Last-resort hard budget cap even when members + warnings + plan alone exceed 200 KiB.
    const workingPhase: MemberPhase = 'working'
    const hugeMembers = Array.from({ length: 400 }, (_, i) => ({
      name: `worker-${i}`,
      conversationId: `conv-${i}`,
      role: 'worker',
      phase: workingPhase,
      wakeMode: 'working',
      model: 'gemini-4-neon-high',
      workspaceMode: 'share',
      workspacePath: `/very/long/path/${'x'.repeat(400)}/${i}`,
      waitSince: 0,
      lastReadSeq: i,
      killed: false
    }))
    const extremeSnapshot: SwarmPanelSnapshot = {
      generatedAt: nowMs,
      workspace: { workspaceId: 'ws-1', displayName: 'Repo', branch: 'main', path: '/tmp/repo' },
      selectionMode: 'auto',
      selectedSwarmId: 's-extreme',
      activeSwarmId: 's-extreme',
      activeSwarm: {
        swarmId: 's-extreme',
        title: 'Extreme Swarm',
        source: 'cli',
        brainRoot: '/tmp/brain',
        createdAt: '2026-12-02T12:00:00Z',
        updatedAtMs: nowMs,
        isActive: true,
        matchesWorkspace: true,
        plan: {
          goalTitle: 'G'.repeat(500),
          goalLine: 'L'.repeat(1000),
          tasks: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`t-${i}`, 'T'.repeat(500)])),
          threads: []
        },
        members: hugeMembers,
        messages: [],
        totalMessageCount: 0,
        messagesTruncated: false,
        narrator: { headline: 'H'.repeat(500), summary: 'S'.repeat(5000) },
        screenshots: []
      },
      isRecentlyFinished: false,
      showOtherWorkspaces: false,
      recentSwarms: [],
      warnings: Array.from({ length: 50 }, (_, i) => `Warning ${i}: ` + 'W'.repeat(2000))
    }
    const compacted = enforceSnapshotBudget(extremeSnapshot)
    const compactedBytes = Buffer.byteLength(JSON.stringify(compacted), 'utf8')
    assert.ok(
      compactedBytes < MAX_SNAPSHOT_BYTES,
      `expected compacted extreme snapshot < ${MAX_SNAPSHOT_BYTES}, got ${compactedBytes}`
    )
  })

  test('does not leak another project swarm when no workspace is focused, and prioritizes latest active chat session in same workspace', async () => {
    const tmpRoot = await createTempDir('agy-worker-per-chat-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Shared Project')
    const otherProjectDir = path.join(tmpRoot, 'Other Project')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(otherProjectDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 19, 0, 0)

    // Chat A: newer mtime on disk in Shared Project
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-chat-a',
      title: 'Chat A Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-chat-a',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        'worker-a': {
          conversation_id: 'conv-chat-a-w1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    // Chat B: slightly older mtime on disk in Shared Project
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-chat-b',
      title: 'Chat B Swarm',
      mtimeMs: nowMs - 5000,
      members: {
        coordinator: {
          conversation_id: 'swarm-chat-b',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        'worker-b': {
          conversation_id: 'conv-chat-b-w1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    // Other Project: live swarm belonging to another workspace
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-other-project',
      title: 'Other Project Swarm',
      mtimeMs: nowMs - 500,
      members: {
        worker1: {
          conversation_id: 'conv-other-1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: otherProjectDir,
          killed: false
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': null,
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-shared',
              kind: 'folder',
              name: 'Shared Project',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': {
          sessions: [
            {
              sessionId: 'swarm-other-project',
              agent: 'antigravity',
              title: 'Other Project Swarm',
              workspaceId: 'ws-other',
              hostId: 'local',
              branch: 'main',
              createdAt: nowMs - 2000,
              updatedAt: nowMs - 500,
              messageCount: 1,
              totalTokens: 10,
              running: true
            }
          ],
          truncated: false
        },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    // 1. With no focused workspace (Home/floating chat), must NOT auto-select another project's swarm.
    const unscopedSnap = await w.request('swarm.getState')
    assert.equal(unscopedSnap.activeSwarmId, null)
    assert.equal(unscopedSnap.activeSwarm, null)
    assert.ok(
      unscopedSnap.recentSwarms.some((s) => s.swarmId === 'swarm-other-project' && s.isActive && !s.matchesWorkspace),
      'cross-workspace live swarm should remain visible in recentSwarms with matchesWorkspace=false'
    )

    // 2. Focus Shared Project: defaults to Chat A (newer mtime on disk).
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-shared',
        branch: 'main',
        displayName: 'Shared Project',
        terminals: []
      }
    })
    const snapA = await w.request('swarm.getState')
    assert.equal(snapA.activeSwarmId, 'swarm-chat-a')
    assert.equal(snapA.recentSwarms.filter((s) => s.matchesWorkspace).length, 2)

    // 3. Chat B emits agent.status.changed -> Auto switches to Chat B.
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-shared',
      paneKey: 'pane-b',
      state: 'working',
      receivedAt: nowMs - 200,
      sessionId: 'swarm-chat-b'
    })
    const snapB = await w.request('swarm.getState')
    assert.equal(snapB.activeSwarmId, 'swarm-chat-b')

    // 4. Later Chat A emits a newer agent.status.changed -> Auto switches back to Chat A.
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-shared',
      paneKey: 'pane-a',
      state: 'working',
      receivedAt: nowMs - 50,
      sessionId: 'swarm-chat-a'
    })
    const snapA2 = await w.request('swarm.getState')
    assert.equal(snapA2.activeSwarmId, 'swarm-chat-a')

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('v0.2.0: allKilled marks swarm inactive when coordinator is RUNNING but all workers are killed', async () => {
    const tmpRoot = await createTempDir('agy-all-killed-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 20, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-workers-dead',
      title: 'Finished Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-workers-dead',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        'worker-1': {
          conversation_id: 'conv-dead-1',
          role: 'worker',
          phase: 'KILLED',
          killed: true
        },
        'worker-2': {
          conversation_id: 'conv-dead-2',
          role: 'worker',
          phase: 'KILLED',
          killed: true
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-dead',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-dead',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': {
          agents: [
            {
              terminalId: 'term-coord',
              title: 'AgY',
              agent: 'antigravity',
              state: 'working',
              stateStartedAt: nowMs - 500,
              sessionId: 'swarm-workers-dead'
            }
          ]
        },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const snap = await w.request('swarm.getState')
    assert.equal(snap.activeSwarmId, null)
    assert.equal(snap.recentSwarms.length, 1)
    assert.equal(snap.recentSwarms[0]?.swarmId, 'swarm-workers-dead')
    assert.equal(snap.recentSwarms[0]?.isActive, false)
    assert.equal(snap.recentSwarms[0]?.activeWorkerCount, 0)
    assert.equal(snap.recentSwarms[0]?.totalWorkerCount, 2)
    await w.deactivate()
  })

  test('v0.2.0: classifyBoardMessageKind avoids negated stall false positives and prioritizes explicit leading tags', () => {
    assert.equal(
      classifyBoardMessageKind(null, 'Health check ok: no stall detected across workers.', 'monitor'),
      'message'
    )
    assert.equal(
      classifyBoardMessageKind(null, 'All workers are not stalled right now.', 'monitor'),
      'message'
    )
    assert.equal(
      classifyBoardMessageKind(null, 'Completed batch without stalling.', 'monitor'),
      'message'
    )
    assert.equal(
      classifyBoardMessageKind(null, 'Zero stalls reported in last 10m.', 'monitor'),
      'message'
    )
    assert.equal(
      classifyBoardMessageKind(null, 'Pipeline never stalled during run.', 'monitor'),
      'message'
    )
    assert.equal(
      classifyBoardMessageKind(null, '@coordinator worker-a stalled on #4', 'monitor'),
      'stall'
    )
    assert.equal(
      classifyBoardMessageKind(null, '@coordinator [done] Finished check, no stall detected', 'monitor'),
      'done'
    )
    assert.equal(
      classifyBoardMessageKind(null, '@worker [brief] Report [done] when finished or [stall] if stuck', 'coordinator'),
      'brief'
    )
    assert.equal(
      classifyBoardMessageKind(null, '@coordinator [stall] Worker stuck > 5m', 'monitor'),
      'stall'
    )
    assert.equal(
      classifyBoardMessageKind(null, '@coordinator [escalate] Need decision', 'worker-a'),
      'escalate'
    )
  })

  test('v0.2.0: discovery cache by (mtimeMs, size) reuses unchanged swarms and updates when board.jsonl changes', async () => {
    const tmpRoot = await createTempDir('agy-discovery-cache-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 20, 30, 0)
    const swarmDir = await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-cached-1',
      title: 'Cached Swarm',
      mtimeMs: nowMs - 2000,
      members: {
        worker1: {
          conversation_id: 'conv-c1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@worker1 JOB: Initial task',
          time: '2026-12-02 20:30:00'
        })
      ]
    })

    const cache: SwarmDiscoveryCache = new Map()
    const baseCorrelation = {
      focusedSessionIds: new Set<string>(),
      liveRunningSessionIds: new Set<string>(),
      lastEventAtBySession: new Map<string, number>(),
      warnings: []
    }
    const wsFocused = {
      workspaceId: 'ws-1',
      displayName: 'Repo',
      branch: 'main',
      path: workspaceDir,
      canonicalPath: workspaceDir.toLowerCase()
    }
    const wsOther = {
      workspaceId: 'ws-2',
      displayName: 'Other',
      branch: 'main',
      path: path.join(tmpRoot, 'Other'),
      canonicalPath: path.join(tmpRoot, 'Other').toLowerCase()
    }

    const res1 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: wsFocused,
      correlation: baseCorrelation,
      nowMs,
      cache
    })
    assert.equal(cache.size, 1)
    assert.equal(res1.swarms[0]?.detail.totalMessageCount, 1)
    assert.equal(res1.swarms[0]?.summary.matchesWorkspace, true)
    const cachedEntryRef1 = cache.get(swarmDir)
    assert.ok(cachedEntryRef1)

    // Second discovery with unchanged files reuses cached entry while recomputing dynamic matchesWorkspace.
    const res2 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: wsOther,
      correlation: baseCorrelation,
      nowMs,
      cache
    })
    assert.equal(cache.get(swarmDir), cachedEntryRef1, 'should reuse cached ParsedSwarmCacheEntry')
    assert.equal(res2.swarms[0]?.summary.matchesWorkspace, false)

    // Mutate board.jsonl -> cache must invalidate and return the updated board messages.
    const boardPath = path.join(swarmDir, '.system_generated', 'swarm', 'board.jsonl')
    await writeFile(
      boardPath,
      [
        JSON.stringify({
          seq: 1,
          agent: 'coordinator',
          kind: 'brief',
          text: '@worker1 JOB: Initial task',
          time: '2026-12-02 20:30:00'
        }),
        JSON.stringify({
          seq: 2,
          agent: 'worker1',
          text: '@coordinator [done] Updated board content',
          time: '2026-12-02 20:31:00'
        })
      ].join('\n'),
      'utf8'
    )

    const res3 = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: wsFocused,
      correlation: baseCorrelation,
      nowMs,
      cache
    })
    assert.notEqual(cache.get(swarmDir), cachedEntryRef1, 'should re-parse after board.jsonl changes')
    assert.equal(res3.swarms[0]?.detail.totalMessageCount, 2)
    assert.equal(res3.swarms[0]?.detail.messages[1]?.kind, 'done')

    // Async brain root resolution matches sync resolution for agy-sessions slots.
    const appData = path.join(tmpRoot, 'Roaming')
    const slotBrain = path.join(appData, 'orca', 'agy-sessions', 'slot-async-1', 'brain')
    await mkdir(slotBrain, { recursive: true })
    const asyncRoots = await resolveBrainRootsAsync({
      platform: 'win32',
      homeDir: tmpRoot,
      env: { APPDATA: appData }
    })
    assert.ok(asyncRoots.some((r) => r.path === slotBrain))
  })

  test('v0.2.0: autoOpen does not persist when CLI fails, retries later, and does not cache fallback pluginKey permanently', async () => {
    const tmpRoot = await createTempDir('agy-autoopen-retry-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 21, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-retry-open',
      title: 'Retry Open Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-r1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    let currentNowMs = nowMs
    let shouldFailCli = true
    let listCalls = 0
    const openKeys: string[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => currentNowMs,
      // Use a dev modulePath (not under /plugins/<key>/) so pluginKey is resolved via `orca plugin list --json`.
      modulePath: '/Users/dev/repos/orca-agy-swarm-panel/src/worker.ts',
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (_cmd, args) => {
        if (args[0] === 'plugin' && args[1] === 'list') {
          listCalls += 1
          if (shouldFailCli) {
            return { exitCode: 1, stdout: '', stderr: 'orca starting up' }
          }
          return {
            exitCode: 0,
            stderr: '',
            stdout: JSON.stringify({
              result: {
                plugins: [{ id: 'agy-swarm-panel', pluginKey: '999.agy-swarm-panel' }]
              }
            })
          }
        }
        if (args[0] === 'plugin' && args[1] === 'open') {
          openKeys.push(args[2] ?? '')
          if (shouldFailCli) {
            return { exitCode: 1, stdout: '', stderr: 'window not ready' }
          }
          return { exitCode: 0, stdout: '', stderr: '' }
        }
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-r1',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-r1',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const failDeadline = Date.now() + 1000
    while (openKeys.length < 1 && Date.now() < failDeadline) {
      await new Promise((r) => setTimeout(r, 10))
    }
    // Wait briefly for in-flight maybeAutoOpenSwarmPanel to settle.
    await new Promise((r) => setTimeout(r, 30))

    assert.ok(listCalls >= 1, 'should attempt plugin list')
    assert.ok(openKeys.length >= 1, 'should attempt plugin open')
    assert.ok(
      openKeys.every((k) => k === worker.FALLBACK_PLUGIN_KEY),
      'should use fallback pluginKey while plugin list fails'
    )
    assert.equal(
      host.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY],
      undefined,
      'failed auto-open must NOT persist swarmId in storage'
    )

    const listCallsBeforeRecovery = listCalls
    const openCallsBeforeRecovery = openKeys.length

    // During backoff window, an immediate refresh must NOT re-spawn CLI.
    await w.request('swarm.refresh')
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(openKeys.length, openCallsBeforeRecovery, 'should respect backoff after failure')

    // Now CLI recovers and backoff elapses -> next refresh retries both plugin list and open!
    currentNowMs += worker.AUTO_OPEN_BASE_BACKOFF_MS + 100
    shouldFailCli = false
    await w.request('swarm.refresh')
    const okDeadline = Date.now() + 1000
    while (
      (openKeys.length < openCallsBeforeRecovery + 1 ||
        !host.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY]) &&
      Date.now() < okDeadline
    ) {
      await new Promise((r) => setTimeout(r, 10))
    }

    assert.equal(
      listCalls,
      listCallsBeforeRecovery + 1,
      'should re-query plugin list after earlier fallback'
    )
    assert.equal(openKeys.length, openCallsBeforeRecovery + 1)
    assert.equal(openKeys[openKeys.length - 1], '999.agy-swarm-panel')
    assert.deepEqual(host.data().storage[worker.AUTO_OPENED_SWARM_IDS_STORAGE_KEY], [
      'swarm-retry-open'
    ])

    // Once persisted, further refreshes must not re-open.
    await w.request('swarm.refresh')
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(openKeys.length, openCallsBeforeRecovery + 1)

    // Verify invalid plugin keys from CLI output or path are rejected by allowlist.
    const sanitizedKey = await worker.resolveOwnPluginKey({
      modulePath: '/Users/dev/plugins/bad key;rm -rf/src/worker.ts',
      orcaCli: 'orca',
      cliRunner: async () => ({
        exitCode: 0,
        stderr: '',
        stdout: JSON.stringify({
          plugins: [{ id: 'agy-swarm-panel', pluginKey: 'evil/../../key' }]
        })
      })
    })
    assert.equal(sanitizedKey, worker.FALLBACK_PLUGIN_KEY)

    // Verify ProgramFiles fallback on Windows in resolveOrcaCliCommand.
    const expectedProgramFilesCli = path.join(
      'C:\\Program Files',
      'orca',
      'resources',
      'bin',
      'orca.exe'
    )
    assert.equal(
      worker.resolveOrcaCliCommand({
        platform: 'win32',
        homeDir: 'C:\\Users\\dev',
        env: { ProgramFiles: 'C:\\Program Files' },
        exists: (p) => p === expectedProgramFilesCli
      }),
      expectedProgramFilesCli
    )

    await w.deactivate()
  })

  test('v0.2.0: statusBar.update truncates tooltip <= 256 chars and text <= 64 chars, and retries after error', async () => {
    const tmpRoot = await createTempDir('agy-statusbar-limits-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 21, 30, 0)
    const veryLongTitle = 'LongSwarmTitle '.repeat(40)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-long-tooltip',
      title: veryLongTitle,
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-lt1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'cli', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    let statusCallCount = 0
    let failStatusBar = true
    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-sb',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-sb',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': () => {
          statusCallCount += 1
          if (failStatusBar) {
            throw new Error('transient statusBar error')
          }
          return { ok: true }
        }
      }
    })

    const w = await mountWorker(worker, { host })
    assert.ok(statusCallCount >= 1)
    const callsWhileFailing = statusCallCount

    // Because prior calls threw, lastStatusBarSignature was NOT updated -> next refresh retries!
    failStatusBar = false
    await w.request('swarm.refresh')
    assert.equal(statusCallCount, callsWhileFailing + 1)

    // Subsequent refresh with identical payload is deduplicated once update succeeded.
    await w.request('swarm.refresh')
    assert.equal(statusCallCount, callsWhileFailing + 1)

    const calls = host.callsOf('statusBar.update')
    const lastPayload = calls[calls.length - 1]
    assert.ok(isRecord(lastPayload))
    assert.equal(typeof lastPayload.text, 'string')
    assert.equal(typeof lastPayload.tooltip, 'string')
    assert.ok((lastPayload.text as string).length <= 64)
    assert.ok((lastPayload.tooltip as string).length <= 256)
    assert.ok((lastPayload.tooltip as string).endsWith('…'))

    await w.deactivate()
  })

  test('v0.2.0: transcript rejects colon/ADS conversationId and expands tail adaptively for lines > 64 KiB', async () => {
    const brainDir = await createTempDir('agy-transcript-v2-')
    assert.equal(resolveMemberTranscriptPath(brainDir, 'C:evil'), null)
    assert.equal(resolveMemberTranscriptPath(brainDir, 'conv:stream'), null)
    assert.equal(resolveMemberTranscriptPath(brainDir, 'conv..id'), null)
    assert.equal(resolveMemberTranscriptPath(brainDir, 'conv id with space'), null)
    assert.ok(resolveMemberTranscriptPath(brainDir, 'conv_valid-1.2') !== null)

    const badColonRes = await getMemberTranscript({
      swarmId: 's-1',
      memberName: 'ads-worker',
      brainRoot: brainDir,
      conversationId: 'conv:alternate-stream'
    })
    assert.equal(badColonRes.steps.length, 0)
    assert.match(badColonRes.error ?? '', /Invalid member conversation id/i)

    // Write a transcript where earlier lines precede a single > 90 KiB final JSON line.
    const convId = 'conv-oversized-line'
    const logDir = path.join(brainDir, convId, '.system_generated', 'logs')
    await mkdir(logDir, { recursive: true })
    const transcriptPath = path.join(logDir, 'transcript.jsonl')

    const prefixLines: string[] = []
    for (let i = 1; i <= 120; i += 1) {
      prefixLines.push(
        JSON.stringify({
          step_index: i,
          source: 'MODEL',
          type: 'GENERIC',
          status: 'DONE',
          content: `Prefix step ${i} ` + 'a'.repeat(500)
        })
      )
    }
    const oversizedLine = JSON.stringify({
      step_index: 999,
      source: 'MODEL',
      type: 'PLANNER_RESPONSE',
      status: 'DONE',
      model: 'gemini-4-neon-high',
      content: 'Huge single step payload: ' + 'Z'.repeat(90 * 1024)
    })
    await writeFile(transcriptPath, `${prefixLines.join('\n')}\n${oversizedLine}\n`, 'utf8')

    const tail = await readTranscriptTail(transcriptPath, { limit: 5 })
    assert.ok(tail.bytesRead > TRANSCRIPT_TAIL_MAX_BYTES, 'should expand past 64 KiB')
    assert.ok(tail.bytesRead <= TRANSCRIPT_TAIL_HARD_CAP_BYTES, 'should stay within 512 KiB hard cap')
    assert.equal(tail.truncatedFromTail, true)
    assert.ok(tail.steps.length >= 1)
    assert.equal(tail.steps[tail.steps.length - 1]?.stepIndex, 999)
  })

  test('v0.2.0: agent.status.changed done does not overwrite active chat priority, obsolete events do not overwrite host state, and concurrent swarm.select wins', async () => {
    const tmpRoot = await createTempDir('agy-done-and-race-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Project')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 2, 22, 0, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-active-a',
      title: 'Active Chat A',
      mtimeMs: nowMs - 4000,
      members: {
        coordinator: {
          conversation_id: 'swarm-active-a',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        'worker-a': {
          conversation_id: 'conv-aa',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-finishing-b',
      title: 'Finishing Chat B',
      mtimeMs: nowMs - 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-finishing-b',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        'worker-b': {
          conversation_id: 'conv-bb',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    let releaseDelayedList: (() => void) | null = null
    let delayNextWorkspaceList = false
    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-proj',
          branch: 'main',
          displayName: 'Project',
          terminals: []
        },
        'workspace.list': async () => {
          if (delayNextWorkspaceList) {
            delayNextWorkspaceList = false
            await new Promise<void>((resolve) => {
              releaseDelayedList = resolve
            })
          }
          return {
            workspaces: [
              {
                id: 'ws-proj',
                kind: 'folder',
                name: 'Project',
                path: workspaceDir,
                branch: 'main',
                hostId: 'local'
              }
            ],
            truncated: false
          }
        },
        'agents.list': {
          agents: [
            {
              terminalId: 'term-a',
              title: 'AgY A',
              agent: 'antigravity',
              state: 'working',
              stateStartedAt: nowMs - 100,
              sessionId: 'swarm-active-a'
            }
          ]
        },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    // 1. Chat A is working at nowMs - 200; Chat B emits `done` at a newer timestamp nowMs - 10.
    //    `done` must NOT bump Chat B's lastEventAtMs above Chat A!
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-proj',
      paneKey: 'pane-a',
      state: 'working',
      receivedAt: nowMs - 50,
      sessionId: 'swarm-active-a'
    })
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-proj',
      paneKey: 'pane-b',
      state: 'done',
      receivedAt: nowMs - 10,
      sessionId: 'swarm-finishing-b'
    })

    // Also emit an obsolete `done` event for Chat A (receivedAt < stateStartedAt) — must NOT kill live status.
    await w.emit('agent.status.changed', {
      workspaceId: 'ws-proj',
      paneKey: 'pane-a',
      state: 'done',
      receivedAt: nowMs - 500,
      sessionId: 'swarm-active-a'
    })

    const snap = await w.request('swarm.getState')
    assert.equal(snap.activeSwarmId, 'swarm-active-a')

    // 2. Concurrent swarm.select during an in-flight refresh coalesces forcePost and returns the newly selected swarm.
    delayNextWorkspaceList = true
    const inFlightRefresh = w.request('swarm.getState')
    const waitListDeadline = Date.now() + 500
    while (!releaseDelayedList && Date.now() < waitListDeadline) {
      await new Promise((r) => setTimeout(r, 5))
    }
    assert.ok(releaseDelayedList, 'expected first refresh to be paused in workspace.list')

    const postsBeforeSelect = w.posts.length
    const selectPromise = w.request('swarm.select', { swarmId: 'swarm-finishing-b' })
    releaseDelayedList()

    await inFlightRefresh
    const selectSnap = await selectPromise
    assert.equal(selectSnap.selectionMode, 'manual')
    assert.equal(selectSnap.selectedSwarmId, 'swarm-finishing-b')
    assert.equal(selectSnap.activeSwarm?.swarmId, 'swarm-finishing-b')
    assert.ok(w.posts.length > postsBeforeSelect, 'coalesced forcePost should emit swarm.updated')

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('v0.3.0: keepFinishedSwarmVisible defaults to false (auto-clears to recentSwarms) and supports opt-in true + dismiss', async () => {
    assert.equal(worker.parsePluginSettings(undefined).keepFinishedSwarmVisible, false)

    const tmpRoot = await createTempDir('agy-v3-sticky-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'WorkspaceA')
    const workspaceBDir = path.join(tmpRoot, 'WorkspaceB')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })
    await mkdir(workspaceBDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0)

    // 1. Recently finished swarm (5 min ago < 15 min) in WorkspaceA.
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-recent-done',
      title: 'Recently Done Swarm',
      mtimeMs: nowMs - 5 * 60 * 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-recent-done',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        worker1: {
          conversation_id: 'conv-rd-1',
          role: 'worker',
          phase: 'KILLED',
          killed: true
        }
      }
    })

    // 2. Old finished swarm (2 hours ago > 15 min, no open session) in WorkspaceB.
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-old-done',
      title: 'Old Done Swarm',
      mtimeMs: nowMs - 2 * 60 * 60 * 1000,
      members: {
        coordinator: {
          conversation_id: 'swarm-old-done',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceBDir,
          killed: false
        },
        worker1: {
          conversation_id: 'conv-od-1',
          role: 'worker',
          phase: 'KILLED',
          killed: true
        }
      }
    })

    const cliCalls: string[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (cmd, args) => {
        cliCalls.push(`${cmd} ${args.join(' ')}`)
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    // A. Default setting (keepFinishedSwarmVisible omitted -> false):
    // Auto-clears to activeSwarm: null (Solo/Ready) while keeping the finished run in recentSwarms.
    const hostDefault = mockHost({
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        showOtherWorkspaces: false,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-a',
          branch: 'main',
          displayName: 'WorkspaceA',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-a',
              kind: 'folder',
              name: 'WorkspaceA',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const wDefault = await mountWorker(worker, { host: hostDefault })
    const snapDefault = await wDefault.request('swarm.getState')
    assert.equal(snapDefault.activeSwarmId, null)
    assert.equal(snapDefault.activeSwarm, null)
    assert.equal(snapDefault.isRecentlyFinished, false)
    assert.ok(snapDefault.recentSwarms.some((item) => item.swarmId === 'swarm-recent-done'))
    assert.equal(cliCalls.length, 0)
    await wDefault.deactivate()

    // B. Opt-in keepFinishedSwarmVisible: true -> keeps recently finished or open-session swarm visible + dismiss.
    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: true,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        keepFinishedSwarmVisible: true,
        showOtherWorkspaces: false,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-a',
          branch: 'main',
          displayName: 'WorkspaceA',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-a',
              kind: 'folder',
              name: 'WorkspaceA',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            },
            {
              id: 'ws-b',
              kind: 'folder',
              name: 'WorkspaceB',
              path: workspaceBDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    // Recently finished swarm (<15min) stays visible with isRecentlyFinished=true, activeSwarmId=null.
    const snap1 = await w.request('swarm.getState')
    assert.equal(snap1.activeSwarmId, null)
    assert.equal(snap1.activeSwarm?.swarmId, 'swarm-recent-done')
    assert.equal(snap1.isRecentlyFinished, true)
    assert.equal(snap1.showOtherWorkspaces, false)
    assert.equal(cliCalls.length, 0, 'recently finished swarm must NOT trigger auto-open')
    const sbCalls = host.callsOf('statusBar.update')
    assert.deepEqual(sbCalls[sbCalls.length - 1], { id: 'swarm-status', visible: false })

    // Dismissing sticky with swarmId: '' returns empty state.
    const dismissedSnap = await w.request('swarm.select', { swarmId: '' })
    assert.equal(dismissedSnap.activeSwarmId, null)
    assert.equal(dismissedSnap.activeSwarm, null)
    assert.equal(dismissedSnap.isRecentlyFinished, false)

    // Subsequent refresh keeps sticky dismissed.
    const stillDismissed = await w.request('swarm.refresh')
    assert.equal(stillDismissed.activeSwarm, null)
    assert.equal(stillDismissed.isRecentlyFinished, false)

    // Normal Auto (swarmId: null) restores sticky behavior.
    const autoRestored = await w.request('swarm.select', { swarmId: null })
    assert.equal(autoRestored.activeSwarm?.swarmId, 'swarm-recent-done')
    assert.equal(autoRestored.isRecentlyFinished, true)

    // Switching to WorkspaceB with only an old (>15min) finished swarm & no open session -> empty state.
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-b',
        branch: 'main',
        displayName: 'WorkspaceB',
        terminals: []
      }
    })
    const oldSnap = await w.request('swarm.getState')
    assert.equal(oldSnap.activeSwarmId, null)
    assert.equal(oldSnap.activeSwarm, null)
    assert.equal(oldSnap.isRecentlyFinished, false)

    // If that old finished swarm still has an open agent session in WorkspaceB (state='done'), keep it visible.
    host.respond('agents.list', {
      agents: [
        {
          terminalId: 'term-old-open',
          title: 'AgY',
          agent: 'antigravity',
          state: 'done',
          stateStartedAt: nowMs - 2 * 60 * 60 * 1000,
          sessionId: 'swarm-old-done'
        }
      ]
    })
    const openSessionSnap = await w.request('swarm.refresh')
    assert.equal(openSessionSnap.activeSwarmId, null)
    assert.equal(openSessionSnap.activeSwarm?.swarmId, 'swarm-old-done')
    assert.equal(openSessionSnap.isRecentlyFinished, true)

    await w.deactivate()

    // C. Explicit keepFinishedSwarmVisible: false and showOtherWorkspaces: true -> no sticky, setting reflected.
    const hostOff = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        keepFinishedSwarmVisible: false,
        showOtherWorkspaces: true,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-a',
          branch: 'main',
          displayName: 'WorkspaceA',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-a',
              kind: 'folder',
              name: 'WorkspaceA',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const wOff = await mountWorker(worker, { host: hostOff })
    const snapOff = await wOff.request('swarm.getState')
    assert.equal(snapOff.activeSwarmId, null)
    assert.equal(snapOff.activeSwarm, null)
    assert.equal(snapOff.isRecentlyFinished, false)
    assert.equal(snapOff.showOtherWorkspaces, true)
    assert.ok(snapOff.recentSwarms.some((item) => item.swarmId === 'swarm-recent-done'))
    await wOff.deactivate()
  })

  test('v0.10.0: status bar uses current-turn wave count, shows Finishing while orchestrator synthesizes, and auto-clears on idle', async () => {
    clearSubagentCachesForTest()
    const tmpRoot = await createTempDir('agy-v10-turn-statusbar-')
    const sessionDir = path.join(tmpRoot, 'slot-v10')
    const brainRoot = path.join(sessionDir, 'brain')
    const workspaceDir = path.join(tmpRoot, 'WaveRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const dbPath = path.join(sessionDir, 'conversation_summaries.db')
    const wsUri = (() => {
      const norm = workspaceDir.replace(/\\/g, '/')
      return /^[A-Za-z]:\//.test(norm) ? `file:///${encodeURI(norm)}` : `file://${encodeURI(norm)}`
    })()
    const wsUris = JSON.stringify([wsUri])

    const specifier = 'node:sqlite'
    const { DatabaseSync } = (await import(specifier)) as {
      DatabaseSync: new (location: string) => {
        exec(sql: string): void
        prepare(sql: string): { run(...params: unknown[]): unknown }
        close(): void
      }
    }

    const db = new DatabaseSync(dbPath)
    try {
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          last_modified_time datetime NOT NULL,
          last_user_input_time datetime NOT NULL DEFAULT '',
          workspace_uris TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT '',
          agent_name TEXT NOT NULL DEFAULT '',
          parent_conversation_id TEXT NOT NULL DEFAULT '',
          spawner_conversation_id TEXT NOT NULL DEFAULT '',
          not_fully_idle numeric NOT NULL DEFAULT 0,
          killed numeric NOT NULL DEFAULT 0,
          has_waiting_steps numeric NOT NULL DEFAULT 0
        );
      `)
      const ins = db.prepare(`
        INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      ins.run(
        'par-turn-1',
        'Wave Sprint',
        '',
        '2026-12-27 18:05:30+00:00',
        '2026-12-27 18:00:00+00:00',
        wsUris,
        'CASCADE_RUN_STATUS_IDLE',
        '',
        '',
        '',
        1,
        0,
        0
      )
      // 2 historical subagents from previous turn
      ins.run('old-1', 'Old 1', '', '2026-12-27 17:40:00+00:00', '', wsUris, 'CASCADE_RUN_STATUS_IDLE', 'coder', 'par-turn-1', 'par-turn-1', 0, 0, 0)
      ins.run('old-2', 'Old 2', '', '2026-12-27 17:42:00+00:00', '', wsUris, 'CASCADE_RUN_STATUS_IDLE', 'coder', 'par-turn-1', 'par-turn-1', 0, 0, 0)
      // 5 completed in current turn + 1 working
      for (let i = 1; i <= 5; i += 1) {
        ins.run(`cur-${i}`, `Cur ${i}`, '', `2026-12-27 18:0${i}:00+00:00`, '', wsUris, 'CASCADE_RUN_STATUS_IDLE', 'coder', 'par-turn-1', 'par-turn-1', 0, 0, 0)
      }
      ins.run('cur-6', 'Cur 6', '', '2026-12-27 18:05:30+00:00', '', wsUris, 'CASCADE_RUN_STATUS_RUNNING', 'coder', 'par-turn-1', 'par-turn-1', 1, 0, 0)
    } finally {
      db.close()
    }

    let nowMs = Date.UTC(2026, 11, 27, 18, 6, 0)
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-wave',
          branch: 'main',
          displayName: 'WaveRepo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-wave',
              kind: 'folder',
              name: 'WaveRepo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    // 1. 1 working out of 6 in current turn (ignoring 2 historical) -> "Parallel 1/6"
    const snapWave = await w.request('swarm.getState')
    assert.equal(snapWave.activeSwarmId, 'par-turn-1')
    assert.equal(snapWave.activeSwarm?.orchestratorState, 'waiting')
    const sb1 = host.callsOf('statusBar.update')
    const last1 = sb1[sb1.length - 1]
    assert.ok(isRecord(last1))
    assert.equal(last1.visible, true)
    assert.equal(last1.text, 'Parallel 1/6')
    assert.equal(last1.tone, 'accent')

    // 2. Last worker finishes while parent is still RUNNING (synthesizing) -> "Parallel · Finishing"
    nowMs += 10_000
    {
      const db2 = new DatabaseSync(dbPath)
      try {
        db2.prepare(
          `UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_IDLE', not_fully_idle = 0, last_modified_time = '2026-12-27 18:06:05+00:00' WHERE conversation_id = 'cur-6'`
        ).run()
        db2.prepare(
          `UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_RUNNING', not_fully_idle = 1, last_modified_time = '2026-12-27 18:06:08+00:00' WHERE conversation_id = 'par-turn-1'`
        ).run()
      } finally {
        db2.close()
      }
    }
    clearSubagentCachesForTest()

    const snapFinishing = await w.request('swarm.refresh')
    assert.equal(snapFinishing.activeSwarmId, 'par-turn-1')
    assert.equal(snapFinishing.activeSwarm?.isActive, true)
    assert.equal(snapFinishing.activeSwarm?.orchestratorState, 'running')
    const sb2 = host.callsOf('statusBar.update')
    const last2 = sb2[sb2.length - 1]
    assert.ok(isRecord(last2))
    assert.equal(last2.visible, true)
    assert.equal(last2.text, 'Parallel · Finishing')
    assert.equal(last2.tone, 'accent')

    // 3. Parent returns turn (IDLE, not_fully_idle=0) -> auto-clears to null, remains in recentSwarms!
    nowMs += 15_000
    {
      const db3 = new DatabaseSync(dbPath)
      try {
        db3.prepare(
          `UPDATE conversation_summaries SET status = 'CASCADE_RUN_STATUS_IDLE', not_fully_idle = 0, last_modified_time = '2026-12-27 18:06:20+00:00' WHERE conversation_id = 'par-turn-1'`
        ).run()
      } finally {
        db3.close()
      }
    }
    clearSubagentCachesForTest()

    const snapDone = await w.request('swarm.refresh')
    assert.equal(snapDone.activeSwarmId, null)
    assert.equal(snapDone.activeSwarm, null)
    assert.equal(snapDone.isRecentlyFinished, false)
    assert.ok(snapDone.recentSwarms.some((item) => item.swarmId === 'par-turn-1'))
    const sb3 = host.callsOf('statusBar.update')
    assert.deepEqual(sb3[sb3.length - 1], { id: 'swarm-status', visible: false })

    await w.deactivate()
    clearSubagentCachesForTest()
  })

  test('v0.3.0: extractBoardScreenshots and secure swarm.getScreenshot handler', async () => {
    const tmpRoot = await createTempDir('agy-v3-screenshots-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const siblingDir = path.join(tmpRoot, 'brain2')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(siblingDir, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    // Unit-test extractBoardScreenshots: captions, default basenames, dedup by (seq, path), cap to 20.
    const parsedMany = parseBoardJsonl(
      Array.from({ length: 25 }, (_, i) =>
        JSON.stringify({
          seq: i + 1,
          agent: 'ui-worker',
          text:
            i === 0
              ? `Screenshot: /brain/s1/shot-1.png | First shot\nScreenshot: /brain/s1/shot-1.png | Duplicate same seq\nScreenshot: C:\\brain\\s1\\win-shot.png`
              : `Step ${i + 1}\nScreenshot: /brain/s1/shot-${i + 1}.png | Caption ${i + 1}`,
          time: `2026-12-27 12:${String(i).padStart(2, '0')}:00`
        })
      ).join('\n')
    )
    const extracted = extractBoardScreenshots(parsedMany.messages)
    assert.equal(extracted.length, 20, 'must cap screenshots to last 20')
    assert.equal(extracted[extracted.length - 1]?.path, '/brain/s1/shot-25.png')
    assert.equal(extracted[extracted.length - 1]?.caption, 'Caption 25')

    const parsedBasic = parseBoardJsonl(
      [
        JSON.stringify({
          seq: 1,
          agent: 'ui-worker',
          text: 'Screenshot: /brain/s1/a.png | Login view\nScreenshot: /brain/s1/a.png | Ignored dup\nScreenshot: C:\\brain\\s1\\b.webp',
          time: '2026-12-27 12:00:00'
        })
      ].join('\n')
    )
    const basicShots = extractBoardScreenshots(parsedBasic.messages)
    assert.equal(basicShots.length, 2)
    assert.deepEqual(basicShots[0], {
      seq: 1,
      agent: 'ui-worker',
      path: '/brain/s1/a.png',
      caption: 'Login view',
      time: '2026-12-27 12:00:00'
    })
    assert.deepEqual(basicShots[1], {
      seq: 1,
      agent: 'ui-worker',
      path: 'C:\\brain\\s1\\b.webp',
      caption: 'b.webp',
      time: '2026-12-27 12:00:00'
    })

    // Integration test with swarm.getScreenshot.
    const nowMs = Date.UTC(2026, 11, 27, 13, 0, 0)
    const validPngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
    ])
    const swarmId = 'swarm-shots-1'
    const shotDir = path.join(brainRoot, swarmId, 'artifacts')
    await mkdir(shotDir, { recursive: true })
    const validPngPath = path.join(shotDir, 'panel-ok.png')
    const disallowedTxtPath = path.join(shotDir, 'notes.txt')
    const oversizedPngPath = path.join(shotDir, 'too-big.png')
    const outsideSiblingPng = path.join(siblingDir, 'escape.png')
    const outsideParentPng = path.join(tmpRoot, 'parent-escape.png')

    await writeFile(validPngPath, validPngBytes)
    await writeFile(disallowedTxtPath, 'plain text secret', 'utf8')
    await writeFile(oversizedPngPath, Buffer.alloc(worker.MAX_SCREENSHOT_BYTES + 16, 0x41))
    await writeFile(outsideSiblingPng, validPngBytes)
    await writeFile(outsideParentPng, validPngBytes)

    await writeSwarmFixture({
      brainRoot,
      swarmId,
      title: 'Screenshot Swarm',
      mtimeMs: nowMs - 1000,
      members: {
        worker1: {
          conversation_id: 'conv-shot-1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      },
      boardLines: [
        JSON.stringify({
          seq: 1,
          agent: 'worker1',
          text: [
            'Captured UI',
            `Screenshot: ${validPngPath} | Panel OK`,
            `Screenshot: ${path.join(brainRoot, '..', 'parent-escape.png')} | Traversal`,
            `Screenshot: ${outsideSiblingPng} | Sibling`,
            `Screenshot: ${disallowedTxtPath} | Disallowed`,
            `Screenshot: ${oversizedPngPath} | Oversized`
          ].join('\n'),
          time: '2026-12-27 13:00:00'
        })
      ]
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-shot',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-shot',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const snap = await w.request('swarm.getState')
    assert.equal(snap.activeSwarm?.screenshots.length, 5)
    assert.equal(snap.activeSwarm?.screenshots[0]?.caption, 'Panel OK')

    // 0. Unregistered path not referenced in board.jsonl -> blocked before filesystem access.
    const unregRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: path.join(shotDir, 'unregistered.png')
    })
    assert.equal(unregRes.dataUrl, null)
    assert.match(unregRes.error ?? '', /not referenced/i)

    // 1. Valid PNG inside brainRoot -> data URL returned.
    const okRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: validPngPath
    })
    assert.equal(okRes.error, null)
    assert.equal(okRes.mimeType, 'image/png')
    assert.equal(okRes.dataUrl, `data:image/png;base64,${validPngBytes.toString('base64')}`)

    // 2. Path traversal via .. -> blocked.
    const traversalRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: path.join(brainRoot, '..', 'parent-escape.png')
    })
    assert.equal(traversalRes.dataUrl, null)
    assert.match(traversalRes.error ?? '', /outside/i)

    // 3. Sibling prefix directory (/brain2 vs /brain) -> blocked.
    const siblingRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: outsideSiblingPng
    })
    assert.equal(siblingRes.dataUrl, null)
    assert.match(siblingRes.error ?? '', /outside/i)

    // 4. Disallowed extension (.txt) inside brainRoot -> blocked.
    const txtRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: disallowedTxtPath
    })
    assert.equal(txtRes.dataUrl, null)
    assert.match(txtRes.error ?? '', /unsupported/i)

    // 5. File > 2 MiB inside brainRoot -> blocked.
    const bigRes = await w.request('swarm.getScreenshot', {
      swarmId,
      path: oversizedPngPath
    })
    assert.equal(bigRes.dataUrl, null)
    assert.match(bigRes.error ?? '', /2 MiB/i)

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('v0.3.0: notifications.show skips cold boot, notifies once on stall/escalate/finished, and respects notifyOnSwarmEvents=false', async () => {
    const tmpRoot = await createTempDir('agy-v3-notify-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const workspaceDir = path.join(tmpRoot, 'Repo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    let currentNowMs = Date.UTC(2026, 11, 27, 14, 0, 0)
    const swarmId = 'swarm-notify-1'
    const swarmDir = await writeSwarmFixture({
      brainRoot,
      swarmId,
      title: 'Notify Swarm',
      mtimeMs: currentNowMs - 2000,
      members: {
        coordinator: {
          conversation_id: swarmId,
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        worker1: {
          conversation_id: 'conv-n1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      },
      boardLines: [
        // Pre-existing stall present at cold boot must NOT fire a notification.
        JSON.stringify({
          seq: 1,
          agent: 'monitor',
          kind: 'stall',
          text: '@coordinator [stall] Historical boot stall',
          time: '2026-12-27 13:59:00'
        })
      ]
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => currentNowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: true,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-n1',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-n1',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true },
        'notifications.show': { delivered: true }
      }
    })

    const w = await mountWorker(worker, { host })
    // 1. Cold boot -> zero notifications!
    assert.equal(host.callsOf('notifications.show').length, 0)

    // Even an immediate refresh with no changes -> still zero notifications!
    await w.request('swarm.refresh')
    assert.equal(host.callsOf('notifications.show').length, 0)

    // 2. Append a new stall and a new escalate message -> one notification each.
    currentNowMs += 5000
    const metaDir = path.join(swarmDir, '.system_generated', 'swarm')
    const longEscalation = 'Need architectural decision: ' + 'E'.repeat(180)
    await writeFile(
      path.join(metaDir, 'board.jsonl'),
      [
        JSON.stringify({
          seq: 1,
          agent: 'monitor',
          kind: 'stall',
          text: '@coordinator [stall] Historical boot stall',
          time: '2026-12-27 13:59:00'
        }),
        JSON.stringify({
          seq: 2,
          agent: 'monitor',
          kind: 'stall',
          text: '@coordinator [stall] Worker1 stuck for 6m',
          time: '2026-12-27 14:00:05'
        }),
        JSON.stringify({
          seq: 3,
          agent: 'worker1',
          kind: 'escalate',
          text: longEscalation,
          time: '2026-12-27 14:00:06'
        })
      ].join('\n'),
      'utf8'
    )
    await w.request('swarm.refresh')
    const notifAfterMsgs = host.callsOf('notifications.show')
    assert.equal(notifAfterMsgs.length, 2)
    assert.deepEqual(notifAfterMsgs[0], {
      title: 'AgY Swarm · Stall',
      body: 'Notify Swarm — monitor: @coordinator [stall] Worker1 stuck for 6m'
    })
    assert.ok(isRecord(notifAfterMsgs[1]))
    assert.equal(notifAfterMsgs[1].title, 'AgY Swarm · Escalation')
    const escBody = String(notifAfterMsgs[1].body)
    assert.ok(escBody.startsWith('Notify Swarm — worker1: '))
    assert.ok(escBody.slice('Notify Swarm — worker1: '.length).length <= 140)

    // Deduplicated on subsequent refresh.
    await w.request('swarm.refresh')
    assert.equal(host.callsOf('notifications.show').length, 2)

    // 3. Transition active -> finished (all workers killed) -> one Finished notification.
    currentNowMs += 5000
    await writeFile(
      path.join(metaDir, 'members.json'),
      JSON.stringify({
        title: 'Notify Swarm',
        members: {
          coordinator: {
            conversation_id: swarmId,
            role: 'coordinator',
            phase: 'RUNNING',
            wake_mode: 'mentions',
            workspace: workspaceDir,
            killed: false
          },
          worker1: {
            conversation_id: 'conv-n1',
            role: 'worker',
            phase: 'KILLED',
            killed: true
          }
        }
      }),
      'utf8'
    )
    await w.request('swarm.refresh')
    const notifAfterDone = host.callsOf('notifications.show')
    assert.equal(notifAfterDone.length, 3)
    assert.deepEqual(notifAfterDone[2], {
      title: 'AgY Swarm · Finished',
      body: 'Notify Swarm (1 workers, 3 msgs)'
    })

    // Deduplicated on subsequent refresh.
    await w.request('swarm.refresh')
    assert.equal(host.callsOf('notifications.show').length, 3)

    assert.deepEqual(w.refusals, [])
    await w.deactivate()

    // 4. With notifyOnSwarmEvents: false -> never calls notifications.show.
    const quietSwarmId = 'swarm-notify-off'
    const quietDir = await writeSwarmFixture({
      brainRoot,
      swarmId: quietSwarmId,
      title: 'Quiet Notify Swarm',
      mtimeMs: currentNowMs,
      members: {
        worker1: {
          conversation_id: 'conv-q-off',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      },
      boardLines: []
    })

    const hostQuiet = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-n1',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-n1',
              kind: 'folder',
              name: 'Repo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true },
        'notifications.show': { delivered: true }
      }
    })

    const wQuiet = await mountWorker(worker, { host: hostQuiet })
    await writeFile(
      path.join(quietDir, '.system_generated', 'swarm', 'board.jsonl'),
      JSON.stringify({
        seq: 1,
        agent: 'monitor',
        kind: 'stall',
        text: '@coordinator [stall] Should not notify',
        time: '2026-12-27 14:01:00'
      }),
      'utf8'
    )
    await wQuiet.request('swarm.refresh')
    assert.equal(hostQuiet.callsOf('notifications.show').length, 0)

    await wQuiet.deactivate()
  })

  test('v0.12.0: populates soloActivity in Solo mode with activeSkills and currentActivity, and clears soloActivity when Swarm/Parallel becomes active', async () => {
    clearSubagentCachesForTest()
    const tmpRoot = await createTempDir('agy-v12-solo-activity-')
    const sessionDir = path.join(tmpRoot, 'slot-v12')
    const brainRoot = path.join(sessionDir, 'brain')
    const workspaceDir = path.join(tmpRoot, 'SoloRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(workspaceDir, { recursive: true })

    const dbPath = path.join(sessionDir, 'conversation_summaries.db')
    const wsUri = (() => {
      const norm = workspaceDir.replace(/\\/g, '/')
      return /^[A-Za-z]:\//.test(norm) ? `file:///${encodeURI(norm)}` : `file://${encodeURI(norm)}`
    })()
    const wsUris = JSON.stringify([wsUri])

    const specifier = 'node:sqlite'
    const { DatabaseSync } = (await import(specifier)) as {
      DatabaseSync: new (location: string) => {
        exec(sql: string): void
        prepare(sql: string): { run(...params: unknown[]): unknown }
        close(): void
      }
    }

    const db = new DatabaseSync(dbPath)
    try {
      db.exec(`
        CREATE TABLE conversation_summaries (
          conversation_id TEXT PRIMARY KEY,
          title TEXT NOT NULL DEFAULT '',
          preview TEXT NOT NULL DEFAULT '',
          last_modified_time datetime NOT NULL,
          last_user_input_time datetime NOT NULL DEFAULT '',
          workspace_uris TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT '',
          agent_name TEXT NOT NULL DEFAULT '',
          parent_conversation_id TEXT NOT NULL DEFAULT '',
          spawner_conversation_id TEXT NOT NULL DEFAULT '',
          not_fully_idle numeric NOT NULL DEFAULT 0,
          killed numeric NOT NULL DEFAULT 0,
          has_waiting_steps numeric NOT NULL DEFAULT 0
        );
      `)
      db.prepare(`
        INSERT INTO conversation_summaries (
          conversation_id, title, preview, last_modified_time, workspace_uris,
          status, agent_name, parent_conversation_id, spawner_conversation_id,
          not_fully_idle, killed, has_waiting_steps
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'solo-chat-1',
        'Auditoria de skills no Solo',
        '',
        '2026-12-27 19:29:50+00:00',
        wsUris,
        'CASCADE_RUN_STATUS_RUNNING',
        '',
        '',
        '',
        1,
        0,
        0
      )
    } finally {
      db.close()
    }

    const logsDir = path.join(brainRoot, 'solo-chat-1', '.system_generated', 'logs')
    await mkdir(logsDir, { recursive: true })
    await writeFile(
      path.join(logsDir, 'transcript.jsonl'),
      [
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Implementar badges' }),
        JSON.stringify({
          step_index: 2,
          type: 'PLANNER_RESPONSE',
          model: 'MODEL_CLAUDE_SONNET',
          tool_calls: [
            {
              name: 'read_file',
              args: { Path: JSON.stringify('C:\\Users\\user\\.gemini\\skills\\orca-cli\\SKILL.md') }
            },
            {
              name: 'update_steps',
              args: {
                steps: JSON.stringify([
                  { status: 'in_progress', title: 'Validando extração no worker' }
                ])
              }
            }
          ]
        })
      ].join('\n') + '\n',
      'utf8'
    )

    let currentNowMs = Date.UTC(2026, 11, 27, 19, 30, 0)
    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => currentNowMs,
      disableWatchers: true,
      disablePolling: true
    })

    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: false,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-solo-v12',
          branch: 'main',
          displayName: 'SoloRepo',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-solo-v12',
              kind: 'folder',
              name: 'SoloRepo',
              path: workspaceDir,
              branch: 'main',
              hostId: 'local'
            }
          ],
          truncated: false
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })
    const soloSnap = (await w.request('swarm.getState')) as SwarmPanelSnapshot
    assert.equal(soloSnap.activeSwarm, null)
    assert.ok(soloSnap.soloActivity)
    assert.equal(soloSnap.soloActivity.conversationId, 'solo-chat-1')
    assert.equal(soloSnap.soloActivity.title, 'Auditoria de skills no Solo')
    assert.equal(soloSnap.soloActivity.model, 'MODEL_CLAUDE_SONNET')
    assert.equal(soloSnap.soloActivity.isWorking, true)
    assert.deepEqual(soloSnap.soloActivity.activeSkills, ['orca-cli'])
    assert.equal(soloSnap.soloActivity.currentActivity, 'Validando extração no worker')

    // Now start an active Swarm in the same workspace -> soloActivity becomes null
    currentNowMs += 5000
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-v12-active',
      title: 'Active Swarm v12',
      mtimeMs: currentNowMs,
      members: {
        coordinator: {
          conversation_id: 'swarm-v12-active',
          role: 'coordinator',
          phase: 'RUNNING',
          wake_mode: 'mentions',
          workspace: workspaceDir,
          killed: false
        },
        coder: {
          conversation_id: 'swarm-v12-coder',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: workspaceDir,
          killed: false
        }
      },
      boardLines: []
    })
    const coderLogsDir = path.join(brainRoot, 'swarm-v12-coder', '.system_generated', 'logs')
    await mkdir(coderLogsDir, { recursive: true })
    await writeFile(
      path.join(coderLogsDir, 'transcript.jsonl'),
      JSON.stringify({
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        model: 'MODEL_CODER_PRO',
        tool_calls: [
          { name: 'read_file', args: { Path: '/skills/maestri/SKILL.md' } },
          { name: 'edit_file', args: { Path: 'D:\\repos\\SoloRepo\\src\\index.ts' } }
        ]
      }) + '\n',
      'utf8'
    )

    const swarmSnap = (await w.request('swarm.refresh')) as SwarmPanelSnapshot
    assert.ok(swarmSnap.activeSwarm)
    assert.equal(swarmSnap.soloActivity, null)
    const coderMember = swarmSnap.activeSwarm.members.find((m) => m.name === 'coder')
    assert.deepEqual(coderMember?.activeSkills, ['maestri'])
    assert.equal(coderMember?.currentActivity, 'Editing index.ts')
    assert.equal(coderMember?.model, 'MODEL_CODER_PRO')

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })

  test('v0.13.0: parseBoardJsonl sorts out-of-order concurrent writes strictly by seq before slicing', () => {
    const outOfOrder = [
      JSON.stringify({ seq: 5, agent: 'worker-b', text: 'Fifth', time: '2026-12-27 20:05:00' }),
      JSON.stringify({ seq: 2, agent: 'worker-a', text: 'Second', time: '2026-12-27 20:02:00' }),
      JSON.stringify({ seq: 4, agent: 'worker-a', text: 'Fourth', time: '2026-12-27 20:04:00' }),
      JSON.stringify({ seq: 1, agent: 'coordinator', text: 'First', time: '2026-12-27 20:01:00' }),
      JSON.stringify({ seq: 3, agent: 'worker-b', text: 'Third', time: '2026-12-27 20:03:00' })
    ].join('\n')

    const full = parseBoardJsonl(outOfOrder)
    assert.deepEqual(
      full.messages.map((m) => m.seq),
      [1, 2, 3, 4, 5]
    )

    const sliced = parseBoardJsonl(outOfOrder, { maxInlineMessages: 3 })
    assert.equal(sliced.totalMessageCount, 5)
    assert.equal(sliced.messagesTruncated, true)
    assert.deepEqual(
      sliced.messages.map((m) => m.seq),
      [3, 4, 5]
    )
  })

  test('v0.13.0: recentSwarms preserves focused workspace history even with 25 active runs in other workspaces', async () => {
    const tmpRoot = await createTempDir('agy-v13-recent-quota-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const focusedDir = path.join(tmpRoot, 'FocusedRepo')
    const otherDir = path.join(tmpRoot, 'OtherRepo')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(focusedDir, { recursive: true })
    await mkdir(otherDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 20, 0, 0)

    // 25 active swarms in another workspace with newer timestamps
    for (let i = 1; i <= 25; i += 1) {
      await writeSwarmFixture({
        brainRoot,
        swarmId: `other-active-${String(i).padStart(2, '0')}`,
        title: `Other Active ${i}`,
        mtimeMs: nowMs - i * 1000,
        members: {
          worker1: {
            conversation_id: `conv-other-${i}`,
            role: 'worker',
            phase: 'RUNNING',
            wake_mode: 'working',
            workspace: otherDir,
            killed: false
          }
        }
      })
    }

    // 3 older finished swarms in the focused workspace
    for (let i = 1; i <= 3; i += 1) {
      await writeSwarmFixture({
        brainRoot,
        swarmId: `focused-hist-${i}`,
        title: `Focused History ${i}`,
        mtimeMs: nowMs - (3600 + i * 60) * 1000,
        members: {
          coordinator: {
            conversation_id: `focused-hist-${i}`,
            role: 'coordinator',
            phase: 'STOPPED',
            workspace: focusedDir,
            killed: false
          },
          worker1: {
            conversation_id: `conv-foc-${i}`,
            role: 'worker',
            phase: 'KILLED',
            workspace: focusedDir,
            killed: true
          }
        }
      })
    }

    const res = await discoverSwarms({
      roots: [{ source: 'acp', path: brainRoot }],
      workspace: {
        workspaceId: 'ws-focused',
        displayName: 'FocusedRepo',
        branch: 'main',
        path: focusedDir,
        canonicalPath: focusedDir.toLowerCase()
      },
      correlation: {
        focusedSessionIds: new Set<string>(),
        liveRunningSessionIds: new Set<string>(),
        openAgentSessionIds: new Set<string>(),
        lastEventAtBySession: new Map<string, number>(),
        warnings: []
      },
      nowMs
    })

    assert.equal(res.recentSwarms.length, MAX_RECENT_SWARMS)
    // First 3 slots MUST be the 3 focused-workspace runs in descending updatedAtMs order
    assert.deepEqual(
      res.recentSwarms.slice(0, 3).map((s) => s.swarmId),
      ['focused-hist-1', 'focused-hist-2', 'focused-hist-3']
    )
    assert.ok(res.recentSwarms.slice(0, 3).every((s) => s.matchesWorkspace))
    assert.ok(res.recentSwarms.slice(3).every((s) => !s.matchesWorkspace))
  })

  test('v0.13.0: computeStatusBarPayload counts phase running as working alongside working', () => {
    const nowMs = Date.UTC(2026, 11, 27, 20, 0, 0)
    const record: DiscoveredSwarmRecord = {
      swarmDir: '/tmp/brain/s-run',
      swarmMetaDir: '/tmp/brain/s-run/.system_generated/swarm',
      viewDir: '/tmp/brain/s-run/.system_generated/swarm_view',
      lastEventAtMs: 0,
      hasOpenSession: true,
      summary: {
        swarmId: 's-run',
        title: 'Running Phase Swarm',
        runKind: 'swarm',
        source: 'acp',
        brainRoot: '/tmp/brain',
        createdAt: '2026-12-27T19:59:00Z',
        updatedAtMs: nowMs,
        isActive: true,
        matchesWorkspace: true,
        activeWorkerCount: 3,
        totalWorkerCount: 3,
        messageCount: 2
      },
      detail: {
        swarmId: 's-run',
        title: 'Running Phase Swarm',
        runKind: 'swarm',
        source: 'acp',
        brainRoot: '/tmp/brain',
        createdAt: '2026-12-27T19:59:00Z',
        updatedAtMs: nowMs,
        isActive: true,
        matchesWorkspace: true,
        orchestratorState: 'waiting',
        plan: null,
        members: [
          {
            name: 'coordinator',
            conversationId: 's-run',
            role: 'coordinator',
            phase: 'waiting',
            wakeMode: 'mentions',
            model: '',
            workspaceMode: 'inherit',
            workspacePath: null,
            waitSince: 0,
            lastReadSeq: 0,
            killed: false
          },
          {
            name: 'w-working',
            conversationId: 'c1',
            role: 'worker',
            phase: 'working',
            wakeMode: 'working',
            model: '',
            workspaceMode: 'inherit',
            workspacePath: null,
            waitSince: 0,
            lastReadSeq: 0,
            killed: false
          },
          {
            name: 'w-running',
            conversationId: 'c2',
            role: 'worker',
            phase: 'running',
            wakeMode: '',
            model: '',
            workspaceMode: 'inherit',
            workspacePath: null,
            waitSince: 0,
            lastReadSeq: 0,
            killed: false
          },
          {
            name: 'w-waiting',
            conversationId: 'c3',
            role: 'worker',
            phase: 'waiting',
            wakeMode: 'mentions',
            model: '',
            workspaceMode: 'inherit',
            workspacePath: null,
            waitSince: 0,
            lastReadSeq: 0,
            killed: false
          }
        ],
        messages: [],
        totalMessageCount: 2,
        messagesTruncated: false,
        narrator: null,
        screenshots: []
      }
    }

    const payload = worker.computeStatusBarPayload(record, worker.parsePluginSettings(undefined))
    assert.equal(payload.visible, true)
    assert.equal(payload.text, 'Swarm 2/3')
    assert.equal(payload.tone, 'accent')
    assert.match(payload.tooltip ?? '', /2 working, 1 waiting/)
  })

  test('v0.13.0: workspace.changed preserves manual selection on same workspace or transient null, resets on different workspace, and discards stale in-flight refresh', async () => {
    const tmpRoot = await createTempDir('agy-v13-ws-changed-')
    const brainRoot = path.join(tmpRoot, 'brain')
    const wsADir = path.join(tmpRoot, 'RepoA')
    const wsBDir = path.join(tmpRoot, 'RepoB')
    await mkdir(brainRoot, { recursive: true })
    await mkdir(wsADir, { recursive: true })
    await mkdir(wsBDir, { recursive: true })

    const nowMs = Date.UTC(2026, 11, 27, 20, 10, 0)
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-a-hist',
      title: 'RepoA History',
      mtimeMs: nowMs - 60_000,
      members: {
        coordinator: {
          conversation_id: 'swarm-a-hist',
          role: 'coordinator',
          phase: 'STOPPED',
          workspace: wsADir,
          killed: false
        },
        worker1: {
          conversation_id: 'conv-ah1',
          role: 'worker',
          phase: 'KILLED',
          workspace: wsADir,
          killed: true
        }
      }
    })
    await writeSwarmFixture({
      brainRoot,
      swarmId: 'swarm-b-live',
      title: 'RepoB Live',
      mtimeMs: nowMs - 5_000,
      members: {
        worker1: {
          conversation_id: 'conv-bl1',
          role: 'worker',
          phase: 'RUNNING',
          wake_mode: 'working',
          workspace: wsBDir,
          killed: false
        }
      }
    })

    worker.configureWorkerRuntimeForTest({
      brainRoots: [{ source: 'acp', path: brainRoot }],
      now: () => nowMs,
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async () => ({ exitCode: 0, stdout: '', stderr: '' })
    })

    let delayWorkspaceList = false
    let releaseWorkspaceList: (() => void) | null = null
    const host = mockHost({
      settings: {
        autoOpenOnSwarmStart: false,
        hideStatusBarWhenInactive: true,
        pollIntervalMs: 2000,
        notifyOnSwarmEvents: false,
        extraBrainPaths: ''
      },
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-a',
          branch: 'main',
          displayName: 'RepoA',
          terminals: []
        },
        'workspace.list': async () => {
          if (delayWorkspaceList) {
            delayWorkspaceList = false
            await new Promise<void>((resolve) => {
              releaseWorkspaceList = resolve
            })
          }
          return {
            workspaces: [
              {
                id: 'ws-a',
                kind: 'folder',
                name: 'RepoA',
                path: wsADir,
                branch: 'main',
                hostId: 'local'
              },
              {
                id: 'ws-b',
                kind: 'folder',
                name: 'RepoB',
                path: wsBDir,
                branch: 'dev',
                hostId: 'local'
              }
            ],
            truncated: false
          }
        },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    // Select a historical swarm manually in ws-a
    const selectedSnap = await w.request('swarm.select', { swarmId: 'swarm-a-hist' })
    assert.equal(selectedSnap.selectionMode, 'manual')
    assert.equal(selectedSnap.selectedSwarmId, 'swarm-a-hist')

    // 1. First workspace.changed for the SAME workspace (ws-a) must NOT clear manual selection
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-a',
        branch: 'main',
        displayName: 'RepoA',
        terminals: []
      }
    })
    const afterSameWs = await w.request('swarm.getState')
    assert.equal(afterSameWs.selectionMode, 'manual')
    assert.equal(afterSameWs.selectedSwarmId, 'swarm-a-hist')

    // 2. Transient null context (window switch / blur) must NOT clear manual selection
    await w.emit('workspace.changed', { context: null })
    const afterNullCtx = await w.request('swarm.getState')
    assert.equal(afterNullCtx.selectionMode, 'manual')
    assert.equal(afterNullCtx.selectedSwarmId, 'swarm-a-hist')

    // Returning to the same workspace (ws-a) keeps manual selection intact
    await w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-a',
        branch: 'main',
        displayName: 'RepoA',
        terminals: []
      }
    })
    const afterReturnSame = await w.request('swarm.getState')
    assert.equal(afterReturnSame.selectionMode, 'manual')
    assert.equal(afterReturnSame.selectedSwarmId, 'swarm-a-hist')

    // 3. Switching to a DIFFERENT workspace (ws-b) while a refresh is in flight resets to auto
    //    and never publishes a stale ws-a snapshot after the switch.
    delayWorkspaceList = true
    const postsBeforeSwitch = w.posts.length
    const staleRefreshPromise = w.request('swarm.refresh')
    const waitDeadline = Date.now() + 500
    while (!releaseWorkspaceList && Date.now() < waitDeadline) {
      await new Promise((r) => setTimeout(r, 5))
    }
    assert.ok(releaseWorkspaceList)

    const wsChangePromise = w.emit('workspace.changed', {
      context: {
        workspaceId: 'ws-b',
        branch: 'dev',
        displayName: 'RepoB',
        terminals: []
      }
    })
    releaseWorkspaceList()
    await staleRefreshPromise
    await wsChangePromise

    const newPosts = w.posts.slice(postsBeforeSwitch)
    assert.ok(newPosts.length >= 1)
    const lastPosted = newPosts[newPosts.length - 1]?.payload as SwarmPanelSnapshot
    assert.equal(lastPosted.workspace.workspaceId, 'ws-b')
    assert.equal(lastPosted.selectionMode, 'auto')
    assert.equal(lastPosted.activeSwarmId, 'swarm-b-live')
    // No post emitted after the workspace switch should belong to stale ws-a
    assert.ok(
      newPosts.every(
        (p) => (p.payload as SwarmPanelSnapshot).workspace.workspaceId === 'ws-b'
      )
    )

    // 4. Legacy agents.list (host API < 1.10 without workspaceId filter) with agentWorkspaceId=null
    //    must NOT falsely mark focusedSessionIds.
    const legacyOrca = {
      api: { major: 1, minor: 9 },
      host: {
        has: (method: string) => method === 'agents.list',
        call: async () => ({
          agents: [
            {
              terminalId: 't-legacy',
              title: 'AgY',
              agent: 'antigravity',
              state: 'working',
              stateStartedAt: nowMs,
              sessionId: 'unscoped-legacy-session'
            }
          ]
        })
      }
    } as unknown as Parameters<typeof collectSessionCorrelation>[0]

    const legacyCorr = await collectSessionCorrelation(legacyOrca, 'ws-a', [])
    assert.equal(legacyCorr.focusedSessionIds.has('unscoped-legacy-session'), false)
    assert.equal(legacyCorr.liveRunningSessionIds.has('unscoped-legacy-session'), true)

    assert.deepEqual(w.refusals, [])
    await w.deactivate()
  })
})
