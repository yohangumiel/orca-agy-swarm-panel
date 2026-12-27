// Pure, XSS-safe SVG architecture diagram renderers for Solo, Parallel (Fan-out),
// and Swarm (Collaborative Cycle) views on Overview, Fan-out, and Solo empty state.
// Zero DOM dependencies and zero network requests so every helper is unit-testable.
import type { BoardMessage, SoloActivityInfo, SwarmMember, SwarmPlan } from './protocol'
import { classifyMemberPhase, escapeHtml, formatModelLabel } from './panel-format'
import { isCoordinatorBee, pickBeePalette, renderBeeAvatarSvg, renderBeeSvgGroup } from './bee-sprites'
import { summarizeBubbleText } from './stage-sim'

export interface SoloDiagramOptions {
  workspaceName?: string
  idPrefix?: string
  soloActivity?: SoloActivityInfo | null
}

export interface SoloCompactDiagramOptions {
  workspaceName?: string
  soloActivity?: SoloActivityInfo | null
}

export interface ParallelDiagramOptions {
  isLive?: boolean
  idPrefix?: string
  maxCards?: number
  showCompletedInWave?: boolean
  orchestratorState?: 'running' | 'waiting' | 'idle'
}

export interface ParallelCompactDiagramOptions {
  isLive?: boolean
  showAll?: boolean
  hideOverflowToggle?: boolean
  showCompletedInWave?: boolean
  orchestratorState?: 'running' | 'waiting' | 'idle'
}

export interface ParallelDiagramResult {
  svgHtml: string
  legendHtml: string
  totalAgents: number
  shownAgents: number
  activeCount: number
  doneInWaveCount: number
  olderHistoryCount: number
}

export interface SwarmCycleDiagramOptions {
  isLive?: boolean
  idPrefix?: string
  maxWorkers?: number
  totalMessageCount?: number
  showRetired?: boolean
}

export interface SwarmCompactDiagramOptions {
  isLive?: boolean
  totalMessageCount?: number
  showRetired?: boolean
}

export interface SwarmCycleDiagramResult {
  svgHtml: string
  legendHtml: string
  latestExchangeText: string
  activeWorkerCount: number
  retiredWorkerCount: number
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

function normalizeSkills(skills: readonly string[] | undefined | null, maxCount: number): string[] {
  if (!Array.isArray(skills) || skills.length === 0 || maxCount <= 0) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of skills) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.replace(/\s+/g, ' ').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
    if (out.length >= maxCount) break
  }
  return out
}

function formatActivitySnippet(activity: string | null | undefined, maxChars = 72): string {
  if (typeof activity !== 'string') return ''
  const trimmed = activity.trim()
  if (!trimmed) return ''
  return summarizeBubbleText(trimmed, maxChars)
}

function renderSkillBadgesHtml(
  skills: readonly string[] | undefined | null,
  maxCount: number
): string {
  const list = normalizeSkills(skills, maxCount)
  if (list.length === 0) return ''
  return `<div class="skill-badges-row">${list
    .map(
      (skill) =>
        `<span class="skill-badge" title="${escapeHtml(skill)}">⚡ ${escapeHtml(skill)}</span>`
    )
    .join('')}</div>`
}

function renderActivityLineHtml(activity: string | null | undefined, maxChars = 72): string {
  const clean = formatActivitySnippet(activity, maxChars)
  if (!clean) return ''
  return `<div class="compact-node-activity" title="${escapeHtml(clean)}">▸ ${escapeHtml(clean)}</div>`
}

