import { assert, describe, test } from 'orca/testing'
import type {
  BoardMessage,
  SwarmMember,
  SwarmPlan,
  SwarmSummaryItem,
  TranscriptStep
} from './protocol'
import {
  buildFanoutLayout,
  buildHandoffGraph,
  buildHiveLayout,
  buildParallelReplayEvents,
  computePhaseProgress,
  decodeWorkspaceBasename,
  escapeHtml,
  filterBoardMessages,
  filterSwarmHistory,
  formatBoardPlainText,
  formatModelLabel,
  formatRelativeTime,
  formatSourceBadge,
  formatTokenCount,
  formatTranscriptPlainText,
  formatWaitSince,
  getFlatTopHexPoints,
  isLongBoardMessage,
  renderBoardMarkdownHtml,
  renderBoardTextHtml,
  tokenizeBoardText
} from './panel-format'
import {
  pickBeePalette,
  renderBeeAvatarSvg,
  renderBeeSvgGroup
} from './bee-sprites'

function makeMember(overrides: Partial<SwarmMember> = {}): SwarmMember {
  return {
    name: 'worker-1',
    conversationId: 'conv-1',
    role: 'worker',
    phase: 'working',
    wakeMode: 'wait',
    model: 'gemini-4-neon-high',
    workspaceMode: 'share',
    workspacePath: '/tmp/workspace',
    waitSince: 0,
    lastReadSeq: 2,
    killed: false,
    ...overrides
  }
}

function makeMessage(overrides: Partial<BoardMessage> = {}): BoardMessage {
  return {
    seq: 1,
    agent: 'coordinator',
    text: 'Hello swarm',
    time: '2026-12-02T13:00:00Z',
    kind: 'message',
    mentions: [],
    seqRefs: [],
    truncated: false,
    ...overrides
  }
}

describe('escapeHtml & XSS safety', () => {
  test('escapes all HTML special characters', () => {
    const payload = `<script>alert("xss")</script><img src=x onerror='alert(1)'> & more`
    const escaped = escapeHtml(payload)
    assert.equal(
      escaped,
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&lt;img src=x onerror=&#39;alert(1)&#39;&gt; &amp; more'
    )
    assert.equal(escaped.includes('<'), false)
    assert.equal(escaped.includes('>'), false)
  })

  test('renderBoardTextHtml escapes XSS inside text, code, and broken mentions', () => {
    const payload =
      'Hi @reviewer look at #4 and `<img src=x onerror=alert(1)>` plus @<script>alert(1)</script> & "quote"'
    const html = renderBoardTextHtml(payload)
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.equal(html.includes('<span class="tok-mention">@reviewer</span>'), true)
    assert.equal(html.includes('<span class="tok-seq" data-seq="4">#4</span>'), true)
    assert.equal(
      html.includes('<code class="tok-code">&lt;img src=x onerror=alert(1)&gt;</code>'),
      true
    )
    assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true)
  })
})

describe('tokenizeBoardText', () => {
  test('tokenizes mentions, seq refs, inline code, and plain text without false positives', () => {
    const tokens = tokenizeBoardText(
      '@author-panel check #12, ignore foo@bar.com and #123abc, run `cat #99 @all`'
    )
    assert.deepEqual(tokens, [
      { kind: 'mention', value: '@author-panel', target: 'author-panel' },
      { kind: 'text', value: ' check ' },
      { kind: 'seq', value: '#12', seq: 12 },
      { kind: 'text', value: ', ignore foo@bar.com and #123abc, run ' },
      { kind: 'code', value: 'cat #99 @all' }
    ])
  })

  test('returns empty array for empty input', () => {
    assert.deepEqual(tokenizeBoardText(''), [])
  })
})

describe('formatModelLabel', () => {
  test('formats Gemini and Claude slugs into clean labels', () => {
    assert.equal(formatModelLabel('gemini-4-neon-high'), 'Gemini 4 Neon · High')
    assert.equal(formatModelLabel('claude-sonnet-5-5-high'), 'Claude Sonnet 5.5 · High')
    assert.equal(formatModelLabel('claude-opus-4-6-max'), 'Claude Opus 4.6 · Max')
    assert.equal(formatModelLabel('gpt-5-codex-xhigh'), 'GPT 5 Codex · XHigh')
    assert.equal(formatModelLabel('anthropic/claude-3-5-sonnet-20241022'), 'Claude 3.5 Sonnet 20241022')
  })

  test('preserves already human-formatted names and handles empty values', () => {
    assert.equal(formatModelLabel('Gemini 4 Hydrogen (High)'), 'Gemini 4 Hydrogen (High)')
    assert.equal(formatModelLabel('   '), '')
  })

  test('ignores Object.prototype keys when formatting model slugs', () => {
    assert.equal(formatModelLabel('foo-constructor'), 'Foo Constructor')
    assert.equal(formatModelLabel('toString-valueOf'), 'Tostring Valueof')
  })
})

describe('formatRelativeTime', () => {
  const now = Date.UTC(2026, 11, 2, 14, 0, 0)

  test('formats recent offsets and falls back to ISO date for older timestamps', () => {
    assert.equal(formatRelativeTime(now - 2_000, now), 'just now')
    assert.equal(formatRelativeTime(now - 32_000, now), '32s ago')
    assert.equal(formatRelativeTime(now - 5 * 60_000, now), '5m ago')
    assert.equal(formatRelativeTime(now - 3 * 3_600_000, now), '3h ago')
    assert.equal(formatRelativeTime(now - 4 * 86_400_000, now), '4d ago')
    assert.equal(formatRelativeTime('2026-10-01T10:00:00Z', now), '2026-10-01')
  })

  test('handles invalid inputs safely', () => {
    assert.equal(formatRelativeTime(0, now), '—')
    assert.equal(formatRelativeTime('', now), '—')
    assert.equal(formatRelativeTime('not-a-date', now), '—')
  })
})

