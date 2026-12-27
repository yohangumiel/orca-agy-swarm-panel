import { assert, describe, test } from 'orca/testing'
import type { BoardMessage, SoloActivityInfo, SwarmMember, SwarmPlan } from './protocol'
import {
  renderParallelDiagramCompactHtml,
  renderParallelDiagramSvg,
  renderSoloDiagramCompactHtml,
  renderSoloDiagramSvg,
  renderSwarmCycleDiagramCompactHtml,
  renderSwarmCycleDiagramSvg
} from './flow-diagrams'

function makeMember(overrides: Partial<SwarmMember> = {}): SwarmMember {
  return {
    name: 'worker-1',
    conversationId: 'conv-1',
    role: 'worker',
    phase: 'working',
    wakeMode: 'wait',
    model: 'gemini-4-neon-high',
    workspaceMode: 'inherit',
    workspacePath: '/tmp/ws',
    waitSince: 0,
    lastReadSeq: 1,
    killed: false,
    ...overrides
  }
}

function makeMessage(overrides: Partial<BoardMessage> = {}): BoardMessage {
  return {
    seq: 1,
    agent: 'coordinator',
    text: 'Hello swarm',
    time: '2026-12-27T15:00:00Z',
    kind: 'message',
    mentions: [],
    seqRefs: [],
    truncated: false,
    ...overrides
  }
}

function makePlan(overrides: Partial<SwarmPlan> = {}): SwarmPlan {
  return {
    goalTitle: 'Test goal',
    goalLine: 'Deliver clean architecture diagrams',
    tasks: {},
    threads: [],
    ...overrides
  }
}

describe('renderSoloDiagramSvg', () => {
  test('renders clean You ⇄ Single agent diagram with unique marker prefix', () => {
    const svg = renderSoloDiagramSvg({ workspaceName: 'orca-agy-swarm-panel', idPrefix: 'empty-solo' })
    assert.ok(svg.includes('<svg'))
    assert.ok(svg.includes('You'))
    assert.ok(svg.includes('Direct chat'))
    assert.ok(svg.includes('Single agent'))
    assert.ok(svg.includes('prompt'))
    assert.ok(svg.includes('reply'))
    assert.ok(svg.includes('id="empty-solo-arr-gray"'))
    assert.ok(svg.includes('url(#empty-solo-arr-gray)'))
    assert.ok(svg.includes('orca-agy-swarm-panel'))
  })

  test('escapes XSS payloads in workspaceName and sanitizes idPrefix', () => {
    const svg = renderSoloDiagramSvg({
      workspaceName: `<script>alert("xss")</script>'&"`,
      idPrefix: 'bad" id="evil'
    })
    assert.equal(svg.includes('<script>'), false)
    assert.equal(svg.includes('id="evil"'), false)
    assert.ok(svg.includes('&lt;script&gt;'))
    assert.ok(svg.includes('id="badidevil-arr-gray"'))
  })

  test('renders active soloActivity skills, currentActivity, model, and escapes XSS', () => {
    const soloActivity: SoloActivityInfo = {
      conversationId: 'conv-solo-1',
      title: 'Refinar painel Solo',
      model: 'gemini-4-neon-high',
      isWorking: true,
      activeSkills: ['orca-cli', 'incor-paper-orchestra'],
      currentActivity: 'Editando src/panel.ts',
      updatedAtMs: 1_700_000_000_000
    }
    const svg = renderSoloDiagramSvg({
      workspaceName: 'orca-agy-swarm-panel',
      idPrefix: 'solo-live',
      soloActivity
    })
    assert.ok(svg.includes('Working now'))
    assert.ok(svg.includes('Gemini 4 Neon'))
    assert.ok(svg.includes('⚡ orca-cli'))
    assert.ok(svg.includes('⚡ incor-paper-orchestra'))
    assert.ok(svg.includes('▸ Editando src/panel.ts'))
    assert.ok(svg.includes('class="anim-pulse"'))

    const idleSvg = renderSoloDiagramSvg({
      workspaceName: 'orca-agy-swarm-panel',
      idPrefix: 'solo-idle',
      soloActivity: { ...soloActivity, isWorking: false, activeSkills: [], currentActivity: 'Editando arquivo antigo' }
    })
    assert.ok(idleSvg.includes('Direct chat'))
    assert.equal(idleSvg.includes('Working now'), false)
    assert.equal(idleSvg.includes('Editando arquivo antigo'), false)

    const xssSvg = renderSoloDiagramSvg({
      idPrefix: 'solo-xss',
      soloActivity: {
        ...soloActivity,
        activeSkills: ['<script>alert(1)</script>'],
        currentActivity: '<img src=x onerror=alert(2)>'
      }
    })
    assert.equal(xssSvg.includes('<script>'), false)
    assert.equal(xssSvg.includes('<img'), false)
    assert.ok(xssSvg.includes('&lt;script&gt;'))
    assert.ok(xssSvg.includes('&lt;img src=x onerror=alert(2)&gt;'))
  })
})

