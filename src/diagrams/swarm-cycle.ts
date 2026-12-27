// Pure, XSS-safe SVG and compact HTML renderers for Swarm Collaborative Cycle mode.
import type { BoardMessage, SwarmMember, SwarmPlan } from '../protocol'
import { classifyMemberPhase, formatModelLabel } from '../panel-format'
import { pickBeePalette, renderBeeAvatarSvg, renderBeeSvgGroup } from '../bee-sprites'
import {
  BROADCAST_TARGETS,
  escapeHtml,
  formatActivitySnippet,
  getPlanTaskSafe,
  isOrchestratorOrCoordinator,
  normalizeSkills,
  phaseOrderWeight,
  renderActivityLineHtml,
  renderSkillBadgesHtml,
  summarizeBubbleText,
  truncateLine
} from '../shared/agent-utils'
import type { PhaseCategory } from '../shared/agent-utils'
import {
  compactModelLabel,
  evalQuadBezier,
  formatCompactPhaseLabel,
  isSwarmWorkerActive,
  rectOverlapArea,
  renderVerticalDualArrowSvg,
  sanitizeIdPrefix
} from './common'
import type {
  RectBox,
  SwarmCompactDiagramOptions,
  SwarmCycleDiagramOptions,
  SwarmCycleDiagramResult
} from './common'

interface SwarmNodeBox {
  id: string
  member: SwarmMember
  isCoordinator: boolean
  cx: number
  cy: number
  w: number
  h: number
  phase: PhaseCategory
}

interface SwarmDirectedEdge {
  from: string
  to: string
  count: number
  firstSeq: number
  lastSeq: number
  lastKind: BoardMessage['kind']
  lastText: string
}

interface RankedSwarmWorker {
  member: SwarmMember
  phase: PhaseCategory
  index: number
}

interface CollectedSwarmParticipants {
  coordinatorMember: SwarmMember | null
  workerPool: SwarmMember[]
  rankedWorkers: RankedSwarmWorker[]
  activeWorkerCount: number
  retiredWorkerCount: number
}

/**
 * Collects Swarm participants (excluding parallel subagents) and orders workers
 * deterministically by `(phaseOrderWeight ASC, member.name.localeCompare ASC, index ASC)`.
 * Never sorts by `lastReadSeq` or board activity so nodes stay anchored as messages arrive.
 */
function collectAndRankSwarmWorkers(
  members: readonly SwarmMember[],
  sortedMessages: readonly BoardMessage[],
  isLive: boolean,
  showRetired: boolean
): CollectedSwarmParticipants {
  const parallelLower = new Set<string>()
  for (const m of members) {
    if (m.memberOrigin === 'parallel') {
      parallelLower.add(m.name.toLowerCase())
    }
  }

  const swarmOnlyMembers = members.filter((m) => m.memberOrigin !== 'parallel')
  const coordinatorMember =
    swarmOnlyMembers.find((m) => isOrchestratorOrCoordinator(m)) ??
    members.find((m) => isOrchestratorOrCoordinator(m)) ??
    null

  const workerList: SwarmMember[] = swarmOnlyMembers.filter((m) => m !== coordinatorMember)
  const knownLower = new Set<string>()
  if (coordinatorMember) knownLower.add(coordinatorMember.name.toLowerCase())
  knownLower.add('coordinator')
  knownLower.add('orchestrator')
  for (const w of workerList) {
    knownLower.add(w.name.toLowerCase())
  }

  // Include non-coordinator board speakers if they were not listed in members
  for (const msg of sortedMessages) {
    const agent = msg.agent.trim()
    const lower = agent.toLowerCase()
    if (!agent || knownLower.has(lower) || parallelLower.has(lower) || BROADCAST_TARGETS.has(lower)) {
      continue
    }
    knownLower.add(lower)
    workerList.push({
      name: agent,
      conversationId: '',
      role: 'worker',
      phase: 'unknown',
      wakeMode: '',
      model: '',
      workspaceMode: 'inherit',
      workspacePath: null,
      waitSince: 0,
      lastReadSeq: msg.seq,
      killed: false
    })
  }

  const activeWorkers = workerList.filter((m) => isSwarmWorkerActive(m))
  const retiredWorkers = workerList.filter((m) => !isSwarmWorkerActive(m))
  const activeWorkerCount = activeWorkers.length
  const retiredWorkerCount = retiredWorkers.length

  const workerPool =
    isLive && !showRetired && activeWorkerCount > 0 ? activeWorkers : workerList

  const rankedWorkers = workerPool
    .map((member, index) => ({
      member,
      phase: classifyMemberPhase(member),
      index
    }))
    .sort((a, b) => {
      const pDiff = phaseOrderWeight(a.phase) - phaseOrderWeight(b.phase)
      if (pDiff !== 0) return pDiff
      const nameDiff = a.member.name.localeCompare(b.member.name)
      if (nameDiff !== 0) return nameDiff
      return a.index - b.index
    })

  return {
    coordinatorMember,
    workerPool,
    rankedWorkers,
    activeWorkerCount,
    retiredWorkerCount
  }
}

function rectBorderPoint(
  node: SwarmNodeBox,
  targetX: number,
  targetY: number,
  normalOffset = 0
): { x: number; y: number } {
  const dx = targetX - node.cx
  const dy = targetY - node.cy
  const len = Math.hypot(dx, dy)
  if (len < 1e-3) {
    return { x: node.cx, y: node.cy }
  }
  const ux = dx / len
  const uy = dy / len
  const nx = -uy
  const ny = ux

  const halfW = node.w / 2 + 2
  const halfH = node.h / 2 + 2
  const tx = Math.abs(ux) > 1e-6 ? halfW / Math.abs(ux) : Number.POSITIVE_INFINITY
  const ty = Math.abs(uy) > 1e-6 ? halfH / Math.abs(uy) : Number.POSITIVE_INFINITY
  const t = Math.min(tx, ty)

  // Shift anchor slightly along normal (clamped inside box half-extent) for clean parallel spacing
  const clampedShift = Math.max(-14, Math.min(14, normalOffset))
  const bx = node.cx + ux * t + nx * clampedShift
  const by = node.cy + uy * t + ny * clampedShift
  return {
    x: Math.round(bx * 10) / 10,
    y: Math.round(by * 10) / 10
  }
}