describe('computePhaseProgress', () => {
  test('computes counts with null plan', () => {
    const members = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'waiting' }),
      makeMember({ name: 'author-worker', phase: 'working' }),
      makeMember({ name: 'author-panel', phase: 'killed', killed: true }),
      makeMember({ name: 'reviewer', phase: 'stopped' })
    ]
    const summary = computePhaseProgress(null, members)
    assert.equal(summary.totalThreads, 0)
    assert.equal(summary.totalMembers, 4)
    assert.equal(summary.workingMembers, 1)
    assert.equal(summary.waitingMembers, 1)
    assert.equal(summary.doneMembers, 2)
  })

  test('computes thread completion and active status from plan threads', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Build AgY Swarm Panel',
      goalLine: 'Ship worker, panel, and review',
      tasks: {
        'author-worker': 'Implement worker',
        'author-panel': 'Implement panel',
        reviewer: 'Review implementation'
      },
      threads: [
        {
          id: 'impl',
          title: 'Implementation',
          goal: 'Write worker and panel',
          tasks: ['author-worker', 'author-panel']
        },
        {
          id: 'review',
          title: 'Review',
          goal: 'Adversarial audit',
          tasks: ['reviewer']
        }
      ]
    }
    const members = [
      makeMember({ name: 'author-worker', phase: 'stopped' }),
      makeMember({ name: 'author-panel', phase: 'working' }),
      makeMember({ name: 'reviewer', phase: 'waiting' })
    ]

    const summary = computePhaseProgress(plan, members)
    assert.equal(summary.totalThreads, 2)
    assert.equal(summary.activeThreads, 1)
    assert.equal(summary.completedThreads, 0)
    assert.equal(summary.threads[0].status, 'active')
    assert.equal(summary.threads[0].doneCount, 1)
    assert.equal(summary.threads[0].workingCount, 1)
    assert.equal(summary.threads[0].percent, 50)
    assert.equal(summary.threads[1].status, 'waiting')
    assert.equal(summary.threads[1].waitingCount, 1)
  })
})