describe('renderParallelDiagramSvg', () => {
  test('focuses on active agents when live by default and reveals ↓ brief / ↑ delivery when showCompletedInWave is true', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({
        name: 'coder-a1b2',
        role: 'coder',
        phase: 'working',
        model: 'gemini-4-neon-high',
        taskBrief: 'Implementar cache SQLite em src/subagents.ts'
      }),
      makeMember({
        name: 'coder-c3d4',
        role: 'coder',
        phase: 'waiting',
        model: 'claude-opus-5-5-high',
        taskBrief: 'Criar testes unitários de parser'
      }),
      makeMember({
        name: 'research-e5f6',
        role: 'research',
        phase: 'stopped',
        killed: true,
        model: 'gemini-4-carbon-high',
        taskBrief: 'Mapear endpoints e APIs'
      })
    ]

    // Default live mode: shows ONLY active (working/waiting) agents, counts done in wave
    const liveActiveOnly = renderParallelDiagramSvg(members, null, { isLive: true, idPrefix: 'ov-par' })
    assert.equal(liveActiveOnly.totalAgents, 3)
    assert.equal(liveActiveOnly.activeCount, 2)
    assert.equal(liveActiveOnly.doneInWaveCount, 1)
    assert.equal(liveActiveOnly.olderHistoryCount, 0)
    assert.equal(liveActiveOnly.shownAgents, 2)
    assert.ok(liveActiveOnly.svgHtml.includes('Orchestrator'))
    assert.ok(liveActiveOnly.svgHtml.includes('1 running · 1 waiting · 1 done this turn'))
    assert.ok(liveActiveOnly.svgHtml.includes('↓ brief'))
    assert.equal(liveActiveOnly.svgHtml.includes('data-jump-member="research-e5f6"'), false)
    assert.ok(liveActiveOnly.svgHtml.includes('data-jump-member="coder-a1b2"'))
    assert.ok(liveActiveOnly.svgHtml.includes('data-jump-member="coder-c3d4"'))
    assert.ok(liveActiveOnly.svgHtml.includes('class="anim-flow"'))
    assert.ok(liveActiveOnly.svgHtml.includes('class="anim-pulse"'))

    // Expanded live wave (showCompletedInWave: true): shows active + done in wave
    const liveExpanded = renderParallelDiagramSvg(members, null, {
      isLive: true,
      showCompletedInWave: true,
      idPrefix: 'ov-par'
    })
    assert.equal(liveExpanded.shownAgents, 3)
    assert.ok(liveExpanded.svgHtml.includes('↓ brief'))
    assert.ok(liveExpanded.svgHtml.includes('↑ delivery'))
    assert.ok(liveExpanded.svgHtml.includes('✓ Done'))
    assert.ok(liveExpanded.svgHtml.includes('isolated'))
    assert.ok(liveExpanded.svgHtml.includes('data-jump-member="research-e5f6"'))
    assert.ok(liveExpanded.svgHtml.includes('id="ov-par-arr-blue"'))
    assert.ok(liveExpanded.svgHtml.includes('id="ov-par-arr-green"'))
    assert.ok(liveExpanded.legendHtml.includes('Zero peer chat'))

    // Exactly 3 arrow paths (1 per subagent, all connecting Orchestrator <-> Agent, zero peer edges)
    const arrowMatches = liveExpanded.svgHtml.match(/marker-end="url\(#ov-par-arr-/g) ?? []
    assert.equal(arrowMatches.length, 3)

    // When not live (history mode), 0% animation CPU and shows all agents normally
    const idleRes = renderParallelDiagramSvg(members, null, { isLive: false, idPrefix: 'ov-par' })
    assert.equal(idleRes.shownAgents, 3)
    assert.equal(idleRes.svgHtml.includes('anim-flow'), false)
    assert.equal(idleRes.svgHtml.includes('anim-pulse'), false)
  })

  test('live wave with 1 running + 5 done in turn + 3 older turns shows only 1 active card by default and 6 when expanded', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({ name: 'active-now', role: 'coder', phase: 'working', inCurrentTurn: true, updatedAtMs: 5000 }),
      ...Array.from({ length: 5 }, (_, i) =>
        makeMember({
          name: `wave-done-${i + 1}`,
          role: 'coder',
          phase: 'stopped',
          killed: true,
          inCurrentTurn: true,
          updatedAtMs: 4000 - i * 10
        })
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeMember({
          name: `old-turn-${i + 1}`,
          role: 'research',
          phase: 'stopped',
          killed: true,
          inCurrentTurn: false,
          updatedAtMs: 1000 - i * 10
        })
      )
    ]

    const collapsed = renderParallelDiagramSvg(members, null, {
      isLive: true,
      showCompletedInWave: false,
      idPrefix: 'wave-c'
    })
    assert.equal(collapsed.totalAgents, 9)
    assert.equal(collapsed.activeCount, 1)
    assert.equal(collapsed.doneInWaveCount, 5)
    assert.equal(collapsed.olderHistoryCount, 3)
    assert.equal(collapsed.shownAgents, 1)
    assert.ok(collapsed.svgHtml.includes('data-jump-member="active-now"'))
    assert.ok(collapsed.svgHtml.includes('1 running · 5 done this turn'))
    assert.equal(collapsed.svgHtml.includes('wave-done-1'), false)
    assert.equal(collapsed.svgHtml.includes('old-turn-1'), false)

    const expanded = renderParallelDiagramSvg(members, null, {
      isLive: true,
      showCompletedInWave: true,
      idPrefix: 'wave-e',
      maxCards: 6
    })
    assert.equal(expanded.shownAgents, 6)
    assert.equal(expanded.olderHistoryCount, 3)
    assert.ok(expanded.svgHtml.includes('data-jump-member="active-now"'))
    assert.ok(expanded.svgHtml.includes('data-jump-member="wave-done-5"'))
    assert.equal(expanded.svgHtml.includes('old-turn-1'), false)
    // Multi-row layout (>3 cards) omits vertical "isolated" text between cards
    assert.equal(expanded.svgHtml.includes('>isolated<'), false)
  })

  test('live wave with 0 active and orchestratorState running renders synthesizing status block', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working' }),
      ...Array.from({ length: 6 }, (_, i) =>
        makeMember({
          name: `done-wave-${i + 1}`,
          phase: 'stopped',
          killed: true,
          inCurrentTurn: true
        })
      )
    ]

    const synth = renderParallelDiagramSvg(members, null, {
      isLive: true,
      showCompletedInWave: false,
      orchestratorState: 'running',
      idPrefix: 'synth'
    })
    assert.equal(synth.activeCount, 0)
    assert.equal(synth.doneInWaveCount, 6)
    assert.equal(synth.shownAgents, 0)
    assert.ok(synth.svgHtml.includes('Finishing turn · 6/6 delivered'))
    assert.ok(synth.svgHtml.includes('✓ 6 deliveries received · Orchestrator composing reply'))
    assert.ok(synth.svgHtml.includes('class="anim-pulse"'))
    assert.equal(synth.svgHtml.includes('data-jump-member="done-wave-1"'), false)

    // Expanding shows the 6 delivered cards
    const synthExpanded = renderParallelDiagramSvg(members, null, {
      isLive: true,
      showCompletedInWave: true,
      orchestratorState: 'running',
      idPrefix: 'synth-e'
    })
    assert.equal(synthExpanded.shownAgents, 6)
    assert.ok(synthExpanded.svgHtml.includes('data-jump-member="done-wave-1"'))
  })

  test('scales cleanly across 0, 1, 3, 6, and 8 agents in history mode with priority sorting and +N pill', () => {
    // 0 agents
    const emptyRes = renderParallelDiagramSvg([], null, { idPrefix: 'p0' })
    assert.equal(emptyRes.totalAgents, 0)
    assert.equal(emptyRes.shownAgents, 0)
    assert.ok(emptyRes.svgHtml.includes('No parallel subagents recorded yet'))

    // 1 agent
    const oneRes = renderParallelDiagramSvg([makeMember({ name: 'solo-sub', phase: 'working' })], null, {
      idPrefix: 'p1'
    })
    assert.equal(oneRes.totalAgents, 1)
    assert.equal(oneRes.shownAgents, 1)
    assert.equal(oneRes.svgHtml.includes('>isolated<'), false)

    // 6 agents (2 rows of 3) — no vertical "isolated" text crossing 2nd-row tubes
    const sixMembers = Array.from({ length: 6 }, (_, i) =>
      makeMember({ name: `agent-${i + 1}`, phase: i < 2 ? 'working' : 'stopped', killed: i >= 2 })
    )
    const sixRes = renderParallelDiagramSvg(sixMembers, null, { idPrefix: 'p6', maxCards: 6 })
    assert.equal(sixRes.totalAgents, 6)
    assert.equal(sixRes.shownAgents, 6)
    assert.equal(sixRes.svgHtml.includes('hidden'), false)
    assert.equal(sixRes.svgHtml.includes('>isolated<'), false)
    const sixArrows = sixRes.svgHtml.match(/marker-end="url\(#p6-arr-/g) ?? []
    assert.equal(sixArrows.length, 6)

    // 8 agents capped at maxCards=6 prioritizes working -> waiting -> done and renders +2 pill
    const eightMembers: SwarmMember[] = [
      makeMember({ name: 'done-1', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-2', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-3', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-4', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-5', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-6', phase: 'stopped', killed: true }),
      makeMember({ name: 'waiting-vip', phase: 'waiting', killed: false }),
      makeMember({ name: 'working-vip', phase: 'working', killed: false })
    ]
    const eightRes = renderParallelDiagramSvg(eightMembers, null, { idPrefix: 'p8', maxCards: 6 })
    assert.equal(eightRes.totalAgents, 8)
    assert.equal(eightRes.shownAgents, 6)
    assert.ok(eightRes.svgHtml.includes('data-jump-member="working-vip"'))
    assert.ok(eightRes.svgHtml.includes('data-jump-member="waiting-vip"'))
    assert.ok(eightRes.svgHtml.includes('+2 hidden agents'))
  })

  test('escapes XSS payloads and ignores prototype keys in plan.tasks', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'toString',
        role: 'worker',
        phase: 'working',
        model: '<svg onload=alert(1)>',
        taskBrief: ''
      }),
      makeMember({
        name: 'evil<img src=x onerror=alert(1)>',
        role: 'coder',
        phase: 'stopped',
        killed: true,
        taskBrief: '<script>alert("brief")</script>'
      })
    ]
    const plan = makePlan({ tasks: { regular: 'ok' } })
    const res = renderParallelDiagramSvg(members, plan, { idPrefix: 'xss-par' })
    assert.equal(res.svgHtml.includes('<script>'), false)
    assert.equal(res.svgHtml.includes('<img'), false)
    assert.equal(res.svgHtml.includes('onload=alert'), false)
    assert.equal(res.svgHtml.includes('function toString'), false)
    assert.ok(res.svgHtml.includes('&lt;script&gt;'))
  })

  test('renders activeSkills and currentActivity on Orchestrator and active parallel agents with XSS escaping', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'orchestrator',
        role: 'orchestrator',
        phase: 'working',
        activeSkills: ['orca-cli'],
        currentActivity: 'Coordenando revisões paralelas'
      }),
      makeMember({
        name: 'coder-1',
        role: 'coder',
        phase: 'working',
        taskBrief: 'Implementar badges de skill',
        activeSkills: ['incor-paper-orchestra'],
        currentActivity: 'Editando src/flow-diagrams.ts'
      }),
      makeMember({
        name: 'reviewer-xss',
        role: 'reviewer',
        phase: 'waiting',
        activeSkills: ['<script>evil()</script>'],
        currentActivity: '<img src=x onerror=alert(1)>'
      })
    ]

    const res = renderParallelDiagramSvg(members, null, { isLive: true, idPrefix: 'par-skills' })
    assert.ok(res.svgHtml.includes('⚡ orca-cli'))
    assert.ok(res.svgHtml.includes('▸ Coordenando revisões paralelas'))
    assert.ok(res.svgHtml.includes('⚡ incor-paper-or'))
    assert.ok(res.svgHtml.includes('▸ Editando src/flow-diag'))
    assert.equal(res.svgHtml.includes('<script>'), false)
    assert.equal(res.svgHtml.includes('<img'), false)
    assert.ok(res.svgHtml.includes('&lt;script&gt;'))
    assert.ok(res.svgHtml.includes('&lt;img'))
  })

  test('keeps deterministic card order when updatedAtMs or lastReadSeq changes between active or done agents', () => {
    const extractCardRect = (svg: string, memberName: string): { x: string; y: string } | null => {
      const escaped = memberName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(
        `data-jump-member="${escaped}"[^>]*><title>[^<]*</title><rect x="([^"]+)" y="([^"]+)"`
      )
      const match = re.exec(svg)
      return match ? { x: match[1], y: match[2] } : null
    }

    const poll1: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working' }),
      makeMember({ name: 'coder-beta', role: 'coder', phase: 'working', updatedAtMs: 9000, lastReadSeq: 9 }),
      makeMember({ name: 'coder-alpha', role: 'coder', phase: 'working', updatedAtMs: 1000, lastReadSeq: 1 })
    ]
    const poll2: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working' }),
      makeMember({ name: 'coder-alpha', role: 'coder', phase: 'working', updatedAtMs: 9999, lastReadSeq: 15 }),
      makeMember({ name: 'coder-beta', role: 'coder', phase: 'working', updatedAtMs: 2000, lastReadSeq: 2 })
    ]

    const svg1 = renderParallelDiagramSvg(poll1, null, { isLive: true, idPrefix: 'ord-p1' }).svgHtml
    const svg2 = renderParallelDiagramSvg(poll2, null, { isLive: true, idPrefix: 'ord-p2' }).svgHtml

    assert.ok(
      svg1.indexOf('data-jump-member="coder-alpha"') < svg1.indexOf('data-jump-member="coder-beta"')
    )
    assert.ok(
      svg2.indexOf('data-jump-member="coder-alpha"') < svg2.indexOf('data-jump-member="coder-beta"')
    )
    assert.deepEqual(extractCardRect(svg1, 'coder-alpha'), extractCardRect(svg2, 'coder-alpha'))
    assert.deepEqual(extractCardRect(svg1, 'coder-beta'), extractCardRect(svg2, 'coder-beta'))

    const compact1 = renderParallelDiagramCompactHtml(poll1, null, { isLive: true })
    const compact2 = renderParallelDiagramCompactHtml(poll2, null, { isLive: true })
    assert.ok(
      compact1.indexOf('data-jump-member="coder-alpha"') <
        compact1.indexOf('data-jump-member="coder-beta"')
    )
    assert.ok(
      compact2.indexOf('data-jump-member="coder-alpha"') <
        compact2.indexOf('data-jump-member="coder-beta"')
    )

    // History mode (!isLive) also remains deterministic when updatedAtMs flips
    const hist1: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-beta', role: 'coder', phase: 'stopped', killed: true, updatedAtMs: 8000 }),
      makeMember({ name: 'done-alpha', role: 'coder', phase: 'stopped', killed: true, updatedAtMs: 1000 })
    ]
    const hist2: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'stopped', killed: true }),
      makeMember({ name: 'done-beta', role: 'coder', phase: 'stopped', killed: true, updatedAtMs: 1000 }),
      makeMember({ name: 'done-alpha', role: 'coder', phase: 'stopped', killed: true, updatedAtMs: 9000 })
    ]
    const hSvg1 = renderParallelDiagramSvg(hist1, null, { isLive: false, idPrefix: 'ord-h1' }).svgHtml
    const hSvg2 = renderParallelDiagramSvg(hist2, null, { isLive: false, idPrefix: 'ord-h2' }).svgHtml
    assert.ok(
      hSvg1.indexOf('data-jump-member="done-alpha"') < hSvg1.indexOf('data-jump-member="done-beta"')
    )
    assert.ok(
      hSvg2.indexOf('data-jump-member="done-alpha"') < hSvg2.indexOf('data-jump-member="done-beta"')
    )
  })
})