/**
 * Renders the Swarm Collaborative Cycle architecture diagram:
 * - Subtle dashed collaboration ring + central `BOARD · N POSTS` pill;
 * - Crowned golden `@coordinator` at the top center;
 * - Active-first Swarm workers (hiding retired/killed workers when live unless `showRetired: true`),
 *   stably positioned by `(phaseOrderWeight ASC, name ASC)` so workers never jump on new posts;
 * - Single merged outward-curved Bezier arc per pair `{min(A,B), max(A,B)}` (max 6 edges)
 *   with `marker-start` + `marker-end` for bidirectional exchanges (`⇄`) and collision-free labels
 *   that never cover the central `BOARD` pill or agent cards.
 */
export function renderSwarmCycleDiagramSvg(
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  plan: SwarmPlan | null,
  options?: SwarmCycleDiagramOptions
): SwarmCycleDiagramResult {
  const p = sanitizeIdPrefix(options?.idPrefix, 'swm')
  const isLive = Boolean(options?.isLive)
  const showRetired = Boolean(options?.showRetired)
  const maxWorkers = Math.min(6, Math.max(1, Math.floor(options?.maxWorkers ?? 6)))

  const sortedMessages = [...messages].sort((a, b) => a.seq - b.seq)

  const {
    coordinatorMember,
    rankedWorkers,
    activeWorkerCount,
    retiredWorkerCount
  } = collectAndRankSwarmWorkers(members, sortedMessages, isLive, showRetired)

  const latestMsgByAgent = new Map<string, BoardMessage>()
  for (const msg of sortedMessages) {
    const fromLower = msg.agent.trim().toLowerCase()
    if (fromLower) {
      latestMsgByAgent.set(fromLower, msg)
    }
  }

  const visibleWorkers = rankedWorkers.slice(0, maxWorkers)
  const hiddenWorkers = Math.max(0, rankedWorkers.length - visibleWorkers.length)
  const n = visibleWorkers.length

  // Responsive ring geometry adapted cleanly to 0..6 workers
  const coordMemberResolved: SwarmMember = coordinatorMember ?? {
    name: 'coordinator',
    conversationId: '',
    role: 'coordinator',
    phase: isLive ? 'working' : 'unknown',
    wakeMode: '',
    model: '',
    workspaceMode: 'inherit',
    workspacePath: null,
    waitSince: 0,
    lastReadSeq: 0,
    killed: false
  }

  const coordHasLiveExtras =
    isLive &&
    (normalizeSkills(coordMemberResolved.activeSkills, 2).length > 0 ||
      Boolean(formatActivitySnippet(coordMemberResolved.currentActivity, 24)))

  const coordBox: SwarmNodeBox = {
    id: coordMemberResolved.name,
    member: coordMemberResolved,
    isCoordinator: true,
    cx: 320,
    cy: coordHasLiveExtras ? 48 : 44,
    w: coordHasLiveExtras ? 204 : 176,
    h: coordHasLiveExtras ? 72 : 60,
    phase: classifyMemberPhase(coordMemberResolved)
  }

  const workerW = n <= 3 ? 172 : 160
  const workerH = n <= 3 ? 74 : 68

  let svgHeight = 325
  let ringCy = 172
  let ringRx = 205
  let ringRy = 118
  let pillCy = 148
  let workerCenters: Array<{ cx: number; cy: number }> = []

  if (n === 0) {
    svgHeight = 228
    ringCy = 130
    ringRx = 165
    ringRy = 76
    pillCy = 138
    workerCenters = []
  } else if (n === 1) {
    svgHeight = 315
    ringCy = 152
    ringRx = 180
    ringRy = 104
    pillCy = 148
    workerCenters = [{ cx: 320, cy: 252 }]
  } else if (n === 2) {
    svgHeight = 326
    ringCy = 170
    ringRx = 205
    ringRy = 118
    pillCy = 138
    workerCenters = [
      { cx: 108, cy: 204 },
      { cx: 532, cy: 204 }
    ]
  } else if (n === 3) {
    svgHeight = 356
    ringCy = 178
    ringRx = 214
    ringRy = 130
    pillCy = 162
    workerCenters = [
      { cx: 106, cy: 174 },
      { cx: 534, cy: 174 },
      { cx: 320, cy: 294 }
    ]
  } else if (n === 4) {
    svgHeight = 378
    ringCy = 194
    ringRx = 222
    ringRy = 146
    pillCy = 182
    workerCenters = [
      { cx: 98, cy: 158 },
      { cx: 542, cy: 158 },
      { cx: 152, cy: 312 },
      { cx: 488, cy: 312 }
    ]
  } else if (n === 5) {
    svgHeight = 408
    ringCy = 202
    ringRx = 224
    ringRy = 154
    pillCy = 186
    workerCenters = [
      { cx: 98, cy: 152 },
      { cx: 542, cy: 152 },
      { cx: 112, cy: 286 },
      { cx: 320, cy: 344 },
      { cx: 528, cy: 286 }
    ]
  } else {
    svgHeight = 418
    ringCy = 206
    ringRx = 226
    ringRy = 158
    pillCy = 192
    workerCenters = [
      { cx: 96, cy: 142 },
      { cx: 544, cy: 142 },
      { cx: 96, cy: 262 },
      { cx: 544, cy: 262 },
      { cx: 214, cy: 354 },
      { cx: 426, cy: 354 }
    ]
  }

  if (hiddenWorkers > 0) {
    svgHeight += 28
  }

  const workerBoxes: SwarmNodeBox[] = visibleWorkers.map((item, idx) => ({
    id: item.member.name,
    member: item.member,
    isCoordinator: false,
    cx: workerCenters[idx].cx,
    cy: workerCenters[idx].cy,
    w: workerW,
    h: workerH,
    phase: item.phase
  }))

  const allNodes: SwarmNodeBox[] = [coordBox, ...workerBoxes]
  const nodeByLower = new Map<string, SwarmNodeBox>()
  nodeByLower.set('coordinator', coordBox)
  nodeByLower.set('orchestrator', coordBox)
  for (const node of allNodes) {
    nodeByLower.set(node.id.toLowerCase(), node)
  }

  // Aggregate directed edges between visible nodes from board.jsonl
  const edgeMap = new Map<string, SwarmDirectedEdge>()
  let latestExchange: {
    seq: number
    from: string
    to: string
    kind: BoardMessage['kind']
    text: string
  } | null = null

  for (const msg of sortedMessages) {
    const fromNode = nodeByLower.get(msg.agent.trim().toLowerCase())
    if (!fromNode) continue

    const resolvedTargets: SwarmNodeBox[] = []
    const seenTargets = new Set<string>()
    for (const rawTarget of msg.mentions) {
      const cleaned = rawTarget.trim()
      const lower = cleaned.toLowerCase()
      if (!cleaned || BROADCAST_TARGETS.has(lower)) continue
      const targetNode = nodeByLower.get(lower)
      if (!targetNode || targetNode.id === fromNode.id || seenTargets.has(targetNode.id)) continue
      seenTargets.add(targetNode.id)
      resolvedTargets.push(targetNode)
    }

    // Worker update without explicit @mention reports back to coordinator
    if (resolvedTargets.length === 0 && !fromNode.isCoordinator) {
      resolvedTargets.push(coordBox)
    }

    for (const targetNode of resolvedTargets) {
      const key = `${fromNode.id}->${targetNode.id}`
      const existing = edgeMap.get(key)
      if (existing) {
        existing.count += 1
        existing.lastSeq = msg.seq
        existing.lastKind = msg.kind
        existing.lastText = msg.text
      } else {
        edgeMap.set(key, {
          from: fromNode.id,
          to: targetNode.id,
          count: 1,
          firstSeq: msg.seq,
          lastSeq: msg.seq,
          lastKind: msg.kind,
          lastText: msg.text
        })
      }
      latestExchange = {
        seq: msg.seq,
        from: fromNode.id,
        to: targetNode.id,
        kind: msg.kind,
        text: msg.text
      }
    }
  }

  // Merge bidirectional edges into 1 clean arc per unordered pair {min(A,B), max(A,B)}
  interface SwarmPairEdge {
    pairKey: string
    from: string
    to: string
    isBidirectional: boolean
    isReturnLatest: boolean
    totalCount: number
    lastSeq: number
    lastKind: BoardMessage['kind']
  }

  const pairEdges: SwarmPairEdge[] = []
  const visitedPairs = new Set<string>()
  let bidirectionalPairs = 0

  for (const edge of edgeMap.values()) {
    const pairKey = [edge.from, edge.to].sort().join('<->')
    if (visitedPairs.has(pairKey)) continue
    visitedPairs.add(pairKey)

    const rev = edgeMap.get(`${edge.to}->${edge.from}`) ?? null
    if (rev) {
      bidirectionalPairs += 1
      const latest = edge.lastSeq >= rev.lastSeq ? edge : rev
      const other = latest === edge ? rev : edge
      const isReturnLatest =
        latest.firstSeq > other.firstSeq ||
        (latest.firstSeq === other.firstSeq && latest.from.localeCompare(latest.to) > 0)
      pairEdges.push({
        pairKey,
        from: latest.from,
        to: latest.to,
        isBidirectional: true,
        isReturnLatest,
        totalCount: edge.count + rev.count,
        lastSeq: latest.lastSeq,
        lastKind: latest.lastKind
      })
    } else {
      pairEdges.push({
        pairKey,
        from: edge.from,
        to: edge.to,
        isBidirectional: false,
        isReturnLatest: false,
        totalCount: edge.count,
        lastSeq: edge.lastSeq,
        lastKind: edge.lastKind
      })
    }
  }

  // Keep at most 6 most recent pair edges, rendered oldest-to-newest so latest sits on top
  const visiblePairEdges = [...pairEdges]
    .sort((a, b) => {
      if (b.lastSeq !== a.lastSeq) return b.lastSeq - a.lastSeq
      return b.totalCount - a.totalCount
    })
    .slice(0, 6)
    .reverse()

  const latestPairKey = latestExchange
    ? [latestExchange.from, latestExchange.to].sort().join('<->')
    : null

  const nodeById = new Map<string, SwarmNodeBox>()
  for (const node of allNodes) {
    nodeById.set(node.id, node)
  }

  // Use orient="auto-start-reverse" so marker-start & marker-end render crisp double-headed arcs
  const defsHtml = [
    '<defs>',
    `<marker id="${p}-s-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#f59e0b"/>',
    '</marker>',
    `<marker id="${p}-s-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#60a5fa"/>',
    '</marker>',
    `<marker id="${p}-s-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#f472b6"/>',
    '</marker>',
    `<marker id="${p}-s-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#4ade80"/>',
    '</marker>',
    '</defs>'
  ].join('')

  const boardForbidden: RectBox = {
    x1: 320 - 96,
    y1: pillCy - 42,
    x2: 320 + 96,
    y2: pillCy + 42
  }
  const nodeForbiddenZones: RectBox[] = allNodes.map((node) => ({
    x1: node.cx - node.w / 2 - 6,
    y1: node.cy - node.h / 2 - 6,
    x2: node.cx + node.w / 2 + 6,
    y2: node.cy + node.h / 2 + 6
  }))
  const placedLabelZones: RectBox[] = []

  const edgeSvgParts: string[] = []
  const labelSvgParts: string[] = []
  let centralChordCounter = 0

  for (const edge of visiblePairEdges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    if (!fromNode || !toNode) continue

    const isCoordEdge = fromNode.isCoordinator || toNode.isCoordinator
    const isLatest = edge.pairKey === latestPairKey

    // Semantic color based on latest exchange on this pair
    let strokeColor = '#60a5fa'
    let markerId = `${p}-s-blue`

    if (edge.lastKind === 'done') {
      strokeColor = '#4ade80'
      markerId = `${p}-s-green`
    } else if (edge.lastKind === 'brief' || isCoordEdge) {
      strokeColor = '#f59e0b'
      markerId = `${p}-s-amber`
    } else if (edge.isReturnLatest) {
      strokeColor = '#f472b6'
      markerId = `${p}-s-pink`
    }

    // Animate ONLY the latest active exchange when live (0% CPU when idle/finished)
    const animCls = isLive && isLatest ? ' class="anim-flow"' : ''

    const startPt = rectBorderPoint(fromNode, toNode.cx, toNode.cy, 0)
    const endPt = rectBorderPoint(toNode, fromNode.cx, fromNode.cy, 0)
    const dx = endPt.x - startPt.x
    const dy = endPt.y - startPt.y
    const dist = Math.max(1, Math.hypot(dx, dy))
    const nx = -dy / dist
    const ny = dx / dist
    const midX = (startPt.x + endPt.x) / 2
    const midY = (startPt.y + endPt.y) / 2

    // Bend radially OUTWARD away from ring center (320, ringCy) and central BOARD box
    const outDot = (midX - 320) * nx + (midY - ringCy) * ny
    let sign: number
    let curveOffset: number

    if (Math.abs(outDot) < 14) {
      // Chord cuts near the center (e.g. top coordinator -> bottom worker): swing strongly around BOARD
      if (Math.abs(midX - 320) > 6) {
        const wantRight = midX > 320 ? 1 : -1
        sign = nx * wantRight >= 0 ? 1 : -1
      } else {
        const wantRight = centralChordCounter % 2 === 0 ? 1 : -1
        centralChordCounter += 1
        sign = nx * wantRight >= 0 ? 1 : -1
      }
      curveOffset = sign * Math.max(138, Math.min(205, dist * 0.54))
    } else {
      sign = outDot >= 0 ? 1 : -1
      curveOffset = sign * Math.min(82, Math.max(34, dist * 0.24))
    }

    let ctrlX = midX + nx * curveOffset
    let ctrlY = midY + ny * curveOffset

    // Push control point further outward if the Bezier curve touches the BOARD exclusion zone
    for (let iter = 0; iter < 4; iter += 1) {
      let hitsBoard = false
      for (const t of [0.25, 0.4, 0.5, 0.6, 0.75]) {
        const pt = evalQuadBezier(startPt.x, startPt.y, ctrlX, ctrlY, endPt.x, endPt.y, t)
        if (
          pt.x > boardForbidden.x1 &&
          pt.x < boardForbidden.x2 &&
          pt.y > boardForbidden.y1 &&
          pt.y < boardForbidden.y2
        ) {
          hitsBoard = true
          break
        }
      }
      if (!hitsBoard) break
      if (Math.abs(nx) >= Math.abs(ny)) {
        ctrlX += nx * sign * 52
        ctrlY += ny * sign * 52
      } else {
        const pushRight = ctrlX >= 320 ? 1 : -1
        ctrlX += pushRight * 62
        ctrlY += ny * sign * 28
      }
    }

    // Keep control point cleanly inside the viewBox
    ctrlX = Math.max(16, Math.min(624, ctrlX))
    ctrlY = Math.max(16, Math.min(svgHeight - 16, ctrlY))

    const pathD = `M ${startPt.x} ${startPt.y} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endPt.x} ${endPt.y}`
    const markerStartAttr = edge.isBidirectional ? ` marker-start="url(#${markerId})"` : ''
    edgeSvgParts.push(
      `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${isLatest ? '2.4' : '1.9'}"${animCls}${markerStartAttr} marker-end="url(#${markerId})"/>`
    )

    // Compact single label per merged pair
    let labelText: string
    if (edge.lastKind === 'done') {
      labelText = edge.isBidirectional
        ? `#${edge.lastSeq} [done] ⇄`
        : `#${edge.lastSeq} [done]`
    } else if (edge.lastKind === 'brief') {
      labelText = edge.isBidirectional
        ? `#${edge.lastSeq} brief ⇄`
        : `#${edge.lastSeq} brief`
    } else if (edge.lastKind === 'stall') {
      labelText = `#${edge.lastSeq} stall`
    } else if (edge.lastKind === 'escalate') {
      labelText = `#${edge.lastSeq} escalate`
    } else if (edge.isBidirectional) {
      labelText = edge.totalCount > 2 ? `#${edge.lastSeq} ⇄ (${edge.totalCount}×)` : `#${edge.lastSeq} ⇄`
    } else if (edge.totalCount > 1) {
      labelText = `#${edge.lastSeq} (${edge.totalCount}×)`
    } else {
      labelText = `#${edge.lastSeq}`
    }

    const pillW = Math.max(54, Math.min(126, Math.round(labelText.length * 6.3 + 16)))
    const pillH = 20
    const idealPt = evalQuadBezier(startPt.x, startPt.y, ctrlX, ctrlY, endPt.x, endPt.y, 0.5)

    // Search collision-free placement against BOARD zone, node cards, and already-placed pills
    let bestLx = Math.max(pillW / 2 + 6, Math.min(634 - pillW / 2, idealPt.x))
    let bestLy = Math.max(14, Math.min(svgHeight - 14, idealPt.y))
    let bestCost = Number.POSITIVE_INFINITY

    const tSamples = [0.5, 0.42, 0.58, 0.34, 0.66]
    const nOffsets = [0, sign * 14, -sign * 14, sign * 26, -sign * 26, sign * 38, -sign * 38]

    for (const t of tSamples) {
      const base = evalQuadBezier(startPt.x, startPt.y, ctrlX, ctrlY, endPt.x, endPt.y, t)
      for (const nOff of nOffsets) {
        const candX = Math.max(pillW / 2 + 6, Math.min(634 - pillW / 2, base.x + nx * nOff))
        const candY = Math.max(14, Math.min(svgHeight - 14, base.y + ny * nOff))
        const candBox: RectBox = {
          x1: candX - pillW / 2,
          y1: candY - pillH / 2,
          x2: candX + pillW / 2,
          y2: candY + pillH / 2
        }

        let cost = rectOverlapArea(candBox, boardForbidden) * 14
        for (const nz of nodeForbiddenZones) {
          cost += rectOverlapArea(candBox, nz) * 10
        }
        for (const pz of placedLabelZones) {
          cost += rectOverlapArea(candBox, pz) * 8
        }
        cost += Math.hypot(candX - idealPt.x, candY - idealPt.y) * 0.04

        if (cost < bestCost) {
          bestCost = cost
          bestLx = candX
          bestLy = candY
          if (cost < 0.5) break
        }
      }
      if (bestCost < 0.5) break
    }

    placedLabelZones.push({
      x1: bestLx - pillW / 2 - 4,
      y1: bestLy - pillH / 2 - 4,
      x2: bestLx + pillW / 2 + 4,
      y2: bestLy + pillH / 2 + 4
    })

    const dirSym = edge.isBidirectional ? '⇄' : '→'
    labelSvgParts.push(
      `<g class="flow-edge-hit" data-jump-seq="${edge.lastSeq}" role="button" tabindex="0">`,
      `<title>Jump to #${edge.lastSeq} (@${escapeHtml(edge.from)} ${dirSym} @${escapeHtml(edge.to)})</title>`,
      `<rect x="${(bestLx - pillW / 2).toFixed(1)}" y="${(bestLy - 10).toFixed(1)}" width="${pillW}" height="${pillH}" rx="10" fill="var(--orca-card, #0f172a)" stroke="${strokeColor}" stroke-opacity="0.6" stroke-width="1"/>`,
      `<text x="${bestLx.toFixed(1)}" y="${(bestLy + 3.5).toFixed(1)}" text-anchor="middle" fill="${strokeColor}" font-size="10" font-weight="700">${escapeHtml(labelText)}</text>`,
      '</g>'
    )
  }

  // Render Coordinator + Worker cards
  const cardSvgParts: string[] = []
  for (const node of allNodes) {
    const x = Math.round(node.cx - node.w / 2)
    const y = Math.round(node.cy - node.h / 2)
    const isDone = node.phase === 'done'
    const isWorking = node.phase === 'working'
    const isWaiting = node.phase === 'waiting'
    const palette = pickBeePalette(node.id, node.member.role, isDone)

    const accentColor = node.isCoordinator
      ? '#f59e0b'
      : isDone
        ? '#4ade80'
        : palette.body
    const fillBg = node.isCoordinator
      ? 'rgba(245,158,11,0.13)'
      : isDone
        ? 'rgba(74,222,128,0.08)'
        : isWorking
          ? 'rgba(56,189,248,0.10)'
          : isWaiting
            ? 'rgba(244,114,182,0.10)'
            : 'rgba(148,163,184,0.08)'
    const strokeCol = node.isCoordinator
      ? 'rgba(245,158,11,0.65)'
      : isDone
        ? 'rgba(74,222,128,0.5)'
        : isWorking
          ? 'rgba(56,189,248,0.6)'
          : isWaiting
            ? 'rgba(244,114,182,0.6)'
            : 'rgba(148,163,184,0.4)'

    const shortModel = compactModelLabel(node.member.model || '', 17)
    const handleText = `@${truncateLine(node.id, node.isCoordinator ? 14 : 13)}`

    if (node.isCoordinator) {
      const clickableAttr = coordinatorMember
        ? ` class="flow-node-hit" data-jump-member="${escapeHtml(node.id)}" role="button" tabindex="0"`
        : ''
      const coordSkills = isLive && !isDone ? normalizeSkills(node.member.activeSkills, 2) : []
      const coordActivity =
        isLive && !isDone ? formatActivitySnippet(node.member.currentActivity, 26) : ''
      const coordSkillLine =
        coordSkills.length > 0 ? `⚡ ${truncateLine(coordSkills.join(' · '), 20)}` : ''
      const coordSubLine = coordSkillLine || shortModel || 'Coordinator'
      const coordSubColor = coordSkillLine ? '#c7d2fe' : '#cbd5e1'
      const coordBottomLine = coordActivity
        ? `▸ ${truncateLine(coordActivity, 25)}`
        : coordSkillLine
          ? shortModel || 'Coordinator'
          : ''
      const coordBottomColor = coordActivity ? '#7dd3fc' : '#94a3b8'

      cardSvgParts.push(
        `<g${clickableAttr}>`,
        `<title>${escapeHtml(handleText)}${coordActivity ? ` — ${escapeHtml(coordActivity)}` : ''}</title>`,
        `<rect x="${x}" y="${y}" width="${node.w}" height="${node.h}" rx="12" fill="${fillBg}" stroke="${strokeCol}" stroke-width="1.8"/>`,
        renderBeeSvgGroup(node.id, 'coordinator', x + 28, y + (coordHasLiveExtras ? 28 : 31), 26, {
          activeDot: isLive && isWorking
        }),
        `<text x="${x + 50}" y="${y + (coordHasLiveExtras ? 23 : 26)}" fill="currentColor" font-size="13" font-weight="700">${escapeHtml(handleText)}</text>`,
        `<text x="${x + 50}" y="${y + (coordHasLiveExtras ? 38 : 42)}" fill="${coordSubColor}" font-size="10" font-weight="${coordSkillLine ? '600' : '400'}">${escapeHtml(coordSubLine)}</text>`,
        coordBottomLine
          ? `<text x="${x + 12}" y="${y + node.h - 11}" fill="${coordBottomColor}" font-size="9.5" font-weight="${coordActivity ? '500' : '400'}">${escapeHtml(coordBottomLine)}</text>`
          : '',
        '</g>'
      )
    } else {
      const dotColor = isWorking ? '#4ade80' : isWaiting ? '#fbbf24' : '#94a3b8'
      const topRightHtml = isDone
        ? `<text x="${x + node.w - 11}" y="${y + 16}" text-anchor="end" fill="#4ade80" font-size="10" font-weight="700">✓</text>`
        : `<circle cx="${x + node.w - 14}" cy="${y + 14}" r="4.2" fill="${dotColor}"${isLive && isWorking ? ' class="anim-pulse"' : ''}/>`

      const isActiveWorker = isWorking || isWaiting
      const workerSkills = isLive && isActiveWorker ? normalizeSkills(node.member.activeSkills, 2) : []
      const workerActivity =
        isLive && isActiveWorker
          ? formatActivitySnippet(node.member.currentActivity, n <= 3 ? 21 : 19)
          : ''

      const statusText = isDone
        ? shortModel || 'Done'
        : isWorking
          ? shortModel
            ? `Working · ${truncateLine(shortModel, 11)}`
            : 'Working'
          : isWaiting
            ? shortModel
              ? `Waiting · ${truncateLine(shortModel, 11)}`
              : 'Waiting'
            : shortModel || 'Idle'

      const subLineText =
        workerSkills.length > 0
          ? `⚡ ${truncateLine(workerSkills.join(', '), n <= 3 ? 17 : 15)}`
          : statusText
      const subLineColor = workerSkills.length > 0 ? '#c7d2fe' : accentColor

      const lastMsg = latestMsgByAgent.get(node.id.toLowerCase())
      const rawLine =
        (lastMsg ? summarizeBubbleText(lastMsg.text, 34) : '') ||
        node.member.taskBrief?.trim() ||
        getPlanTaskSafe(plan, node.id) ||
        (isDone ? 'Done' : 'On swarm board')
      const summaryLine = workerActivity
        ? `▸ ${truncateLine(workerActivity, n <= 3 ? 21 : 19)}`
        : truncateLine(rawLine, n <= 3 ? 23 : 21)
      const summaryColor = workerActivity ? '#7dd3fc' : '#cbd5e1'

      cardSvgParts.push(
        `<g class="flow-node-hit" data-jump-member="${escapeHtml(node.id)}" role="button" tabindex="0">`,
        `<title>${escapeHtml(handleText)} — ${escapeHtml(workerActivity || rawLine)}</title>`,
        `<rect x="${x}" y="${y}" width="${node.w}" height="${node.h}" rx="12" fill="${fillBg}" stroke="${strokeCol}" stroke-width="1.6"/>`,
        topRightHtml,
        renderBeeSvgGroup(node.id, node.member.role || 'worker', x + 24, y + 27, 23, {
          retired: isDone
        }),
        `<text x="${x + 43}" y="${y + 24}" fill="currentColor" font-size="11.5" font-weight="700">${escapeHtml(handleText)}</text>`,
        `<text x="${x + 43}" y="${y + 38}" fill="${subLineColor}" font-size="9.5" font-weight="600">${escapeHtml(subLineText)}</text>`,
        `<text x="${x + 12}" y="${y + node.h - 13}" fill="${summaryColor}" font-size="10">${escapeHtml(summaryLine)}</text>`,
        '</g>'
      )
    }
  }

  const postCount =
    typeof options?.totalMessageCount === 'number' && Number.isFinite(options.totalMessageCount)
      ? Math.max(sortedMessages.length, Math.round(options.totalMessageCount))
      : sortedMessages.length
  const boardTitle = `BOARD · ${postCount} ${postCount === 1 ? 'POST' : 'POSTS'}`
  const boardSub =
    bidirectionalPairs > 0
      ? '⇄ cycle debate'
      : postCount > 0
        ? '⇄ cycle board'
        : 'awaiting posts'

  const centralPillHtml = [
    `<rect x="248" y="${pillCy - 22}" width="144" height="44" rx="22" fill="rgba(245,158,11,0.10)" stroke="rgba(245,158,11,0.42)" stroke-width="1.3"/>`,
    `<text x="320" y="${pillCy - 3}" text-anchor="middle" fill="#fbbf24" font-size="10.5" font-weight="700">${escapeHtml(boardTitle)}</text>`,
    `<text x="320" y="${pillCy + 11}" text-anchor="middle" fill="#cbd5e1" font-size="9.5">${escapeHtml(boardSub)}</text>`
  ].join('')

  const emptyWorkersHint =
    n === 0
      ? '<text x="320" y="204" text-anchor="middle" fill="#94a3b8" font-size="11">Waiting for workers to join the cycle</text>'
      : ''

  const overflowWorkersHtml =
    hiddenWorkers > 0
      ? [
          `<rect x="248" y="${svgHeight - 28}" width="144" height="21" rx="10" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.35)"/>`,
          `<text x="320" y="${svgHeight - 14}" text-anchor="middle" fill="#cbd5e1" font-size="10" font-weight="600">+${hiddenWorkers} ${hiddenWorkers === 1 ? 'more worker' : 'more workers'}</text>`
        ].join('')
      : ''

  const svgHtml = [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${svgHeight}" role="img" aria-label="Swarm Collaborative Cycle diagram with ${n} workers and ${postCount} posts">`,
    defsHtml,
    `<ellipse cx="320" cy="${ringCy}" rx="${ringRx}" ry="${ringRy}" fill="none" stroke="rgba(245,158,11,0.16)" stroke-width="1.5" stroke-dasharray="5 5"/>`,
    centralPillHtml,
    edgeSvgParts.join(''),
    cardSvgParts.join(''),
    labelSvgParts.join(''),
    emptyWorkersHint,
    overflowWorkersHtml,
    '</svg>'
  ].join('')

  const latestExchangeText = latestExchange
    ? `Latest: #${latestExchange.seq} @${latestExchange.from} → @${latestExchange.to}`
    : postCount > 0
      ? `${postCount} ${postCount === 1 ? 'post' : 'posts'} on board`
      : 'No exchanges yet'

  const legendHtml = [
    '<div class="flow-legend-bar">',
    '<div class="flow-legend-items">',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#f59e0b"></span>brief / verdict</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#60a5fa"></span>⇄ peer back-and-forth</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#f472b6"></span>counterpoint / review</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#4ade80"></span>[done]</span>',
    '</div>',
    `<span class="flow-legend-latest">${escapeHtml(latestExchangeText)}</span>`,
    '</div>'
  ].join('')

  return {
    svgHtml,
    legendHtml,
    latestExchangeText,
    activeWorkerCount,
    retiredWorkerCount
  }
}