describe('filterBoardMessages & misc formatters', () => {
  const messages: BoardMessage[] = [
    makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', text: 'Assign @author-panel' }),
    makeMessage({ seq: 2, agent: 'author-panel', kind: 'done', text: '[done] Implemented panel.ts' }),
    makeMessage({ seq: 3, agent: 'reviewer', kind: 'stall', text: 'Waiting on #2 verification' })
  ]

  test('filters by agent and keyword query including #seq', () => {
    assert.equal(filterBoardMessages(messages, { agent: 'all', query: '' }).length, 3)
    assert.deepEqual(
      filterBoardMessages(messages, { agent: 'author-panel' }).map((m) => m.seq),
      [2]
    )
    assert.deepEqual(
      filterBoardMessages(messages, { query: 'panel.ts' }).map((m) => m.seq),
      [2]
    )
    assert.deepEqual(
      filterBoardMessages(messages, { query: '#3' }).map((m) => m.seq),
      [3]
    )
    assert.deepEqual(
      filterBoardMessages(messages, { agent: 'reviewer', query: 'stall' }).map((m) => m.seq),
      [3]
    )
  })

  test('decodes percent-encoded workspace paths safely', () => {
    assert.equal(decodeWorkspaceBasename('/Users/demo/My%20Project/repo/'), 'repo')
    assert.equal(decodeWorkspaceBasename('/Users/demo/My%20Workspace'), 'My Workspace')
    assert.equal(decodeWorkspaceBasename('/Users/demo/%E0%A4%A'), '%E0%A4%A')
    assert.equal(decodeWorkspaceBasename(null), '—')
  })

  test('formats source badges, token counts, and plain-text export', () => {
    assert.equal(formatSourceBadge('acp'), 'ACP')
    assert.equal(formatSourceBadge('cli'), 'CLI')
    assert.equal(formatSourceBadge('app'), 'APP')
    assert.equal(formatTokenCount(1250, 420), '1.3k in / 420 out')
    assert.equal(formatTokenCount(null, null), '')
    const exported = formatBoardPlainText([messages[0]])
    assert.match(exported, /^\[#1\] coordinator \(brief · /)
  })

  test('filters by kind and matches agent on both sender and mentions', () => {
    const richMessages: BoardMessage[] = [
      makeMessage({
        seq: 1,
        agent: 'coordinator',
        kind: 'brief',
        text: 'Brief for @author-panel',
        mentions: ['author-panel']
      }),
      makeMessage({
        seq: 2,
        agent: 'author-panel',
        kind: 'done',
        text: 'Completed @coordinator',
        mentions: ['coordinator']
      }),
      makeMessage({
        seq: 3,
        agent: 'reviewer',
        kind: 'escalate',
        text: 'Escalating @author-panel issue #2',
        mentions: ['author-panel']
      }),
      makeMessage({
        seq: 4,
        agent: 'reviewer',
        kind: 'stall',
        text: 'Waiting for build',
        mentions: []
      })
    ]

    assert.deepEqual(
      filterBoardMessages(richMessages, { agent: 'author-panel' }).map((m) => m.seq),
      [1, 2, 3]
    )
    assert.deepEqual(
      filterBoardMessages(richMessages, { kind: 'escalate' }).map((m) => m.seq),
      [3]
    )
    assert.deepEqual(
      filterBoardMessages(richMessages, { kind: 'stall' }).map((m) => m.seq),
      [4]
    )
    assert.deepEqual(
      filterBoardMessages(richMessages, { agent: 'author-panel', kind: 'brief' }).map((m) => m.seq),
      [1]
    )
    assert.deepEqual(
      filterBoardMessages(richMessages, { agent: 'reviewer', kind: 'escalate', query: '#2' }).map(
        (m) => m.seq
      ),
      [3]
    )
    assert.equal(filterBoardMessages(richMessages, { kind: 'all' }).length, 4)
  })

  test('formats waitSince and transcript plain text', () => {
    const now = Date.UTC(2026, 11, 2, 14, 0, 0)
    assert.equal(formatWaitSince(0, now), '')
    assert.equal(formatWaitSince(12, now), 'wait #12')
    assert.equal(formatWaitSince(Math.floor((now - 120_000) / 1000), now), 'waiting 2m ago')
    assert.equal(formatWaitSince(now - 30_000, now), 'waiting 30s ago')

    const steps: TranscriptStep[] = [
      {
        stepIndex: 1,
        source: 'model',
        type: 'assistant',
        status: 'done',
        createdAt: '2026-12-02T13:59:00Z',
        model: 'gemini-4-neon-high',
        summary: 'Implemented feature',
        thinkingPreview: 'Checked edge cases',
        inputTokens: 1200,
        outputTokens: 300
      }
    ]
    const withThinking = formatTranscriptPlainText(steps, true)
    assert.equal(withThinking.includes('Implemented feature'), true)
    assert.equal(withThinking.includes('Thinking: Checked edge cases'), true)
    const withoutThinking = formatTranscriptPlainText(steps, false)
    assert.equal(withoutThinking.includes('Thinking:'), false)
  })
})

describe('renderBoardMarkdownHtml & long message detection', () => {
  test('renders headings, bold, italic, lists, fenced code, inline code, and clickable @mention / #seq buttons', () => {
    const md = [
      '## Audit Summary',
      'Hi **@reviewer** please inspect *critical* fix in #12 and run `npm test @ignored #99`.',
      '- First **item** with @worker-1',
      '- Second item',
      '1. Step one',
      '2. Step two',
      '```ts',
      'const x = a < b && c > d',
      '```'
    ].join('\n')

    const html = renderBoardMarkdownHtml(md)
    assert.equal(html.includes('<div class="md-heading md-h2">Audit Summary</div>'), true)
    assert.equal(
      html.includes(
        '<strong><button type="button" class="tok-mention" data-mention="reviewer">@reviewer</button></strong>'
      ),
      true
    )
    assert.equal(html.includes('<em>critical</em>'), true)
    assert.equal(
      html.includes('<button type="button" class="tok-seq" data-seq="12">#12</button>'),
      true
    )
    assert.equal(html.includes('<code class="tok-code">npm test @ignored #99</code>'), true)
    assert.equal(html.includes('<ul class="md-list"><li>First <strong>item</strong> with <button type="button" class="tok-mention" data-mention="worker-1">@worker-1</button></li><li>Second item</li></ul>'), true)
    assert.equal(html.includes('<ol class="md-list md-olist"><li>Step one</li><li>Step two</li></ol>'), true)
    assert.equal(
      html.includes('<pre class="md-code-block" data-lang="ts"><code>const x = a &lt; b &amp;&amp; c &gt; d</code></pre>'),
      true
    )
  })

  test('does not mistake leading #seq ref for a markdown heading', () => {
    const html = renderBoardMarkdownHtml('#4 looks good to @coordinator')
    assert.equal(html.includes('md-heading'), false)
    assert.equal(
      html.includes('<button type="button" class="tok-seq" data-seq="4">#4</button>'),
      true
    )
  })

  test('strictly escapes XSS payloads across all markdown constructs', () => {
    const xss = [
      '# <img src=x onerror=alert(1)>',
      '**<script>alert(1)</script>** *<svg onload=alert(2)>*',
      '- <a href="javascript:alert(3)">click</a>',
      '```html" onmouseover="alert(4)',
      '<script>evil()</script>',
      '```',
      'inline `<img src=x onerror=1>` and @<script>x</script>'
    ].join('\n')

    const html = renderBoardMarkdownHtml(xss)
    assert.equal(html.includes('<script>'), false)
    assert.equal(html.includes('<img'), false)
    assert.equal(html.includes('<svg'), false)
    assert.equal(html.includes('<a '), false)
    assert.equal(html.includes('onmouseover='), false)
    assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true)
    assert.equal(html.includes('&lt;script&gt;evil()&lt;/script&gt;'), true)
  })

  test('detects long board messages (>8 lines or >450 chars)', () => {
    assert.equal(isLongBoardMessage('short message'), false)
    assert.equal(isLongBoardMessage('a'.repeat(450)), false)
    assert.equal(isLongBoardMessage('a'.repeat(451)), true)
    assert.equal(isLongBoardMessage(Array.from({ length: 8 }, () => 'line').join('\n')), false)
    assert.equal(isLongBoardMessage(Array.from({ length: 9 }, () => 'line').join('\n')), true)
  })
})

describe('buildHandoffGraph', () => {
  test('places coordinator at center, workers in a ring, counts mention edges, and highlights latest handoff', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'waiting' }),
      makeMember({ name: 'worker-a', role: 'worker', phase: 'working' }),
      makeMember({ name: 'worker-b', role: 'worker', phase: 'stopped' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['worker-a', 'all'] }),
      makeMessage({ seq: 2, agent: 'coordinator', kind: 'brief', mentions: ['worker-a', 'worker-b'] }),
      makeMessage({ seq: 3, agent: 'worker-a', kind: 'done', mentions: ['worker-a', 'coordinator'] }),
      makeMessage({ seq: 4, agent: 'worker-b', kind: 'done', mentions: ['coordinator'] })
    ]

    const graph = buildHandoffGraph(members, messages)
    assert.equal(graph.nodes.length, 3)

    const coord = graph.nodes.find((n) => n.id === 'coordinator')
    assert.ok(coord)
    assert.equal(coord.isCoordinator, true)
    assert.equal(coord.x, graph.width / 2)
    assert.equal(coord.y, graph.height / 2)
    assert.equal(coord.phase, 'waiting')
    assert.equal(coord.sentCount, 3)
    assert.equal(coord.receivedCount, 2)

    const workerA = graph.nodes.find((n) => n.id === 'worker-a')
    assert.ok(workerA)
    assert.equal(workerA.phase, 'working')
    assert.equal(workerA.isCoordinator, false)

    const coordToA = graph.edges.find((e) => e.from === 'coordinator' && e.to === 'worker-a')
    assert.ok(coordToA)
    assert.equal(coordToA.count, 2)
    assert.equal(coordToA.lastSeq, 2)
    assert.equal(coordToA.isLatest, false)

    // Self-mention worker-a -> worker-a and broadcast @all are ignored
    assert.equal(graph.edges.some((e) => e.from === 'worker-a' && e.to === 'worker-a'), false)
    assert.equal(graph.edges.some((e) => e.to === 'all'), false)

    const latestEdge = graph.edges.find((e) => e.isLatest)
    assert.ok(latestEdge)
    assert.equal(latestEdge.from, 'worker-b')
    assert.equal(latestEdge.to, 'coordinator')
    assert.equal(latestEdge.lastSeq, 4)

    // Last 3 handoffs in reverse chronological order
    assert.equal(graph.recentHandoffs.length, 3)
    assert.deepEqual(
      graph.recentHandoffs.map((h) => `${h.from}->${h.to}#${h.seq}`),
      ['worker-b->coordinator#4', 'worker-a->coordinator#3', 'coordinator->worker-b#2']
    )
  })

  test('synthesizes virtual coordinator when mentioned/sending without a coordinator member', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'worker-1', role: 'worker', phase: 'working' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['worker-1'] })
    ]
    const graph = buildHandoffGraph(members, messages)
    const coord = graph.nodes.find((n) => n.id === 'coordinator')
    assert.ok(coord)
    assert.equal(coord.isCoordinator, true)
    assert.equal(coord.isMember, false)
    assert.equal(graph.edges.length, 1)
    assert.equal(graph.edges[0].isLatest, true)
  })

  test('handles empty members and messages safely', () => {
    const graph = buildHandoffGraph([], [])
    assert.deepEqual(graph.nodes, [])
    assert.deepEqual(graph.edges, [])
    assert.deepEqual(graph.recentHandoffs, [])
    assert.equal(graph.minSeq, null)
    assert.equal(graph.maxSeq, null)
    assert.equal(graph.activeMaxSeq, null)
    assert.equal(graph.latestMessage, null)
  })

  test('supports progressive replay filtering via maxSeq with accurate edges, counts, isLatest, and step metadata', () => {
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'waiting' }),
      makeMember({ name: 'worker-a', role: 'worker', phase: 'working' }),
      makeMember({ name: 'worker-b', role: 'worker', phase: 'stopped' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', text: 'Kickoff @worker-a', mentions: ['worker-a'] }),
      makeMessage({ seq: 2, agent: 'coordinator', kind: 'brief', text: 'Sync @worker-a @worker-b', mentions: ['worker-a', 'worker-b'] }),
      makeMessage({ seq: 3, agent: 'worker-a', kind: 'done', text: 'Done @coordinator', mentions: ['coordinator'] }),
      makeMessage({ seq: 4, agent: 'worker-b', kind: 'done', text: 'Final @coordinator', mentions: ['coordinator'] })
    ]

    // Step #1: only coordinator -> worker-a exists and is latest
    const step1 = buildHandoffGraph(members, messages, 1)
    assert.equal(step1.minSeq, 1)
    assert.equal(step1.maxSeq, 4)
    assert.equal(step1.activeMaxSeq, 1)
    assert.equal(step1.latestMessage?.seq, 1)
    assert.equal(step1.edges.length, 1)
    assert.equal(step1.edges[0].from, 'coordinator')
    assert.equal(step1.edges[0].to, 'worker-a')
    assert.equal(step1.edges[0].count, 1)
    assert.equal(step1.edges[0].isLatest, true)
    assert.equal(step1.nodes.find((n) => n.id === 'coordinator')?.sentCount, 1)
    assert.equal(step1.nodes.find((n) => n.id === 'worker-b')?.receivedCount, 0)
    assert.deepEqual(
      step1.recentHandoffs.map((h) => `${h.from}->${h.to}#${h.seq}`),
      ['coordinator->worker-a#1']
    )

    // Step #2: coordinator -> worker-a count=2 (not latest), coordinator -> worker-b count=1 (latest)
    const step2 = buildHandoffGraph(members, messages, 2)
    assert.equal(step2.activeMaxSeq, 2)
    assert.equal(step2.latestMessage?.seq, 2)
    assert.equal(step2.edges.length, 2)
    const edgeA = step2.edges.find((e) => e.from === 'coordinator' && e.to === 'worker-a')
    const edgeB = step2.edges.find((e) => e.from === 'coordinator' && e.to === 'worker-b')
    assert.equal(edgeA?.count, 2)
    assert.equal(edgeA?.isLatest, false)
    assert.equal(edgeB?.count, 1)
    assert.equal(edgeB?.isLatest, true)
    assert.equal(step2.nodes.find((n) => n.id === 'coordinator')?.sentCount, 3)

    // Step #3: worker-a -> coordinator becomes latest; step #4 not included yet
    const step3 = buildHandoffGraph(members, messages, 3)
    assert.equal(step3.activeMaxSeq, 3)
    assert.equal(step3.latestMessage?.seq, 3)
    assert.equal(step3.edges.length, 3)
    assert.equal(step3.edges.find((e) => e.isLatest)?.from, 'worker-a')
    assert.equal(step3.edges.find((e) => e.isLatest)?.to, 'coordinator')
    assert.equal(step3.edges.some((e) => e.from === 'worker-b'), false)

    // Cutoff before minSeq yields zero edges and null activeMaxSeq/latestMessage while keeping nodes stable
    const step0 = buildHandoffGraph(members, messages, 0)
    assert.equal(step0.minSeq, 1)
    assert.equal(step0.maxSeq, 4)
    assert.equal(step0.activeMaxSeq, null)
    assert.equal(step0.latestMessage, null)
    assert.equal(step0.nodes.length, 3)
    assert.deepEqual(step0.edges, [])
    assert.deepEqual(step0.recentHandoffs, [])
  })
})

