// Layer 0 pure agent & formatting helpers shared across panel-format, stage-sim,
// and flow diagram modules. Zero DOM dependencies and zero imports from sibling
// runtime modules to guarantee an acyclic dependency graph.
import type { SwarmMember, SwarmPlan } from '../protocol'

export type PhaseCategory = 'working' | 'waiting' | 'done' | 'unknown'

export const BROADCAST_TARGETS: ReadonlySet<string> = new Set([
  'all',
  'everyone',
  'swarm',
  'here'
])

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

/** Escapes untrusted text so it is safe to interpolate into HTML text or attribute values. */
export function escapeHtml(text: string): string {
  return String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch)
}

/** Returns true when a member represents the Swarm Coordinator or Parallel Orchestrator. */
export function isOrchestratorOrCoordinator(
  member: Pick<SwarmMember, 'name' | 'role'>
): boolean {
  const roleLower = (member.role ?? '').trim().toLowerCase()
  const nameLower = (member.name ?? '').trim().toLowerCase()
  return (
    roleLower === 'coordinator' ||
    roleLower === 'orchestrator' ||
    nameLower === 'coordinator' ||
    nameLower === 'orchestrator'
  )
}

/** Safely reads `plan.tasks[name]` using `Object.hasOwn` to block prototype keys. */
export function getPlanTaskSafe(
  plan: SwarmPlan | null | undefined,
  name: string
): string {
  if (!plan || !plan.tasks || !Object.hasOwn(plan.tasks, name)) {
    return ''
  }
  const value = plan.tasks[name]
  return typeof value === 'string' ? value.trim() : ''
}

/** Deterministic sort weight for phase categories: working -> waiting -> unknown -> done. */
export function phaseOrderWeight(phaseCategory: PhaseCategory): number {
  if (phaseCategory === 'working') return 0
  if (phaseCategory === 'waiting') return 1
  if (phaseCategory === 'unknown') return 2
  return 3
}

/** Slices UTF-16 code units without splitting a surrogate pair. */
export function safeSliceCodeUnits(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  let cut = Math.max(1, maxLen)
  const lastCode = text.charCodeAt(cut - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff && cut > 1) {
    cut -= 1
  }
  return text.slice(0, cut)
}

/** Collapses whitespace and truncates a single line to at most `maxLen` characters with an ellipsis. */
export function truncateLine(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${safeSliceCodeUnits(clean, Math.max(1, maxLen - 1)).trimEnd()}…`
}

/**
 * Strips noisy markdown and line breaks from a board message so it reads cleanly
 * inside a compact speech bubble or activity line (`<= maxChars`).
 */
export function summarizeBubbleText(text: string, maxChars = 58): string {
  const safeMax = Math.max(8, Math.floor(maxChars))
  if (!text) {
    return ''
  }

  let cleaned = text.replace(/\r\n?/g, '\n')
  // Collapse fenced code blocks to a compact marker.
  cleaned = cleaned.replace(/```[\s\S]*?```/g, ' [code] ')
  // Convert markdown links [label](url) -> label.
  cleaned = cleaned.replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
  // Strip inline code backticks while keeping content.
  cleaned = cleaned.replace(/`([^`\n]+)`/g, '$1')
  // Strip leading markdown headings and bullet prefixes on each line.
  cleaned = cleaned.replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+|\d+\.[ \t]+|>[ \t]*)/gm, '')
  // Strip bold/italic/strikethrough emphasis markers.
  cleaned = cleaned.replace(/\*\*([^*\n]+)\*\*/g, '$1')
  cleaned = cleaned.replace(/__([^_\n]+)__/g, '$1')
  cleaned = cleaned.replace(/~~([^~\n]+)~~/g, '$1')
  cleaned = cleaned.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
  // Collapse whitespace & newlines.
  cleaned = cleaned.replace(/\s+/g, ' ').trim()

  if (cleaned.length <= safeMax) {
    return cleaned
  }

  // Avoid splitting surrogate pairs.
  let cut = safeMax - 1
  if (cut > 0) {
    const code = cleaned.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff) {
      cut -= 1
    }
  }
  const head = cleaned.slice(0, Math.max(1, cut)).trimEnd()
  return `${head}…`
}

/** Deduplicates, trims, and caps skill names (case-insensitively). */
export function normalizeSkills(
  skills: readonly string[] | undefined | null,
  maxCount = 3
): string[] {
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

/** Formats an optional live activity string into a single-line plain-text snippet. */
export function formatActivitySnippet(
  activity: string | null | undefined,
  maxLen = 72
): string {
  if (typeof activity !== 'string') return ''
  const trimmed = activity.trim()
  if (!trimmed) return ''
  return summarizeBubbleText(trimmed, maxLen)
}

/** Renders an XSS-safe HTML row of compact skill badges. */
export function renderSkillBadgesHtml(
  skills: readonly string[] | undefined | null,
  maxCount = 3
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

/** Renders an XSS-safe compact activity line (`▸ ...`) when activity text is present. */
export function renderActivityLineHtml(
  activity: string | null | undefined,
  maxLen = 72
): string {
  const clean = formatActivitySnippet(activity, maxLen)
  if (!clean) return ''
  return `<div class="compact-node-activity" title="${escapeHtml(clean)}">▸ ${escapeHtml(clean)}</div>`
}