function renderSvgSkillPills(
  skills: readonly string[],
  anchorX: number,
  y: number,
  maxTotalWidth: number,
  options?: { centered?: boolean; maxCharsPerPill?: number; fontSize?: number }
): string {
  if (skills.length === 0 || maxTotalWidth <= 0) return ''
  const centered = Boolean(options?.centered)
  const maxCharsPerPill = options?.maxCharsPerPill ?? 22
  const fontSize = options?.fontSize ?? 9
  const charWidth = fontSize * 0.58
  const pillH = fontSize <= 8.5 ? 15 : 17
  const gap = 4

  const items: Array<{ label: string; width: number }> = []
  let totalW = 0
  for (const rawSkill of skills) {
    const label = `⚡ ${truncateLine(rawSkill, maxCharsPerPill)}`
    const pillW = Math.max(40, Math.min(maxTotalWidth, Math.round(label.length * charWidth + 12)))
    const nextW = totalW + (items.length > 0 ? gap : 0) + pillW
    if (items.length > 0 && nextW > maxTotalWidth) break
    items.push({ label, width: pillW })
    totalW = nextW
  }

  let curX = centered ? Math.round(anchorX - totalW / 2) : anchorX
  const textBaselineY = (y + pillH * 0.72).toFixed(1)
  const parts: string[] = []
  for (const item of items) {
    parts.push(
      `<rect x="${curX}" y="${y}" width="${item.width}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="rgba(99,102,241,0.16)" stroke="rgba(129,140,248,0.48)" stroke-width="0.9"/>`,
      `<text x="${curX + Math.round(item.width / 2)}" y="${textBaselineY}" text-anchor="middle" fill="#c7d2fe" font-size="${fontSize}" font-weight="600">${escapeHtml(item.label)}</text>`
    )
    curX += item.width + gap
  }
  return parts.join('')
}

function phasePriority(phase: 'working' | 'waiting' | 'done' | 'unknown'): number {
  if (phase === 'working') return 0
  if (phase === 'waiting') return 1
  if (phase === 'unknown') return 2
  return 3
}

interface ClassifiedParallelItem {
  member: SwarmMember
  phase: 'working' | 'waiting' | 'done' | 'unknown'
  index: number
}

function sortParallelItems(items: readonly ClassifiedParallelItem[]): ClassifiedParallelItem[] {
  return [...items].sort((a, b) => {
    const diff = phasePriority(a.phase) - phasePriority(b.phase)
    if (diff !== 0) return diff
    const aUpdated = typeof a.member.updatedAtMs === 'number' ? a.member.updatedAtMs : 0
    const bUpdated = typeof b.member.updatedAtMs === 'number' ? b.member.updatedAtMs : 0
    if (bUpdated !== aUpdated) return bUpdated - aUpdated
    if (b.member.lastReadSeq !== a.member.lastReadSeq) {
      return b.member.lastReadSeq - a.member.lastReadSeq
    }
    return a.index - b.index
  })
}

function isSwarmWorkerActive(member: SwarmMember): boolean {
  return !member.killed && member.phase !== 'killed' && member.phase !== 'stopped'
}

interface RectBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

function rectOverlapArea(a: RectBox, b: RectBox): number {
  const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1))
  if (ox <= 0) return 0
  const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1))
  return ox * oy
}

function evalQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number
): { x: number; y: number } {
  const mt = 1 - t
  return {
    x: mt * mt * x0 + 2 * mt * t * cx + t * t * x1,
    y: mt * mt * y0 + 2 * mt * t * cy + t * t * y1
  }
}

/**
 * Renders the clean Solo mode architecture diagram (`Você ⇄ Agente único`),
 * matching the approved v0.8 mockup for single-agent chat workspaces.
 */
