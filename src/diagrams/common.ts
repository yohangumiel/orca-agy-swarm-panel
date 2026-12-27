// Shared types and pure SVG/geometry helpers for Solo, Parallel, and Swarm flow diagrams.
// Zero DOM dependencies so every diagram renderer remains 100% unit-testable.
import type { SoloActivityInfo, SwarmMember } from '../protocol'
import { formatModelLabel } from '../panel-format'
import {
  escapeHtml,
  phaseOrderWeight,
  safeSliceCodeUnits,
  truncateLine
} from '../shared/agent-utils'
import type { PhaseCategory } from '../shared/agent-utils'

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

export interface ClassifiedParallelItem {
  member: SwarmMember
  phase: PhaseCategory
  index: number
}

export interface RectBox {
  x1: number
  y1: number
  x2: number
  y2: number
}

export function sanitizeIdPrefix(prefix: string | undefined, fallback: string): string {
  const raw = (prefix ?? '').trim()
  const cleaned = raw.replace(/[^A-Za-z0-9_-]+/g, '')
  return cleaned || fallback
}

export function wrapTwoLines(text: string, maxCharsPerLine: number): [string, string] {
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

export function compactModelLabel(modelId: string, maxChars = 22): string {
  const formatted = formatModelLabel(modelId)
  if (!formatted) return ''
  return truncateLine(formatted, maxChars)
}

export function renderSvgSkillPills(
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

/**
 * Stable deterministic sort for Parallel subagent cards:
 * strictly by `(phaseOrderWeight ASC, member.name.localeCompare ASC, index ASC)`.
 * Never sorts by `updatedAtMs` or `lastReadSeq` so cards stay anchored across polls.
 */
export function sortParallelItems(
  items: readonly ClassifiedParallelItem[]
): ClassifiedParallelItem[] {
  return [...items].sort((a, b) => {
    const diff = phaseOrderWeight(a.phase) - phaseOrderWeight(b.phase)
    if (diff !== 0) return diff
    const nameDiff = a.member.name.localeCompare(b.member.name)
    if (nameDiff !== 0) return nameDiff
    return a.index - b.index
  })
}

export function isSwarmWorkerActive(member: SwarmMember): boolean {
  return !member.killed && member.phase !== 'killed' && member.phase !== 'stopped'
}

export function rectOverlapArea(a: RectBox, b: RectBox): number {
  const ox = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1))
  if (ox <= 0) return 0
  const oy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1))
  return ox * oy
}

export function evalQuadBezier(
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

export function formatCompactPhaseLabel(phase: PhaseCategory): string {
  if (phase === 'working') return 'Running'
  if (phase === 'waiting') return 'Waiting'
  if (phase === 'done') return 'Done'
  return 'Idle'
}

export function renderVerticalDualArrowSvg(leftColor: string, rightColor: string): string {
  return [
    '<svg class="compact-connector-svg" viewBox="0 0 28 24" width="28" height="24" fill="none" aria-hidden="true">',
    `<line x1="9" y1="2" x2="9" y2="19" stroke="${leftColor}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M5.5 16.5 L9 21 L12.5 16.5" stroke="${leftColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<line x1="19" y1="22" x2="19" y2="5" stroke="${rightColor}" stroke-width="1.8" stroke-linecap="round"/>`,
    `<path d="M15.5 7.5 L19 3 L22.5 7.5" stroke="${rightColor}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
    '</svg>'
  ].join('')
}
