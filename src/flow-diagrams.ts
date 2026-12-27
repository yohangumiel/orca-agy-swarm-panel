// Pure, XSS-safe SVG architecture diagram renderers for Solo, Parallel (Fan-out),
// and Swarm (Collaborative Cycle) views on Overview, Fan-out, and Solo empty state.
// Zero DOM dependencies and zero network requests so every helper is unit-testable.
import type { BoardMessage, SwarmMember, SwarmPlan } from './protocol'
import { classifyMemberPhase, escapeHtml, formatModelLabel } from './panel-format'
import { isCoordinatorBee, pickBeePalette, renderBeeAvatarSvg, renderBeeSvgGroup } from './bee-sprites'
import { summarizeBubbleText } from './stage-sim'

export interface SoloDiagramOptions {
  workspaceName?: string
  idPrefix?: string
}

export interface SoloCompactDiagramOptions {
  workspaceName?: string
}

export interface ParallelDiagramOptions {
  isLive?: boolean
  idPrefix?: string
  maxCards?: number
}

export interface ParallelCompactDiagramOptions {
  isLive?: boolean
  showAll?: boolean
  hideOverflowToggle?: boolean
}

export interface ParallelDiagramResult {
  svgHtml: string
  legendHtml: string
  totalAgents: number
  shownAgents: number
}

export interface SwarmCycleDiagramOptions {
  isLive?: boolean
  idPrefix?: string
  maxWorkers?: number
  totalMessageCount?: number
}

export interface SwarmCompactDiagramOptions {
  isLive?: boolean
  totalMessageCount?: number
}

export interface SwarmCycleDiagramResult {
  svgHtml: string
  legendHtml: string
  latestExchangeText: string
}

const BROADCAST_TARGETS = new Set(['all', 'everyone', 'swarm', 'here'])

function sanitizeIdPrefix(prefix: string | undefined, fallback: string): string {
  const raw = (prefix ?? '').trim()
  const cleaned = raw.replace(/[^A-Za-z0-9_-]+/g, '')
  return cleaned || fallback
}

function isOrchestratorOrCoordinator(member: Pick<SwarmMember, 'name' | 'role'>): boolean {
  if (isCoordinatorBee(member.name, member.role)) return true
  const roleLower = (member.role ?? '').trim().toLowerCase()
  const nameLower = (member.name ?? '').trim().toLowerCase()
  return roleLower === 'orchestrator' || nameLower === 'orchestrator'
}

function getSafePlanTask(plan: SwarmPlan | null | undefined, key: string): string {
  if (!plan || !plan.tasks || !Object.hasOwn(plan.tasks, key)) {
    return ''
  }
  const value = plan.tasks[key]
  return typeof value === 'string' ? value.trim() : ''
}

function safeSliceCodeUnits(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  let cut = Math.max(1, maxLen)
  const lastCode = text.charCodeAt(cut - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff && cut > 1) {
    cut -= 1
  }
  return text.slice(0, cut)
}

