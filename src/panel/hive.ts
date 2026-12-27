import type { BoardMessage, SwarmDetail } from '../protocol'
import {
  buildHandoffGraph,
  buildHiveLayout,
  escapeHtml,
  getFlatTopHexPoints
} from '../panel-format'
import type {
  HandoffGraph,
  HandoffGraphNode,
  HiveHexCell,
  HiveLayout
} from '../panel-format'
import { renderBeeSvgGroup } from '../bee-sprites'
import { summarizeBubbleText } from '../stage-sim'
import {
  REPLAY_INTERVAL_MS,
  formatPhaseStatusLabel,
  isParallelRun,
  sortBoardMessages,
  truncateText
} from './state'
import type { GraphMode, PanelContext } from './types'

export interface HiveController {
  renderGraph(swarm: SwarmDetail): void
  stopReplay(updateDom?: boolean): void
  dispose(): void
}

function computeEdgeGeometry(
  from: HandoffGraphNode,
  to: HandoffGraphNode,
  hasReverse: boolean
): { d: string; labelX: number; labelY: number } {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dist = Math.hypot(dx, dy) || 1
  const ux = dx / dist
  const uy = dy / dist
  const rFrom = from.isCoordinator ? 16 : 13
  const rTo = to.isCoordinator ? 16 : 13

  const sx = from.x + ux * (rFrom + 2)
  const sy = from.y + uy * (rFrom + 2)
  const ex = to.x - ux * (rTo + 6)
  const ey = to.y - uy * (rTo + 6)

  const px = -uy
  const py = ux
  const bend = hasReverse ? 18 : 6
  const cx = (sx + ex) / 2 + px * bend
  const cy = (sy + ey) / 2 + py * bend

  const labelX = 0.25 * sx + 0.5 * cx + 0.25 * ex
  const labelY = 0.25 * sy + 0.5 * cy + 0.25 * ey

  return {
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    labelX: Math.round(labelX * 10) / 10,
    labelY: Math.round(labelY * 10) / 10
  }
}

function buildHiveCellMembersSvg(cell: HiveHexCell): string {
  const count = cell.members.length
  if (count === 0) return ''

  if (cell.isCenter) {
    const coord = cell.members[0]
    return `
      <g class="hive-member-hit" data-graph-member="${escapeHtml(coord.name)}">
        <title>${escapeHtml(coord.name)} (${escapeHtml(cell.label)})</title>
        ${renderBeeSvgGroup(coord.name, 'coordinator', cell.cx, cell.cy - 10, 26, {
          retired: coord.retired,
          activeDot: coord.phase === 'working'
        })}
      </g>
    `
  }

  const cols = count <= 3 ? count : 3
  const rows = Math.ceil(count / cols)
  const beeSize = count <= 2 ? 18 : 15
  const gapX = count <= 2 ? 22 : 18
  const gapY = 17
  const baseY = rows === 1 ? cell.cy + 8 : cell.cy + 1

  const items = cell.members
    .map((m, idx) => {
      const r = Math.floor(idx / cols)
      const c = idx % cols
      const itemsInRow = Math.min(cols, count - r * cols)
      const bx = cell.cx + (c - (itemsInRow - 1) / 2) * gapX
      const by = baseY + r * gapY
      const phaseLabel = m.retired ? 'retired' : formatPhaseStatusLabel(m.phase).toLowerCase()
      return `
        <g class="hive-member-hit" data-graph-member="${escapeHtml(m.name)}">
          <title>@${escapeHtml(m.name)} (${escapeHtml(phaseLabel)})</title>
          ${renderBeeSvgGroup(m.name, m.role, bx, by, beeSize, {
            retired: m.retired,
            activeDot: m.phase === 'working'
          })}
        </g>
      `
    })
    .join('')

  const overflowHtml =
    cell.overflowCount > 0
      ? `<text class="hive-overflow-badge" x="${cell.cx.toFixed(1)}" y="${(cell.cy + cell.radius * 0.72).toFixed(1)}">+${cell.overflowCount}</text>`
      : ''

  return `${items}${overflowHtml}`
}