describe('filterSwarmHistory', () => {
  function makeSummary(overrides: Partial<SwarmSummaryItem> = {}): SwarmSummaryItem {
    return {
      swarmId: 'swarm-alpha-001',
      title: 'Refactor auth middleware',
      source: 'acp',
      brainRoot: '/tmp/brain',
      createdAt: '2026-12-01T10:00:00Z',
      updatedAtMs: Date.UTC(2026, 11, 2, 12, 0, 0),
      isActive: false,
      matchesWorkspace: true,
      activeWorkerCount: 0,
      totalWorkerCount: 3,
      messageCount: 14,
      ...overrides
    }
  }

  const history: SwarmSummaryItem[] = [
    makeSummary({ swarmId: 'swarm-alpha-001', title: 'Refactor auth middleware', source: 'acp' }),
    makeSummary({ swarmId: 'swarm-beta-002', title: 'Audit SQL migrations', source: 'cli' }),
    makeSummary({ swarmId: 'conv-99ff12', title: 'Polish dark mode contrast', source: 'app' }),
    makeSummary({ swarmId: 'extra-job-7', title: 'Benchmark parser throughput', source: 'extra' })
  ]

  test('returns all items for empty or whitespace query', () => {
    assert.equal(filterSwarmHistory(history, '').length, 4)
    assert.equal(filterSwarmHistory(history, '   ').length, 4)
  })

  test('filters case-insensitively by title, source, and swarmId', () => {
    assert.deepEqual(
      filterSwarmHistory(history, 'AUTH').map((i) => i.swarmId),
      ['swarm-alpha-001']
    )
    assert.deepEqual(
      filterSwarmHistory(history, 'CLI').map((i) => i.swarmId),
      ['swarm-beta-002']
    )
    assert.deepEqual(
      filterSwarmHistory(history, '99ff12').map((i) => i.swarmId),
      ['conv-99ff12']
    )
    assert.deepEqual(
      filterSwarmHistory(history, 'extra').map((i) => i.swarmId),
      ['extra-job-7']
    )
    assert.deepEqual(filterSwarmHistory(history, 'nonexistent-xyz'), [])
  })

  test('matches runKind parallel in history search', () => {
    const mixed: SwarmSummaryItem[] = [
      ...history,
      makeSummary({
        swarmId: 'parallel-run-9',
        title: 'Run 5 independent audits',
        runKind: 'parallel',
        messageCount: 0,
        activeWorkerCount: 2,
        totalWorkerCount: 5
      })
    ]
    assert.deepEqual(
      filterSwarmHistory(mixed, 'parallel').map((i) => i.swarmId),
      ['parallel-run-9']
    )
  })
})