function truncateLine(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxChars) return clean
  return `${safeSliceCodeUnits(clean, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function wrapTwoLines(text: string, maxCharsPerLine: number): [string, string] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return ['', '']
  if (clean.length <= maxCharsPerLine) return [clean, '']

  const slice1 = safeSliceCodeUnits(clean, maxCharsPerLine)
  const lastSpace = slice1.lastIndexOf(' ')
  let line1: string
  let rest: string

  if (lastSpace >= Math.floor(maxCharsPerLine * 0.45)) {
    line1 = clean.slice(0, lastSpace).trimEnd()
    rest = clean.slice(lastSpace + 1).trimStart()
  } else {
    line1 = slice1.trimEnd()
    rest = clean.slice(slice1.length).trimStart()
  }

  const line2 = rest ? truncateLine(rest, maxCharsPerLine) : ''
  return [line1, line2]
}

function compactModelLabel(modelId: string, maxChars = 22): string {
  const formatted = formatModelLabel(modelId)
  if (!formatted) return ''
  return truncateLine(formatted, maxChars)
}

function phasePriority(phase: 'working' | 'waiting' | 'done' | 'unknown'): number {
  if (phase === 'working') return 0
  if (phase === 'waiting') return 1
  if (phase === 'unknown') return 2
  return 3
}

/**
 * Renders the clean Solo mode architecture diagram (`Você ⇄ Agente único`),
 * matching the approved v0.8 mockup for single-agent chat workspaces.
 */
export function renderSoloDiagramSvg(options?: SoloDiagramOptions): string {
  const p = sanitizeIdPrefix(options?.idPrefix, 'solo')
  const wsName = options?.workspaceName?.trim() || ''
  const wsLine = wsName ? truncateLine(wsName, 36) : ''
  const height = wsLine ? 174 : 158

  const wsCaptionHtml = wsLine
    ? `<text x="320" y="158" text-anchor="middle" fill="#64748b" font-size="10.5">${escapeHtml(wsLine)}</text>`
    : ''

  return [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${height}" role="img" aria-label="Modo Solo: chat direto entre Você e Agente único">`,
    '<defs>',
    `<marker id="${p}-arr-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#94a3b8"/>',
    '</marker>',
    '</defs>',
    '<rect x="56" y="38" width="174" height="80" rx="12" fill="rgba(148,163,184,0.08)" stroke="rgba(148,163,184,0.35)" stroke-width="1.5"/>',
    '<text x="143" y="72" text-anchor="middle" fill="currentColor" font-size="14" font-weight="700">Você</text>',
    '<text x="143" y="94" text-anchor="middle" fill="#94a3b8" font-size="11">Chat direto</text>',
    `<line x1="238" y1="69" x2="394" y2="69" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    `<line x1="394" y1="89" x2="238" y2="89" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    '<text x="316" y="60" text-anchor="middle" fill="#94a3b8" font-size="10.5">prompt</text>',
    '<text x="316" y="106" text-anchor="middle" fill="#94a3b8" font-size="10.5">resposta</text>',
    '<rect x="402" y="38" width="182" height="80" rx="12" fill="rgba(148,163,184,0.10)" stroke="rgba(148,163,184,0.45)" stroke-width="1.5"/>',
    renderBeeSvgGroup('solo-agent', 'worker', 432, 78, 26),
    '<text x="456" y="72" fill="currentColor" font-size="13.5" font-weight="700">Agente único</text>',
    '<text x="456" y="93" fill="#94a3b8" font-size="11">Single-agent chat</text>',
    wsCaptionHtml,
    '</svg>'
  ].join('')
}

/**
 * Renders the Parallel (1→N Fan-out) architecture diagram:
 * - Highlighted golden Orchestrator at the top center;
 * - Vertical fan-out arrows exclusively between Orchestrator and each independent subagent
 *   (`↓ brief` blue when working/waiting, `↑ entrega` green returning up when done/killed);
 * - Zero horizontal peer-to-peer edges between subagents, with subtle `"isolados"` dividers;
 * - Clickable agent cards (`data-jump-member`) showing bee sprite, status, model, and 2-line brief.
 */
export function renderParallelDiagramSvg(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null,
  options?: ParallelDiagramOptions
): ParallelDiagramResult {
  const p = sanitizeIdPrefix(options?.idPrefix, 'par')
  const isLive = Boolean(options?.isLive)
  const maxCards = Math.max(1, Math.floor(options?.maxCards ?? 6))

  const orchestrator = members.find((m) => isOrchestratorOrCoordinator(m)) ?? null
  const rawSubagents = members.filter((m) => m !== orchestrator)

  const classified = rawSubagents.map((member, index) => ({
    member,
    phase: classifyMemberPhase(member),
    index
  }))

  let workingCount = 0
  let waitingCount = 0
  let doneCount = 0
  for (const item of classified) {
    if (item.phase === 'working') workingCount += 1
    else if (item.phase === 'waiting') waitingCount += 1
    else if (item.phase === 'done') doneCount += 1
  }

  // Prioritize working -> waiting -> recent/active -> done
  const sorted = [...classified].sort((a, b) => {
    const diff = phasePriority(a.phase) - phasePriority(b.phase)
    if (diff !== 0) return diff
    if (b.member.lastReadSeq !== a.member.lastReadSeq) {
      return b.member.lastReadSeq - a.member.lastReadSeq
    }
    return a.index - b.index
  })

  const visible = sorted.slice(0, maxCards)
  const totalAgents = rawSubagents.length
  const shownAgents = visible.length
  const hiddenCount = Math.max(0, totalAgents - shownAgents)

  const orchName = orchestrator?.name || 'orchestrator'
  const orchModel = compactModelLabel(orchestrator?.model || '', 22)
  const orchCountParts: string[] = []
  if (workingCount > 0) orchCountParts.push(`${workingCount} rodando`)
  if (waitingCount > 0) orchCountParts.push(`${waitingCount} aguardando`)
  if (doneCount > 0 || totalAgents > 0) orchCountParts.push(`${doneCount} done`)
  const orchSubLine = [orchModel, orchCountParts.join(' · ') || '0 agentes']
    .filter(Boolean)
    .join(' · ')

  const cardW = 184
  const cardH = 92
  const firstRowY = 186
  const rowStride = 148
  const rowCount = visible.length > 0 ? Math.ceil(visible.length / 3) : 0
  const baseHeight =
    rowCount === 0
      ? 182
      : firstRowY + (rowCount - 1) * rowStride + cardH + (hiddenCount > 0 ? 44 : 26)

  const orchX = 175
  const orchY = 14
  const orchW = 290
  const orchH = 62
  const orchBottomY = orchY + orchH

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

  const orchestratorHtml = [
    `<g${orchAttrs}>`,
    `<title>Orchestrator (${escapeHtml(orchName)})</title>`,
    `<rect x="${orchX}" y="${orchY}" width="${orchW}" height="${orchH}" rx="12" fill="rgba(245,158,11,0.11)" stroke="rgba(245,158,11,0.55)" stroke-width="1.8"/>`,
    renderBeeSvgGroup(orchName, 'coordinator', orchX + 30, orchY + 32, 28, {
      activeDot: isLive && workingCount > 0
    }),
    `<text x="${orchX + 54}" y="${orchY + 26}" fill="currentColor" font-size="14" font-weight="700">Orchestrator</text>`,
    `<text x="${orchX + 54}" y="${orchY + 44}" fill="#cbd5e1" font-size="11">${escapeHtml(truncateLine(orchSubLine, 38))}</text>`,
    '</g>'
  ].join('')

  const arrowsParts: string[] = []
  const dividersParts: string[] = []
  const cardsParts: string[] = []

  if (visible.length === 0) {
    cardsParts.push(
      '<rect x="140" y="108" width="360" height="52" rx="10" fill="rgba(148,163,184,0.06)" stroke="rgba(148,163,184,0.24)" stroke-dasharray="4 4"/>',
      '<text x="320" y="138" text-anchor="middle" fill="#94a3b8" font-size="11.5">Nenhum subagente paralelo registrado ainda</text>'
    )
  } else {
    for (let row = 0; row < rowCount; row += 1) {
      const rowItems = visible.slice(row * 3, row * 3 + 3)
      const countInRow = rowItems.length
      const rowY = firstRowY + row * rowStride

      const xs: number[] =
        countInRow === 1
          ? [228]
          : countInRow === 2
            ? [112, 344]
            : [16, 228, 440]

      // Subtle vertical "isolados" dividers between cards in the same row (no horizontal links!)
      if (countInRow === 2) {
        dividersParts.push(
          `<line x1="320" y1="${rowY + 18}" x2="320" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
          `<text x="320" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolados</text>`
        )
      } else if (countInRow === 3) {
        dividersParts.push(
          `<line x1="214" y1="${rowY + 18}" x2="214" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
          `<line x1="426" y1="${rowY + 18}" x2="426" y2="${rowY + cardH - 10}" stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 4"/>`,
          `<text x="214" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolados</text>`,
          `<text x="426" y="${rowY + cardH + 13}" text-anchor="middle" fill="#64748b" font-size="9.5">isolados</text>`
        )
      }

      for (let col = 0; col < countInRow; col += 1) {
        const { member, phase } = rowItems[col]
        const cardX = xs[col]
        const cardCx = cardX + cardW / 2
        const isDone = phase === 'done'
        const isWorking = phase === 'working'
        const isWaiting = phase === 'waiting'

        // Arrow anchor on bottom of Orchestrator
        const anchorOffsets =
          countInRow === 1 ? [0] : countInRow === 2 ? [-40, 40] : [-45, 0, 45]
        const orchAnchorX = 320 + anchorOffsets[col]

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
          if (isDone) {
            // Arrow UP from agent to Orchestrator (only reports back when finished!)
            pathD =
              Math.abs(cardCx - orchAnchorX) < 4
                ? `M ${cardCx} ${rowY - 2} L ${orchAnchorX} ${orchBottomY + 6}`
                : `M ${cardCx} ${rowY - 2} C ${cardCx} 122, ${orchAnchorX} 126, ${orchAnchorX} ${orchBottomY + 6}`
          } else {
            // Arrow DOWN from Orchestrator to agent
            pathD =
              Math.abs(cardCx - orchAnchorX) < 4
                ? `M ${orchAnchorX} ${orchBottomY} L ${cardCx} ${rowY - 8}`
                : `M ${orchAnchorX} ${orchBottomY} C ${orchAnchorX} 125, ${cardCx} 118, ${cardCx} ${rowY - 8}`
          }
          pillCx = Math.round((orchAnchorX + cardCx * 2) / 3)
          pillCy = 123
        } else {
          // Route cleanly down the vertical divider channels (x=214 or x=426) so arrows
          // connect directly to Orchestrator without crossing any Row-0 card.
          const channelX =
            cardCx < 260
              ? 208 + Math.min(row, 2) * 3
              : cardCx > 380
                ? 432 - Math.min(row, 2) * 3
                : 220
          const bendY = rowY - 28
          const entryY = orchBottomY + 20
          if (isDone) {
            pathD = `M ${cardCx} ${rowY - 2} C ${cardCx} ${bendY}, ${channelX} ${bendY}, ${channelX} ${bendY - 12} L ${channelX} ${entryY} Q ${channelX} ${orchBottomY + 6} ${orchAnchorX} ${orchBottomY + 6}`
          } else {
            pathD = `M ${orchAnchorX} ${orchBottomY} Q ${channelX} ${orchBottomY + 8} ${channelX} ${entryY} L ${channelX} ${bendY - 12} C ${channelX} ${bendY}, ${cardCx} ${bendY}, ${cardCx} ${rowY - 8}`
          }
          pillCx = cardCx
          pillCy = rowY - 24
        }

        const pillLabel = isDone ? '↑ entrega' : '↓ brief'
        const pillW = isDone ? 74 : 66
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

        const displayName = truncateLine(member.name, isDone ? 13 : 16)
        const shortModel = compactModelLabel(member.model || '', 17)
        const subText = isDone
          ? shortModel || 'Concluído'
          : isWorking
            ? shortModel
              ? `Working · ${truncateLine(shortModel, 13)}`
              : 'Working'
            : isWaiting
              ? shortModel
                ? `Waiting · ${truncateLine(shortModel, 13)}`
                : 'Waiting'
              : shortModel || 'Idle'
        const subColor = isWorking ? '#38bdf8' : isWaiting ? '#fbbf24' : '#94a3b8'

        const rawBrief =
          member.taskBrief?.trim() || getSafePlanTask(plan, member.name)
        const cleanedBrief = rawBrief ? summarizeBubbleText(rawBrief, 64) : ''
        const [briefLine1, briefLine2] = cleanedBrief
          ? wrapTwoLines(cleanedBrief, 26)
          : isDone
            ? ['Tarefa concluída', 'entregue ao Orquestrador']
            : ['Executando tarefa', 'isolado dos pares']

        cardsParts.push(
          `<g class="flow-node-hit" data-jump-member="${escapeHtml(member.name)}" role="button" tabindex="0">`,
          `<title>${escapeHtml(member.name)}${rawBrief ? ` — ${escapeHtml(rawBrief)}` : ''}</title>`,
          `<rect x="${cardX}" y="${rowY}" width="${cardW}" height="${cardH}" rx="11" fill="${cardFill}" stroke="${cardStroke}" stroke-width="1.6"/>`,
          statusIndicatorHtml,
          renderBeeSvgGroup(member.name, member.role || 'worker', cardX + 25, rowY + 28, 24, {
            retired: isDone
          }),
          `<text x="${cardX + 44}" y="${rowY + 24}" fill="currentColor" font-size="12" font-weight="700">${escapeHtml(displayName)}</text>`,
          `<text x="${cardX + 44}" y="${rowY + 38}" fill="${subColor}" font-size="10" font-weight="${isWorking ? '600' : '500'}">${escapeHtml(subText)}</text>`,
          `<text x="${cardX + 12}" y="${rowY + 62}" fill="#cbd5e1" font-size="10.5">${escapeHtml(briefLine1)}</text>`,
          briefLine2
            ? `<text x="${cardX + 12}" y="${rowY + 77}" fill="#94a3b8" font-size="10">${escapeHtml(briefLine2)}</text>`
            : '',
          '</g>'
        )
      }
    }
  }

  const overflowPillHtml =
    hiddenCount > 0
      ? [
          `<rect x="244" y="${baseHeight - 30}" width="152" height="22" rx="11" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.35)"/>`,
          `<text x="320" y="${baseHeight - 15}" text-anchor="middle" fill="#cbd5e1" font-size="10.5" font-weight="600">+${hiddenCount} ${hiddenCount === 1 ? 'agente oculto' : 'agentes ocultos'}</text>`
        ].join('')
      : ''

  const svgHtml = [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${baseHeight}" role="img" aria-label="Desenho Parallel Fan-out: Orquestrador e ${totalAgents} agentes independentes">`,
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
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#38bdf8"></span>↓ brief (trabalhando)</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#4ade80"></span>↑ só responde ao Orquestrador ao terminar</span>',
    '</div>',
    '<span>Zero conversa entre pares</span>',
    '</div>'
  ].join('')

  return {
    svgHtml,
    legendHtml,
    totalAgents,
    shownAgents
  }
}