describe('renderSwarmCycleDiagramSvg', () => {
  test('merges bidirectional exchanges into 1 single arc per pair (⇄), avoids duplicate paths, and reports latestExchangeText', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({ name: 'auditor-code', role: 'worker', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({ name: 'revisor', role: 'worker', phase: 'waiting', model: 'claude-opus-5-5-high' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['auditor-code'], text: 'Implement feature' }),
      makeMessage({ seq: 2, agent: 'auditor-code', kind: 'message', mentions: ['revisor'], text: 'Please review round 1' }),
      makeMessage({ seq: 3, agent: 'revisor', kind: 'message', mentions: ['auditor-code'], text: 'Fix bug B1' }),
      makeMessage({ seq: 4, agent: 'auditor-code', kind: 'message', mentions: ['revisor'], text: 'Fixed bug B1, round 2' }),
      makeMessage({ seq: 5, agent: 'revisor', kind: 'message', mentions: ['auditor-code'], text: 'One more edge case' }),
      makeMessage({ seq: 6, agent: 'revisor', kind: 'done', mentions: ['coordinator'], text: 'Approved and done' })
    ]

    const res = renderSwarmCycleDiagramSvg(members, messages, null, { isLive: true, idPrefix: 'ov-swm' })
    assert.equal(res.activeWorkerCount, 2)
    assert.equal(res.retiredWorkerCount, 0)
    assert.ok(res.svgHtml.includes('BOARD · 6 POSTS'))
    assert.ok(res.svgHtml.includes('⇄ cycle debate'))
    assert.ok(res.svgHtml.includes('@coordinator'))
    assert.ok(res.svgHtml.includes('@auditor-code'))
    assert.ok(res.svgHtml.includes('@revisor'))
    assert.ok(res.svgHtml.includes('data-jump-member="auditor-code"'))
    assert.ok(res.svgHtml.includes('data-jump-member="revisor"'))
    // Bidirectional pair merged into 1 double-headed arc (marker-start + marker-end) with ⇄ label
    assert.ok(res.svgHtml.includes('marker-start="url(#ov-swm-s-pink)"'))
    assert.ok(res.svgHtml.includes('marker-end="url(#ov-swm-s-pink)"'))
    assert.ok(res.svgHtml.includes('#5 ⇄ (4×)'))
    // Green done arrow and amber brief arrow
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-green)'))
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-amber)'))
    assert.ok(res.svgHtml.includes('data-jump-seq="5"'))
    assert.ok(res.svgHtml.includes('data-jump-seq="6"'))
    assert.ok(res.svgHtml.includes('#6 [done]'))
    assert.ok(res.svgHtml.includes('#1 brief'))
    assert.equal(res.latestExchangeText, 'Latest: #6 @revisor → @coordinator')
    assert.ok(res.legendHtml.includes('Latest: #6 @revisor → @coordinator'))

    // Exactly 3 merged pair paths (coordinator-auditor, auditor-revisor, revisor-coordinator) — NOT 4!
    const qPaths = res.svgHtml.match(/<path d="M [^"]+ Q [^"]+"/g) ?? []
    assert.equal(qPaths.length, 3)
    assert.equal(new Set(qPaths).size, 3)

    // Idle mode disables animations
    const idleRes = renderSwarmCycleDiagramSvg(members, messages, null, { isLive: false, idPrefix: 'ov-swm' })
    assert.equal(idleRes.svgHtml.includes('anim-flow'), false)
    assert.equal(idleRes.svgHtml.includes('anim-pulse'), false)
  })

  test('live swarm hides killed/stopped workers by default and displays them with showRetired=true', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working' }),
      makeMember({ name: 'active-dev', role: 'worker', phase: 'working', lastReadSeq: 12 }),
      makeMember({ name: 'active-rev', role: 'worker', phase: 'waiting', lastReadSeq: 11 }),
      makeMember({ name: 'retired-1', role: 'worker', phase: 'killed', killed: true, lastReadSeq: 5 }),
      makeMember({ name: 'retired-2', role: 'worker', phase: 'stopped', killed: false, lastReadSeq: 4 }),
      makeMember({ name: 'retired-3', role: 'worker', phase: 'killed', killed: true, lastReadSeq: 3 })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 3, agent: 'retired-1', mentions: ['coordinator'], text: 'Old review' }),
      makeMessage({ seq: 11, agent: 'active-dev', mentions: ['active-rev'], text: 'Ready to check' }),
      makeMessage({ seq: 12, agent: 'active-rev', mentions: ['active-dev'], text: 'Looks good' })
    ]

    const liveDefault = renderSwarmCycleDiagramSvg(members, messages, null, {
      isLive: true,
      showRetired: false,
      idPrefix: 'swm-live'
    })
    assert.equal(liveDefault.activeWorkerCount, 2)
    assert.equal(liveDefault.retiredWorkerCount, 3)
    assert.ok(liveDefault.svgHtml.includes('data-jump-member="active-dev"'))
    assert.ok(liveDefault.svgHtml.includes('data-jump-member="active-rev"'))
    assert.equal(liveDefault.svgHtml.includes('data-jump-member="retired-1"'), false)
    assert.equal(liveDefault.svgHtml.includes('data-jump-member="retired-2"'), false)
    assert.equal(liveDefault.svgHtml.includes('data-jump-member="retired-3"'), false)

    const liveWithRetired = renderSwarmCycleDiagramSvg(members, messages, null, {
      isLive: true,
      showRetired: true,
      idPrefix: 'swm-ret'
    })
    assert.equal(liveWithRetired.activeWorkerCount, 2)
    assert.equal(liveWithRetired.retiredWorkerCount, 3)
    assert.ok(liveWithRetired.svgHtml.includes('data-jump-member="retired-1"'))
    assert.ok(liveWithRetired.svgHtml.includes('data-jump-member="retired-2"'))
    assert.ok(liveWithRetired.svgHtml.includes('data-jump-member="retired-3"'))
  })

  test('ignores @all and self-mentions, attributes unmentioned worker posts to coordinator, and excludes parallel subagents', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working' }),
      makeMember({ name: 'worker-a', role: 'worker', phase: 'working', memberOrigin: 'swarm' }),
      makeMember({ name: 'sub-par-1', role: 'coder', phase: 'working', memberOrigin: 'parallel' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'worker-a', mentions: ['all', 'worker-a'], text: 'Status update' })
    ]

    const res = renderSwarmCycleDiagramSvg(members, messages, null, { idPrefix: 'swm-filter' })
    assert.equal(res.svgHtml.includes('sub-par-1'), false)
    assert.ok(res.svgHtml.includes('data-jump-member="worker-a"'))
    assert.equal(res.latestExchangeText, 'Latest: #1 @worker-a → @coordinator')
  })

  test('scales across 0, 1, 2, 5, and 8 workers and escapes XSS', () => {
    // 0 workers
    const r0 = renderSwarmCycleDiagramSvg([], [], null, { idPrefix: 's0' })
    assert.ok(r0.svgHtml.includes('BOARD · 0 POSTS'))
    assert.ok(r0.svgHtml.includes('Waiting for workers to join the cycle'))

    // 1 worker
    const r1 = renderSwarmCycleDiagramSvg(
      [makeMember({ name: 'coordinator', role: 'coordinator' }), makeMember({ name: 'solo-w' })],
      [makeMessage({ seq: 1, agent: 'coordinator', mentions: ['solo-w'], kind: 'brief', text: 'Go' })],
      null,
      { idPrefix: 's1' }
    )
    assert.ok(r1.svgHtml.includes('@solo-w'))

    // 5 workers
    const m5 = [
      makeMember({ name: 'coordinator', role: 'coordinator' }),
      ...Array.from({ length: 5 }, (_, i) => makeMember({ name: `w-${i + 1}`, phase: 'working' }))
    ]
    const r5 = renderSwarmCycleDiagramSvg(m5, [], null, { idPrefix: 's5' })
    assert.ok(r5.svgHtml.includes('@w-5'))
    assert.equal(r5.svgHtml.includes('more worker'), false)

    // 8 workers capped at maxWorkers=6 -> +2 pill
    const m8 = [
      makeMember({ name: 'coordinator', role: 'coordinator' }),
      ...Array.from({ length: 8 }, (_, i) => makeMember({ name: `w-${i + 1}`, phase: i < 2 ? 'working' : 'stopped', killed: i >= 2 }))
    ]
    const r8 = renderSwarmCycleDiagramSvg(m8, [], null, { idPrefix: 's8', maxWorkers: 6 })
    assert.ok(r8.svgHtml.includes('+2 more workers'))

    // XSS safety
    const xssMembers = [
      makeMember({ name: 'coordinator', role: 'coordinator' }),
      makeMember({ name: '<script>evil</script>', role: 'worker', taskBrief: '<img src=x onerror=alert(1)>' })
    ]
    const xssMsgs = [
      makeMessage({
        seq: 9,
        agent: '<script>evil</script>',
        mentions: ['coordinator'],
        text: '<svg/onload=alert(1)>'
      })
    ]
    const rxss = renderSwarmCycleDiagramSvg(xssMembers, xssMsgs, null, { idPrefix: 's-xss' })
    assert.equal(rxss.svgHtml.includes('<script'), false)
    assert.equal(rxss.svgHtml.includes('<img'), false)
    assert.equal(rxss.svgHtml.includes('<svg/'), false)
    assert.equal(rxss.legendHtml.includes('<script'), false)
    assert.ok(rxss.svgHtml.includes('&lt;script&gt;'))
    assert.ok(rxss.svgHtml.includes('&lt;svg/onload=alert(1)&gt;'))
  })

  test('renders activeSkills and currentActivity on live Swarm coordinator and workers with XSS escaping', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'coordinator',
        role: 'coordinator',
        phase: 'working',
        activeSkills: ['orca-cli'],
        currentActivity: 'Sintetizando parecer'
      }),
      makeMember({
        name: 'coder-swarm',
        role: 'worker',
        phase: 'working',
        activeSkills: ['pubmed-database'],
        currentActivity: 'Validando src/panel.ts'
      }),
      makeMember({
        name: 'rev-xss',
        role: 'worker',
        phase: 'waiting',
        activeSkills: ['<script>x</script>'],
        currentActivity: '<img src=x onerror=alert(1)>'
      })
    ]

    const res = renderSwarmCycleDiagramSvg(members, [], null, { isLive: true, idPrefix: 'swm-sk' })
    assert.ok(res.svgHtml.includes('⚡ orca-cli'))
    assert.ok(res.svgHtml.includes('▸ Sintetizando parecer'))
    assert.ok(res.svgHtml.includes('⚡ pubmed-database'))
    assert.ok(res.svgHtml.includes('▸ Validando src/panel'))
    assert.equal(res.svgHtml.includes('<script>'), false)
    assert.equal(res.svgHtml.includes('<img'), false)
    assert.ok(res.svgHtml.includes('&lt;script&gt;'))
    assert.ok(res.svgHtml.includes('&lt;img'))
  })
})