/**
 * Renders a crisp, readable HTML+SVG Swarm Collaborative Cycle diagram for narrow
 * sidebars (`< 440px`, down to `219px`):
 * - Golden `@coordinator` card on top;
 * - Vertical `⇄` connector into a central `BOARD · N POSTS · ⇄ cycle debate` bar
 *   with up to 3 clickable exchange chips (`data-jump-seq`);
 * - Left amber/blue `.compact-cycle-rail` connecting clickable Swarm worker cards
 *   (strictly excluding `memberOrigin === 'parallel'`, stably ordered by phase + name).
 */
export function renderSwarmCycleDiagramCompactHtml(
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  plan: SwarmPlan | null,
  options?: SwarmCompactDiagramOptions
): string {
  const isLive = Boolean(options?.isLive)
  const showRetired = Boolean(options?.showRetired)
  const sortedMessages = [...messages].sort((a, b) => a.seq - b.seq)

  const {
    coordinatorMember,
    workerPool,
    rankedWorkers,
    activeWorkerCount,
    retiredWorkerCount
  } = collectAndRankSwarmWorkers(members, sortedMessages, isLive, showRetired)

  const coordResolved: SwarmMember = coordinatorMember ?? {
    name: 'coordinator',
    conversationId: '',
    role: 'coordinator',
    phase: isLive ? 'working' : 'unknown',
    wakeMode: '',
    model: '',
    workspaceMode: 'inherit',
    workspacePath: null,
    waitSince: 0,
    lastReadSeq: 0,
    killed: false
  }

  const coordId = coordResolved.name
  const coordPhase = classifyMemberPhase(coordResolved)
  const coordModel = formatModelLabel(coordResolved.model || '')

  const memberNameByLower = new Map<string, string>()
  memberNameByLower.set('coordinator', coordId)
  memberNameByLower.set('orchestrator', coordId)
  memberNameByLower.set(coordId.toLowerCase(), coordId)
  for (const w of workerPool) {
    memberNameByLower.set(w.name.toLowerCase(), w.name)
  }

  const latestMsgByAgent = new Map<string, BoardMessage>()
  const directedEdges = new Map<
    string,
    { from: string; to: string; count: number; lastSeq: number; lastKind: BoardMessage['kind'] }
  >()

  for (const msg of sortedMessages) {
    const fromLower = msg.agent.trim().toLowerCase()
    const fromName = memberNameByLower.get(fromLower)
    if (fromLower) {
      latestMsgByAgent.set(fromLower, msg)
    }
    if (!fromName) continue

    const isFromCoord = fromName.toLowerCase() === coordId.toLowerCase()
    const resolvedTargets: string[] = []
    const seenTargets = new Set<string>()
    for (const rawTarget of msg.mentions) {
      const cleaned = rawTarget.trim()
      const lower = cleaned.toLowerCase()
      if (!cleaned || BROADCAST_TARGETS.has(lower)) continue
      const targetName = memberNameByLower.get(lower)
      if (!targetName || targetName.toLowerCase() === fromName.toLowerCase() || seenTargets.has(targetName)) {
        continue
      }
      seenTargets.add(targetName)
      resolvedTargets.push(targetName)
    }

    if (resolvedTargets.length === 0 && !isFromCoord) {
      resolvedTargets.push(coordId)
    }

    for (const targetName of resolvedTargets) {
      const key = `${fromName}->${targetName}`
      const existing = directedEdges.get(key)
      if (existing) {
        existing.count += 1
        existing.lastSeq = msg.seq
        existing.lastKind = msg.kind
      } else {
        directedEdges.set(key, {
          from: fromName,
          to: targetName,
          count: 1,
          lastSeq: msg.seq,
          lastKind: msg.kind
        })
      }
    }
  }

  // Group directed edges into up to 3 concise, clickable exchange chips (merging A<->B into A ⇄ B)
  interface CompactExchangeChip {
    from: string
    to: string
    bidirectional: boolean
    count: number
    lastSeq: number
    lastKind: BoardMessage['kind']
  }

  const chips: CompactExchangeChip[] = []
  const visitedPairs = new Set<string>()
  let bidirectionalPairs = 0

  for (const edge of directedEdges.values()) {
    const rev = directedEdges.get(`${edge.to}->${edge.from}`)
    if (rev) {
      const pairKey = [edge.from, edge.to].sort().join('<->')
      if (visitedPairs.has(pairKey)) continue
      visitedPairs.add(pairKey)
      bidirectionalPairs += 1
      const latest = edge.lastSeq >= rev.lastSeq ? edge : rev
      chips.push({
        from: latest.from,
        to: latest.to,
        bidirectional: true,
        count: edge.count + rev.count,
        lastSeq: latest.lastSeq,
        lastKind: latest.lastKind
      })
    } else {
      chips.push({
        from: edge.from,
        to: edge.to,
        bidirectional: false,
        count: edge.count,
        lastSeq: edge.lastSeq,
        lastKind: edge.lastKind
      })
    }
  }

  chips.sort((a, b) => b.lastSeq - a.lastSeq)
  const topChips = chips.slice(0, 3)

  const postCount =
    typeof options?.totalMessageCount === 'number' && Number.isFinite(options.totalMessageCount)
      ? Math.max(sortedMessages.length, Math.round(options.totalMessageCount))
      : sortedMessages.length
  const boardTitle = `BOARD · ${postCount} ${postCount === 1 ? 'POST' : 'POSTS'}`
  const boardSub =
    bidirectionalPairs > 0
      ? '⇄ cycle debate'
      : postCount > 0
        ? '⇄ cycle board'
        : 'awaiting posts'

  const coordSkillsHtml =
    isLive && coordPhase !== 'done' ? renderSkillBadgesHtml(coordResolved.activeSkills, 2) : ''
  const coordActivityHtml =
    isLive && coordPhase !== 'done' ? renderActivityLineHtml(coordResolved.currentActivity, 72) : ''

  const coordInner = [
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg(coordId, 'coordinator', {
      size: 22,
      activeDot: isLive && coordPhase === 'working'
    })}</span>`,
    '<div class="compact-node-heading">',
    `<span class="compact-node-title">@${escapeHtml(coordId)}</span>`,
    `<span class="compact-node-sub">${escapeHtml(coordModel || 'Coordinator')}</span>`,
    '</div>',
    '</div>',
    coordActivityHtml,
    coordSkillsHtml
  ].join('')

  const coordCardHtml = coordinatorMember
    ? `<button type="button" class="compact-flow-node is-orchestrator" data-jump-member="${escapeHtml(coordId)}" title="Open Live Transcript for @${escapeHtml(coordId)}">${coordInner}</button>`
    : `<div class="compact-flow-node is-orchestrator">${coordInner}</div>`

  const connectorHtml = [
    '<div class="compact-flow-connector is-cycle">',
    renderVerticalDualArrowSvg('#f59e0b', '#60a5fa'),
    '<span class="compact-cycle-symbol" aria-hidden="true">⇄</span>',
    '</div>'
  ].join('')

  const chipsHtml =
    topChips.length > 0
      ? `<div class="compact-exchange-chips">${topChips
          .map((chip) => {
            const arrow = chip.bidirectional ? '⇄' : '→'
            const countSuffix = chip.count > 1 ? ` (${chip.count}×)` : ''
            const label = `#${chip.lastSeq} @${truncateLine(chip.from, 14)} ${arrow} @${truncateLine(chip.to, 14)}${countSuffix}`
            const chipCls = chip.bidirectional
              ? 'is-bidir'
              : chip.lastKind === 'done'
                ? 'is-done'
                : ''
            return `<button type="button" class="compact-exchange-chip ${chipCls}" data-jump-seq="${chip.lastSeq}" title="Jump to #${chip.lastSeq} on Board">${escapeHtml(label)}</button>`
          })
          .join('')}</div>`
      : ''

  const boardBarHtml = [
    '<div class="compact-mural-bar">',
    '<div class="compact-mural-head">',
    `<span class="compact-mural-title">${escapeHtml(boardTitle)}</span>`,
    `<span class="compact-mural-sub">${escapeHtml(boardSub)}</span>`,
    '</div>',
    chipsHtml,
    '</div>'
  ].join('')

  const workersHtml =
    rankedWorkers.length === 0
      ? '<div class="compact-flow-empty">Waiting for workers to join the cycle</div>'
      : `<div class="compact-cycle-rail">${rankedWorkers
          .map(({ member, phase }) => {
            const isDone = phase === 'done'
            const isWorking = phase === 'working'
            const statusLabel = formatCompactPhaseLabel(phase)
            const modelLabel = formatModelLabel(member.model || '')
            const lastMsg = latestMsgByAgent.get(member.name.toLowerCase())
            const rawBrief =
              member.taskBrief?.trim() ||
              getPlanTaskSafe(plan, member.name) ||
              (lastMsg ? summarizeBubbleText(lastMsg.text, 120) : '')
            const briefText = rawBrief || (isDone ? 'Done' : 'On swarm board')
            const seqLabel = lastMsg ? `#${lastMsg.seq}` : ''
            const isActiveWorker = phase === 'working' || phase === 'waiting'
            const skillsHtml =
              isLive && isActiveWorker ? renderSkillBadgesHtml(member.activeSkills, 2) : ''
            const activityHtml =
              isLive && isActiveWorker ? renderActivityLineHtml(member.currentActivity, 72) : ''

            return [
              '<div class="compact-rail-item">',
              '<span class="compact-rail-mark" aria-hidden="true">⇄</span>',
              `<button type="button" class="compact-flow-node is-swarm is-${phase}" data-jump-member="${escapeHtml(member.name)}" title="@${escapeHtml(member.name)} — ${escapeHtml(briefText)}">`,
              '<div class="compact-node-top">',
              `<span class="compact-node-avatar">${renderBeeAvatarSvg(member.name, member.role || 'worker', {
                size: 20,
                retired: isDone,
                activeDot: isLive && isWorking
              })}</span>`,
              `<span class="compact-node-title">@${escapeHtml(member.name)}</span>`,
              `<span class="fanout-status-badge is-${phase} compact-node-status">${statusLabel}</span>`,
              '</div>',
              `<div class="compact-node-brief">${escapeHtml(briefText)}</div>`,
              activityHtml,
              skillsHtml,
              modelLabel || seqLabel
                ? [
                    '<div class="compact-node-meta">',
                    modelLabel
                      ? `<span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>`
                      : '<span></span>',
                    seqLabel ? `<span class="compact-node-seq">${escapeHtml(seqLabel)}</span>` : '',
                    '</div>'
                  ].join('')
                : '',
              '</button>',
              '</div>'
            ].join('')
          })
          .join('')}</div>`

  const retiredToggleHtml =
    isLive && activeWorkerCount > 0 && retiredWorkerCount > 0
      ? `<div class="wave-pills-bar"><button type="button" class="wave-pill-btn ${showRetired ? 'is-expanded' : ''}" data-toggle-swarm-retired="true" aria-pressed="${showRetired ? 'true' : 'false'}">${escapeHtml(showRetired ? 'Hide retired' : `Show retired (${retiredWorkerCount})`)}</button></div>`
      : ''

  const legendHtml =
    '<div class="compact-flow-legend">⇄ cycle debate · agents review each other on board</div>'

  return [
    `<div class="compact-flow-root is-swarm" role="region" aria-label="Compact Swarm Collaborative Cycle diagram with ${rankedWorkers.length} workers and ${postCount} posts">`,
    coordCardHtml,
    connectorHtml,
    boardBarHtml,
    workersHtml,
    retiredToggleHtml,
    legendHtml,
    '</div>'
  ].join('')
}