describe('buildHiveLayout', () => {
  test('builds center Coordinator hex and surrounding thread hexes + Other for unassigned workers', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Ship v0.4.0 Redesign',
      goalLine: 'Clean unified panel',
      tasks: {
        'rev-html': 'Audit HTML',
        'rev-dados': 'Audit data',
        'qa-bot': 'Run tests'
      },
      threads: [
        { id: 'audit', title: 'Audit', goal: 'Check HTML & data', tasks: ['rev-html', 'rev-dados'] }
      ]
    }
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'waiting' }),
      makeMember({ name: 'rev-html', phase: 'stopped', killed: true }),
      makeMember({ name: 'rev-dados', phase: 'stopped', killed: true }),
      makeMember({ name: 'qa-bot', phase: 'working' })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['rev-html'] }),
      makeMessage({ seq: 2, agent: 'qa-bot', kind: 'message', mentions: ['coordinator'] })
    ]

    const hive = buildHiveLayout(plan, members, messages)
    assert.equal(hive.center.id, 'coordinator')
    assert.equal(hive.center.isCenter, true)
    assert.equal(hive.ring.length, 2)

    const auditHex = hive.ring.find((c) => c.id === 'thread:1:audit')
    const otherHex = hive.ring.find((c) => c.id === 'other')
    assert.ok(auditHex)
    assert.ok(otherHex)
    assert.equal(auditHex.status, 'done')
    assert.equal(auditHex.doneCount, 2)
    assert.equal(auditHex.totalCount, 2)
    assert.equal(otherHex.label, 'Other')
    assert.equal(otherHex.isOther, true)
    assert.equal(otherHex.members.length, 1)
    assert.equal(otherHex.members[0].name, 'qa-bot')
    assert.equal(otherHex.isMessageSource, true)
    assert.equal(hive.center.isMessageTarget, true)
    assert.equal(
      hive.edges.some((e) => e.fromCellId === 'other' && e.toCellId === 'coordinator' && e.kind === 'message'),
      true
    )

    // Replay cutoff at seq 1 highlights coordinator -> audit instead of other -> coordinator
    const step1 = buildHiveLayout(plan, members, messages, 1)
    assert.equal(step1.activeMaxSeq, 1)
    assert.equal(step1.center.isMessageSource, true)
    assert.equal(step1.ring.find((c) => c.id === 'thread:1:audit')?.isMessageTarget, true)
    assert.equal(step1.ring.find((c) => c.id === 'other')?.isMessageSource, false)

    // Hexagon polygon helper emits 6 coordinate pairs
    const pts = getFlatTopHexPoints(190, 165, 52).split(' ')
    assert.equal(pts.length, 6)
  })

  test('groups workers into a single Team hex when plan has no threads and caps visible bees at 6 with overflowCount', () => {
    const workers = Array.from({ length: 8 }, (_, idx) =>
      makeMember({ name: `worker-${idx + 1}`, phase: idx === 0 ? 'working' : 'waiting' })
    )
    const hive = buildHiveLayout(null, [makeMember({ name: 'coordinator', role: 'coordinator' }), ...workers], [])

    assert.equal(hive.ring.length, 1)
    assert.equal(hive.ring[0].id, 'team')
    assert.equal(hive.ring[0].label, 'Team')
    assert.equal(hive.ring[0].members.length, 6)
    assert.equal(hive.ring[0].overflowCount, 2)
    assert.equal(hive.ring[0].allMemberNames.length, 8)
    // Working member is prioritized first so active bees stay visible
    assert.equal(hive.ring[0].members[0].name, 'worker-1')
  })

  test('supports parallel mode with Orchestrator center, Parallel Agents group, and subtle working edges', () => {
    const subagents: SwarmMember[] = [
      makeMember({
        name: 'coder-1',
        role: 'worker',
        phase: 'working',
        model: 'gemini-4-neon-high',
        taskBrief: 'Update panel layout for parallel runs'
      }),
      makeMember({
        name: 'coder-2',
        role: 'worker',
        phase: 'stopped',
        killed: true,
        model: 'claude-opus-5-5-high',
        taskBrief: 'Add backend subagent discovery'
      })
    ]

    const hive = buildHiveLayout(null, subagents, [], undefined, {
      isParallel: true,
      centerLabel: 'Orchestrator',
      teamLabel: 'Parallel Agents'
    })

    assert.equal(hive.center.id, 'coordinator')
    assert.equal(hive.center.label, 'Orchestrator')
    assert.equal(hive.center.status, 'active')
    assert.equal(hive.center.doneCount, 1)
    assert.equal(hive.center.totalCount, 2)
    assert.equal(hive.center.members[0].name, 'orchestrator')
    assert.equal(hive.center.members[0].role, 'coordinator')

    assert.equal(hive.ring.length, 1)
    assert.equal(hive.ring[0].id, 'team')
    assert.equal(hive.ring[0].label, 'Parallel Agents')
    assert.equal(hive.ring[0].status, 'active')
    assert.equal(hive.ring[0].doneCount, 1)
    assert.equal(hive.ring[0].totalCount, 2)

    // Subtle edge from Orchestrator -> Parallel Agents while any agent is working
    assert.equal(hive.edges.length, 1)
    assert.deepEqual(hive.edges[0], {
      fromCellId: 'coordinator',
      toCellId: 'team',
      kind: 'working',
      seq: null
    })

    // Default parallel labels work when only isParallel: true is passed and all agents are done
    const finishedHive = buildHiveLayout(
      null,
      subagents.map((m) => ({ ...m, phase: 'stopped', killed: true })),
      [],
      undefined,
      { isParallel: true }
    )
    assert.equal(finishedHive.center.label, 'Orchestrator')
    assert.equal(finishedHive.center.status, 'done')
    assert.equal(finishedHive.ring[0].label, 'Parallel Agents')
    assert.equal(finishedHive.ring[0].status, 'done')
    assert.deepEqual(finishedHive.edges, [])
  })

  test('excludes parallel subagents from Hive hexes and task counts when excludeParallelSubagents is true', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Hybrid Swarm + Parallel Run',
      goalLine: 'Swarm review plus parallel helpers',
      tasks: {
        'rev-html': 'Audit HTML',
        'coder-1': 'Run independent helper task'
      },
      threads: [
        { id: 'audit', title: 'Audit', goal: 'Review HTML', tasks: ['rev-html'] }
      ]
    }
    const members: SwarmMember[] = [
      makeMember({ name: 'coordinator', role: 'coordinator', phase: 'waiting', memberOrigin: 'swarm' }),
      makeMember({ name: 'rev-html', role: 'worker', phase: 'stopped', killed: true, memberOrigin: 'swarm' }),
      makeMember({ name: 'qa-bot', role: 'worker', phase: 'working' }),
      makeMember({
        name: 'coder-1',
        role: 'coder',
        phase: 'working',
        memberOrigin: 'parallel',
        taskBrief: 'Run independent helper task'
      }),
      makeMember({
        name: 'coder-2',
        role: 'coder',
        phase: 'stopped',
        killed: true,
        memberOrigin: 'parallel',
        taskBrief: 'Check formatting'
      })
    ]
    const messages: BoardMessage[] = [
      makeMessage({ seq: 1, agent: 'coordinator', kind: 'brief', mentions: ['rev-html'] })
    ]

    const hive = buildHiveLayout(plan, members, messages, undefined, {
      excludeParallelSubagents: true
    })

    const allHiveNames = [
      ...hive.center.allMemberNames,
      ...hive.ring.flatMap((c) => c.allMemberNames)
    ]
    assert.equal(allHiveNames.includes('coder-1'), false)
    assert.equal(allHiveNames.includes('coder-2'), false)
    assert.equal(allHiveNames.includes('rev-html'), true)
    assert.equal(allHiveNames.includes('qa-bot'), true)
    assert.deepEqual(
      hive.ring.find((c) => c.id === 'other')?.allMemberNames,
      ['qa-bot']
    )
    assert.equal(hive.totalTasksCount, 1)
    assert.equal(hive.totalTasksDone, 1)

    // Without plan threads, Team hex and plan.tasks count also exclude parallel subagents
    const noThreadPlan: SwarmPlan = {
      goalTitle: 'Flat Hybrid',
      goalLine: '',
      tasks: {
        'rev-html': 'Audit HTML',
        'coder-1': 'Parallel helper'
      },
      threads: []
    }
    const teamHive = buildHiveLayout(noThreadPlan, members, [], undefined, {
      excludeParallelSubagents: true
    })
    assert.equal(teamHive.ring.length, 1)
    assert.equal(teamHive.ring[0].id, 'team')
    assert.deepEqual(teamHive.ring[0].allMemberNames, ['qa-bot', 'rev-html'])
    assert.equal(teamHive.totalTasksCount, 2)
    assert.equal(teamHive.totalTasksDone, 1)

    // Default behavior (excludeParallelSubagents omitted) keeps all members
    const fullHive = buildHiveLayout(noThreadPlan, members, [])
    assert.equal(fullHive.ring[0].allMemberNames.includes('coder-1'), true)
    assert.equal(fullHive.ring[0].allMemberNames.includes('coder-2'), true)
  })
})