export function buildHiveSvgMarkup(hive: HiveLayout, idPrefix = 'graph'): string {
  const allCells = [hive.center, ...hive.ring]
  const cellById = new Map(allCells.map((c) => [c.id, c]))
  const msgMarkerId = `${idPrefix}-hive-arrow-msg`
  const waitMarkerId = `${idPrefix}-hive-arrow-wait`

  const hexesSvg = allCells
    .map((cell) => {
      const pts = getFlatTopHexPoints(cell.cx, cell.cy, cell.radius)
      const polyClasses = ['hive-hex-poly']
      if (cell.isCenter) polyClasses.push('is-center')
      if (cell.isMessageSource || cell.isMessageTarget) {
        polyClasses.push('is-msg')
      } else if (cell.status === 'done') {
        polyClasses.push('is-done')
      }

      const labelText = truncateText(cell.label, 16)
      const subText = cell.isCenter
        ? `${cell.doneCount} of ${cell.totalCount} done`
        : `${cell.doneCount}/${cell.totalCount}`

      const textMarkup = cell.isCenter
        ? `
          <text class="hive-hex-title" x="${cell.cx.toFixed(1)}" y="${(cell.cy + 14).toFixed(1)}">${escapeHtml(labelText)}</text>
          <text class="hive-hex-sub" x="${cell.cx.toFixed(1)}" y="${(cell.cy + 25).toFixed(1)}">${escapeHtml(subText)}</text>
        `
        : `
          <text class="hive-hex-title" x="${cell.cx.toFixed(1)}" y="${(cell.cy - 22).toFixed(1)}">${escapeHtml(labelText)}</text>
          <text class="hive-hex-sub" x="${cell.cx.toFixed(1)}" y="${(cell.cy - 12).toFixed(1)}">${escapeHtml(subText)}</text>
        `

      return `
        <g>
          <polygon class="${polyClasses.join(' ')}" points="${pts}" />
          ${textMarkup}
          ${buildHiveCellMembersSvg(cell)}
        </g>
      `
    })
    .join('')

  const edgesSvg = hive.edges
    .map((edge) => {
      const from = cellById.get(edge.fromCellId)
      const to = cellById.get(edge.toCellId)
      if (!from || !to) return ''
      const dx = to.cx - from.cx
      const dy = to.cy - from.cy
      const dist = Math.hypot(dx, dy) || 1
      const ux = dx / dist
      const uy = dy / dist
      const inset = hive.hexRadius * 0.78
      const x1 = from.cx + ux * inset
      const y1 = from.cy + uy * inset
      const x2 = to.cx - ux * (inset + 3)
      const y2 = to.cy - uy * (inset + 3)
      const cls =
        edge.kind === 'message'
          ? 'hive-edge-msg'
          : edge.kind === 'working'
            ? 'hive-edge-work'
            : 'hive-edge-wait'
      const marker =
        edge.kind === 'waiting' ? `url(#${waitMarkerId})` : `url(#${msgMarkerId})`
      return `<line class="${cls}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" marker-end="${marker}" />`
    })
    .join('')

  return `
    <svg class="hive-svg" viewBox="0 0 ${hive.width} ${hive.height}" role="img" aria-label="Swarm hive view">
      <defs>
        <marker id="${msgMarkerId}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-blue)" />
        </marker>
        <marker id="${waitMarkerId}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-muted)" />
        </marker>
      </defs>
      ${hexesSvg}
      ${edgesSvg}
    </svg>
    <div class="graph-legend">
      <span class="legend-item"><span class="legend-line is-done"></span>Completed tasks</span>
      <span class="legend-item"><span class="legend-line is-msg"></span>Message sent</span>
      <span class="legend-item"><span class="legend-line is-wait"></span>Waiting</span>
    </div>
  `
}

