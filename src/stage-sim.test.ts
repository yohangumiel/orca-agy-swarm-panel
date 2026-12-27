import { assert, describe, test } from 'orca/testing'
import type { BoardMessage, SwarmDetail, SwarmMember } from './protocol'
import { buildParallelReplayEvents } from './panel-format'
import {
  computeStageLayout,
  pickActorPalette,
  STAGE_BUBBLE_TTL_MS,
  STAGE_VISIT_DURATION_MS,
  StageSimulation,
  summarizeBubbleText
} from './stage-sim'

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

describe('stage-sim: StageSimulation physics, speech bubbles, idle & hit-testing', () => {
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

    const destToReviewer = Math.hypot(coder.targetX - reviewer.x, coder.targetY - reviewer.y)
    assert.ok(destToReviewer <= 40, `expected target near reviewer, got ${destToReviewer}`)

    sim.step(300)
    assert.ok(coder.walkCycle > 0, 'walkCycle should advance while moving')

    sim.step(4000)
    const arrivedDistToReviewer = Math.hypot(coder.x - reviewer.x, coder.y - reviewer.y)
    assert.ok(arrivedDistToReviewer <= 45, `expected coder near reviewer after walking, got ${arrivedDistToReviewer}`)

    assert.equal(coder.bubble, null, 'bubble should expire once TTL elapses')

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

    sim.step(STAGE_BUBBLE_TTL_MS)
    assert.equal(workerAAfter.bubble, null)
  })

  test('isIdle() stays false during movement/bubbles/working phase and returns true once settled', () => {
    const sim = new StageSimulation(640, 420)
    sim.syncSwarm(
      makeSwarm([
        makeMember('coordinator', { role: 'coordinator', phase: 'waiting' }),
        makeMember('worker-a', { phase: 'stopped', killed: true })
      ])
    )

    assert.equal(sim.isIdle(), true, 'waiting + stopped actors at desks with no bubble should be idle')

    sim.triggerMessage({
      seq: 1,
      agent: 'worker-a',
      text: 'Reporting completion @coordinator',
      time: '2026-12-27 04:32:00',
      kind: 'done',
      mentions: ['coordinator'],
      seqRefs: [],
      truncated: false
    })
    assert.equal(sim.isIdle(), false, 'active movement, bubble, and link must keep simulation awake')

    sim.step(STAGE_VISIT_DURATION_MS + STAGE_BUBBLE_TTL_MS + 6000)
    assert.equal(sim.isIdle(), true, 'simulation should become idle once actor returns home and timers expire')

    // Resetting positions while moving immediately restores idle state for non-working actors
    sim.triggerMessage({
      seq: 2,
      agent: 'worker-a',
      text: 'Another ping @coordinator',
      time: '2026-12-27 04:33:00',
      kind: 'message',
      mentions: ['coordinator'],
      seqRefs: [],
      truncated: false
    })
    assert.equal(sim.isIdle(), false)
    sim.resetPositionsToDesks()
    assert.equal(sim.isIdle(), true)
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

  test('parallel replay events move strictly between orchestrator and each worker (never worker->worker) and settle idle after TTL', () => {
    const members: SwarmMember[] = [
      makeMember('orchestrator', { role: 'coordinator', phase: 'stopped' }),
      makeMember('worker-a', { role: 'subagent', phase: 'stopped', taskBrief: 'Audit SQL' }),
      makeMember('worker-b', { role: 'subagent', phase: 'killed', killed: true, taskBrief: 'Check UI' })
    ]
    const events = buildParallelReplayEvents(members, null)
    assert.equal(events.length, 4)

    const sim = new StageSimulation(640, 420)
    sim.syncSwarm({
      ...makeSwarm(members, events, 'parallel-stage-1'),
      runKind: 'parallel',
      isActive: false
    })

    const orch = sim.getActor('orchestrator')
    assert.ok(orch, 'orchestrator actor should exist')
    assert.equal(orch.isCoordinator, true)
    assert.equal(orch.homeX, sim.getLayout().boardX)

    for (const ev of events) {
      sim.triggerMessage(ev)
      const sender = sim.getActor(ev.agent)!
      const link = sim.getActiveLink()
      assert.ok(link !== null)

      if (ev.kind === 'brief') {
        assert.equal(ev.agent, 'orchestrator')
        assert.notEqual(sender.visitingTarget, 'orchestrator')
        assert.equal(sender.visitingTarget, ev.mentions[0])
        assert.equal(link.from, 'orchestrator')
        assert.equal(link.to, ev.mentions[0])
      } else {
        assert.notEqual(ev.agent, 'orchestrator')
        assert.equal(sender.visitingTarget, 'orchestrator')
        assert.equal(link.from, ev.agent)
        assert.equal(link.to, 'orchestrator')
      }

      assert.equal(sim.isIdle(), false)
      sim.step(600)
    }

    // Advance beyond visit duration + bubble TTL + walk home so all actors settle idle (0% CPU)
    sim.step(STAGE_VISIT_DURATION_MS + STAGE_BUBBLE_TTL_MS + 8000)
    assert.equal(sim.isIdle(), true)
  })
})