describe('renderSoloDiagramCompactHtml', () => {
  test('renders crisp HTML cards and pure SVG vertical connector for narrow sidebars', () => {
    const html = renderSoloDiagramCompactHtml({ workspaceName: 'orca-agy-swarm-panel' })
    assert.ok(html.includes('compact-flow-root is-solo'))
    assert.ok(html.includes('You'))
    assert.ok(html.includes('Direct chat'))
    assert.ok(html.includes('↓ prompt'))
    assert.ok(html.includes('↑ reply'))
    assert.ok(html.includes('Single agent'))
    assert.ok(html.includes('compact-connector-svg'))
    assert.ok(html.includes('orca-agy-swarm-panel'))
  })

  test('escapes XSS payloads in workspaceName', () => {
    const html = renderSoloDiagramCompactHtml({
      workspaceName: `<script>alert("xss")</script><img src=x onerror=alert(1)>`
    })
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.ok(html.includes('&lt;script&gt;'))
  })

  test('renders soloActivity badges, currentActivity, model, and escapes XSS in compact HTML', () => {
    const soloActivity: SoloActivityInfo = {
      conversationId: 'conv-solo-compact',
      title: 'Ajuste de UI',
      model: 'gemini-4-neon-high',
      isWorking: true,
      activeSkills: ['orca-cli', 'incor-paper-orchestra'],
      currentActivity: 'Editando src/panel.ts',
      updatedAtMs: 1_700_000_000_000
    }
    const html = renderSoloDiagramCompactHtml({
      workspaceName: 'orca-agy-swarm-panel',
      soloActivity
    })
    assert.ok(html.includes('is-solo-agent is-working'))
    assert.ok(html.includes('Working now'))
    assert.ok(html.includes('Gemini 4 Neon · High'))
    assert.ok(html.includes('class="skill-badge"'))
    assert.ok(html.includes('⚡ orca-cli'))
    assert.ok(html.includes('⚡ incor-paper-orchestra'))
    assert.ok(html.includes('class="compact-node-activity"'))
    assert.ok(html.includes('▸ Editando src/panel.ts'))

    const xssHtml = renderSoloDiagramCompactHtml({
      soloActivity: {
        ...soloActivity,
        activeSkills: ['<script>alert("s")</script>'],
        currentActivity: '<img src=x onerror=alert("a")>'
      }
    })
    assert.equal(xssHtml.includes('<script>'), false)
    assert.equal(xssHtml.includes('<img'), false)
    assert.ok(xssHtml.includes('&lt;script&gt;'))
    assert.ok(xssHtml.includes('&lt;img src=x onerror=alert(&quot;a&quot;)&gt;'))
  })
})