export function buildMentionsSvgMarkup(graph: HandoffGraph): string {
  if (graph.nodes.length === 0) {
    return '<div class="muted-note">No agents to display yet.</div>'
  }

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
  const edgeKeySet = new Set(graph.edges.map((e) => `${e.from}->${e.to}`))

  const edgesSvg = graph.edges
    .map((edge) => {
      const from = nodeById.get(edge.from)
      const to = nodeById.get(edge.to)
      if (!from || !to) return ''
      const hasReverse = edgeKeySet.has(`${edge.to}->${edge.from}`)
      const geom = computeEdgeGeometry(from, to, hasReverse)
      const filterTarget = to.isCoordinator && !from.isCoordinator ? from.id : to.id
      const marker = edge.isLatest ? 'url(#mentions-arrow-latest)' : 'url(#mentions-arrow)'
      const title = `${edge.from} → ${edge.to} (${edge.count}×, #${edge.lastSeq})`
      const countPill =
        edge.count > 1 || edge.isLatest
          ? `
            <rect class="mentions-count-bg" x="${(geom.labelX - 8).toFixed(1)}" y="${(geom.labelY - 6).toFixed(1)}" width="16" height="12" rx="6" />
            <text class="mentions-count-text" x="${geom.labelX.toFixed(1)}" y="${geom.labelY.toFixed(1)}">${edge.count}</text>
          `
          : ''
      return `
        <g data-graph-edge-agent="${escapeHtml(filterTarget)}" data-graph-edge-seq="${edge.lastSeq}">
          <title>${escapeHtml(title)}</title>
          <path class="mentions-edge-hit" d="${geom.d}" />
          <path class="mentions-edge-line ${edge.isLatest ? 'is-latest' : ''}" d="${geom.d}" marker-end="${marker}" />
          ${countPill}
        </g>
      `
    })
    .join('')

  const nodesSvg = graph.nodes
    .map((node) => {
      const r = node.isCoordinator ? 16 : 13
      const beeSize = node.isCoordinator ? 22 : 18
      const labelY = node.y > graph.height - 26 ? node.y - r - 6 : node.y + r + 11
      const retired = node.phase === 'done'
      return `
        <g class="mentions-node" data-graph-member="${escapeHtml(node.id)}">
          <title>@${escapeHtml(node.label)} (${escapeHtml(formatPhaseStatusLabel(node.phase).toLowerCase())})</title>
          <circle class="mentions-node-ring is-${node.phase}" cx="${node.x}" cy="${node.y}" r="${r}" />
          ${renderBeeSvgGroup(node.label, node.role, node.x, node.y, beeSize, {
            retired,
            activeDot: node.phase === 'working'
          })}
          <text class="mentions-node-label" x="${node.x}" y="${labelY.toFixed(1)}">${escapeHtml(truncateText(node.label, 13))}</text>
        </g>
      `
    })
    .join('')

  return `
    <svg class="mentions-svg" viewBox="0 0 ${graph.width} ${graph.height}" role="img" aria-label="Mentions graph">
      <defs>
        <marker id="mentions-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-muted)" />
        </marker>
        <marker id="mentions-arrow-latest" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto">
          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-blue)" />
        </marker>
      </defs>
      ${edgesSvg}
      ${nodesSvg}
    </svg>
  `
}

