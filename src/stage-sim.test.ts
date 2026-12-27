import {
  afterEach,
  assert,
  beforeEach,
  describe,
  mockHost,
  mountWorker,
  test
} from 'orca/testing'
import type { BoardMessage, SwarmDetail, SwarmMember } from './protocol'
import {
  computeStageLayout,
  pickActorPalette,
  STAGE_BUBBLE_TTL_MS,
  STAGE_VISIT_DURATION_MS,
  StageSimulation,
  summarizeBubbleText
} from './stage-sim'
import * as worker from './worker'

function makeMember(
  name: string,
  overrides: Partial<SwarmMember> = {}
): SwarmMember {
  return {
    name,
    conversationId: `conv-${name}`,
    role: name === 'coordinator' ? 'coordinator' : 'worker',
    phase: 'working',
    wakeMode: 'working',
    model: 'gemini-4-neon-high',
    workspaceMode: 'share',
    workspacePath: '/tmp/ws',
    waitSince: 0,
    lastReadSeq: 0,
    killed: false,
    ...overrides
  }
}

function makeSwarm(
  members: SwarmMember[],
  messages: BoardMessage[] = [],
  swarmId = 'swarm-stage-1'
): SwarmDetail {
  return {
    swarmId,
    title: 'Stage Demo Swarm',
    source: 'acp',
    brainRoot: '/tmp/brain',
    createdAt: '2026-12-27T00:00:00Z',
    updatedAtMs: Date.UTC(2026, 11, 27, 1, 0, 0),
    isActive: true,
    matchesWorkspace: true,
    plan: null,
    members,
    messages,
    totalMessageCount: messages.length,
    messagesTruncated: false,
    narrator: null,
    screenshots: []
  }
}

describe('stage-sim: computeStageLayout', () => {
  test('produces collision-free, in-bounds layouts for 1, 6, and 16 members', () => {
    const cases: Array<{ count: number; minDist: number }> = [
      { count: 1, minDist: 0 },
      { count: 6, minDist: 44 },
      { count: 16, minDist: 40 }
    ]

    for (const { count, minDist } of cases) {
      const members = [makeMember('coordinator', { role: 'coordinator' })]
      for (let i = 1; i < count; i += 1) {
        members.push(makeMember(`worker-${i}`))
      }

      const layout = computeStageLayout(members, 640, 420)
      assert.equal(layout.slots.length, count)

      const coordSlot = layout.slots.find((s) => s.name === 'coordinator')
      assert.ok(coordSlot, `coordinator slot must exist for count=${count}`)
      assert.equal(coordSlot.isCoordinator, true)
      assert.equal(coordSlot.homeX, layout.boardX)
      assert.ok(
        coordSlot.homeY > layout.boardY + layout.boardH / 2,
        'coordinator should sit beneath the central board'
      )

      for (const slot of layout.slots) {
        assert.ok(slot.homeX >= 24 && slot.homeX <= layout.width - 24, `X out of bounds: ${slot.homeX}`)
        assert.ok(slot.homeY >= 40 && slot.homeY <= layout.height - 20, `Y out of bounds: ${slot.homeY}`)
      }

      for (let i = 0; i < layout.slots.length; i += 1) {
        for (let j = i + 1; j < layout.slots.length; j += 1) {
          const a = layout.slots[i]
          const b = layout.slots[j]
          const dist = Math.hypot(a.homeX - b.homeX, a.homeY - b.homeY)
          assert.ok(
            dist >= minDist,
            `slots ${a.name} and ${b.name} collided for count=${count}: dist=${dist.toFixed(1)} < ${minDist}`
          )
        }
      }
    }
  })
})

