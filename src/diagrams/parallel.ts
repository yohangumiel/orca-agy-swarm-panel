// Pure, XSS-safe SVG and compact HTML renderers for Parallel (1->N Fan-out) mode.
import type { SwarmMember, SwarmPlan } from '../protocol'
import { classifyMemberPhase, formatModelLabel } from '../panel-format'
import { renderBeeAvatarSvg, renderBeeSvgGroup } from '../bee-sprites'
import {
  escapeHtml,
  formatActivitySnippet,
  getPlanTaskSafe,
  isOrchestratorOrCoordinator,
  normalizeSkills,
  renderActivityLineHtml,
  renderSkillBadgesHtml,
  summarizeBubbleText,
  truncateLine
} from '../shared/agent-utils'
import {
  compactModelLabel,
  formatCompactPhaseLabel,
  renderSvgSkillPills,
  renderVerticalDualArrowSvg,
  sanitizeIdPrefix,
  sortParallelItems,
  wrapTwoLines
} from './common'
import type {
  ClassifiedParallelItem,
  ParallelCompactDiagramOptions,
  ParallelDiagramOptions,
  ParallelDiagramResult
} from './common'

/**
 * Renders the Parallel (1->N Fan-out) architecture diagram:
 * - Highlighted golden Orchestrator at the top center;
 * - Vertical fan-out arrows exclusively between Orchestrator and each independent subagent
 *   (`↓ brief` blue when working/waiting, `↑ delivery` green returning up when done/killed);
 * - Zero horizontal peer-to-peer edges between subagents, with subtle `"isolated"` dividers;
 * - Clickable agent cards (`data-jump-member`) showing bee sprite, status, model, and 2-line brief.
 */