export function createHiveController(ctx: PanelContext): HiveController {
  const { dom, state, actions } = ctx
  let replayTimer: ReturnType<typeof setInterval> | null = null

  const isHiveActiveView = (): boolean =>
    state.activeTab === 'overview' &&
    state.overviewViewMode === 'hive' &&
    Boolean(state.snapshot?.activeSwarm) &&
    !isParallelRun(state.snapshot?.activeSwarm)

  const resolveReplayState = (
    swarm: SwarmDetail
  ): {
    sortedMsgs: BoardMessage[]
    hasReplay: boolean
    isPinnedLive: boolean
    effectiveIdx: number
    cutoffSeq: number | undefined
    currentMsg: BoardMessage | null
    lastSeq: number | null
  } => {
    const sortedMsgs = sortBoardMessages(swarm.messages)
    const hasReplay = sortedMsgs.length >= 2
    const lastIdx = sortedMsgs.length - 1
    const isPinnedLive = !hasReplay || state.replayStepIndex === null
    const effectiveIdx = hasReplay
      ? isPinnedLive
        ? lastIdx
        : Math.max(0, Math.min(lastIdx, state.replayStepIndex ?? lastIdx))
      : Math.max(0, lastIdx)
    const cutoffSeq = hasReplay && !isPinnedLive ? sortedMsgs[effectiveIdx].seq : undefined
    const currentMsg = sortedMsgs.length > 0 ? sortedMsgs[effectiveIdx] : null
    const lastSeq = sortedMsgs.length > 0 ? sortedMsgs[lastIdx].seq : null
    return { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, cutoffSeq, currentMsg, lastSeq }
  }

  const stopReplay = (updateDom = false): void => {
    if (replayTimer !== null) {
      clearInterval(replayTimer)
      replayTimer = null
    }
    const wasPlaying = state.replayPlaying
    state.replayPlaying = false
    if (updateDom && wasPlaying && state.snapshot?.activeSwarm && isHiveActiveView()) {
      renderGraph(state.snapshot.activeSwarm)
    }
  }

  const stepReplayTo = (nextIndex: number | null): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = sortBoardMessages(swarm.messages)
    if (sorted.length === 0) return

    if (nextIndex === null || nextIndex >= sorted.length - 1) {
      state.replayStepIndex = null
    } else {
      state.replayStepIndex = Math.max(0, nextIndex)
    }

    renderGraph(swarm)
  }

  const restartReplayInterval = (): void => {
    if (replayTimer !== null) {
      clearInterval(replayTimer)
      replayTimer = null
    }
    if (!state.replayPlaying) return

    const intervalMs = REPLAY_INTERVAL_MS[state.replaySpeed]
    replayTimer = setInterval(() => {
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm || !isHiveActiveView()) {
        stopReplay(false)
        return
      }
      const msgs = sortBoardMessages(currentSwarm.messages)
      if (msgs.length < 2) {
        stopReplay(false)
        renderGraph(currentSwarm)
        return
      }
      const nextIdx = (state.replayStepIndex ?? 0) + 1
      if (nextIdx >= msgs.length - 1) {
        state.replayStepIndex = null
        stopReplay(false)
        renderGraph(currentSwarm)
      } else {
        stepReplayTo(nextIdx)
      }
    }, intervalMs)
  }

  const toggleReplayPlay = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = sortBoardMessages(swarm.messages)
    if (sorted.length < 2) return

    if (state.replayPlaying) {
      stopReplay(true)
      return
    }

    const lastIdx = sorted.length - 1
    const restarting = state.replayStepIndex === null || state.replayStepIndex >= lastIdx
    state.replayPlaying = true
    if (restarting) {
      stepReplayTo(0)
    } else {
      renderGraph(swarm)
    }
    restartReplayInterval()
  }

  const renderGraph = (swarm: SwarmDetail): void => {
    if (isParallelRun(swarm)) {
      stopReplay(false)
      return
    }
    actions.stopRoomLoop()

    dom.graphControls.classList.remove('is-hidden')

    const { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, cutoffSeq, currentMsg, lastSeq } =
      resolveReplayState(swarm)

    dom.graphReplayStartBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.graphReplayPrevBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.graphReplayPlayBtn.disabled = !hasReplay
    dom.graphReplayPlayBtn.textContent = state.replayPlaying ? '⏸' : '▶'
    dom.graphReplayNextBtn.disabled =
      !hasReplay || isPinnedLive || effectiveIdx >= sortedMsgs.length - 1
    dom.graphReplaySlider.disabled = !hasReplay
    dom.graphReplaySlider.min = '0'
    dom.graphReplaySlider.max = String(Math.max(0, sortedMsgs.length - 1))
    if (document.activeElement !== dom.graphReplaySlider || state.replayPlaying || isPinnedLive) {
      dom.graphReplaySlider.value = String(effectiveIdx)
    }
    dom.graphReplayLiveBtn.setAttribute('aria-pressed', isPinnedLive ? 'true' : 'false')
    dom.graphSpeedSelect.value = String(state.replaySpeed)

    const totalPosts = sortedMsgs.length
    dom.graphPostsLabel.textContent =
      !isPinnedLive && currentMsg && lastSeq !== null
        ? `#${currentMsg.seq} / #${lastSeq} · ${totalPosts} posts`
        : `${totalPosts} ${totalPosts === 1 ? 'post' : 'posts'}`

    dom.graphModeHiveBtn.classList.toggle('is-active', state.graphMode === 'hive')
    dom.graphModeMentionsBtn.classList.toggle('is-active', state.graphMode === 'mentions')

    if (!isPinnedLive && currentMsg) {
      const preview = summarizeBubbleText(currentMsg.text, 76)
      dom.graphCaption.textContent = `#${currentMsg.seq} @${currentMsg.agent}: ${preview}`
      dom.graphCaption.dataset.seq = String(currentMsg.seq)
      dom.graphCaption.classList.remove('is-hidden')
    } else {
      dom.graphCaption.classList.add('is-hidden')
      delete dom.graphCaption.dataset.seq
    }

    const svgSig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      state.graphMode,
      cutoffSeq ?? 'live',
      swarm.totalMessageCount,
      lastSeq ?? 0,
      swarm.plan?.goalTitle ?? '',
      swarm.plan?.tasks ? Object.keys(swarm.plan.tasks).sort().join(',') : '',
      swarm.members
        .map((m) => `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.memberOrigin ?? ''}`)
        .join(','),
      (swarm.plan?.threads ?? []).map((t) => `${t.id}:${t.title}:${t.tasks.join(',')}`).join(';')
    ].join('|')

    if (svgSig === state.lastGraphSvgSignature) return
    state.lastGraphSvgSignature = svgSig

    if (state.graphMode === 'hive') {
      const hive = buildHiveLayout(swarm.plan, swarm.members, sortedMsgs, cutoffSeq, {
        excludeParallelSubagents: true
      })
      dom.graphSvgHost.innerHTML = buildHiveSvgMarkup(hive, 'graph')
    } else {
      const graph = buildHandoffGraph(swarm.members, sortedMsgs, cutoffSeq)
      dom.graphSvgHost.innerHTML = buildMentionsSvgMarkup(graph)
    }
  }

  // ---- Events ----

  const setGraphMode = (mode: GraphMode): void => {
    if (state.graphMode === mode) return
    state.graphMode = mode
    state.lastGraphSvgSignature = ''
    const swarm = state.snapshot?.activeSwarm
    if (swarm) {
      renderGraph(swarm)
    }
  }

  const onReplayStart = (): void => {
    stopReplay(false)
    stepReplayTo(0)
  }

  const onReplayPrev = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx } = resolveReplayState(swarm)
    stepReplayTo(Math.max(0, effectiveIdx - 1))
  }

  const onReplayPlay = (): void => {
    toggleReplayPlay()
  }

  const onReplayNext = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx, sortedMsgs } = resolveReplayState(swarm)
    const next = effectiveIdx + 1
    stepReplayTo(next >= sortedMsgs.length - 1 ? null : next)
  }

  const onReplaySliderInput = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const idx = Number.parseInt(dom.graphReplaySlider.value, 10)
    if (!Number.isSafeInteger(idx)) return
    stopReplay(false)
    stepReplayTo(idx)
  }

  const onReplayLive = (): void => {
    stopReplay(false)
    stepReplayTo(null)
  }

  const onSpeedChange = (): void => {
    const val = Number.parseInt(dom.graphSpeedSelect.value, 10)
    state.replaySpeed = val === 2 || val === 4 ? val : 1
    if (state.replayPlaying) {
      restartReplayInterval()
    }
  }

  const onModeHive = (): void => setGraphMode('hive')
  const onModeMentions = (): void => setGraphMode('mentions')

  const onCaptionClick = (): void => {
    const seqRaw = dom.graphCaption.dataset.seq
    const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
    if (Number.isSafeInteger(seq) && seq > 0) {
      actions.jumpToBoardSeq(seq)
    }
  }

  const onSvgKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT') {
      return
    }
    const seqHit = target.closest('[data-jump-seq]')
    if (seqHit instanceof Element) {
      const raw = seqHit.getAttribute('data-jump-seq')
      const seq = raw ? Number.parseInt(raw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        event.preventDefault()
        actions.jumpToBoardSeq(seq)
        return
      }
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        event.preventDefault()
        actions.jumpToMember(name)
      }
    }
  }

  const onSvgClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    const memberHit = target.closest('[data-graph-member]')
    if (memberHit instanceof Element) {
      const name = memberHit.getAttribute('data-graph-member')
      if (name) actions.jumpToMember(name)
      return
    }

    const jumpMemberHit = target.closest('[data-jump-member]')
    if (jumpMemberHit instanceof Element) {
      const name = jumpMemberHit.getAttribute('data-jump-member')
      if (name) actions.jumpToMember(name)
      return
    }

    const edgeHit = target.closest('[data-graph-edge-agent]')
    if (edgeHit instanceof Element) {
      const agent = edgeHit.getAttribute('data-graph-edge-agent')
      const seqRaw = edgeHit.getAttribute('data-graph-edge-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (agent) actions.filterBoardByAgent(agent, seq > 0 ? seq : undefined)
      else if (seq > 0) actions.jumpToBoardSeq(seq)
    }
  }

  dom.graphReplayStartBtn.addEventListener('click', onReplayStart)
  dom.graphReplayPrevBtn.addEventListener('click', onReplayPrev)
  dom.graphReplayPlayBtn.addEventListener('click', onReplayPlay)
  dom.graphReplayNextBtn.addEventListener('click', onReplayNext)
  dom.graphReplaySlider.addEventListener('input', onReplaySliderInput)
  dom.graphReplayLiveBtn.addEventListener('click', onReplayLive)
  dom.graphSpeedSelect.addEventListener('change', onSpeedChange)
  dom.graphModeHiveBtn.addEventListener('click', onModeHive)
  dom.graphModeMentionsBtn.addEventListener('click', onModeMentions)
  dom.graphCaption.addEventListener('click', onCaptionClick)
  dom.graphSvgHost.addEventListener('keydown', onSvgKeydown)
  dom.graphSvgHost.addEventListener('click', onSvgClick)

  const dispose = (): void => {
    stopReplay(false)
    dom.graphReplayStartBtn.removeEventListener('click', onReplayStart)
    dom.graphReplayPrevBtn.removeEventListener('click', onReplayPrev)
    dom.graphReplayPlayBtn.removeEventListener('click', onReplayPlay)
    dom.graphReplayNextBtn.removeEventListener('click', onReplayNext)
    dom.graphReplaySlider.removeEventListener('input', onReplaySliderInput)
    dom.graphReplayLiveBtn.removeEventListener('click', onReplayLive)
    dom.graphSpeedSelect.removeEventListener('change', onSpeedChange)
    dom.graphModeHiveBtn.removeEventListener('click', onModeHive)
    dom.graphModeMentionsBtn.removeEventListener('click', onModeMentions)
    dom.graphCaption.removeEventListener('click', onCaptionClick)
    dom.graphSvgHost.removeEventListener('keydown', onSvgKeydown)
    dom.graphSvgHost.removeEventListener('click', onSvgClick)
  }

  return {
    renderGraph,
    stopReplay,
    dispose
  }
}