describe('stage-sim: summarizeBubbleText & palettes', () => {
  test('strips markdown noise and condenses long text within maxChars', () => {
    const raw =
      '## Plan\n- **Done** implementing `stage.ts` with [docs](https://example.com)\n```ts\nconst x = 1\n```\nNext step is verification.'
    const summary = summarizeBubbleText(raw, 58)
    assert.ok(summary.length <= 58, `expected <= 58 chars, got ${summary.length}`)
    assert.ok(!summary.includes('\n'), 'must not contain newlines')
    assert.ok(!summary.includes('**'), 'must strip bold markers')
    assert.ok(!summary.includes('```'), 'must collapse fenced code')
    assert.ok(summary.includes('Done implementing stage.ts'))

    assert.equal(summarizeBubbleText('Short clean update', 58), 'Short clean update')
  })

  test('assigns distinct palettes by role and model family', () => {
    const coord = pickActorPalette({ role: 'coordinator', model: 'gemini-flash', name: 'coordinator' })
    const gem = pickActorPalette({ role: 'worker', model: 'gemini-4-neon-high', name: 'dev-a' })
    const claude = pickActorPalette({ role: 'worker', model: 'claude-opus-5-5-high', name: 'rev-a' })
    const other = pickActorPalette({ role: 'worker', model: 'gpt-5-codex', name: 'ops-a' })

    assert.equal(coord.label, 'coordinator')
    assert.equal(gem.label, 'gemini')
    assert.equal(claude.label, 'claude')
    assert.equal(other.label, 'other')
    assert.notEqual(coord.body, gem.body)
    assert.notEqual(gem.body, claude.body)
    assert.notEqual(claude.body, other.body)
  })
})