describe('bee-sprites: renderBeeAvatarSvg & palettes', () => {
  test('renders golden crowned queen bee for coordinator, deterministic vibrant worker bees, and gray retired bees', () => {
    const coordSvg = renderBeeAvatarSvg('coordinator', 'coordinator', { size: 36 })
    assert.equal(coordSvg.includes('shape-rendering="crispEdges"'), true)
    assert.equal(coordSvg.includes('width="36" height="36"'), true)
    assert.equal(coordSvg.includes('#f59e0b'), true) // golden body
    assert.equal(coordSvg.includes('#facc15'), true) // 3-prong crown

    const workerA1 = pickBeePalette('rev-html', 'worker')
    const workerA2 = pickBeePalette('rev-html', 'worker')
    assert.equal(workerA1.body, workerA2.body)
    assert.equal(workerA1.crown, null)

    const workerSvg = renderBeeAvatarSvg('rev-html', 'worker', { size: 24, activeDot: true })
    assert.equal(workerSvg.includes(workerA1.body), true)
    assert.equal(workerSvg.includes('#22c55e'), true) // active green dot

    const retiredSvg = renderBeeAvatarSvg('rev-html', 'worker', { size: 24, retired: true })
    assert.equal(retiredSvg.includes('#6b7280'), true)
    assert.equal(retiredSvg.includes('#374151'), true)
    assert.equal(retiredSvg.includes('opacity="0.72"'), true)

    const groupSvg = renderBeeSvgGroup('coordinator', 'coordinator', 100, 100, 24)
    assert.equal(groupSvg.startsWith('<g '), true)
    assert.equal(groupSvg.includes('#facc15'), true)
  })

  test('strictly escapes XSS payloads in avatar aria-label', () => {
    const xssName = '"><script>alert(1)</script><svg onload=x>'
    const svg = renderBeeAvatarSvg(xssName, 'worker', { size: 20 })
    assert.equal(svg.includes('<script>'), false)
    assert.equal(svg.includes('onload=x>'), false)
    assert.equal(svg.includes('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;'), true)
  })
})