export function renderParallelDiagramSvg(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null,
  options?: ParallelDiagramOptions
): ParallelDiagramResult {
  const p = sanitizeIdPrefix(options?.idPrefix, 'par')
  const isLive = Boolean(options?.isLive)
  const showCompletedInWave = Boolean(options?.showCompletedInWave)
  const orchestratorState = options?.orchestratorState
  const maxCards = Math.max(1, Math.floor(options?.maxCards ?? 6))

  const orchestrator = members.find((m) => isOrchestratorOrCoordinator(m)) ?? null
  const rawSubagents = members.filter((m) => m !== orchestrator)

  const classified: ClassifiedParallelItem[] = rawSubagents.map((member, index) => ({
    member,
    phase: classifyMemberPhase(member),
    index
  }))

  const currentWave = isLive
    ? classified.filter((item) => item.member.inCurrentTurn !== false)
    : classified
  const olderHistoryCount = isLive ? classified.length - currentWave.length : 0

  const activeItems = sortParallelItems(
    currentWave.filter((item) => item.phase === 'working' || item.phase === 'waiting')
  )
  const doneInWaveItems = sortParallelItems(
    currentWave.filter((item) => item.phase !== 'working' && item.phase !== 'waiting')
  )

  const activeCount = activeItems.length
  const doneInWaveCount = doneInWaveItems.length
  const workingCount = activeItems.filter((item) => item.phase === 'working').length
  const waitingCount = activeItems.filter((item) => item.phase === 'waiting').length

  const isSynthesizingCollapsed =
    isLive && activeCount === 0 && doneInWaveCount > 0 && !showCompletedInWave

  let candidateItems: ClassifiedParallelItem[]
  if (isLive) {
    if (activeCount > 0) {
      candidateItems = showCompletedInWave ? [...activeItems, ...doneInWaveItems] : activeItems
    } else if (doneInWaveCount > 0) {
      candidateItems = showCompletedInWave ? doneInWaveItems : []
    } else {
      candidateItems = []
    }
  } else {
    candidateItems = sortParallelItems(classified)
  }

  const visible = candidateItems.slice(0, maxCards)
  const totalAgents = rawSubagents.length
  const shownAgents = visible.length
  const hiddenCount = Math.max(0, candidateItems.length - shownAgents)

  const orchName = orchestrator?.name || 'orchestrator'
  const orchModel = compactModelLabel(orchestrator?.model || '', 18)

  let orchSubLine: string
  if (isLive) {
    if (activeCount > 0) {
      const parts: string[] = []
      if (workingCount > 0) parts.push(`${workingCount} running`)
      if (waitingCount > 0) parts.push(`${waitingCount} waiting`)
      if (doneInWaveCount > 0) {
        parts.push(`${doneInWaveCount} done this turn`)
      } else {
        parts.push('awaiting delivery')
      }
      orchSubLine = parts.join(' · ')
    } else if (doneInWaveCount > 0) {
      orchSubLine = `Finishing turn · ${doneInWaveCount}/${doneInWaveCount} delivered`
    } else {
      orchSubLine =
        orchestratorState === 'running'
          ? 'Composing reply'
          : 'No active subagents now'
    }
  } else {
    const orchCountParts: string[] = []
    if (workingCount > 0) orchCountParts.push(`${workingCount} running`)
    if (waitingCount > 0) orchCountParts.push(`${waitingCount} waiting`)
    if (doneInWaveCount > 0 || totalAgents > 0) orchCountParts.push(`${doneInWaveCount} done`)
    orchSubLine = orchCountParts.join(' · ') || '0 agents'
  }

  const orchSkills = isLive ? normalizeSkills(orchestrator?.activeSkills, 2) : []
  const orchActivity = isLive ? formatActivitySnippet(orchestrator?.currentActivity, 54) : ''
  const orchExtraH = (orchSkills.length > 0 ? 22 : 0) + (orchActivity ? 18 : 0)

  const anyCardHasSkills = visible.some(
    ({ member, phase }) =>
      (phase === 'working' || phase === 'waiting') &&
      normalizeSkills(member.activeSkills, 2).length > 0
  )

  const rowCount = visible.length > 0 ? Math.ceil(visible.length / 3) : 0
  const multiRow = rowCount > 1
  const cardW = multiRow ? 176 : 184
  const cardH = anyCardHasSkills ? 112 : 92
  const firstRowY = 186 + orchExtraH
  const rowStride = (multiRow ? 152 : 148) + (anyCardHasSkills ? 20 : 0)
  const baseHeight = isSynthesizingCollapsed
    ? 206 + orchExtraH
    : rowCount === 0
      ? 182 + orchExtraH
      : firstRowY + (rowCount - 1) * rowStride + cardH + (hiddenCount > 0 ? 44 : 26)

  const orchX = 136
  const orchY = 14
  const orchW = 368
  const orchH = 62 + orchExtraH
  const orchBottomY = orchY + orchH
  const isOrchPulsing =
    isLive && (workingCount > 0 || (activeCount === 0 && doneInWaveCount > 0 && orchestratorState === 'running'))

  const defsHtml = [
    '<defs>',
    `<marker id="${p}-arr-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#38bdf8"/>',
    '</marker>',
    `<marker id="${p}-arr-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#4ade80"/>',
    '</marker>',
    `<marker id="${p}-arr-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#fbbf24"/>',
    '</marker>',
    `<marker id="${p}-arr-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#94a3b8"/>',
    '</marker>',
    '</defs>'
  ].join('')

  const orchAttrs = orchestrator
    ? ` class="flow-node-hit" data-jump-member="${escapeHtml(orchName)}" role="button" tabindex="0"`
    : ''

  const orchPulseRingHtml =
    isLive && activeCount === 0 && doneInWaveCount > 0 && orchestratorState === 'running'
      ? `<circle cx="${orchX + orchW - 16}" cy="${orchY + 16}" r="5" fill="none" stroke="#fbbf24" stroke-width="1.8" class="anim-pulse"/><circle cx="${orchX + orchW - 16}" cy="${orchY + 16}" r="2.6" fill="#fbbf24"/>`
      : ''

  const orchModelRightX = orchPulseRingHtml ? orchX + orchW - 28 : orchX + orchW - 12

  let orchExtraY = orchY + 54
  const orchSkillsSvgHtml =
    orchSkills.length > 0
      ? renderSvgSkillPills(orchSkills, orchX + 54, orchExtraY, orchW - 66, {
          maxCharsPerPill: 22,
          fontSize: 9
        })
      : ''
  if (orchSkills.length > 0) {
    orchExtraY += 22
  }
  const orchActivitySvgHtml = orchActivity
    ? `<text x="${orchX + 54}" y="${orchExtraY + 11}" fill="#7dd3fc" font-size="10" font-weight="500">▸ ${escapeHtml(truncateLine(orchActivity, 52))}</text>`
    : ''

  const orchestratorHtml = [
    `<g${orchAttrs}>`,
    `<title>Orchestrator (${escapeHtml(orchName)})</title>`,
    `<rect x="${orchX}" y="${orchY}" width="${orchW}" height="${orchH}" rx="12" fill="rgba(245,158,11,0.11)" stroke="rgba(245,158,11,0.55)" stroke-width="1.8"/>`,
    renderBeeSvgGroup(orchName, 'coordinator', orchX + 30, orchY + 32, 28, {
      activeDot: isOrchPulsing
    }),
    `<text x="${orchX + 54}" y="${orchY + 26}" fill="currentColor" font-size="14" font-weight="700">Orchestrator</text>`,
    orchModel
      ? `<text x="${orchModelRightX}" y="${orchY + 25}" text-anchor="end" fill="#94a3b8" font-size="9.5">${escapeHtml(orchModel)}</text>`
      : '',
    orchPulseRingHtml,
    `<text x="${orchX + 54}" y="${orchY + 45}" fill="#cbd5e1" font-size="10.5">${escapeHtml(truncateLine(orchSubLine, 54))}</text>`,
    orchSkillsSvgHtml,
    orchActivitySvgHtml,
    '</g>'
  ].join('')

  const arrowsParts: string[] = []
  const dividersParts: string[] = []
  const cardsParts: string[] = []

  if (isSynthesizingCollapsed) {
    const deliveryWord = doneInWaveCount === 1 ? 'delivery received' : 'deliveries received'
    const pillLabel = doneInWaveCount === 1 ? '↑ 1 delivery' : `↑ ${doneInWaveCount} deliveries`
    const pillW = Math.max(82, pillLabel.length * 6.5 + 16)
    const summaryText = `✓ ${doneInWaveCount} ${deliveryWord} · Orchestrator composing reply`
    arrowsParts.push(
      `<path d="M 320 ${132 + orchExtraH} L 320 ${orchBottomY + 6}" fill="none" stroke="#4ade80" stroke-width="2.4"${orchestratorState === 'running' ? ' class="anim-flow"' : ''} marker-end="url(#${p}-arr-green)"/>`,
      `<rect x="${Math.round(320 - pillW / 2)}" y="${96 + orchExtraH}" width="${Math.round(pillW)}" height="20" rx="10" fill="var(--orca-card, #052e16)" stroke="rgba(74,222,128,0.55)"/>`,
      `<text x="320" y="${109.5 + orchExtraH}" text-anchor="middle" fill="#4ade80" font-size="10" font-weight="700">${escapeHtml(pillLabel)}</text>`
    )
    cardsParts.push(
      `<rect x="64" y="${134 + orchExtraH}" width="512" height="52" rx="11" fill="rgba(74,222,128,0.09)" stroke="rgba(74,222,128,0.5)" stroke-width="1.5"/>`,
      `<text x="320" y="${164 + orchExtraH}" text-anchor="middle" fill="#bbf7d0" font-size="12" font-weight="600">${escapeHtml(summaryText)}</text>`
    )
  } else if (visible.length === 0) {
    const emptyText =
      olderHistoryCount > 0
        ? 'No active subagents this turn'
        : 'No parallel subagents recorded yet'
    cardsParts.push(
      `<rect x="140" y="${108 + orchExtraH}" width="360" height="52" rx="10" fill="rgba(148,163,184,0.06)" stroke="rgba(148,163,184,0.24)" stroke-dasharray="4 4"/>`,
      `<text x="320" y="${138 + orchExtraH}" text-anchor="middle" fill="#94a3b8" font-size="11.5">${escapeHtml(emptyText)}</text>`
    )
  } else {
    for (let row = 0; row < rowCount; row += 1) {
      const rowItems = visible.slice(row * 3, row * 3 + 3)
      const countInRow = rowItems.length
      const rowY = firstRowY + row * rowStride

      let xs: number[]
      if (multiRow) {
        xs =
          countInRow === 1
            ? [232]
            : countInRow === 2
              ? [24, 440]
              : [24, 232, 440]
      } else {
        xs =
          countInRow === 1
            ? [228]
            : countInRow === 2
              ? [112, 344]
              : [16, 228, 440]
      }

      // Subtle vertical "isolated" dividers ONLY on single-row layouts (never crossing 2nd-row tubes!)
      if (!multiRow) {
        if (countInRow === 2) {
          dividersParts.push(
            `<line x1="320" y1="${rowY + 18}" x2="320" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
            `<text x="320" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolated</text>`
          )
        } else if (countInRow === 3) {
          dividersParts.push(
            `<line x1="214" y1="${rowY + 18}" x2="214" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
            `<line x1="426" y1="${rowY + 18}" x2="426" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
            `<text x="214" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolated</text>`,
            `<text x="426" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolated</text>`
          )
        }
      }

      for (let col = 0; col < countInRow; col += 1) {
        const { member, phase } = rowItems[col]
        const cardX = xs[col]
        const cardCx = cardX + cardW / 2
        const isDone = phase === 'done'
        const isWorking = phase === 'working'
        const isWaiting = phase === 'waiting'

        const strokeColor = isDone
          ? '#4ade80'
          : isWorking
            ? '#38bdf8'
            : isWaiting
              ? '#fbbf24'
              : '#94a3b8'
        const markerId = isDone
          ? `${p}-arr-green`
          : isWorking
            ? `${p}-arr-blue`
            : isWaiting
              ? `${p}-arr-amber`
              : `${p}-arr-gray`
        const animCls = isLive && isWorking ? ' class="anim-flow"' : ''

        let pathD: string
        let pillCx: number
        let pillCy: number

        if (row === 0) {
          let orchAnchorX: number
          if (multiRow) {
            orchAnchorX = cardCx < 260 ? 224 : cardCx > 380 ? 416 : 320
            const midBendY = 112 + orchExtraH
            if (isDone) {
              pathD =
                Math.abs(cardCx - orchAnchorX) < 4
                  ? `M ${cardCx} ${rowY - 2} L ${orchAnchorX} ${orchBottomY + 6}`
                  : `M ${cardCx} ${rowY - 2} C ${cardCx} ${midBendY}, ${orchAnchorX} ${midBendY}, ${orchAnchorX} ${orchBottomY + 6}`
            } else {
              pathD =
                Math.abs(cardCx - orchAnchorX) < 4
                  ? `M ${orchAnchorX} ${orchBottomY} L ${cardCx} ${rowY - 8}`
                  : `M ${orchAnchorX} ${orchBottomY} C ${orchAnchorX} ${midBendY}, ${cardCx} ${midBendY}, ${cardCx} ${rowY - 8}`
            }
            pillCx =
              Math.abs(cardCx - orchAnchorX) < 4
                ? cardCx
                : cardCx < 320
                  ? Math.min(cardCx + 16, 150)
                  : Math.max(cardCx - 16, 490)
            pillCy = 132 + orchExtraH
          } else {
            const anchorOffsets =
              countInRow === 1 ? [0] : countInRow === 2 ? [-40, 40] : [-45, 0, 45]
            orchAnchorX = 320 + anchorOffsets[col]
            if (isDone) {
              pathD =
                Math.abs(cardCx - orchAnchorX) < 4
                  ? `M ${cardCx} ${rowY - 2} L ${orchAnchorX} ${orchBottomY + 6}`
                  : `M ${cardCx} ${rowY - 2} C ${cardCx} ${122 + orchExtraH}, ${orchAnchorX} ${126 + orchExtraH}, ${orchAnchorX} ${orchBottomY + 6}`
            } else {
              pathD =
                Math.abs(cardCx - orchAnchorX) < 4
                  ? `M ${orchAnchorX} ${orchBottomY} L ${cardCx} ${rowY - 8}`
                  : `M ${orchAnchorX} ${orchBottomY} C ${orchAnchorX} ${125 + orchExtraH}, ${cardCx} ${118 + orchExtraH}, ${cardCx} ${rowY - 8}`
            }
            pillCx = Math.round((orchAnchorX + cardCx * 2) / 3)
            pillCy = 123 + orchExtraH
          }
        } else {
          // Dedicated vertical routing gutters strictly between columns ([200..232] and [408..440]),
          // completely outside all cards and away from all row-0 & row-1+ pills.
          let gutterX: number
          let orchAnchorX: number
          if (cardCx < 260) {
            gutterX = Math.max(205, 210 - (row - 1) * 3)
            orchAnchorX = 256
          } else if (cardCx > 380) {
            gutterX = Math.min(435, 424 + (row - 1) * 3)
            orchAnchorX = 384
          } else {
            gutterX = Math.min(227, 222 + (row - 1) * 3)
            orchAnchorX = 286
          }
          const entryY = orchBottomY + 34
          const bendY = rowY - 40
          if (isDone) {
            pathD = `M ${cardCx} ${rowY - 2} C ${cardCx} ${bendY}, ${gutterX} ${bendY}, ${gutterX} ${bendY - 12} L ${gutterX} ${entryY} C ${gutterX} ${orchBottomY + 14}, ${orchAnchorX} ${orchBottomY + 14}, ${orchAnchorX} ${orchBottomY + 6}`
          } else {
            pathD = `M ${orchAnchorX} ${orchBottomY} C ${orchAnchorX} ${orchBottomY + 14}, ${gutterX} ${orchBottomY + 14}, ${gutterX} ${entryY} L ${gutterX} ${bendY - 12} C ${gutterX} ${bendY}, ${cardCx} ${bendY}, ${cardCx} ${rowY - 8}`
          }
          pillCx = cardCx
          pillCy = rowY - 24
        }

        const pillLabel = isDone ? '↑ delivery' : '↓ brief'
        const pillW = isDone ? 78 : 66
        const pillFill = isDone ? 'var(--orca-card, #052e16)' : 'var(--orca-card, #0f172a)'
        const pillStroke = isDone
          ? 'rgba(74,222,128,0.55)'
          : isWaiting
            ? 'rgba(251,191,36,0.5)'
            : 'rgba(56,189,248,0.5)'

        arrowsParts.push(
          `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${isDone ? '2.4' : '2.2'}"${animCls} marker-end="url(#${markerId})"/>`,
          `<rect x="${Math.round(pillCx - pillW / 2)}" y="${Math.round(pillCy - 10)}" width="${pillW}" height="19" rx="9" fill="${pillFill}" stroke="${pillStroke}"/>`,
          `<text x="${pillCx}" y="${pillCy + 3}" text-anchor="middle" fill="${strokeColor}" font-size="10" font-weight="700">${pillLabel}</text>`
        )

        // Agent Card
        const cardFill = isDone
          ? 'rgba(74,222,128,0.08)'
          : isWorking
            ? 'rgba(56,189,248,0.09)'
            : isWaiting
              ? 'rgba(251,191,36,0.09)'
              : 'rgba(148,163,184,0.08)'
        const cardStroke = isDone
          ? 'rgba(74,222,128,0.5)'
          : isWorking
            ? 'rgba(56,189,248,0.6)'
            : isWaiting
              ? 'rgba(251,191,36,0.55)'
              : 'rgba(148,163,184,0.4)'

        const statusIndicatorHtml = isDone
          ? `<text x="${cardX + cardW - 14}" y="${rowY + 18}" text-anchor="end" fill="#4ade80" font-size="10.5" font-weight="700">✓ Done</text>`
          : `<circle cx="${cardX + cardW - 15}" cy="${rowY + 15}" r="4.5" fill="${strokeColor}"${isLive && isWorking ? ' class="anim-pulse"' : ''}/>`

        const displayName = truncateLine(member.name, isDone ? 12 : 15)
        const shortModel = compactModelLabel(member.model || '', 16)
        const subText = isDone
          ? shortModel || 'Done'
          : isWorking
            ? shortModel
              ? `Working · ${truncateLine(shortModel, 12)}`
              : 'Working'
            : isWaiting
              ? shortModel
                ? `Waiting · ${truncateLine(shortModel, 12)}`
                : 'Waiting'
              : shortModel || 'Idle'
        const subColor = isWorking ? '#38bdf8' : isWaiting ? '#fbbf24' : '#94a3b8'

        const rawBrief =
          member.taskBrief?.trim() || getPlanTaskSafe(plan, member.name)
        const cleanedBrief = rawBrief ? summarizeBubbleText(rawBrief, 64) : ''
        const [briefLine1, briefLine2] = cleanedBrief
          ? wrapTwoLines(cleanedBrief, multiRow ? 24 : 26)
          : isDone
            ? ['Task done', 'delivered to Orchestrator']
            : ['Running task', 'isolated from peers']

        const isActiveCard = isWorking || isWaiting
        const memberSkills = isActiveCard ? normalizeSkills(member.activeSkills, 2) : []
        const memberActivity =
          isLive && isActiveCard
            ? formatActivitySnippet(member.currentActivity, multiRow ? 23 : 25)
            : ''
        const secondLineText = memberActivity ? `▸ ${memberActivity}` : briefLine2
        const secondLineColor = memberActivity ? '#7dd3fc' : '#94a3b8'
        const cardSkillsSvgHtml =
          memberSkills.length > 0
            ? renderSvgSkillPills(memberSkills, cardX + 12, rowY + 87, cardW - 24, {
                maxCharsPerPill: 15,
                fontSize: 8.5
              })
            : ''

        cardsParts.push(
          `<g class="flow-node-hit" data-jump-member="${escapeHtml(member.name)}" role="button" tabindex="0">`,
          `<title>${escapeHtml(member.name)}${rawBrief ? ` — ${escapeHtml(rawBrief)}` : ''}${memberActivity ? ` · ${escapeHtml(memberActivity)}` : ''}</title>`,
          `<rect x="${cardX}" y="${rowY}" width="${cardW}" height="${cardH}" rx="11" fill="${cardFill}" stroke="${cardStroke}" stroke-width="1.6"/>`,
          statusIndicatorHtml,
          renderBeeSvgGroup(member.name, member.role || 'worker', cardX + 25, rowY + 28, 24, {
            retired: isDone
          }),
          `<text x="${cardX + 44}" y="${rowY + 24}" fill="currentColor" font-size="12" font-weight="700">${escapeHtml(displayName)}</text>`,
          `<text x="${cardX + 44}" y="${rowY + 38}" fill="${subColor}" font-size="10" font-weight="${isWorking ? '600' : '500'}">${escapeHtml(subText)}</text>`,
          `<text x="${cardX + 12}" y="${rowY + 62}" fill="#cbd5e1" font-size="10.5">${escapeHtml(briefLine1)}</text>`,
          secondLineText
            ? `<text x="${cardX + 12}" y="${rowY + 77}" fill="${secondLineColor}" font-size="10">${escapeHtml(secondLineText)}</text>`
            : '',
          cardSkillsSvgHtml,
          '</g>'
        )
      }
    }
  }

  const overflowPillHtml =
    hiddenCount > 0
      ? [
          `<rect x="244" y="${baseHeight - 30}" width="152" height="22" rx="11" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.35)"/>`,
          `<text x="320" y="${baseHeight - 15}" text-anchor="middle" fill="#cbd5e1" font-size="10.5" font-weight="600">+${hiddenCount} ${hiddenCount === 1 ? 'hidden agent' : 'hidden agents'}</text>`
        ].join('')
      : ''

  const svgHtml = [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${baseHeight}" role="img" aria-label="Parallel Fan-out diagram: Orchestrator and ${totalAgents} independent agents">`,
    defsHtml,
    orchestratorHtml,
    arrowsParts.join(''),
    dividersParts.join(''),
    cardsParts.join(''),
    overflowPillHtml,
    '</svg>'
  ].join('')

  const legendHtml = [
    '<div class="flow-legend-bar">',
    '<div class="flow-legend-items">',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#38bdf8"></span>↓ brief (working)</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#4ade80"></span>↑ reports to Orchestrator when done</span>',
    '</div>',
    '<span>Only report to Orchestrator · isolated · Zero peer chat</span>',
    '</div>'
  ].join('')

  return {
    svgHtml,
    legendHtml,
    totalAgents,
    shownAgents,
    activeCount,
    doneInWaveCount,
    olderHistoryCount
  }
}

/**
 * Renders a crisp, readable HTML+SVG Parallel (1->N Fan-out) diagram for narrow
 * sidebars (`< 440px`, down to `219px`):
 * - Golden Orchestrator card on top;
 * - Pure vertical SVG connector (`↓ brief` blue / `↑ delivery` green) with `"isolated"` note;
 * - Native HTML subagent cards (zero horizontal lines between cards), clickable via `data-jump-member`.
 */
export function renderParallelDiagramCompactHtml(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null,
  options?: ParallelCompactDiagramOptions
): string {
  const isLive = Boolean(options?.isLive)
  const showAll = Boolean(options?.showAll)
  const showCompletedInWave = Boolean(options?.showCompletedInWave)
  const orchestratorState = options?.orchestratorState

  const orchestrator = members.find((m) => isOrchestratorOrCoordinator(m)) ?? null
  const rawSubagents = members.filter((m) => m !== orchestrator)

  const classified: ClassifiedParallelItem[] = rawSubagents.map((member, index) => ({
    member,
    phase: classifyMemberPhase(member),
    index
  }))

  const currentWave = isLive
    ? classified.filter((item) => item.member.inCurrentTurn !== false)
    : classified
  const olderHistoryCount = isLive ? classified.length - currentWave.length : 0

  const activeItems = sortParallelItems(
    currentWave.filter((item) => item.phase === 'working' || item.phase === 'waiting')
  )
  const doneInWaveItems = sortParallelItems(
    currentWave.filter((item) => item.phase !== 'working' && item.phase !== 'waiting')
  )

  const activeCount = activeItems.length
  const doneInWaveCount = doneInWaveItems.length
  const workingCount = activeItems.filter((item) => item.phase === 'working').length
  const waitingCount = activeItems.filter((item) => item.phase === 'waiting').length
  const totalAgents = rawSubagents.length

  const isSynthesizingCollapsed =
    isLive && activeCount === 0 && doneInWaveCount > 0 && !showCompletedInWave

  let visible: ClassifiedParallelItem[]
  let hasHistoryOverflowToggle = false

  if (isLive) {
    if (activeCount > 0) {
      visible = showCompletedInWave ? [...activeItems, ...doneInWaveItems] : activeItems
    } else if (doneInWaveCount > 0) {
      visible = showCompletedInWave ? doneInWaveItems : []
    } else {
      visible = []
    }
  } else {
    const maxInactivePreview = 5
    visible = showAll
      ? [...activeItems, ...doneInWaveItems]
      : [...activeItems, ...doneInWaveItems.slice(0, maxInactivePreview)]
    hasHistoryOverflowToggle =
      !options?.hideOverflowToggle && doneInWaveItems.length > maxInactivePreview
  }

  const orchName = orchestrator?.name || 'orchestrator'
  const orchModel = formatModelLabel(orchestrator?.model || '')

  let orchCountsText: string
  if (isLive) {
    if (activeCount > 0) {
      const parts: string[] = []
      if (workingCount > 0) parts.push(`${workingCount} running`)
      if (waitingCount > 0) parts.push(`${waitingCount} waiting`)
      if (doneInWaveCount > 0) {
        parts.push(`${doneInWaveCount} done this turn`)
      } else {
        parts.push('awaiting delivery')
      }
      orchCountsText = parts.join(' · ')
    } else if (doneInWaveCount > 0) {
      orchCountsText = `Finishing turn · ${doneInWaveCount}/${doneInWaveCount} delivered`
    } else {
      orchCountsText =
        orchestratorState === 'running'
          ? 'Composing reply'
          : 'No active subagents now'
    }
  } else {
    const countParts: string[] = []
    if (workingCount > 0) countParts.push(`${workingCount} running`)
    if (waitingCount > 0) countParts.push(`${waitingCount} waiting`)
    countParts.push(`${doneInWaveCount} done`)
    orchCountsText = totalAgents > 0 ? countParts.join(' · ') : '0 agents'
  }

  const isOrchPulsing =
    isLive && (workingCount > 0 || (activeCount === 0 && doneInWaveCount > 0 && orchestratorState === 'running'))

  const orchSkillsHtml = isLive ? renderSkillBadgesHtml(orchestrator?.activeSkills, 2) : ''
  const orchActivityHtml = isLive ? renderActivityLineHtml(orchestrator?.currentActivity, 72) : ''

  const orchInner = [
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg(orchName, 'coordinator', {
      size: 22,
      activeDot: isOrchPulsing
    })}</span>`,
    '<div class="compact-node-heading">',
    '<span class="compact-node-title">Orchestrator</span>',
    `<span class="compact-node-sub">${escapeHtml(orchCountsText)}</span>`,
    '</div>',
    '</div>',
    orchSkillsHtml,
    orchActivityHtml,
    orchModel
      ? `<div class="compact-node-meta"><span class="model-badge" title="${escapeHtml(orchModel)}">${escapeHtml(orchModel)}</span></div>`
      : ''
  ].join('')

  const orchestratorCardHtml = orchestrator
    ? `<button type="button" class="compact-flow-node is-orchestrator" data-jump-member="${escapeHtml(orchName)}" title="Open Live Transcript for @${escapeHtml(orchName)}">${orchInner}</button>`
    : `<div class="compact-flow-node is-orchestrator">${orchInner}</div>`

  const connectorHtml = [
    '<div class="compact-flow-connector">',
    renderVerticalDualArrowSvg('#38bdf8', '#4ade80'),
    '<div class="compact-connector-meta">',
    '<span class="compact-connector-pills">',
    '<span class="compact-dir-badge is-brief">↓ brief</span>',
    '<span class="compact-dir-badge is-delivery">↑ delivery</span>',
    '</span>',
    '<span class="compact-connector-note">only report to Orchestrator · isolated</span>',
    '</div>',
    '</div>'
  ].join('')

  let bodyHtml: string
  if (isSynthesizingCollapsed) {
    const deliveryWord = doneInWaveCount === 1 ? 'delivery received' : 'deliveries received'
    bodyHtml = `<div class="compact-wave-summary">✓ ${doneInWaveCount} ${deliveryWord} · Orchestrator composing reply</div>`
  } else if (visible.length === 0) {
    const emptyText =
      olderHistoryCount > 0
        ? 'No active subagents this turn'
        : 'No parallel subagents recorded yet'
    bodyHtml = `<div class="compact-flow-empty">${escapeHtml(emptyText)}</div>`
  } else {
    bodyHtml = `<div class="compact-flow-list">${visible
      .map(({ member, phase }) => {
        const isDone = phase === 'done'
        const isWorking = phase === 'working'
        const isWaiting = phase === 'waiting'
        const statusLabel = formatCompactPhaseLabel(phase)
        const dirBadgeHtml = isDone
          ? '<span class="compact-dir-badge is-delivery">↑ delivery</span>'
          : isWorking || isWaiting
            ? '<span class="compact-dir-badge is-brief">↓ brief</span>'
            : '<span class="compact-dir-badge is-neutral">↓ brief</span>'

        const rawBrief =
          member.taskBrief?.trim() || getPlanTaskSafe(plan, member.name)
        const briefText = rawBrief
          ? summarizeBubbleText(rawBrief, 140)
          : isDone
            ? 'Task done · delivered to Orchestrator'
            : 'Running task · isolated from peers'

        const modelLabel = formatModelLabel(member.model || '')
        const roleTrim = (member.role || '').trim()
        const roleLower = roleTrim.toLowerCase()
        const hasSpecificRole =
          Boolean(roleLower) && roleLower !== 'worker' && roleLower !== 'subagent'
        const handleLabel = hasSpecificRole ? `${roleTrim} · @${member.name}` : `@${member.name}`

        const titleText = rawBrief ? `${member.name} — ${rawBrief}` : member.name
        const isActiveCard = isWorking || isWaiting
        const skillsHtml = isActiveCard ? renderSkillBadgesHtml(member.activeSkills, 2) : ''
        const activityHtml =
          isLive && isActiveCard ? renderActivityLineHtml(member.currentActivity, 72) : ''

        return [
          `<button type="button" class="compact-flow-node is-parallel is-${phase}" data-jump-member="${escapeHtml(member.name)}" title="${escapeHtml(titleText)}">`,
          '<div class="compact-node-top">',
          `<span class="compact-node-avatar">${renderBeeAvatarSvg(member.name, member.role || 'worker', {
            size: 20,
            retired: isDone,
            activeDot: isLive && isWorking
          })}</span>`,
          dirBadgeHtml,
          `<span class="fanout-status-badge is-${phase} compact-node-status">${statusLabel}</span>`,
          '</div>',
          `<div class="compact-node-brief">${escapeHtml(briefText)}</div>`,
          activityHtml,
          skillsHtml,
          '<div class="compact-node-meta">',
          `<span class="compact-node-handle" title="${escapeHtml(handleLabel)}">${escapeHtml(handleLabel)}</span>`,
          modelLabel
            ? `<span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>`
            : '',
          '</div>',
          '</button>'
        ].join('')
      })
      .join('')}</div>`
  }

  const footerControls: string[] = []
  if (isLive) {
    if (doneInWaveCount > 0) {
      const waveLabel = showCompletedInWave
        ? `Hide completed this turn (${doneInWaveCount})`
        : `✓ ${doneInWaveCount} completed this turn (show)`
      footerControls.push(
        `<button type="button" class="wave-pill-btn ${showCompletedInWave ? 'is-expanded' : ''}" data-toggle-wave-done="true" aria-pressed="${showCompletedInWave ? 'true' : 'false'}">${escapeHtml(waveLabel)}</button>`
      )
    }
    if (olderHistoryCount > 0) {
      footerControls.push(
        `<button type="button" class="wave-history-link" data-open-agents="true">+ ${olderHistoryCount} from earlier turns</button>`
      )
    }
  } else if (hasHistoryOverflowToggle) {
    footerControls.push(
      `<button type="button" class="overview-show-all-btn" data-toggle-overview-parallel="true">${showAll ? 'Show less' : `Show all (${totalAgents})`}</button>`
    )
  }

  return [
    `<div class="compact-flow-root is-parallel" role="region" aria-label="Compact Parallel Fan-out diagram with ${totalAgents} independent agents">`,
    orchestratorCardHtml,
    connectorHtml,
    bodyHtml,
    footerControls.length > 0 ? `<div class="wave-pills-bar">${footerControls.join('')}</div>` : '',
    '</div>'
  ].join('')
}