export function renderSoloDiagramSvg(options?: SoloDiagramOptions): string {
  const p = sanitizeIdPrefix(options?.idPrefix, 'solo')
  const wsName = options?.workspaceName?.trim() || ''
  const wsLine = wsName ? truncateLine(wsName, 36) : ''
  const solo = options?.soloActivity ?? null
  const isWorking = Boolean(solo?.isWorking)
  const modelLabel = solo ? compactModelLabel(solo.model || '', 20) : ''
  const skills = solo ? normalizeSkills(solo.activeSkills, 3) : []
  const activityLine =
    solo && isWorking ? formatActivitySnippet(solo.currentActivity, 72) : ''

  const boxH = modelLabel ? 90 : 80
  const boxTop = 38
  const boxBottom = boxTop + boxH
  const agentFill = isWorking ? 'rgba(56,189,248,0.10)' : 'rgba(148,163,184,0.10)'
  const agentStroke = isWorking ? 'rgba(56,189,248,0.65)' : 'rgba(148,163,184,0.45)'
  const agentSubText = solo ? (isWorking ? 'Trabalhando agora' : 'Chat direto') : 'Single-agent chat'
  const agentSubColor = isWorking ? '#38bdf8' : '#94a3b8'
  const workingDotHtml = isWorking
    ? `<circle cx="570" cy="${boxTop + 14}" r="4.2" fill="#38bdf8" class="anim-pulse"/>`
    : ''
  const modelTextHtml = modelLabel
    ? `<text x="456" y="${boxTop + 72}" fill="#94a3b8" font-size="9.5">${escapeHtml(modelLabel)}</text>`
    : ''

  let nextY = boxBottom + 14
  let skillsSvgHtml = ''
  if (skills.length > 0) {
    skillsSvgHtml = renderSvgSkillPills(skills, 320, nextY, 560, {
      centered: true,
      maxCharsPerPill: 28,
      fontSize: 9.5
    })
    nextY += 25
  }

  let activitySvgHtml = ''
  if (activityLine) {
    activitySvgHtml = `<text x="320" y="${nextY + 11}" text-anchor="middle" fill="#7dd3fc" font-size="11" font-weight="500">▸ ${escapeHtml(activityLine)}</text>`
    nextY += 22
  }

  let wsCaptionHtml = ''
  if (wsLine) {
    const captionY = skills.length > 0 || activityLine || modelLabel ? nextY + 12 : 158
    wsCaptionHtml = `<text x="320" y="${captionY}" text-anchor="middle" fill="#64748b" font-size="10.5">${escapeHtml(wsLine)}</text>`
    nextY = Math.max(nextY + 22, captionY + 16)
  }

  const height = Math.max(wsLine ? 174 : 158, nextY + 8)
  const lineY1 = boxTop + 31
  const lineY2 = boxTop + 51

  return [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${height}" role="img" aria-label="Modo Solo: chat direto entre Você e Agente único">`,
    '<defs>',
    `<marker id="${p}-arr-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#94a3b8"/>',
    '</marker>',
    '</defs>',
    `<rect x="56" y="${boxTop}" width="174" height="${boxH}" rx="12" fill="rgba(148,163,184,0.08)" stroke="rgba(148,163,184,0.35)" stroke-width="1.5"/>`,
    `<text x="143" y="${boxTop + 34}" text-anchor="middle" fill="currentColor" font-size="14" font-weight="700">Você</text>`,
    `<text x="143" y="${boxTop + 56}" text-anchor="middle" fill="#94a3b8" font-size="11">Chat direto</text>`,
    `<line x1="238" y1="${lineY1}" x2="394" y2="${lineY1}" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    `<line x1="394" y1="${lineY2}" x2="238" y2="${lineY2}" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    `<text x="316" y="${lineY1 - 9}" text-anchor="middle" fill="#94a3b8" font-size="10.5">prompt</text>`,
    `<text x="316" y="${lineY2 + 17}" text-anchor="middle" fill="#94a3b8" font-size="10.5">resposta</text>`,
    `<rect x="402" y="${boxTop}" width="182" height="${boxH}" rx="12" fill="${agentFill}" stroke="${agentStroke}" stroke-width="1.5"/>`,
    workingDotHtml,
    renderBeeSvgGroup('solo-agent', 'worker', 432, boxTop + Math.round(boxH / 2), 26, {
      activeDot: isWorking
    }),
    `<text x="456" y="${boxTop + 34}" fill="currentColor" font-size="13.5" font-weight="700">Agente único</text>`,
    `<text x="456" y="${boxTop + 55}" fill="${agentSubColor}" font-size="11" font-weight="${isWorking ? '600' : '400'}">${escapeHtml(agentSubText)}</text>`,
    modelTextHtml,
    skillsSvgHtml,
    activitySvgHtml,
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
      if (workingCount > 0) parts.push(`${workingCount} rodando`)
      if (waitingCount > 0) parts.push(`${waitingCount} aguardando`)
      if (doneInWaveCount > 0) {
        parts.push(
          `${doneInWaveCount} ${doneInWaveCount === 1 ? 'concluído' : 'concluídos'} nesta rodada`
        )
      } else {
        parts.push('aguardando entrega')
      }
      orchSubLine = parts.join(' · ')
    } else if (doneInWaveCount > 0) {
      orchSubLine = `Finalizando turno · ${doneInWaveCount}/${doneInWaveCount} ${doneInWaveCount === 1 ? 'entregue' : 'entregues'}`
    } else {
      orchSubLine =
        orchestratorState === 'running'
          ? 'Trabalhando na resposta'
          : 'Nenhum subagente ativo agora'
    }
  } else {
    const orchCountParts: string[] = []
    if (workingCount > 0) orchCountParts.push(`${workingCount} rodando`)
    if (waitingCount > 0) orchCountParts.push(`${waitingCount} aguardando`)
    if (doneInWaveCount > 0 || totalAgents > 0) orchCountParts.push(`${doneInWaveCount} done`)
    orchSubLine = orchCountParts.join(' · ') || '0 agentes'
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
    const entregaWord = doneInWaveCount === 1 ? 'entrega recebida' : 'entregas recebidas'
    const pillLabel = doneInWaveCount === 1 ? '↑ 1 entrega' : `↑ ${doneInWaveCount} entregas`
    const pillW = Math.max(82, pillLabel.length * 6.5 + 16)
    const summaryText = `✓ ${doneInWaveCount} ${entregaWord} · Orquestrador montando resposta`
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
        ? 'Nenhum subagente ativo nesta rodada'
        : 'Nenhum subagente paralelo registrado ainda'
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

      // Subtle vertical "isolados" dividers ONLY on single-row layouts (never crossing 2nd-row tubes!)
      if (!multiRow) {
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

        const displayName = truncateLine(member.name, isDone ? 12 : 15)
        const shortModel = compactModelLabel(member.model || '', 16)
        const subText = isDone
          ? shortModel || 'Concluído'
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
          member.taskBrief?.trim() || getSafePlanTask(plan, member.name)
        const cleanedBrief = rawBrief ? summarizeBubbleText(rawBrief, 64) : ''
        const [briefLine1, briefLine2] = cleanedBrief
          ? wrapTwoLines(cleanedBrief, multiRow ? 24 : 26)
          : isDone
            ? ['Tarefa concluída', 'entregue ao Orquestrador']
            : ['Executando tarefa', 'isolado dos pares']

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
    '<span>Só falam com o Orquestrador · isolados · Zero conversa entre pares</span>',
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
 * - Active-first Swarm workers (hiding retired/killed workers when live unless `showRetired: true`);
 * - Single merged outward-curved Bezier arc per pair `{min(A,B), max(A,B)}` (max 6 edges)
 *   with `marker-start` + `marker-end` for bidirectional exchanges (`⇄`) and collision-free labels
 *   that never cover the central `MURAL` pill or agent cards.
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

  // Scope strictly to Swarm members (exclude parallel subagents in hybrid runs)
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

  // Count sent/received activity per agent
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
      activity: activityCounts.get(member.name.toLowerCase()) ?? 0,
      index
    }))
    .sort((a, b) => {
      const pDiff = phasePriority(a.phase) - phasePriority(b.phase)
      if (pDiff !== 0) return pDiff
      if (b.member.lastReadSeq !== a.member.lastReadSeq) {
        return b.member.lastReadSeq - a.member.lastReadSeq
      }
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

  const muralForbidden: RectBox = {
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

    // Bend radially OUTWARD away from ring center (320, ringCy) and central MURAL box
    const outDot = (midX - 320) * nx + (midY - ringCy) * ny
    let sign: number
    let curveOffset: number

    if (Math.abs(outDot) < 14) {
      // Chord cuts near the center (e.g. top coordinator -> bottom worker): swing strongly around MURAL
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

    // Push control point further outward if the Bezier curve touches the MURAL exclusion zone
    for (let iter = 0; iter < 4; iter += 1) {
      let hitsMural = false
      for (const t of [0.25, 0.4, 0.5, 0.6, 0.75]) {
        const pt = evalQuadBezier(startPt.x, startPt.y, ctrlX, ctrlY, endPt.x, endPt.y, t)
        if (
          pt.x > muralForbidden.x1 &&
          pt.x < muralForbidden.x2 &&
          pt.y > muralForbidden.y1 &&
          pt.y < muralForbidden.y2
        ) {
          hitsMural = true
          break
        }
      }
      if (!hitsMural) break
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

    // Search collision-free placement against MURAL zone, node cards, and already-placed pills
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

        let cost = rectOverlapArea(candBox, muralForbidden) * 14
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
      `<title>Ir para #${edge.lastSeq} (@${escapeHtml(edge.from)} ${dirSym} @${escapeHtml(edge.to)})</title>`,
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
        getSafePlanTask(plan, node.id) ||
        (isDone ? 'Concluído' : 'No mural do enxame')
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
    latestExchangeText,
    activeWorkerCount,
    retiredWorkerCount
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
  const solo = options?.soloActivity ?? null
  const isWorking = Boolean(solo?.isWorking)
  const modelLabel = solo ? formatModelLabel(solo.model || '') : ''
  const skillsHtml = solo ? renderSkillBadgesHtml(solo.activeSkills, 3) : ''
  const activityHtml =
    solo && isWorking ? renderActivityLineHtml(solo.currentActivity, 72) : ''
  const agentSub = solo ? (isWorking ? 'Trabalhando agora' : 'Chat direto') : 'Single-agent chat'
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
    `<div class="compact-flow-node is-solo-agent${isWorking ? ' is-working' : ''}">`,
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg('solo-agent', 'worker', {
      size: 22,
      activeDot: isWorking
    })}</span>`,
    '<div class="compact-node-heading">',
    '<span class="compact-node-title">Agente único</span>',
    `<span class="compact-node-sub">${escapeHtml(agentSub)}</span>`,
    '</div>',
    '</div>',
    modelLabel
      ? `<div class="compact-node-meta"><span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span></div>`
      : '',
    skillsHtml,
    activityHtml,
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
      if (workingCount > 0) parts.push(`${workingCount} rodando`)
      if (waitingCount > 0) parts.push(`${waitingCount} aguardando`)
      if (doneInWaveCount > 0) {
        parts.push(
          `${doneInWaveCount} ${doneInWaveCount === 1 ? 'concluído' : 'concluídos'} nesta rodada`
        )
      } else {
        parts.push('aguardando entrega')
      }
      orchCountsText = parts.join(' · ')
    } else if (doneInWaveCount > 0) {
      orchCountsText = `Finalizando turno · ${doneInWaveCount}/${doneInWaveCount} ${doneInWaveCount === 1 ? 'entregue' : 'entregues'}`
    } else {
      orchCountsText =
        orchestratorState === 'running'
          ? 'Trabalhando na resposta'
          : 'Nenhum subagente ativo agora'
    }
  } else {
    const countParts: string[] = []
    if (workingCount > 0) countParts.push(`${workingCount} rodando`)
    if (waitingCount > 0) countParts.push(`${waitingCount} aguardando`)
    countParts.push(`${doneInWaveCount} done`)
    orchCountsText = totalAgents > 0 ? countParts.join(' · ') : '0 agentes'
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
    '<span class="compact-dir-badge is-delivery">↑ entrega</span>',
    '</span>',
    '<span class="compact-connector-note">só falam com o Orquestrador · isolados</span>',
    '</div>',
    '</div>'
  ].join('')

  let bodyHtml: string
  if (isSynthesizingCollapsed) {
    const entregaWord = doneInWaveCount === 1 ? 'entrega recebida' : 'entregas recebidas'
    bodyHtml = `<div class="compact-wave-summary">✓ ${doneInWaveCount} ${entregaWord} · Orquestrador montando resposta</div>`
  } else if (visible.length === 0) {
    const emptyText =
      olderHistoryCount > 0
        ? 'Nenhum subagente ativo nesta rodada'
        : 'Nenhum subagente paralelo registrado ainda'
    bodyHtml = `<div class="compact-flow-empty">${escapeHtml(emptyText)}</div>`
  } else {
    bodyHtml = `<div class="compact-flow-list">${visible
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
        ? `Ocultar concluídos desta rodada (${doneInWaveCount})`
        : `✓ ${doneInWaveCount} ${doneInWaveCount === 1 ? 'concluído' : 'concluídos'} nesta rodada (ver)`
      footerControls.push(
        `<button type="button" class="wave-pill-btn ${showCompletedInWave ? 'is-expanded' : ''}" data-toggle-wave-done="true" aria-pressed="${showCompletedInWave ? 'true' : 'false'}">${escapeHtml(waveLabel)}</button>`
      )
    }
    if (olderHistoryCount > 0) {
      footerControls.push(
        `<button type="button" class="wave-history-link" data-open-agents="true">+ ${olderHistoryCount} de rodadas anteriores</button>`
      )
    }
  } else if (hasHistoryOverflowToggle) {
    footerControls.push(
      `<button type="button" class="overview-show-all-btn" data-toggle-overview-parallel="true">${showAll ? 'Mostrar menos' : `Mostrar todos (${totalAgents})`}</button>`
    )
  }

  return [
    `<div class="compact-flow-root is-parallel" role="region" aria-label="Desenho compacto Parallel Fan-out com ${totalAgents} agentes independentes">`,
    orchestratorCardHtml,
    connectorHtml,
    bodyHtml,
    footerControls.length > 0 ? `<div class="wave-pills-bar">${footerControls.join('')}</div>` : '',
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
  const showRetired = Boolean(options?.showRetired)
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

  const activeWorkers = workerList.filter((m) => isSwarmWorkerActive(m))
  const retiredWorkers = workerList.filter((m) => !isSwarmWorkerActive(m))
  const workerPool =
    isLive && !showRetired && activeWorkers.length > 0 ? activeWorkers : workerList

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

  const rankedWorkers = workerPool
    .map((member, index) => ({
      member,
      phase: classifyMemberPhase(member),
      activity: activityCounts.get(member.name.toLowerCase()) ?? 0,
      index
    }))
    .sort((a, b) => {
      const pDiff = phasePriority(a.phase) - phasePriority(b.phase)
      if (pDiff !== 0) return pDiff
      if (b.member.lastReadSeq !== a.member.lastReadSeq) {
        return b.member.lastReadSeq - a.member.lastReadSeq
      }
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
    isLive && activeWorkers.length > 0 && retiredWorkers.length > 0
      ? `<div class="wave-pills-bar"><button type="button" class="wave-pill-btn ${showRetired ? 'is-expanded' : ''}" data-toggle-swarm-retired="true" aria-pressed="${showRetired ? 'true' : 'false'}">${escapeHtml(showRetired ? 'Ocultar aposentados' : `Mostrar aposentados (${retiredWorkers.length})`)}</button></div>`
      : ''

  const legendHtml =
    '<div class="compact-flow-legend">⇄ debate em ciclo · agentes revisam entre si no mural</div>'

  return [
    `<div class="compact-flow-root is-swarm" role="region" aria-label="Desenho compacto Swarm Ciclo Colaborativo com ${rankedWorkers.length} workers e ${postCount} posts">`,
    coordCardHtml,
    connectorHtml,
    muralBarHtml,
    workersHtml,
    retiredToggleHtml,
    legendHtml,
    '</div>'
  ].join('')
}