interface SwarmNodeBox {
  id: string
  member: SwarmMember
  isCoordinator: boolean
  cx: number
  cy: number
  w: number
  h: number
  phase: 'working' | 'waiting' | 'done' | 'unknown'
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
 * - Subtle dashed collaboration ring + central `MURAL · N POSTS` pill;
 * - Crowned golden `@coordinator` at the top center;
 * - Up to `maxWorkers` (default 6) Swarm workers arranged cleanly around the ring;
 * - Directed curved Bezier arrows showing real back-and-forth (`⇄`) exchanges from `board.jsonl`,
 *   separating `A → B` and `B → A` onto opposite sides so bidirectional debates stand out visually.
 */
export function renderSwarmCycleDiagramSvg(
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  plan: SwarmPlan | null,
  options?: SwarmCycleDiagramOptions
): SwarmCycleDiagramResult {
  const p = sanitizeIdPrefix(options?.idPrefix, 'swm')
  const isLive = Boolean(options?.isLive)
  const maxWorkers = Math.max(1, Math.floor(options?.maxWorkers ?? 6))

  const sortedMessages = [...messages].sort((a, b) => a.seq - b.seq)

  // Scope strictly to Swarm members (exclude parallel subagents in hybrid runs)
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
    if (!agent || knownLower.has(lower) || BROADCAST_TARGETS.has(lower)) continue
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

  // Count sent/received activity per agent to prioritize active debaters when > maxWorkers
  const activityCounts = new Map<string, number>()
  const latestMsgByAgent = new Map<string, BoardMessage>()
  for (const msg of sortedMessages) {
    const fromLower = msg.agent.trim().toLowerCase()
    if (fromLower) {
      activityCounts.set(fromLower, (activityCounts.get(fromLower) ?? 0) + 1)
      latestMsgByAgent.set(fromLower, msg)
    }
    for (const rawTarget of msg.mentions) {
      const targetLower = rawTarget.trim().toLowerCase()
      if (!targetLower || BROADCAST_TARGETS.has(targetLower) || targetLower === fromLower) continue
      activityCounts.set(targetLower, (activityCounts.get(targetLower) ?? 0) + 1)
    }
  }

  const rankedWorkers = workerList
    .map((member, index) => ({
      member,
      phase: classifyMemberPhase(member),
      activity: activityCounts.get(member.name.toLowerCase()) ?? 0,
      index
    }))
    .sort((a, b) => {
      const pDiff = phasePriority(a.phase) - phasePriority(b.phase)
      if (pDiff !== 0) return pDiff
      if (b.activity !== a.activity) return b.activity - a.activity
      return a.index - b.index
    })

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

  const coordBox: SwarmNodeBox = {
    id: coordMemberResolved.name,
    member: coordMemberResolved,
    isCoordinator: true,
    cx: 320,
    cy: 44,
    w: 176,
    h: 60,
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
    pillCy = 134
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

  // Aggregate directed edges from board.jsonl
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

  const edges = [...edgeMap.values()].sort((a, b) => a.lastSeq - b.lastSeq)
  const latestEdgeKey = latestExchange ? `${latestExchange.from}->${latestExchange.to}` : null

  // Count bidirectional peer pairs for central subtitle
  let bidirectionalPairs = 0
  const countedPairs = new Set<string>()
  for (const edge of edges) {
    const revKey = `${edge.to}->${edge.from}`
    if (!edgeMap.has(revKey)) continue
    const pairKey = [edge.from, edge.to].sort().join('<->')
    if (!countedPairs.has(pairKey)) {
      countedPairs.add(pairKey)
      bidirectionalPairs += 1
    }
  }

  // Pick top 6 edges to receive clickable #seq labels (always keeping latestExchange first)
  const labelEligibleKeys = new Set<string>()
  const rankedEdges = [...edges].sort((a, b) => {
    const aLatest = `${a.from}->${a.to}` === latestEdgeKey ? 1 : 0
    const bLatest = `${b.from}->${b.to}` === latestEdgeKey ? 1 : 0
    if (bLatest !== aLatest) return bLatest - aLatest
    if (b.count !== a.count) return b.count - a.count
    return b.lastSeq - a.lastSeq
  })
  for (const e of rankedEdges.slice(0, 6)) {
    labelEligibleKeys.add(`${e.from}->${e.to}`)
  }

  const nodeById = new Map<string, SwarmNodeBox>()
  for (const node of allNodes) {
    nodeById.set(node.id, node)
  }

  const defsHtml = [
    '<defs>',
    `<marker id="${p}-s-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#f59e0b"/>',
    '</marker>',
    `<marker id="${p}-s-blue" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#60a5fa"/>',
    '</marker>',
    `<marker id="${p}-s-pink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#f472b6"/>',
    '</marker>',
    `<marker id="${p}-s-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#4ade80"/>',
    '</marker>',
    '</defs>'
  ].join('')

  const edgeSvgParts: string[] = []
  const labelSvgParts: string[] = []

  for (const edge of edges) {
    const fromNode = nodeById.get(edge.from)
    const toNode = nodeById.get(edge.to)
    if (!fromNode || !toNode) continue

    const edgeKey = `${edge.from}->${edge.to}`
    const reverseEdge = edgeMap.get(`${edge.to}->${edge.from}`) ?? null
    const isBidirectional = Boolean(reverseEdge)
    const isReturnArc =
      isBidirectional &&
      reverseEdge !== null &&
      (edge.firstSeq > reverseEdge.firstSeq ||
        (edge.firstSeq === reverseEdge.firstSeq && edge.from.localeCompare(edge.to) > 0))
    const isCoordEdge = fromNode.isCoordinator || toNode.isCoordinator
    const isLatest = edgeKey === latestEdgeKey

    // Semantic color & style
    let strokeColor = '#60a5fa'
    let markerId = `${p}-s-blue`
    let dashAttr = ''

    if (edge.lastKind === 'done') {
      strokeColor = '#4ade80'
      markerId = `${p}-s-green`
    } else if (isCoordEdge) {
      strokeColor = '#f59e0b'
      markerId = `${p}-s-amber`
    } else if (isReturnArc) {
      strokeColor = '#f472b6'
      markerId = `${p}-s-pink`
      dashAttr = ' stroke-dasharray="4 3"'
    }

    // Animate ONLY the latest active exchange when live (0% CPU when idle/finished)
    const animCls = isLive && isLatest && !dashAttr ? ' class="anim-flow"' : ''

    // Compute curved Bezier geometry separating A->B and B->A on opposite sides
    const dx = toNode.cx - fromNode.cx
    const dy = toNode.cy - fromNode.cy
    const dist = Math.max(1, Math.hypot(dx, dy))
    const nx = -dy / dist
    const ny = dx / dist

    // For bidirectional pairs, each direction uses its own +normal side, which are
    // geometrically opposite vectors (so A->B bows to one side, B->A bows to the other!).
    // For single-direction edges, bow gently outward away from the ring center.
    let curveOffset: number
    let anchorShift = 0

    if (isBidirectional) {
      curveOffset = Math.min(72, Math.max(36, dist * 0.24))
      anchorShift = 10
    } else {
      const mx0 = (fromNode.cx + toNode.cx) / 2
      const my0 = (fromNode.cy + toNode.cy) / 2
      const outDot = (mx0 - 320) * nx + (my0 - ringCy) * ny
      const sign = outDot >= 0 ? 1 : -1
      curveOffset = sign * Math.min(46, Math.max(24, dist * 0.16))
    }

    const startPt = rectBorderPoint(fromNode, toNode.cx, toNode.cy, anchorShift)
    const endPt = rectBorderPoint(toNode, fromNode.cx, fromNode.cy, -anchorShift)
    const midX = (startPt.x + endPt.x) / 2
    const midY = (startPt.y + endPt.y) / 2
    let ctrlX = midX + nx * curveOffset
    let ctrlY = midY + ny * curveOffset

    // Clear the central MURAL pill if the Bezier midpoint lands on top of it
    const prelimLx = 0.25 * startPt.x + 0.5 * ctrlX + 0.25 * endPt.x
    const prelimLy = 0.25 * startPt.y + 0.5 * ctrlY + 0.25 * endPt.y
    if (Math.abs(prelimLx - 320) < 100 && Math.abs(prelimLy - pillCy) < 34) {
      const dir = curveOffset >= 0 ? 1 : -1
      if (Math.abs(nx) >= Math.abs(ny)) {
        ctrlX += nx * dir * 165
      } else {
        ctrlX += dir * 145
      }
    }

    // Keep control point well inside the viewBox horizontally & vertically
    ctrlX = Math.max(18, Math.min(622, ctrlX))
    ctrlY = Math.max(18, Math.min(svgHeight - 16, ctrlY))

    const pathD = `M ${startPt.x} ${startPt.y} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${endPt.x} ${endPt.y}`
    edgeSvgParts.push(
      `<path d="${pathD}" fill="none" stroke="${strokeColor}" stroke-width="${isLatest ? '2.4' : '1.9'}"${dashAttr}${animCls} marker-end="url(#${markerId})"/>`
    )

    if (labelEligibleKeys.has(edgeKey)) {
      const lx = Math.round((0.25 * startPt.x + 0.5 * ctrlX + 0.25 * endPt.x) * 10) / 10
      const ly = Math.round((0.25 * startPt.y + 0.5 * ctrlY + 0.25 * endPt.y) * 10) / 10

      let labelText: string
      if (edge.lastKind === 'done') {
        labelText = edge.count > 1 ? `#${edge.lastSeq} [done] (${edge.count}×)` : `#${edge.lastSeq} [done]`
      } else if (edge.lastKind === 'brief') {
        labelText = edge.count > 1 ? `#${edge.lastSeq} brief (${edge.count}×)` : `#${edge.lastSeq} brief`
      } else if (edge.lastKind === 'stall') {
        labelText = `#${edge.lastSeq} stall`
      } else if (edge.lastKind === 'escalate') {
        labelText = `#${edge.lastSeq} escalate`
      } else if (isBidirectional && !isCoordEdge) {
        labelText = edge.count > 1 ? `#${edge.lastSeq} ⇄ (${edge.count}×)` : `#${edge.lastSeq} ⇄`
      } else if (edge.count > 1) {
        labelText = `#${edge.lastSeq} (${edge.count}×)`
      } else {
        labelText = `#${edge.lastSeq}`
      }

      const pillW = Math.max(54, Math.min(132, Math.round(labelText.length * 6.4 + 16)))
      let clampedLx = Math.max(pillW / 2 + 6, Math.min(634 - pillW / 2, lx))
      const clampedLy = Math.max(14, Math.min(svgHeight - 14, ly))
      const minClearanceX = 76 + pillW / 2
      if (Math.abs(clampedLy - pillCy) < 34 && Math.abs(clampedLx - 320) < minClearanceX) {
        const pushSide = clampedLx < 320 ? -1 : 1
        clampedLx = Math.max(
          pillW / 2 + 6,
          Math.min(634 - pillW / 2, 320 + pushSide * minClearanceX)
        )
      }

      labelSvgParts.push(
        `<g class="flow-edge-hit" data-jump-seq="${edge.lastSeq}" role="button" tabindex="0">`,
        `<title>Ir para #${edge.lastSeq} (@${escapeHtml(edge.from)} → @${escapeHtml(edge.to)})</title>`,
        `<rect x="${(clampedLx - pillW / 2).toFixed(1)}" y="${(clampedLy - 10).toFixed(1)}" width="${pillW}" height="20" rx="10" fill="var(--orca-card, #0f172a)" stroke="${strokeColor}" stroke-opacity="0.6" stroke-width="1"/>`,
        `<text x="${clampedLx.toFixed(1)}" y="${(clampedLy + 3.5).toFixed(1)}" text-anchor="middle" fill="${strokeColor}" font-size="10" font-weight="700">${escapeHtml(labelText)}</text>`,
        '</g>'
      )
    }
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
      cardSvgParts.push(
        `<g${clickableAttr}>`,
        `<title>${escapeHtml(handleText)}</title>`,
        `<rect x="${x}" y="${y}" width="${node.w}" height="${node.h}" rx="12" fill="${fillBg}" stroke="${strokeCol}" stroke-width="1.8"/>`,
        renderBeeSvgGroup(node.id, 'coordinator', x + 28, y + 31, 26, {
          activeDot: isLive && isWorking
        }),
        `<text x="${x + 50}" y="${y + 26}" fill="currentColor" font-size="13" font-weight="700">${escapeHtml(handleText)}</text>`,
        `<text x="${x + 50}" y="${y + 42}" fill="#cbd5e1" font-size="10">${escapeHtml(shortModel || 'Coordinator')}</text>`,
        '</g>'
      )
    } else {
      const dotColor = isWorking ? '#4ade80' : isWaiting ? '#fbbf24' : '#94a3b8'
      const topRightHtml = isDone
        ? `<text x="${x + node.w - 11}" y="${y + 16}" text-anchor="end" fill="#4ade80" font-size="10" font-weight="700">✓</text>`
        : `<circle cx="${x + node.w - 14}" cy="${y + 14}" r="4.2" fill="${dotColor}"${isLive && isWorking ? ' class="anim-pulse"' : ''}/>`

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

      const lastMsg = latestMsgByAgent.get(node.id.toLowerCase())
      const rawLine =
        (lastMsg ? summarizeBubbleText(lastMsg.text, 34) : '') ||
        node.member.taskBrief?.trim() ||
        getSafePlanTask(plan, node.id) ||
        (isDone ? 'Concluído' : 'No mural do enxame')
      const summaryLine = truncateLine(rawLine, n <= 3 ? 23 : 21)

      cardSvgParts.push(
        `<g class="flow-node-hit" data-jump-member="${escapeHtml(node.id)}" role="button" tabindex="0">`,
        `<title>${escapeHtml(handleText)} — ${escapeHtml(rawLine)}</title>`,
        `<rect x="${x}" y="${y}" width="${node.w}" height="${node.h}" rx="12" fill="${fillBg}" stroke="${strokeCol}" stroke-width="1.6"/>`,
        topRightHtml,
        renderBeeSvgGroup(node.id, node.member.role || 'worker', x + 24, y + 27, 23, {
          retired: isDone
        }),
        `<text x="${x + 43}" y="${y + 24}" fill="currentColor" font-size="11.5" font-weight="700">${escapeHtml(handleText)}</text>`,
        `<text x="${x + 43}" y="${y + 38}" fill="${accentColor}" font-size="9.5" font-weight="600">${escapeHtml(statusText)}</text>`,
        `<text x="${x + 12}" y="${y + node.h - 13}" fill="#cbd5e1" font-size="10">${escapeHtml(summaryLine)}</text>`,
        '</g>'
      )
    }
  }

  const postCount =
    typeof options?.totalMessageCount === 'number' && Number.isFinite(options.totalMessageCount)
      ? Math.max(sortedMessages.length, Math.round(options.totalMessageCount))
      : sortedMessages.length
  const muralTitle = `MURAL · ${postCount} ${postCount === 1 ? 'POST' : 'POSTS'}`
  const muralSub =
    bidirectionalPairs > 0
      ? '⇄ debate em ciclo'
      : postCount > 0
        ? '⇄ mural em ciclo'
        : 'aguardando posts'

  const centralPillHtml = [
    `<rect x="248" y="${pillCy - 22}" width="144" height="44" rx="22" fill="rgba(245,158,11,0.10)" stroke="rgba(245,158,11,0.42)" stroke-width="1.3"/>`,
    `<text x="320" y="${pillCy - 3}" text-anchor="middle" fill="#fbbf24" font-size="10.5" font-weight="700">${escapeHtml(muralTitle)}</text>`,
    `<text x="320" y="${pillCy + 11}" text-anchor="middle" fill="#cbd5e1" font-size="9.5">${escapeHtml(muralSub)}</text>`
  ].join('')

  const emptyWorkersHint =
    n === 0
      ? '<text x="320" y="204" text-anchor="middle" fill="#94a3b8" font-size="11">Aguardando workers entrarem no ciclo</text>'
      : ''

  const overflowWorkersHtml =
    hiddenWorkers > 0
      ? [
          `<rect x="248" y="${svgHeight - 28}" width="144" height="21" rx="10" fill="rgba(148,163,184,0.12)" stroke="rgba(148,163,184,0.35)"/>`,
          `<text x="320" y="${svgHeight - 14}" text-anchor="middle" fill="#cbd5e1" font-size="10" font-weight="600">+${hiddenWorkers} ${hiddenWorkers === 1 ? 'worker no enxame' : 'workers no enxame'}</text>`
        ].join('')
      : ''

  const svgHtml = [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${svgHeight}" role="img" aria-label="Desenho Swarm Ciclo Colaborativo com ${n} workers e ${postCount} posts">`,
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
    ? `Última troca: #${latestExchange.seq} @${latestExchange.from} → @${latestExchange.to}`
    : postCount > 0
      ? `${postCount} ${postCount === 1 ? 'post' : 'posts'} no mural`
      : 'Sem trocas registradas ainda'

  const legendHtml = [
    '<div class="flow-legend-bar">',
    '<div class="flow-legend-items">',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#f59e0b"></span>brief / veredito</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#60a5fa"></span>⇄ ida e volta entre pares</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#f472b6"></span>contraponto / revisão</span>',
    '<span class="flow-legend-item"><span class="flow-swatch" style="background:#4ade80"></span>[done]</span>',
    '</div>',
    `<span class="flow-legend-latest">${escapeHtml(latestExchangeText)}</span>`,
    '</div>'
  ].join('')

  return {
    svgHtml,
    legendHtml,
    latestExchangeText
  }
}

function formatCompactPhaseLabel(phase: 'working' | 'waiting' | 'done' | 'unknown'): string {
  if (phase === 'working') return 'Running'
  if (phase === 'waiting') return 'Waiting'
  if (phase === 'done') return 'Done'
  return 'Idle'
}

function renderVerticalDualArrowSvg(leftColor: string, rightColor: string): string {
  return [
    '<svg class="compact-connector-svg" viewBox="0 0 28 24" width="28" height="24" fill="none" aria-hidden="true">',
    `<line x1="9" y1="2" x2="9" y2="19" stroke="${leftColor}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M5.5 16.5 L9 21 L12.5 16.5" stroke="${leftColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<line x1="19" y1="22" x2="19" y2="5" stroke="${rightColor}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M15.5 7.5 L19 3 L22.5 7.5" stroke="${rightColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    '</svg>'
  ].join('')
}

/**
 * Renders a crisp, readable HTML+SVG Solo mode diagram designed for narrow
 * sidebars (`< 440px`, down to `219px`): native HTML cards + pure SVG vertical connector.
 */
export function renderSoloDiagramCompactHtml(options?: SoloCompactDiagramOptions): string {
  const wsName = options?.workspaceName?.trim() || ''
  const wsCaption = wsName
    ? `<div class="compact-flow-caption" title="${escapeHtml(wsName)}">${escapeHtml(truncateLine(wsName, 44))}</div>`
    : ''

  return [
    '<div class="compact-flow-root is-solo" role="region" aria-label="Modo Solo: chat direto entre Você e Agente único">',
    '<div class="compact-flow-node is-solo-user">',
    '<div class="compact-node-top">',
    '<span class="compact-node-title">Você</span>',
    '<span class="compact-node-sub">Chat direto</span>',
    '</div>',
    '</div>',
    '<div class="compact-flow-connector">',
    renderVerticalDualArrowSvg('#94a3b8', '#94a3b8'),
    '<div class="compact-connector-meta">',
    '<span class="compact-connector-pills"><span class="compact-dir-badge is-neutral">↓ prompt</span><span class="compact-dir-badge is-neutral">↑ resposta</span></span>',
    '</div>',
    '</div>',
    '<div class="compact-flow-node is-solo-agent">',
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg('solo-agent', 'worker', { size: 22 })}</span>`,
    '<div class="compact-node-heading">',
    '<span class="compact-node-title">Agente único</span>',
    '<span class="compact-node-sub">Single-agent chat</span>',
    '</div>',
    '</div>',
    '</div>',
    wsCaption,
    '</div>'
  ].join('')
}

/**
 * Renders a crisp, readable HTML+SVG Parallel (1→N Fan-out) diagram for narrow
 * sidebars (`< 440px`, down to `219px`):
 * - Golden Orchestrator card on top;
 * - Pure vertical SVG connector (`↓ brief` blue / `↑ entrega` green) with `"isolados"` note;
 * - Native HTML subagent cards (zero horizontal lines between cards), clickable via `data-jump-member`.
 */
export function renderParallelDiagramCompactHtml(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null,
  options?: ParallelCompactDiagramOptions
): string {
  const isLive = Boolean(options?.isLive)
  const showAll = Boolean(options?.showAll)

  const orchestrator = members.find((m) => isOrchestratorOrCoordinator(m)) ?? null
  const rawSubagents = members.filter((m) => m !== orchestrator)

  const classified = rawSubagents.map((member, index) => ({
    member,
    phase: classifyMemberPhase(member),
    index
  }))

  let workingCount = 0
  let waitingCount = 0
  let doneCount = 0
  for (const item of classified) {
    if (item.phase === 'working') workingCount += 1
    else if (item.phase === 'waiting') waitingCount += 1
    else if (item.phase === 'done') doneCount += 1
  }

  const sorted = [...classified].sort((a, b) => {
    const diff = phasePriority(a.phase) - phasePriority(b.phase)
    if (diff !== 0) return diff
    if (b.member.lastReadSeq !== a.member.lastReadSeq) {
      return b.member.lastReadSeq - a.member.lastReadSeq
    }
    return a.index - b.index
  })

  const activeItems = sorted.filter((i) => i.phase === 'working' || i.phase === 'waiting')
  const inactiveItems = sorted.filter((i) => i.phase !== 'working' && i.phase !== 'waiting')
  const maxInactivePreview = 5
  const visible = showAll
    ? [...activeItems, ...inactiveItems]
    : [...activeItems, ...inactiveItems.slice(0, maxInactivePreview)]
  const hasHiddenToggle =
    !options?.hideOverflowToggle && inactiveItems.length > maxInactivePreview
  const totalAgents = rawSubagents.length

  const orchName = orchestrator?.name || 'orchestrator'
  const orchModel = formatModelLabel(orchestrator?.model || '')
  const countParts: string[] = []
  if (workingCount > 0) countParts.push(`${workingCount} rodando`)
  if (waitingCount > 0) countParts.push(`${waitingCount} aguardando`)
  countParts.push(`${doneCount} done`)
  const orchCountsText = totalAgents > 0 ? countParts.join(' · ') : '0 agentes'

  const orchInner = [
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg(orchName, 'coordinator', {
      size: 22,
      activeDot: isLive && workingCount > 0
    })}</span>`,
    '<div class="compact-node-heading">',
    '<span class="compact-node-title">Orchestrator</span>',
    `<span class="compact-node-sub">${escapeHtml(orchCountsText)}</span>`,
    '</div>',
    '</div>',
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
    '<span class="compact-dir-badge is-delivery">↑ entrega</span>',
    '</span>',
    '<span class="compact-connector-note">só falam com o Orquestrador · isolados</span>',
    '</div>',
    '</div>'
  ].join('')

  const cardsHtml =
    visible.length === 0
      ? '<div class="compact-flow-empty">Nenhum subagente paralelo registrado ainda</div>'
      : visible
          .map(({ member, phase }) => {
            const isDone = phase === 'done'
            const isWorking = phase === 'working'
            const isWaiting = phase === 'waiting'
            const statusLabel = formatCompactPhaseLabel(phase)
            const dirBadgeHtml = isDone
              ? '<span class="compact-dir-badge is-delivery">↑ entrega</span>'
              : isWorking || isWaiting
                ? '<span class="compact-dir-badge is-brief">↓ brief</span>'
                : '<span class="compact-dir-badge is-neutral">↓ brief</span>'

            const rawBrief =
              member.taskBrief?.trim() || getSafePlanTask(plan, member.name)
            const briefText = rawBrief
              ? summarizeBubbleText(rawBrief, 140)
              : isDone
                ? 'Tarefa concluída · entregue ao Orquestrador'
                : 'Executando tarefa · isolado dos pares'

            const modelLabel = formatModelLabel(member.model || '')
            const roleTrim = (member.role || '').trim()
            const roleLower = roleTrim.toLowerCase()
            const hasSpecificRole =
              Boolean(roleLower) && roleLower !== 'worker' && roleLower !== 'subagent'
            const handleLabel = hasSpecificRole ? `${roleTrim} · @${member.name}` : `@${member.name}`

            const titleText = rawBrief ? `${member.name} — ${rawBrief}` : member.name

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
              '<div class="compact-node-meta">',
              `<span class="compact-node-handle" title="${escapeHtml(handleLabel)}">${escapeHtml(handleLabel)}</span>`,
              modelLabel
                ? `<span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>`
                : '',
              '</div>',
              '</button>'
            ].join('')
          })
          .join('')

  const toggleBtnHtml = hasHiddenToggle
    ? `<button type="button" class="overview-show-all-btn" data-toggle-overview-parallel="true">${showAll ? 'Mostrar menos' : `Mostrar todos (${totalAgents})`}</button>`
    : ''

  return [
    `<div class="compact-flow-root is-parallel" role="region" aria-label="Desenho compacto Parallel Fan-out com ${totalAgents} agentes independentes">`,
    orchestratorCardHtml,
    connectorHtml,
    `<div class="compact-flow-list">${cardsHtml}</div>`,
    toggleBtnHtml,
    '</div>'
  ].join('')
}

/**
 * Renders a crisp, readable HTML+SVG Swarm Collaborative Cycle diagram for narrow
 * sidebars (`< 440px`, down to `219px`):
 * - Golden `@coordinator` card on top;
 * - Vertical `⇄` connector into a central `MURAL · N POSTS · ⇄ debate em ciclo` bar
 *   with up to 3 clickable exchange chips (`data-jump-seq`);
 * - Left amber/blue `.compact-cycle-rail` connecting clickable Swarm worker cards
 *   (strictly excluding `memberOrigin === 'parallel'`).
 */
export function renderSwarmCycleDiagramCompactHtml(
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  plan: SwarmPlan | null,
  options?: SwarmCompactDiagramOptions
): string {
  const isLive = Boolean(options?.isLive)
  const sortedMessages = [...messages].sort((a, b) => a.seq - b.seq)

  // Scope strictly to Swarm members (never include parallel subagents in hybrid runs)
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
  for (const w of workerList) {
    memberNameByLower.set(w.name.toLowerCase(), w.name)
  }

  const activityCounts = new Map<string, number>()
  const latestMsgByAgent = new Map<string, BoardMessage>()
  const directedEdges = new Map<
    string,
    { from: string; to: string; count: number; lastSeq: number; lastKind: BoardMessage['kind'] }
  >()

  for (const msg of sortedMessages) {
    const fromLower = msg.agent.trim().toLowerCase()
    const fromName = memberNameByLower.get(fromLower)
    if (fromLower) {
      activityCounts.set(fromLower, (activityCounts.get(fromLower) ?? 0) + 1)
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
      activityCounts.set(targetName.toLowerCase(), (activityCounts.get(targetName.toLowerCase()) ?? 0) + 1)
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

  const rankedWorkers = workerList
    .map((member, index) => ({
      member,
      phase: classifyMemberPhase(member),
      activity: activityCounts.get(member.name.toLowerCase()) ?? 0,
      index
    }))
    .sort((a, b) => {
      const pDiff = phasePriority(a.phase) - phasePriority(b.phase)
      if (pDiff !== 0) return pDiff
      if (b.activity !== a.activity) return b.activity - a.activity
      return a.index - b.index
    })

  const postCount =
    typeof options?.totalMessageCount === 'number' && Number.isFinite(options.totalMessageCount)
      ? Math.max(sortedMessages.length, Math.round(options.totalMessageCount))
      : sortedMessages.length
  const muralTitle = `MURAL · ${postCount} ${postCount === 1 ? 'POST' : 'POSTS'}`
  const muralSub =
    bidirectionalPairs > 0
      ? '⇄ debate em ciclo'
      : postCount > 0
        ? '⇄ mural em ciclo'
        : 'aguardando posts'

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
    '</div>'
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
            return `<button type="button" class="compact-exchange-chip ${chipCls}" data-jump-seq="${chip.lastSeq}" title="Ir para #${chip.lastSeq} no Board">${escapeHtml(label)}</button>`
          })
          .join('')}</div>`
      : ''

  const muralBarHtml = [
    '<div class="compact-mural-bar">',
    '<div class="compact-mural-head">',
    `<span class="compact-mural-title">${escapeHtml(muralTitle)}</span>`,
    `<span class="compact-mural-sub">${escapeHtml(muralSub)}</span>`,
    '</div>',
    chipsHtml,
    '</div>'
  ].join('')

  const workersHtml =
    rankedWorkers.length === 0
      ? '<div class="compact-flow-empty">Aguardando workers entrarem no ciclo</div>'
      : `<div class="compact-cycle-rail">${rankedWorkers
          .map(({ member, phase }) => {
            const isDone = phase === 'done'
            const isWorking = phase === 'working'
            const statusLabel = formatCompactPhaseLabel(phase)
            const modelLabel = formatModelLabel(member.model || '')
            const lastMsg = latestMsgByAgent.get(member.name.toLowerCase())
            const rawBrief =
              member.taskBrief?.trim() ||
              getSafePlanTask(plan, member.name) ||
              (lastMsg ? summarizeBubbleText(lastMsg.text, 120) : '')
            const briefText = rawBrief || (isDone ? 'Concluído' : 'No mural do enxame')
            const seqLabel = lastMsg ? `#${lastMsg.seq}` : ''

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

  const legendHtml =
    '<div class="compact-flow-legend">⇄ debate em ciclo · agentes revisam entre si no mural</div>'

  return [
    `<div class="compact-flow-root is-swarm" role="region" aria-label="Desenho compacto Swarm Ciclo Colaborativo com ${rankedWorkers.length} workers e ${postCount} posts">`,
    coordCardHtml,
    connectorHtml,
    muralBarHtml,
    workersHtml,
    legendHtml,
    '</div>'
  ].join('')
}
