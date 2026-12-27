import { assert, describe, test } from 'orca/testing'
import type { BoardMessage, SwarmMember, SwarmPlan } from './protocol'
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
  test('renders clean Você ⇄ Agente único diagram with unique marker prefix', () => {
    const svg = renderSoloDiagramSvg({ workspaceName: 'orca-agy-swarm-panel', idPrefix: 'empty-solo' })
    assert.ok(svg.includes('<svg'))
    assert.ok(svg.includes('Você'))
    assert.ok(svg.includes('Chat direto'))
    assert.ok(svg.includes('Agente único'))
    assert.ok(svg.includes('Single-agent chat'))
    assert.ok(svg.includes('prompt'))
    assert.ok(svg.includes('resposta'))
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
})

describe('renderParallelDiagramSvg', () => {
  test('renders ↓ brief for working and ↑ entrega for done with zero peer-to-peer edges', () => {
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

    const liveRes = renderParallelDiagramSvg(members, null, { isLive: true, idPrefix: 'ov-par' })
    assert.equal(liveRes.totalAgents, 3)
    assert.equal(liveRes.shownAgents, 3)
    assert.ok(liveRes.svgHtml.includes('Orchestrator'))
    assert.ok(liveRes.svgHtml.includes('↓ brief'))
    assert.ok(liveRes.svgHtml.includes('↑ entrega'))
    assert.ok(liveRes.svgHtml.includes('✓ Done'))
    assert.ok(liveRes.svgHtml.includes('isolados'))
    assert.ok(liveRes.svgHtml.includes('data-jump-member="coder-a1b2"'))
    assert.ok(liveRes.svgHtml.includes('data-jump-member="research-e5f6"'))
    assert.ok(liveRes.svgHtml.includes('id="ov-par-arr-blue"'))
    assert.ok(liveRes.svgHtml.includes('id="ov-par-arr-green"'))
    assert.ok(liveRes.svgHtml.includes('class="anim-flow"'))
    assert.ok(liveRes.svgHtml.includes('class="anim-pulse"'))
    assert.ok(liveRes.legendHtml.includes('Zero conversa entre pares'))

    // Exactly 3 arrow paths (1 per subagent, all connecting Orchestrator <-> Agent, zero peer edges)
    const arrowMatches = liveRes.svgHtml.match(/marker-end="url\(#ov-par-arr-/g) ?? []
    assert.equal(arrowMatches.length, 3)

    // When not live, 0% animation CPU: no anim-flow or anim-pulse classes
    const idleRes = renderParallelDiagramSvg(members, null, { isLive: false, idPrefix: 'ov-par' })
    assert.equal(idleRes.svgHtml.includes('anim-flow'), false)
    assert.equal(idleRes.svgHtml.includes('anim-pulse'), false)
  })

  test('scales cleanly across 0, 1, 3, 6, and 8 agents with priority sorting and +N pill', () => {
    // 0 agents
    const emptyRes = renderParallelDiagramSvg([], null, { idPrefix: 'p0' })
    assert.equal(emptyRes.totalAgents, 0)
    assert.equal(emptyRes.shownAgents, 0)
    assert.ok(emptyRes.svgHtml.includes('Nenhum subagente paralelo'))

    // 1 agent
    const oneRes = renderParallelDiagramSvg([makeMember({ name: 'solo-sub', phase: 'working' })], null, {
      idPrefix: 'p1'
    })
    assert.equal(oneRes.totalAgents, 1)
    assert.equal(oneRes.shownAgents, 1)
    assert.equal(oneRes.svgHtml.includes('isolados'), false)

    // 6 agents (2 rows of 3)
    const sixMembers = Array.from({ length: 6 }, (_, i) =>
      makeMember({ name: `agent-${i + 1}`, phase: i < 2 ? 'working' : 'stopped', killed: i >= 2 })
    )
    const sixRes = renderParallelDiagramSvg(sixMembers, null, { idPrefix: 'p6', maxCards: 6 })
    assert.equal(sixRes.totalAgents, 6)
    assert.equal(sixRes.shownAgents, 6)
    assert.equal(sixRes.svgHtml.includes('oculto'), false)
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
    assert.ok(eightRes.svgHtml.includes('+2 agentes ocultos'))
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
})

describe('renderSwarmCycleDiagramSvg', () => {
  test('renders bidirectional curved arcs (A→B and B→A), exchange counts, #seq pills, and latestExchangeText', () => {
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
    assert.ok(res.svgHtml.includes('MURAL · 6 POSTS'))
    assert.ok(res.svgHtml.includes('⇄ debate em ciclo'))
    assert.ok(res.svgHtml.includes('@coordinator'))
    assert.ok(res.svgHtml.includes('@auditor-code'))
    assert.ok(res.svgHtml.includes('@revisor'))
    assert.ok(res.svgHtml.includes('data-jump-member="auditor-code"'))
    assert.ok(res.svgHtml.includes('data-jump-member="revisor"'))
    // Both peer directions rendered (blue forward + pink dashed return)
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-blue)'))
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-pink)'))
    assert.ok(res.svgHtml.includes('stroke-dasharray="4 3"'))
    // Green done arrow and amber brief arrow
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-green)'))
    assert.ok(res.svgHtml.includes('url(#ov-swm-s-amber)'))
    // Bidirectional exchange count (2×) and clickable #seq labels
    assert.ok(res.svgHtml.includes('2×'))
    assert.ok(res.svgHtml.includes('data-jump-seq="4"'))
    assert.ok(res.svgHtml.includes('data-jump-seq="5"'))
    assert.ok(res.svgHtml.includes('data-jump-seq="6"'))
    assert.ok(res.svgHtml.includes('#6 [done]'))
    assert.ok(res.svgHtml.includes('#1 brief'))
    assert.equal(res.latestExchangeText, 'Última troca: #6 @revisor → @coordinator')
    assert.ok(res.legendHtml.includes('Última troca: #6 @revisor → @coordinator'))

    // Verify both A->B and B->A paths use distinct quadratic curves
    const qPaths = res.svgHtml.match(/<path d="M [^"]+ Q [^"]+"/g) ?? []
    assert.equal(qPaths.length, 4) // coord->auditor, auditor->revisor, revisor->auditor, revisor->coord
    assert.equal(new Set(qPaths).size, 4)

    // Idle mode disables animations
    const idleRes = renderSwarmCycleDiagramSvg(members, messages, null, { isLive: false, idPrefix: 'ov-swm' })
    assert.equal(idleRes.svgHtml.includes('anim-flow'), false)
    assert.equal(idleRes.svgHtml.includes('anim-pulse'), false)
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
    assert.equal(res.latestExchangeText, 'Última troca: #1 @worker-a → @coordinator')
  })

  test('scales across 0, 1, 2, 5, and 8 workers and escapes XSS', () => {
    // 0 workers
    const r0 = renderSwarmCycleDiagramSvg([], [], null, { idPrefix: 's0' })
    assert.ok(r0.svgHtml.includes('MURAL · 0 POSTS'))
    assert.ok(r0.svgHtml.includes('Aguardando workers'))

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
    assert.equal(r5.svgHtml.includes('worker no enxame'), false)

    // 8 workers capped at maxWorkers=6 -> +2 pill
    const m8 = [
      makeMember({ name: 'coordinator', role: 'coordinator' }),
      ...Array.from({ length: 8 }, (_, i) => makeMember({ name: `w-${i + 1}`, phase: i < 2 ? 'working' : 'stopped', killed: i >= 2 }))
    ]
    const r8 = renderSwarmCycleDiagramSvg(m8, [], null, { idPrefix: 's8', maxWorkers: 6 })
    assert.ok(r8.svgHtml.includes('+2 workers no enxame'))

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
})

describe('renderSoloDiagramCompactHtml', () => {
  test('renders crisp HTML cards and pure SVG vertical connector for narrow sidebars', () => {
    const html = renderSoloDiagramCompactHtml({ workspaceName: 'orca-agy-swarm-panel' })
    assert.ok(html.includes('compact-flow-root is-solo'))
    assert.ok(html.includes('Você'))
    assert.ok(html.includes('Chat direto'))
    assert.ok(html.includes('↓ prompt'))
    assert.ok(html.includes('↑ resposta'))
    assert.ok(html.includes('Agente único'))
    assert.ok(html.includes('Single-agent chat'))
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
})

describe('renderParallelDiagramCompactHtml', () => {
  test('renders Orchestrator, ↓ brief vs ↑ entrega badges, formatted models, and clickable data-jump-member cards', () => {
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
      })
    ]

    const html = renderParallelDiagramCompactHtml(members, null, { isLive: true })
    assert.ok(html.includes('Orchestrator'))
    assert.ok(html.includes('1 rodando'))
    assert.ok(html.includes('1 aguardando'))
    assert.ok(html.includes('1 done'))
    assert.ok(html.includes('só falam com o Orquestrador · isolados'))
    assert.ok(html.includes('↓ brief'))
    assert.ok(html.includes('↑ entrega'))
    assert.ok(html.includes('Running'))
    assert.ok(html.includes('Waiting'))
    assert.ok(html.includes('Done'))
    assert.ok(html.includes('Gemini 4 Neon · High'))
    assert.ok(html.includes('Claude Opus 5.5 · High'))
    assert.ok(html.includes('data-jump-member="orchestrator"'))
    assert.ok(html.includes('data-jump-member="coder-1"'))
    assert.ok(html.includes('data-jump-member="reviewer-2"'))
    assert.ok(html.includes('data-jump-member="research-3"'))
    assert.ok(html.includes('Implementar renderizadores compactos'))
    assert.equal(html.includes('data-toggle-overview-parallel'), false)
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
    assert.ok(collapsed.includes('Mostrar todos (9)'))

    const expanded = renderParallelDiagramCompactHtml(members, null, { showAll: true })
    assert.ok(expanded.includes('data-jump-member="done-6"'))
    assert.ok(expanded.includes('data-jump-member="done-7"'))
    assert.ok(expanded.includes('data-toggle-overview-parallel="true"'))
    assert.ok(expanded.includes('Mostrar menos'))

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
})

describe('renderSwarmCycleDiagramCompactHtml', () => {
  test('renders coordinator, MURAL · N POSTS, up to 3 clickable data-jump-seq chips, cycle rail, and excludes parallel subagents', () => {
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
    assert.ok(html.includes('MURAL · 7 POSTS'))
    assert.ok(html.includes('⇄ debate em ciclo'))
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
    assert.ok(html.includes('agentes revisam entre si no mural'))

    // Never more than 3 exchange chips
    const chipMatches = html.match(/class="compact-exchange-chip(?:\s|")/g) ?? []
    assert.ok(chipMatches.length <= 3)
    assert.equal(chipMatches.length, 3)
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
})