describe('stage-sim: StageSimulation physics, speech bubbles & hit-testing', () => {
  test('walks sender to @mention target, displays bubble, stays ~2.4s, then returns to desk', () => {
    const sim = new StageSimulation(640, 420)
    const swarm = makeSwarm([
      makeMember('coordinator', { role: 'coordinator', phase: 'waiting', model: 'gemini-flash' }),
      makeMember('coder', { phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember('reviewer', { phase: 'waiting', model: 'claude-opus-5-5-high' })
    ])
    sim.syncSwarm(swarm)

    const coder = sim.getActor('coder')!
    const reviewer = sim.getActor('reviewer')!
    const startHomeX = coder.homeX
    const startHomeY = coder.homeY

    const msg: BoardMessage = {
      seq: 7,
      agent: 'coder',
      text: '@reviewer Finished **stage-sim.ts** implementation, please review!',
      time: '2026-12-27 04:30:00',
      kind: 'done',
      mentions: ['reviewer'],
      seqRefs: [],
      truncated: false
    }
    sim.triggerMessage(msg)

    assert.ok(coder.bubble !== null, 'bubble should open immediately')
    assert.equal(coder.bubble?.seq, 7)
    assert.equal(coder.bubble?.kind, 'done')
    assert.ok((coder.bubble?.text.length ?? 0) <= 58)
    assert.equal(coder.visitingTarget, 'reviewer')
    assert.equal(coder.emote, 'check')

    // Target destination should be close to reviewer (~32px standoff)
    const destToReviewer = Math.hypot(coder.targetX - reviewer.x, coder.targetY - reviewer.y)
    assert.ok(destToReviewer <= 40, `expected target near reviewer, got ${destToReviewer}`)

    // Mid-walk check: walkCycle advances and position moves toward reviewer
    sim.step(300)
    assert.ok(coder.walkCycle > 0, 'walkCycle should advance while moving')

    // Advance enough time to reach reviewer (up to 4s)
    sim.step(4000)
    const arrivedDistToReviewer = Math.hypot(coder.x - reviewer.x, coder.y - reviewer.y)
    assert.ok(arrivedDistToReviewer <= 45, `expected coder near reviewer after walking, got ${arrivedDistToReviewer}`)

    // Bubble expires after STAGE_BUBBLE_TTL_MS total elapsed
    assert.equal(coder.bubble, null, 'bubble should expire once TTL elapses')

    // Wait out visit duration + walk back to desk
    sim.step(STAGE_VISIT_DURATION_MS + 5000)
    assert.equal(coder.visitingTarget, null)
    assert.ok(
      Math.hypot(coder.x - startHomeX, coder.y - startHomeY) <= 2,
      'coder should return to its home desk after visiting'
    )
    assert.equal(coder.isMoving, false)
  })

  test('walks to central board for @all / unmentioned messages and preserves positions on syncSwarm', () => {
    const sim = new StageSimulation(640, 420)
    const members = [
      makeMember('coordinator', { role: 'coordinator', phase: 'waiting' }),
      makeMember('worker-a', { phase: 'working' })
    ]
    sim.syncSwarm(makeSwarm(members))

    sim.triggerMessage({
      seq: 3,
      agent: 'worker-a',
      text: '@all Blocked on flaky test!',
      time: '2026-12-27 04:31:00',
      kind: 'escalate',
      mentions: ['all'],
      seqRefs: [],
      truncated: false
    })

    const workerA = sim.getActor('worker-a')!
    const layout = sim.getLayout()
    assert.equal(workerA.visitingTarget, 'board')
    assert.equal(workerA.emote, 'alert')
    assert.ok(
      Math.hypot(workerA.targetX - layout.boardX, workerA.targetY - (layout.boardY + layout.boardH / 2 + 24)) <= 25
    )

    // Move halfway, then syncSwarm with a new member -> worker-a keeps its live position
    sim.step(400)
    const midX = workerA.x
    const midY = workerA.y

    sim.syncSwarm(
      makeSwarm([
        ...members,
        makeMember('worker-b', { phase: 'waiting', model: 'claude-sonnet-5-5' })
      ])
    )

    const workerAAfter = sim.getActor('worker-a')!
    const workerB = sim.getActor('worker-b')!
    assert.equal(workerAAfter.x, midX)
    assert.equal(workerAAfter.y, midY)
    assert.ok(workerB, 'new member should be added at its desk')
    assert.equal(workerB.x, workerB.homeX)
    assert.equal(workerB.y, workerB.homeY)
    assert.equal(workerB.emote, 'zzz')

    // Bubble expires strictly after STAGE_BUBBLE_TTL_MS
    sim.step(STAGE_BUBBLE_TTL_MS)
    assert.equal(workerAAfter.bubble, null)
  })

  test('hitTestActor finds closest actor inside radius and returns null outside', () => {
    const sim = new StageSimulation(640, 420)
    sim.syncSwarm(
      makeSwarm([
        makeMember('coordinator', { role: 'coordinator' }),
        makeMember('alpha'),
        makeMember('beta')
      ])
    )

    const alpha = sim.getActor('alpha')!
    const hit = sim.hitTestActor(alpha.x + 5, alpha.y - 4)
    assert.equal(hit?.name, 'alpha')

    const miss = sim.hitTestActor(5, 5, 10)
    assert.equal(miss, null)
  })
})

describe('worker: swarm.openStage request and agySwarm.openStage command', () => {
  beforeEach(() => {
    worker.resetWorkerRuntimeForTest()
  })

  afterEach(() => {
    worker.deactivate()
    worker.resetWorkerRuntimeForTest()
  })

  test('opens the optional stage panel via CLI for both panel request and command', async () => {
    const cliCalls: { cmd: string; args: readonly string[] }[] = []
    worker.configureWorkerRuntimeForTest({
      brainRoots: [],
      modulePath: '/Users/dev/.config/orca/plugins/local.agy-swarm-panel/src/worker.ts',
      disablePolling: true,
      disableWatchers: true,
      cliRunner: async (cmd, args) => {
        cliCalls.push({ cmd, args })
        return { exitCode: 0, stdout: '', stderr: '' }
      }
    })

    const host = mockHost({
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-1',
          branch: 'main',
          displayName: 'Repo',
          terminals: []
        },
        'workspace.list': { workspaces: [], truncated: false },
        'agents.list': { agents: [] },
        'agent.listSessions': { sessions: [], truncated: false },
        'statusBar.update': { ok: true }
      }
    })

    const w = await mountWorker(worker, { host })

    const reqRes = await w.request('swarm.openStage')
    assert.deepEqual(reqRes, { opened: true, pluginKey: 'local.agy-swarm-panel' })

    const cmdRes = await w.command('agySwarm.openStage')
    assert.deepEqual(cmdRes, { opened: true, pluginKey: 'local.agy-swarm-panel' })

    assert.equal(cliCalls.length, 2)
    assert.deepEqual(cliCalls[0]?.args, [
      'plugin',
      'open',
      'local.agy-swarm-panel',
      '--panel',
      'stage'
    ])
    assert.deepEqual(cliCalls[1]?.args, [
      'plugin',
      'open',
      'local.agy-swarm-panel',
      '--panel',
      'stage'
    ])
  })
})