describe('renderParallelDiagramCompactHtml', () => {
  test('shows only active agents + wave pill when live by default, and reveals done cards with showCompletedInWave=true', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({
        name: 'coder-1',
        role: 'coder',
        phase: 'working',
        model: 'gemini-4-neon-high',
        taskBrief: 'Implementar renderizadores compactos'
      }),
      makeMember({
        name: 'reviewer-2',
        role: 'reviewer',
        phase: 'waiting',
        model: 'claude-opus-5-5-high',
        taskBrief: 'Revisar diff de layout responsivo'
      }),
      makeMember({
        name: 'research-3',
        role: 'research',
        phase: 'stopped',
        killed: true,
        model: 'gemini-4-carbon-high',
        taskBrief: 'Mapear breakpoints do painel'
      }),
      makeMember({
        name: 'old-turn-4',
        role: 'research',
        phase: 'stopped',
        killed: true,
        inCurrentTurn: false,
        taskBrief: 'Rodada antiga'
      })
    ]

    const htmlDefault = renderParallelDiagramCompactHtml(members, null, { isLive: true })
    assert.ok(htmlDefault.includes('Orchestrator'))
    assert.ok(htmlDefault.includes('1 running · 1 waiting · 1 done this turn'))
    assert.ok(htmlDefault.includes('only report to Orchestrator · isolated'))
    assert.ok(htmlDefault.includes('↓ brief'))
    assert.ok(htmlDefault.includes('Running'))
    assert.ok(htmlDefault.includes('Waiting'))
    assert.ok(htmlDefault.includes('Gemini 4 Neon · High'))
    assert.ok(htmlDefault.includes('Claude Opus 5.5 · High'))
    assert.ok(htmlDefault.includes('data-jump-member="orchestrator"'))
    assert.ok(htmlDefault.includes('data-jump-member="coder-1"'))
    assert.ok(htmlDefault.includes('data-jump-member="reviewer-2"'))
    assert.equal(htmlDefault.includes('data-jump-member="research-3"'), false)
    assert.equal(htmlDefault.includes('data-jump-member="old-turn-4"'), false)
    assert.ok(htmlDefault.includes('data-toggle-wave-done="true"'))
    assert.ok(htmlDefault.includes('✓ 1 completed this turn (show)'))
    assert.ok(htmlDefault.includes('+ 1 from earlier turns'))
    assert.ok(htmlDefault.includes('Implementar renderizadores compactos'))
    assert.equal(htmlDefault.includes('data-toggle-overview-parallel'), false)

    const htmlExpanded = renderParallelDiagramCompactHtml(members, null, {
      isLive: true,
      showCompletedInWave: true
    })
    assert.ok(htmlExpanded.includes('data-jump-member="research-3"'))
    assert.equal(htmlExpanded.includes('data-jump-member="old-turn-4"'), false)
    assert.ok(htmlExpanded.includes('↑ delivery'))
    assert.ok(htmlExpanded.includes('Done'))
    assert.ok(htmlExpanded.includes('Hide completed this turn (1)'))
  })

  test('renders synthesizing summary block in compact mode when 0 active and orchestrator is running', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working' }),
      ...Array.from({ length: 5 }, (_, i) =>
        makeMember({
          name: `done-${i + 1}`,
          phase: 'stopped',
          killed: true,
          inCurrentTurn: true
        })
      )
    ]

    const html = renderParallelDiagramCompactHtml(members, null, {
      isLive: true,
      showCompletedInWave: false,
      orchestratorState: 'running'
    })
    assert.ok(html.includes('Finishing turn · 5/5 delivered'))
    assert.ok(html.includes('✓ 5 deliveries received · Orchestrator composing reply'))
    assert.ok(html.includes('✓ 5 completed this turn (show)'))
    assert.equal(html.includes('data-jump-member="done-1"'), false)
  })

  test('respects showAll=false (all active + max 5 completed) vs showAll=true with toggle button', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'orchestrator', phase: 'working' }),
      makeMember({ name: 'active-1', phase: 'working' }),
      makeMember({ name: 'wait-1', phase: 'waiting' }),
      ...Array.from({ length: 7 }, (_, i) =>
        makeMember({ name: `done-${i + 1}`, phase: 'stopped', killed: true })
      )
    ]

    const collapsed = renderParallelDiagramCompactHtml(members, null, { showAll: false })
    assert.ok(collapsed.includes('data-jump-member="active-1"'))
    assert.ok(collapsed.includes('data-jump-member="wait-1"'))
    assert.ok(collapsed.includes('data-jump-member="done-5"'))
    assert.equal(collapsed.includes('data-jump-member="done-6"'), false)
    assert.equal(collapsed.includes('data-jump-member="done-7"'), false)
    assert.ok(collapsed.includes('data-toggle-overview-parallel="true"'))
    assert.ok(collapsed.includes('Show all (9)'))

    const expanded = renderParallelDiagramCompactHtml(members, null, { showAll: true })
    assert.ok(expanded.includes('data-jump-member="done-6"'))
    assert.ok(expanded.includes('data-jump-member="done-7"'))
    assert.ok(expanded.includes('data-toggle-overview-parallel="true"'))
    assert.ok(expanded.includes('Show less'))

    const forcedAllNoToggle = renderParallelDiagramCompactHtml(members, null, {
      showAll: true,
      hideOverflowToggle: true
    })
    assert.ok(forcedAllNoToggle.includes('data-jump-member="done-7"'))
    assert.equal(forcedAllNoToggle.includes('data-toggle-overview-parallel'), false)
  })

  test('escapes XSS payloads and guards plan.tasks lookup with Object.hasOwn', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'toString',
        role: 'worker',
        phase: 'working',
        model: '<svg onload=alert(1)>',
        taskBrief: ''
      }),
      makeMember({
        name: 'bad<img src=x onerror=alert(1)>',
        role: '<script>x</script>',
        phase: 'stopped',
        killed: true,
        taskBrief: '<script>alert("xss")</script>'
      })
    ]
    const plan = makePlan({ tasks: { safeKey: 'Tarefa segura' } })
    const html = renderParallelDiagramCompactHtml(members, plan)
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.equal(html.includes('<svg onload='), false)
    assert.equal(html.includes('function toString'), false)
    assert.ok(html.includes('&lt;script&gt;'))
    assert.ok(html.includes('&lt;svg onload=alert(1)&gt;'))
  })

  test('renders activeSkills and currentActivity in compact Parallel HTML with XSS escaping', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'orchestrator',
        role: 'orchestrator',
        phase: 'working',
        activeSkills: ['orca-cli'],
        currentActivity: 'Aguardando subagentes'
      }),
      makeMember({
        name: 'coder-live',
        role: 'coder',
        phase: 'working',
        taskBrief: 'Atualizar estilos do painel',
        activeSkills: ['orca-cli', 'incor-paper-orchestra'],
        currentActivity: 'Editando src/panel.ts'
      }),
      makeMember({
        name: 'xss-sub',
        role: 'reviewer',
        phase: 'waiting',
        activeSkills: ['<script>bad()</script>'],
        currentActivity: '<img src=x onerror=alert(1)>'
      })
    ]

    const html = renderParallelDiagramCompactHtml(members, null, { isLive: true })
    assert.ok(html.includes('⚡ orca-cli'))
    assert.ok(html.includes('⚡ incor-paper-orchestra'))
    assert.ok(html.includes('▸ Aguardando subagentes'))
    assert.ok(html.includes('▸ Editando src/panel.ts'))
    assert.ok(html.includes('class="compact-node-activity"'))
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.ok(html.includes('&lt;script&gt;'))
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  })
})