describe('buildFanoutLayout', () => {
  test('orders lanes working -> waiting -> done, computes orchestrator counts, and excludes peer links', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Parallel Audit',
      goalLine: '1 running · 2/4 done',
      tasks: {
        'beta-done': 'Fallback plan task for beta',
        'gamma-wait': 'Wait for API response'
      },
      threads: []
    }
    const members: SwarmMember[] = [
      makeMember({
        name: 'orchestrator',
        role: 'coordinator',
        phase: 'working',
        model: 'claude-opus-5-5-high'
      }),
      makeMember({
        name: 'beta-done',
        role: 'subagent',
        phase: 'stopped',
        killed: false,
        model: 'gemini-4-neon-high'
      }),
      makeMember({
        name: 'alpha-killed',
        role: 'subagent',
        phase: 'killed',
        killed: true,
        model: 'claude-sonnet-5-5-high',
        taskBrief: 'Check SQL migrations'
      }),
      makeMember({
        name: 'gamma-wait',
        role: 'subagent',
        phase: 'waiting',
        model: 'gemini-4-flash'
      }),
      makeMember({
        name: 'delta-work',
        role: 'subagent',
        phase: 'working',
        model: 'gemini-4-neon-high',
        taskBrief: 'Build Fan-out diagram'
      })
    ]

    const layout = buildFanoutLayout(members, plan)
    assert.equal(layout.orchestrator.name, 'orchestrator')
    assert.equal(layout.orchestrator.model, 'claude-opus-5-5-high')
    assert.equal(layout.orchestrator.workingCount, 1)
    assert.equal(layout.orchestrator.waitingCount, 1)
    assert.equal(layout.orchestrator.doneCount, 2)
    assert.equal(layout.orchestrator.totalCount, 4)

    assert.deepEqual(
      layout.lanes.map((l) => [l.name, l.phaseCategory]),
      [
        ['delta-work', 'working'],
        ['gamma-wait', 'waiting'],
        ['alpha-killed', 'done'],
        ['beta-done', 'done']
      ]
    )
    assert.equal(layout.lanes[0].brief, 'Build Fan-out diagram')
    assert.equal(layout.lanes[1].brief, 'Wait for API response')
    assert.equal(layout.lanes[2].brief, 'Check SQL migrations')
    assert.equal(layout.lanes[3].brief, 'Fallback plan task for beta')
  })

  test('guards plan.tasks lookup against Object.prototype keys and handles missing orchestrator', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Proto Safety',
      goalLine: '',
      tasks: {},
      threads: []
    }
    const members: SwarmMember[] = [
      makeMember({ name: 'constructor', role: 'subagent', phase: 'working', taskBrief: '' }),
      makeMember({ name: 'toString', role: 'subagent', phase: 'stopped', taskBrief: '' })
    ]

    const layout = buildFanoutLayout(members, plan)
    assert.equal(layout.orchestrator.name, 'orchestrator')
    assert.equal(layout.orchestrator.totalCount, 2)
    assert.equal(layout.lanes[0].name, 'constructor')
    assert.equal(layout.lanes[0].brief, '')
    assert.equal(layout.lanes[1].name, 'toString')
    assert.equal(layout.lanes[1].brief, '')
  })
})