describe('renderSwarmCycleDiagramCompactHtml', () => {
  test('renders coordinator, BOARD · N POSTS, up to 3 clickable data-jump-seq chips, cycle rail, and excludes parallel subagents', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working', model: 'gemini-4-neon-high' }),
      makeMember({
        name: 'auditor-testes',
        role: 'worker',
        phase: 'working',
        memberOrigin: 'swarm',
        model: 'gemini-4-neon-high',
        taskBrief: 'Validar cobertura de testes'
      }),
      makeMember({
        name: 'revisor',
        role: 'worker',
        phase: 'waiting',
        memberOrigin: 'swarm',
        model: 'claude-opus-5-5-high',
        taskBrief: 'Auditar edge cases XSS'
      }),
      makeMember({
        name: 'subagent-parallel-9',
        role: 'coder',
        phase: 'working',
        memberOrigin: 'parallel',
        taskBrief: 'Não deve aparecer no ciclo Swarm'
      })
    ]

    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['auditor-testes'], text: 'Começar auditoria' }),
      makeMessage({ seq: 2, agent: 'auditor-testes', kind: 'message', mentions: ['revisor'], text: 'Rodada 1 pronta' }),
      makeMessage({ seq: 3, agent: 'revisor', kind: 'message', mentions: ['auditor-testes'], text: 'Corrigir caso B1' }),
      makeMessage({ seq: 4, agent: 'auditor-testes', kind: 'done', mentions: ['coordinator'], text: 'Tudo verde' }),
      makeMessage({ seq: 5, agent: 'revisor', kind: 'done', mentions: ['coordinator'], text: 'Aprovado' })
    ]

    const html = renderSwarmCycleDiagramCompactHtml(members, messages, null, {
      isLive: true,
      totalMessageCount: 7
    })

    assert.ok(html.includes('@coordinator'))
    assert.ok(html.includes('BOARD · 7 POSTS'))
    assert.ok(html.includes('⇄ cycle debate'))
    assert.ok(html.includes('compact-cycle-rail'))
    assert.ok(html.includes('data-jump-member="auditor-testes"'))
    assert.ok(html.includes('data-jump-member="revisor"'))
    assert.equal(html.includes('subagent-parallel-9'), false)
    assert.ok(html.includes('data-jump-seq="5"'))
    assert.ok(html.includes('data-jump-seq="4"'))
    assert.ok(html.includes('data-jump-seq="3"'))
    assert.ok(html.includes('#5 @revisor → @coordinator'))
    assert.ok(html.includes('#4 @auditor-testes ⇄ @coordinator (2×)'))
    assert.ok(html.includes('#3 @revisor ⇄ @auditor-testes (2×)'))
    assert.ok(html.includes('Gemini 4 Neon · High'))
    assert.ok(html.includes('Claude Opus 5.5 · High'))
    assert.ok(html.includes('agents review each other on board'))

    // Never more than 3 exchange chips
    const chipMatches = html.match(/class="compact-exchange-chip(?:\s|")/g) ?? []
    assert.ok(chipMatches.length <= 3)
    assert.equal(chipMatches.length, 3)
  })

  test('hides killed workers in live compact swarm by default and toggles with showRetired', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working' }),
      makeMember({ name: 'live-worker', role: 'worker', phase: 'working' }),
      makeMember({ name: 'dead-rev-1', role: 'worker', phase: 'killed', killed: true }),
      makeMember({ name: 'dead-rev-2', role: 'worker', phase: 'stopped', killed: false })
    ]

    const compactDefault = renderSwarmCycleDiagramCompactHtml(members, [], null, {
      isLive: true,
      showRetired: false
    })
    assert.ok(compactDefault.includes('data-jump-member="live-worker"'))
    assert.equal(compactDefault.includes('data-jump-member="dead-rev-1"'), false)
    assert.equal(compactDefault.includes('data-jump-member="dead-rev-2"'), false)
    assert.ok(compactDefault.includes('data-toggle-swarm-retired="true"'))
    assert.ok(compactDefault.includes('Show retired (2)'))

    const compactShown = renderSwarmCycleDiagramCompactHtml(members, [], null, {
      isLive: true,
      showRetired: true
    })
    assert.ok(compactShown.includes('data-jump-member="dead-rev-1"'))
    assert.ok(compactShown.includes('data-jump-member="dead-rev-2"'))
    assert.ok(compactShown.includes('Hide retired'))
  })

  test('escapes XSS payloads and ignores prototype keys in plan.tasks', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator' }),
      makeMember({ name: 'toString', role: 'worker', taskBrief: '' }),
      makeMember({ name: '<script>evil</script>', role: 'worker', taskBrief: '<img src=x onerror=alert(1)>' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({
        seq: 5,
        agent: '<script>evil</script>',
        mentions: ['coordinator'],
        text: '<svg/onload=alert(1)>'
      })
    ]
    const plan = makePlan({ tasks: { regular: 'ok' } })
    const html = renderSwarmCycleDiagramCompactHtml(members, messages, plan)
    assert.equal(html.includes('<script'), false)
    assert.equal(html.includes('<img'), false)
    assert.equal(html.includes('<svg/'), false)
    assert.equal(html.includes('function toString'), false)
    assert.ok(html.includes('&lt;script&gt;'))
  })

  test('clamps maxWorkers > 6 without throwing and omits dead retired toggle when activeWorkerCount is 0', () => {
    const manyWorkers: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working' }),
      ...Array.from({ length: 8 }, (_, i) =>
        makeMember({ name: `w-${i + 1}`, role: 'worker', phase: 'stopped', killed: true })
      )
    ]

    // Must clamp maxWorkers to 6 safely without TypeError
    const svgRes = renderSwarmCycleDiagramSvg(manyWorkers, [], null, {
      isLive: true,
      maxWorkers: 12,
      idPrefix: 'clamp-test'
    })
    assert.equal(svgRes.activeWorkerCount, 0)
    assert.equal(svgRes.retiredWorkerCount, 8)
    assert.ok(svgRes.svgHtml.includes('+2 more workers'))

    // Compact live view with 0 active workers shows fallback retired workers and MUST NOT emit dead toggle
    const compactHtml = renderSwarmCycleDiagramCompactHtml(manyWorkers, [], null, {
      isLive: true,
      showRetired: false
    })
    assert.equal(compactHtml.includes('data-toggle-swarm-retired'), false)
  })

  test('renders activeSkills and currentActivity in compact Swarm HTML with XSS escaping', () => {
    const members: SwarmMember[] = [
      makeMember({
        name: 'coordinator',
        role: 'coordinator',
        phase: 'working',
        activeSkills: ['orca-cli'],
        currentActivity: 'Consolidando revisão'
      }),
      makeMember({
        name: 'worker-live',
        role: 'worker',
        phase: 'working',
        activeSkills: ['incor-paper-orchestra'],
        currentActivity: 'Rodando testes unitários'
      }),
      makeMember({
        name: 'worker-xss',
        role: 'worker',
        phase: 'waiting',
        activeSkills: ['<script>x</script>'],
        currentActivity: '<img src=x onerror=alert(1)>'
      })
    ]

    const html = renderSwarmCycleDiagramCompactHtml(members, [], null, { isLive: true })
    assert.ok(html.includes('⚡ orca-cli'))
    assert.ok(html.includes('⚡ incor-paper-orchestra'))
    assert.ok(html.includes('▸ Consolidando revisão'))
    assert.ok(html.includes('▸ Rodando testes unitários'))
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.ok(html.includes('&lt;script&gt;'))
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  })

  test('keeps deterministic worker positions in ring SVG and compact rail across lastReadSeq and new board messages', () => {
    const extractWorkerRect = (svg: string, memberName: string): { x: string; y: string } | null => {
      const escaped = memberName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(
        `data-jump-member="${escaped}"[^>]*><title>[^<]*</title><rect x="([^"]+)" y="([^"]+)"`
      )
      const match = re.exec(svg)
      return match ? { x: match[1], y: match[2] } : null
    }

    const membersRound1: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working', lastReadSeq: 5 }),
      makeMember({ name: 'worker-beta', role: 'worker', phase: 'working', lastReadSeq: 10 }),
      makeMember({ name: 'worker-alpha', role: 'worker', phase: 'working', lastReadSeq: 1 })
    ]
    const messagesRound1: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'worker-beta', mentions: ['worker-alpha'], text: 'Round 1 draft' }),
      makeMessage({ seq: 2, agent: 'worker-beta', mentions: ['coordinator'], text: 'Round 1 status' })
    ]

    const membersRound2: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'working', lastReadSeq: 20 }),
      makeMember({ name: 'worker-alpha', role: 'worker', phase: 'working', lastReadSeq: 20 }),
      makeMember({ name: 'worker-beta', role: 'worker', phase: 'working', lastReadSeq: 10 })
    ]
    const messagesRound2: BoardMessage[] = [
      ...messagesRound1,
      makeMessage({ seq: 3, agent: 'worker-alpha', mentions: ['worker-beta'], text: 'Reply 1' }),
      makeMessage({ seq: 4, agent: 'worker-alpha', mentions: ['worker-beta'], text: 'Reply 2' }),
      makeMessage({ seq: 5, agent: 'worker-alpha', mentions: ['coordinator'], text: 'Reply 3' })
    ]

    const svg1 = renderSwarmCycleDiagramSvg(membersRound1, messagesRound1, null, {
      isLive: true,
      idPrefix: 'swm-ord1'
    }).svgHtml
    const svg2 = renderSwarmCycleDiagramSvg(membersRound2, messagesRound2, null, {
      isLive: true,
      idPrefix: 'swm-ord2'
    }).svgHtml

    assert.ok(
      svg1.indexOf('data-jump-member="worker-alpha"') < svg1.indexOf('data-jump-member="worker-beta"')
    )
    assert.ok(
      svg2.indexOf('data-jump-member="worker-alpha"') < svg2.indexOf('data-jump-member="worker-beta"')
    )
    assert.deepEqual(extractWorkerRect(svg1, 'worker-alpha'), extractWorkerRect(svg2, 'worker-alpha'))
    assert.deepEqual(extractWorkerRect(svg1, 'worker-beta'), extractWorkerRect(svg2, 'worker-beta'))

    const compact1 = renderSwarmCycleDiagramCompactHtml(membersRound1, messagesRound1, null, {
      isLive: true
    })
    const compact2 = renderSwarmCycleDiagramCompactHtml(membersRound2, messagesRound2, null, {
      isLive: true
    })
    assert.ok(
      compact1.indexOf('data-jump-member="worker-alpha"') <
        compact1.indexOf('data-jump-member="worker-beta"')
    )
    assert.ok(
      compact2.indexOf('data-jump-member="worker-alpha"') <
        compact2.indexOf('data-jump-member="worker-beta"')
    )
  })
})