describe('buildParallelReplayEvents', () => {
  test('emits orchestrator -> worker briefs then done worker -> orchestrator deliveries, never peer-to-peer', () => {
    const plan: SwarmPlan = {
      goalTitle: 'Parallel Batch',
      goalLine: '',
      tasks: {
        'agent-b': 'Verify parser'
      },
      threads: []
    }
    const members: SwarmMember[] = [
      makeMember({ name: 'orchestrator', role: 'coordinator', phase: 'working' }),
      makeMember({ name: 'agent-c', role: 'subagent', phase: 'working', taskBrief: 'Render canvas' }),
      makeMember({ name: 'agent-a', role: 'subagent', phase: 'stopped', taskBrief: 'Lint files' }),
      makeMember({ name: 'agent-b', role: 'subagent', phase: 'killed', killed: true })
    ]

    const events = buildParallelReplayEvents(members, plan)
    // 3 dispatches (sorted stably: agent-a, agent-b, agent-c) + 2 deliveries (agent-a, agent-b)
    assert.equal(events.length, 5)
    assert.deepEqual(
      events.map((e) => [e.seq, e.kind, e.agent, e.mentions]),
      [
        [1, 'brief', 'orchestrator', ['agent-a']],
        [2, 'brief', 'orchestrator', ['agent-b']],
        [3, 'brief', 'orchestrator', ['agent-c']],
        [4, 'done', 'agent-a', ['orchestrator']],
        [5, 'done', 'agent-b', ['orchestrator']]
      ]
    )

    assert.equal(events[0].text, '@agent-a Lint files')
    assert.equal(events[1].text, '@agent-b Verify parser')
    assert.equal(events[2].text, '@agent-c Render canvas')
    assert.equal(events[3].text, '@orchestrator [done] Lint files')
    assert.equal(events[4].text, '@orchestrator [done] Verify parser')

    // Zero peer-to-peer mentions: every event must involve orchestrator as sender or sole target
    for (const ev of events) {
      const involvesOrchestrator =
        ev.agent === 'orchestrator' || (ev.mentions.length === 1 && ev.mentions[0] === 'orchestrator')
      assert.equal(involvesOrchestrator, true)
    }

    // Empty when only orchestrator / no subagents
    assert.deepEqual(
      buildParallelReplayEvents([makeMember({ name: 'orchestrator', role: 'coordinator' })], null),
      []
    )
  })
})
