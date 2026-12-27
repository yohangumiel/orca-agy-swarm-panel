import type {
  BoardMessage,
  BoardMessageKind,
  MemberPhase,
  SwarmMember,
  SwarmPlan,
  SwarmSourceKind,
  SwarmSummaryItem,
  TranscriptStep
} from './protocol'

export type BoardTextToken =
  | { kind: 'text'; value: string }
  | { kind: 'mention'; value: string; target: string }
  | { kind: 'seq'; value: string; seq: number }
  | { kind: 'code'; value: string }

export type ThreadPhaseStatus = 'active' | 'waiting' | 'done' | 'pending'

export interface ThreadProgressItem {
  id: string
  title: string
  goal: string
  taskKeys: string[]
  members: SwarmMember[]
  totalCount: number
  workingCount: number
  waitingCount: number
  doneCount: number
  percent: number
  status: ThreadPhaseStatus
}

export interface PhaseProgressSummary {
  threads: ThreadProgressItem[]
  totalThreads: number
  activeThreads: number
  completedThreads: number
  totalMembers: number
  workingMembers: number
  waitingMembers: number
  doneMembers: number
}

export interface BoardFilterOptions {
  agent?: string
  kind?: BoardMessageKind | 'all'
  query?: string
}

export interface HandoffGraphNode {
  id: string
  label: string
  role: string
  phase: 'working' | 'waiting' | 'done' | 'unknown'
  isCoordinator: boolean
  isMember: boolean
  x: number
  y: number
  sentCount: number
  receivedCount: number
}

export interface HandoffGraphEdge {
  from: string
  to: string
  count: number
  lastSeq: number
  isLatest: boolean
}

export interface HandoffEvent {
  from: string
  to: string
  seq: number
  kind: BoardMessageKind
}

export interface HandoffGraph {
  width: number
  height: number
  nodes: HandoffGraphNode[]
  edges: HandoffGraphEdge[]
  recentHandoffs: HandoffEvent[]
  minSeq: number | null
  maxSeq: number | null
  activeMaxSeq: number | null
  latestMessage: BoardMessage | null
}

export interface HiveMemberItem {
  name: string
  role: string
  phase: 'working' | 'waiting' | 'done' | 'unknown'
  retired: boolean
  isCoordinator: boolean
}

export interface HiveHexCell {
  id: string
  label: string
  goal: string
  isCenter: boolean
  isOther: boolean
  cx: number
  cy: number
  radius: number
  status: 'done' | 'active' | 'waiting' | 'idle'
  doneCount: number
  totalCount: number
  members: HiveMemberItem[]
  allMemberNames: string[]
  overflowCount: number
  isMessageSource: boolean
  isMessageTarget: boolean
}

export interface HiveEdge {
  fromCellId: string
  toCellId: string
  kind: 'message' | 'waiting' | 'working'
  seq: number | null
}

export interface BuildHiveLayoutOptions {
  isParallel?: boolean
  centerLabel?: string
  teamLabel?: string
  excludeParallelSubagents?: boolean
}

export interface HiveLayout {
  width: number
  height: number
  hexRadius: number
  center: HiveHexCell
  ring: HiveHexCell[]
  edges: HiveEdge[]
  totalTasksDone: number
  totalTasksCount: number
  minSeq: number | null
  maxSeq: number | null
  activeMaxSeq: number | null
  latestMessage: BoardMessage | null
}

export interface FanoutOrchestratorNode {
  name: string
  model: string
  workingCount: number
  waitingCount: number
  doneCount: number
  totalCount: number
}

export interface FanoutLaneItem {
  name: string
  role: string
  model: string
  phase: MemberPhase
  phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'
  killed: boolean
  brief: string
}

export interface FanoutLayout {
  orchestrator: FanoutOrchestratorNode
  lanes: FanoutLaneItem[]
}

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

const MODEL_TIER_LABELS: Readonly<Record<string, string>> = {
  high: 'High',
  xhigh: 'XHigh',
  medium: 'Medium',
  med: 'Medium',
  low: 'Low',
  max: 'Max',
  fast: 'Fast',
  minimal: 'Minimal',
  thinking: 'Thinking'
}

const MODEL_TOKEN_OVERRIDES: Readonly<Record<string, string>> = {
  gpt: 'GPT',
  glm: 'GLM',
  o1: 'o1',
  o3: 'o3',
  o4: 'o4',
  ai: 'AI',
  pro: 'Pro',
  mini: 'Mini',
  nano: 'Nano',
  flash: 'Flash',
  lite: 'Lite',
  ultra: 'Ultra',
  codex: 'Codex',
  sonnet: 'Sonnet',
  opus: 'Opus',
  haiku: 'Haiku',
  claude: 'Claude',
  gemini: 'Gemini',
  neon: 'Neon',
  hydrogen: 'Hydrogen',
  oxygen: 'Oxygen'
}

const SOURCE_LABELS: Readonly<Record<SwarmSourceKind, string>> = {
  acp: 'ACP',
  cli: 'CLI',
  app: 'APP',
  extra: 'EXTRA'
}

/** Escapes untrusted text so it is safe to interpolate into HTML text or attribute values. */
export function escapeHtml(text: string): string {
  return String(text).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch)
}

/**
 * Splits board message text into typed tokens for inline code, `@mention`, `#seq`, and plain text.
 * Inline code spans are parsed first so `@` and `#` inside backticks stay literal code.
 */
export function tokenizeBoardText(text: string): BoardTextToken[] {
  if (!text) {
    return []
  }

  const tokens: BoardTextToken[] = []
  const codePattern = /`([^`\n]+)`/g
  let lastIndex = 0
  let match = codePattern.exec(text)

  while (match !== null) {
    if (match.index > lastIndex) {
      pushPlainAndRefTokens(text.slice(lastIndex, match.index), tokens)
    }
    tokens.push({ kind: 'code', value: match[1] })
    lastIndex = match.index + match[0].length
    match = codePattern.exec(text)
  }

  if (lastIndex < text.length) {
    pushPlainAndRefTokens(text.slice(lastIndex), tokens)
  }

  return tokens
}

function pushPlainAndRefTokens(segment: string, out: BoardTextToken[]): void {
  const refPattern = /(@[A-Za-z0-9][A-Za-z0-9_-]{0,63}|#\d{1,6})/g
  let lastIndex = 0
  let match = refPattern.exec(segment)

  while (match !== null) {
    const start = match.index
    const raw = match[0]
    const prevChar = start > 0 ? segment[start - 1] : ''
    const nextChar = start + raw.length < segment.length ? segment[start + raw.length] : ''

    const validBoundary = isRefBoundaryBefore(raw[0], prevChar) && isRefBoundaryAfter(raw[0], nextChar)
    if (!validBoundary) {
      match = refPattern.exec(segment)
      continue
    }

    if (start > lastIndex) {
      out.push({ kind: 'text', value: segment.slice(lastIndex, start) })
    }

    if (raw.startsWith('@')) {
      out.push({ kind: 'mention', value: raw, target: raw.slice(1) })
    } else {
      const seqNum = Number.parseInt(raw.slice(1), 10)
      if (Number.isSafeInteger(seqNum) && seqNum > 0) {
        out.push({ kind: 'seq', value: raw, seq: seqNum })
      } else {
        out.push({ kind: 'text', value: raw })
      }
    }

    lastIndex = start + raw.length
    match = refPattern.exec(segment)
  }

  if (lastIndex < segment.length) {
    out.push({ kind: 'text', value: segment.slice(lastIndex) })
  }
}

function isRefBoundaryBefore(prefix: string, prevChar: string): boolean {
  if (!prevChar) return true
  if (prefix === '@') {
    // Avoid matching email addresses like foo@bar.com
    return !/[A-Za-z0-9._%+-]/.test(prevChar)
  }
  // Avoid matching mid-word #123
  return !/[A-Za-z0-9_]/.test(prevChar)
}

function isRefBoundaryAfter(prefix: string, nextChar: string): boolean {
  if (!nextChar) return true
  if (prefix === '#') {
    // Avoid matching hex colors like #123abc or #123_foo
    return !/[A-Za-z0-9_]/.test(nextChar)
  }
  return !/[A-Za-z0-9_-]/.test(nextChar)
}

/** Renders board text into HTML with every token strictly escaped via `escapeHtml`. */
export function renderBoardTextHtml(text: string): string {
  const tokens = tokenizeBoardText(text)
  return tokens
    .map((token) => {
      switch (token.kind) {
        case 'mention':
          return `<span class="tok-mention">${escapeHtml(token.value)}</span>`
        case 'seq':
          return `<span class="tok-seq" data-seq="${token.seq}">${escapeHtml(token.value)}</span>`
        case 'code':
          return `<code class="tok-code">${escapeHtml(token.value)}</code>`
        case 'text':
          return escapeHtml(token.value)
      }
    })
    .join('')
}

/**
 * Renders compact, XSS-safe Markdown for board messages:
 * fenced code blocks, compact headings (#/##/###), unordered/ordered lists,
 * **bold**, *italic*, inline `code`, and clickable `@mention` / `#seq` buttons.
 */
export function renderBoardMarkdownHtml(text: string): string {
  if (!text) {
    return ''
  }

  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Fenced code block
    const fenceOpen = /^\s*```(?:\s*([A-Za-z0-9_.+-]{1,24}))?.*$/.exec(line)
    if (fenceOpen) {
      const lang = fenceOpen[1] ?? ''
      const codeLines: string[] = []
      i += 1
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) {
        i += 1
      }
      const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : ''
      blocks.push(`<pre class="md-code-block"${langAttr}><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
      continue
    }

    // Blank line separator
    if (/^\s*$/.test(line)) {
      i += 1
      continue
    }

    // Compact heading (# / ## / ### followed by whitespace — preserves #seq refs like #4)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line)
    if (headingMatch) {
      const level = headingMatch[1].length
      blocks.push(
        `<div class="md-heading md-h${level}">${renderInlineMarkdown(headingMatch[2].trim(), 0)}</div>`
      )
      i += 1
      continue
    }

    // Unordered list (- or * followed by whitespace)
    if (/^\s*[-*]\s+(.+)$/.test(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const liMatch = /^\s*[-*]\s+(.+)$/.exec(lines[i])
        if (!liMatch) break
        items.push(`<li>${renderInlineMarkdown(liMatch[1], 0)}</li>`)
        i += 1
      }
      blocks.push(`<ul class="md-list">${items.join('')}</ul>`)
      continue
    }

    // Ordered list (1. followed by whitespace)
    if (/^\s*\d+\.\s+(.+)$/.test(line)) {
      const items: string[] = []
      while (i < lines.length) {
        const liMatch = /^\s*\d+\.\s+(.+)$/.exec(lines[i])
        if (!liMatch) break
        items.push(`<li>${renderInlineMarkdown(liMatch[1], 0)}</li>`)
        i += 1
      }
      blocks.push(`<ol class="md-list md-olist">${items.join('')}</ol>`)
      continue
    }

    // Regular paragraph (group consecutive plain lines until blank or block starter)
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]
      if (
        /^\s*$/.test(cur) ||
        /^\s*```/.test(cur) ||
        /^(#{1,3})\s+/.test(cur) ||
        /^\s*[-*]\s+/.test(cur) ||
        /^\s*\d+\.\s+/.test(cur)
      ) {
        break
      }
      paraLines.push(renderInlineMarkdown(cur, 0))
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push(`<p class="md-p">${paraLines.join('<br>')}</p>`)
    }
  }

  return blocks.join('')
}

function renderInlineMarkdown(text: string, depth: number): string {
  if (!text) {
    return ''
  }
  if (depth >= 4) {
    return renderPlainRefsHtml(text)
  }

  const out: string[] = []
  let pos = 0

  while (pos < text.length) {
    const rest = text.slice(pos)
    const nextMatch = findNextInlineConstruct(rest)
    if (!nextMatch) {
      out.push(renderPlainRefsHtml(rest))
      break
    }

    if (nextMatch.index > 0) {
      out.push(renderPlainRefsHtml(rest.slice(0, nextMatch.index)))
    }

    if (nextMatch.kind === 'code') {
      out.push(`<code class="tok-code">${escapeHtml(nextMatch.inner)}</code>`)
    } else if (nextMatch.kind === 'bold') {
      out.push(`<strong>${renderInlineMarkdown(nextMatch.inner, depth + 1)}</strong>`)
    } else {
      out.push(`<em>${renderInlineMarkdown(nextMatch.inner, depth + 1)}</em>`)
    }

    pos += nextMatch.index + nextMatch.length
  }

  return out.join('')
}

function findNextInlineConstruct(
  segment: string
): { kind: 'code' | 'bold' | 'italic'; index: number; length: number; inner: string } | null {
  const candidates: Array<{
    kind: 'code' | 'bold' | 'italic'
    index: number
    length: number
    inner: string
  }> = []

  const codeMatch = /`([^`\n]+)`/.exec(segment)
  if (codeMatch) {
    candidates.push({
      kind: 'code',
      index: codeMatch.index,
      length: codeMatch[0].length,
      inner: codeMatch[1]
    })
  }

  const boldMatch = /\*\*(?!\s)((?:(?!\*\*).)+?)(?<!\s)\*\*/.exec(segment)
  if (boldMatch) {
    candidates.push({
      kind: 'bold',
      index: boldMatch.index,
      length: boldMatch[0].length,
      inner: boldMatch[1]
    })
  }

  const italicMatch = /(?<!\*)\*(?!\s|\*)((?:[^*\n]*?[^\s*])|[^\s*])\*(?!\*)/.exec(segment)
  if (italicMatch) {
    candidates.push({
      kind: 'italic',
      index: italicMatch.index,
      length: italicMatch[0].length,
      inner: italicMatch[1]
    })
  }

  if (candidates.length === 0) {
    return null
  }

  candidates.sort((a, b) => a.index - b.index)
  return candidates[0]
}

function renderPlainRefsHtml(segment: string): string {
  const tokens: BoardTextToken[] = []
  pushPlainAndRefTokens(segment, tokens)
  return tokens
    .map((token) => {
      switch (token.kind) {
        case 'mention':
          return `<button type="button" class="tok-mention" data-mention="${escapeHtml(token.target)}">${escapeHtml(token.value)}</button>`
        case 'seq':
          return `<button type="button" class="tok-seq" data-seq="${token.seq}">${escapeHtml(token.value)}</button>`
        case 'code':
          return `<code class="tok-code">${escapeHtml(token.value)}</code>`
        case 'text':
          return escapeHtml(token.value)
      }
    })
    .join('')
}

/** Returns true when a board message exceeds the default auto-collapse threshold (>8 lines or >450 chars). */
export function isLongBoardMessage(text: string): boolean {
  if (!text) return false
  if (text.length > 450) return true
  return text.split(/\r?\n/).length > 8
}

/**
 * Formats a model identifier slug into a compact human-readable label.
 * Examples:
 * - `gemini-4-neon-high` -> `Gemini 4 Neon · High`
 * - `claude-sonnet-5-5-high` -> `Claude Sonnet 5.5 · High`
 */
export function formatModelLabel(modelId: string): string {
  const trimmed = modelId.trim()
  if (!trimmed) {
    return ''
  }

  // Preserve already human-formatted names such as "Gemini 4 Hydrogen (High)".
  if (/\s/.test(trimmed)) {
    return trimmed.replace(/\s+/g, ' ')
  }

  const withoutPrefix = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed
  const rawParts = withoutPrefix.split(/[-_]+/).filter((part) => part.length > 0)
  if (rawParts.length === 0) {
    return trimmed
  }

  let tierLabel: string | null = null
  const lastLower = rawParts[rawParts.length - 1].toLowerCase()
  if (rawParts.length > 1 && Object.hasOwn(MODEL_TIER_LABELS, lastLower)) {
    tierLabel = MODEL_TIER_LABELS[lastLower]
    rawParts.pop()
  }

  const merged: string[] = []
  let i = 0
  while (i < rawParts.length) {
    const current = rawParts[i]
    if (isShortVersionDigits(current) && i + 1 < rawParts.length && isShortVersionDigits(rawParts[i + 1])) {
      let version = `${current}.${rawParts[i + 1]}`
      i += 2
      while (i < rawParts.length && isShortVersionDigits(rawParts[i])) {
        version += `.${rawParts[i]}`
        i += 1
      }
      merged.push(version)
      continue
    }
    merged.push(formatModelToken(current))
    i += 1
  }

  const base = merged.join(' ')
  return tierLabel ? `${base} · ${tierLabel}` : base
}

function isShortVersionDigits(part: string): boolean {
  return /^\d{1,2}$/.test(part)
}

function formatModelToken(token: string): string {
  const lower = token.toLowerCase()
  if (Object.hasOwn(MODEL_TOKEN_OVERRIDES, lower)) {
    return MODEL_TOKEN_OVERRIDES[lower]
  }
  if (/^\d+(?:\.\d+)*$/.test(token)) {
    return token
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

/** Formats an epoch millisecond timestamp or ISO/SQLite datetime string into a relative label. */
export function formatRelativeTime(msOrIso: number | string, nowMs: number = Date.now()): string {
  const targetMs = parseTimestampMs(msOrIso)
  if (targetMs === null) {
    return '—'
  }

  const diff = nowMs - targetMs
  if (diff < 0) {
    const aheadSec = Math.floor(Math.abs(diff) / 1000)
    if (aheadSec < 60) return 'just now'
    const aheadMin = Math.floor(aheadSec / 60)
    if (aheadMin < 60) return `in ${aheadMin}m`
    const aheadHours = Math.floor(aheadMin / 60)
    if (aheadHours < 24) return `in ${aheadHours}h`
    return `in ${Math.floor(aheadHours / 24)}d`
  }

  if (diff < 5_000) return 'just now'
  const sec = Math.floor(diff / 1000)
  if (sec < 60) return `${sec}s ago`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m ago`
  const hours = Math.floor(min / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}d ago`

  return new Date(targetMs).toISOString().slice(0, 10)
}

function parseTimestampMs(msOrIso: number | string): number | null {
  if (typeof msOrIso === 'number') {
    return Number.isFinite(msOrIso) && msOrIso > 0 ? msOrIso : null
  }
  const trimmed = msOrIso.trim()
  if (!trimmed) {
    return null
  }
  if (/^\d{10,16}$/.test(trimmed)) {
    const numeric = Number(trimmed)
    return Number.isFinite(numeric) && numeric > 0 ? numeric : null
  }
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/** Computes overall member state counts and per-thread progress from `plan` and `members`. */
export function computePhaseProgress(
  plan: SwarmPlan | null,
  members: readonly SwarmMember[]
): PhaseProgressSummary {
  const memberCounts = countMemberPhases(members)

  if (!plan || plan.threads.length === 0) {
    return {
      threads: [],
      totalThreads: 0,
      activeThreads: 0,
      completedThreads: 0,
      totalMembers: members.length,
      workingMembers: memberCounts.working,
      waitingMembers: memberCounts.waiting,
      doneMembers: memberCounts.done
    }
  }

  const threads: ThreadProgressItem[] = plan.threads.map((thread) => {
    const matched = matchMembersForThread(thread.tasks, plan.tasks, members)
    const counts = countMemberPhases(matched)
    const totalCount = Math.max(thread.tasks.length, matched.length)
    const percent = totalCount > 0 ? Math.round((counts.done / totalCount) * 100) : 0

    let status: ThreadPhaseStatus = 'pending'
    if (counts.working > 0) {
      status = 'active'
    } else if (totalCount > 0 && counts.done >= totalCount) {
      status = 'done'
    } else if (counts.waiting > 0 || counts.done > 0) {
      status = 'waiting'
    }

    return {
      id: thread.id,
      title: thread.title,
      goal: thread.goal,
      taskKeys: [...thread.tasks],
      members: matched,
      totalCount,
      workingCount: counts.working,
      waitingCount: counts.waiting,
      doneCount: counts.done,
      percent,
      status
    }
  })

  return {
    threads,
    totalThreads: threads.length,
    activeThreads: threads.filter((t) => t.status === 'active').length,
    completedThreads: threads.filter((t) => t.status === 'done').length,
    totalMembers: members.length,
    workingMembers: memberCounts.working,
    waitingMembers: memberCounts.waiting,
    doneMembers: memberCounts.done
  }
}

function matchMembersForThread(
  taskKeys: readonly string[],
  planTasks: Readonly<Record<string, string>>,
  members: readonly SwarmMember[]
): SwarmMember[] {
  const seen = new Set<string>()
  const matched: SwarmMember[] = []

  for (const member of members) {
    if (seen.has(member.name)) continue
    const belongs = taskKeys.some((taskKey) => {
      if (member.name === taskKey || member.name.startsWith(`${taskKey}-`)) {
        return true
      }
      const taskDesc = planTasks[taskKey]
      return typeof taskDesc === 'string' && taskDesc.includes(member.name)
    })
    if (belongs) {
      seen.add(member.name)
      matched.push(member)
    }
  }

  return matched
}

export function isMemberWorking(member: SwarmMember): boolean {
  return !member.killed && (member.phase === 'working' || member.phase === 'running')
}

export function isMemberDone(member: SwarmMember): boolean {
  return member.killed || member.phase === 'killed' || member.phase === 'stopped'
}

export function classifyMemberPhase(member: SwarmMember): 'working' | 'waiting' | 'done' | 'unknown' {
  if (isMemberDone(member)) return 'done'
  if (isMemberWorking(member)) return 'working'
  if (member.phase === 'waiting') return 'waiting'
  return 'unknown'
}

function countMemberPhases(members: readonly SwarmMember[]): {
  working: number
  waiting: number
  done: number
} {
  let working = 0
  let waiting = 0
  let done = 0
  for (const member of members) {
    const category = classifyMemberPhase(member)
    if (category === 'working') working += 1
    else if (category === 'waiting') waiting += 1
    else if (category === 'done') done += 1
  }
  return { working, waiting, done }
}

/** Filters board messages by sender/mentioned agent, message kind, and/or case-insensitive search query. */
export function filterBoardMessages(
  messages: readonly BoardMessage[],
  opts: BoardFilterOptions
): BoardMessage[] {
  const agentFilter = opts.agent?.trim()
  const useAgent = Boolean(agentFilter && agentFilter !== 'all')
  const kindFilter = opts.kind?.trim()
  const useKind = Boolean(kindFilter && kindFilter !== 'all')
  const query = opts.query?.trim().toLowerCase() ?? ''

  if (!useAgent && !useKind && !query) {
    return [...messages]
  }

  return messages.filter((msg) => {
    if (useAgent && msg.agent !== agentFilter && !msg.mentions.includes(agentFilter!)) {
      return false
    }
    if (useKind && msg.kind !== kindFilter) {
      return false
    }
    if (!query) {
      return true
    }
    const seqLabel = `#${msg.seq}`
    return (
      msg.text.toLowerCase().includes(query) ||
      msg.agent.toLowerCase().includes(query) ||
      msg.kind.toLowerCase().includes(query) ||
      seqLabel.includes(query)
    )
  })
}

/** Safely URI-decodes a workspace path and extracts its final directory segment. */
export function decodeWorkspaceBasename(workspacePath: string | null): string {
  if (!workspacePath) {
    return '—'
  }
  const decoded = safeDecodeUriComponent(workspacePath)
  const parts = decoded.split(/[\\/]+/).filter((part) => part.length > 0)
  return parts.length > 0 ? parts[parts.length - 1] : decoded || '—'
}

/** Safely decodes percent-encoded segments without throwing on malformed sequences. */
export function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Returns uppercase display badge text for a discovery source kind. */
export function formatSourceBadge(source: SwarmSourceKind): string {
  return Object.hasOwn(SOURCE_LABELS, source) ? SOURCE_LABELS[source] : String(source).toUpperCase()
}

/** Formats a list of board messages into plain text for clipboard export. */
export function formatBoardPlainText(messages: readonly BoardMessage[]): string {
  return messages
    .map((msg) => `[#${msg.seq}] ${msg.agent} (${msg.kind} · ${msg.time}): ${msg.text}`)
    .join('\n')
}

/** Formats optional input/output token counts for compact transcript step badges. */
export function formatTokenCount(inputTokens: number | null, outputTokens: number | null): string {
  const parts: string[] = []
  if (typeof inputTokens === 'number' && Number.isFinite(inputTokens)) {
    parts.push(`${formatCompactInt(inputTokens)} in`)
  }
  if (typeof outputTokens === 'number' && Number.isFinite(outputTokens)) {
    parts.push(`${formatCompactInt(outputTokens)} out`)
  }
  return parts.join(' / ')
}

function formatCompactInt(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}

/** Returns a stable sort order for member phase display. */
export function memberSortWeight(phase: MemberPhase, killed: boolean, role: string): number {
  if (role === 'coordinator') return 0
  if (!killed && (phase === 'working' || phase === 'running')) return 1
  if (!killed && phase === 'waiting') return 2
  if (killed || phase === 'killed' || phase === 'stopped') return 4
  return 3
}

/** Formats `waitSince` whether represented as a board seq number, epoch seconds, or epoch milliseconds. */
export function formatWaitSince(waitSince: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(waitSince) || waitSince <= 0) {
    return ''
  }
  if (waitSince >= 1_000_000_000_000) {
    return `waiting ${formatRelativeTime(waitSince, nowMs)}`
  }
  if (waitSince >= 1_000_000_000) {
    return `waiting ${formatRelativeTime(waitSince * 1000, nowMs)}`
  }
  return `wait #${Math.floor(waitSince)}`
}

/** Formats transcript steps into plain text for clipboard export. */
export function formatTranscriptPlainText(
  steps: readonly TranscriptStep[],
  includeThinking = true
): string {
  return steps
    .map((step) => {
      const meta = [
        `#${step.stepIndex}`,
        step.type || step.source || 'step',
        step.status || '',
        step.model ? formatModelLabel(step.model) : '',
        formatTokenCount(step.inputTokens, step.outputTokens)
      ]
        .filter(Boolean)
        .join(' · ')
      const lines = [`[${meta}]`]
      if (step.summary) {
        lines.push(step.summary)
      }
      if (includeThinking && step.thinkingPreview) {
        lines.push(`Thinking: ${step.thinkingPreview}`)
      }
      return lines.join('\n')
    })
    .join('\n\n')
}

/** Filters historical swarms by case-insensitive match against title, source, or swarmId. */
export function filterSwarmHistory(
  swarms: readonly SwarmSummaryItem[],
  query: string
): SwarmSummaryItem[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) {
    return [...swarms]
  }
  return swarms.filter((item) => {
    const sourceBadge = formatSourceBadge(item.source).toLowerCase()
    const runKind = (item.runKind ?? 'swarm').toLowerCase()
    return (
      item.title.toLowerCase().includes(normalized) ||
      item.source.toLowerCase().includes(normalized) ||
      sourceBadge.includes(normalized) ||
      runKind.includes(normalized) ||
      item.swarmId.toLowerCase().includes(normalized)
    )
  })
}

const BROADCAST_TARGETS = new Set(['all', 'everyone', 'swarm', 'here'])

/**
 * Builds a compact topology & handoff graph from Swarm members and board messages.
 * Places the coordinator at the center and workers in a ring around it, with directed
 * `@mention` edges counting interactions and highlighting the latest handoff.
 * When `maxSeq` is provided, only messages with `msg.seq <= maxSeq` are included in edges,
 * node sent/received counts, `isLatest`, and `recentHandoffs` (enabling interactive replay).
 */
export function buildHandoffGraph(
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  maxSeq?: number
): HandoffGraph {
  const width = 280
  const height = 180
  const cx = width / 2
  const cy = height / 2
  const rx = 100
  const ry = 60

  const allSortedMessages = [...messages].sort((a, b) => a.seq - b.seq)
  const minSeq = allSortedMessages.length > 0 ? allSortedMessages[0].seq : null
  const totalMaxSeq =
    allSortedMessages.length > 0 ? allSortedMessages[allSortedMessages.length - 1].seq : null
  const hasCutoff = typeof maxSeq === 'number' && Number.isFinite(maxSeq)
  const visibleMessages = hasCutoff
    ? allSortedMessages.filter((msg) => msg.seq <= maxSeq)
    : allSortedMessages
  const latestMessage =
    visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1] : null
  const activeMaxSeq = latestMessage ? latestMessage.seq : null

  const coordinatorMember =
    members.find((m) => m.role === 'coordinator') ??
    members.find((m) => m.name === 'coordinator') ??
    null

  const workers = members
    .filter((m) => m !== coordinatorMember)
    .sort((a, b) => a.name.localeCompare(b.name))

  const hasVirtualCoordinator =
    !coordinatorMember &&
    allSortedMessages.some(
      (msg) => msg.agent === 'coordinator' || msg.mentions.includes('coordinator')
    )

  const nodes: HandoffGraphNode[] = []
  const nodeById = new Map<string, HandoffGraphNode>()

  if (coordinatorMember) {
    const coordNode: HandoffGraphNode = {
      id: coordinatorMember.name,
      label: coordinatorMember.name,
      role: coordinatorMember.role || 'coordinator',
      phase: classifyMemberPhase(coordinatorMember),
      isCoordinator: true,
      isMember: true,
      x: cx,
      y: cy,
      sentCount: 0,
      receivedCount: 0
    }
    nodes.push(coordNode)
    nodeById.set(coordNode.id, coordNode)
  } else if (hasVirtualCoordinator) {
    const coordNode: HandoffGraphNode = {
      id: 'coordinator',
      label: 'coordinator',
      role: 'coordinator',
      phase: 'unknown',
      isCoordinator: true,
      isMember: false,
      x: cx,
      y: cy,
      sentCount: 0,
      receivedCount: 0
    }
    nodes.push(coordNode)
    nodeById.set(coordNode.id, coordNode)
  }

  const workerCount = workers.length
  for (let idx = 0; idx < workerCount; idx += 1) {
    const member = workers[idx]
    let x = cx
    let y = cy
    if (workerCount === 1 && !coordinatorMember && !hasVirtualCoordinator) {
      x = cx
      y = cy
    } else {
      const angle = -Math.PI / 2 + (2 * Math.PI * idx) / workerCount
      x = Math.round((cx + Math.cos(angle) * rx) * 10) / 10
      y = Math.round((cy + Math.sin(angle) * ry) * 10) / 10
    }

    const node: HandoffGraphNode = {
      id: member.name,
      label: member.name,
      role: member.role || 'worker',
      phase: classifyMemberPhase(member),
      isCoordinator: false,
      isMember: true,
      x,
      y,
      sentCount: 0,
      receivedCount: 0
    }
    nodes.push(node)
    nodeById.set(node.id, node)
  }

  const edgeMap = new Map<string, HandoffGraphEdge>()
  const handoffEvents: HandoffEvent[] = []

  for (const msg of visibleMessages) {
    const fromNode = nodeById.get(msg.agent)
    if (!fromNode || msg.mentions.length === 0) {
      continue
    }
    const seenTargets = new Set<string>()
    for (const rawTarget of msg.mentions) {
      const target = rawTarget.trim()
      if (!target || target === msg.agent || seenTargets.has(target)) {
        continue
      }
      if (BROADCAST_TARGETS.has(target.toLowerCase()) && !nodeById.has(target)) {
        continue
      }
      const toNode = nodeById.get(target)
      if (!toNode) {
        continue
      }
      seenTargets.add(target)

      fromNode.sentCount += 1
      toNode.receivedCount += 1

      const key = `${msg.agent}->${target}`
      const existing = edgeMap.get(key)
      if (existing) {
        existing.count += 1
        existing.lastSeq = msg.seq
      } else {
        edgeMap.set(key, {
          from: msg.agent,
          to: target,
          count: 1,
          lastSeq: msg.seq,
          isLatest: false
        })
      }

      handoffEvents.push({
        from: msg.agent,
        to: target,
        seq: msg.seq,
        kind: msg.kind
      })
    }
  }

  const latestEvent = handoffEvents.length > 0 ? handoffEvents[handoffEvents.length - 1] : null
  const edges = [...edgeMap.values()].sort((a, b) => a.lastSeq - b.lastSeq)
  if (latestEvent) {
    const latestKey = `${latestEvent.from}->${latestEvent.to}`
    const latestEdge = edgeMap.get(latestKey)
    if (latestEdge) {
      latestEdge.isLatest = true
    }
  }

  return {
    width,
    height,
    nodes,
    edges,
    recentHandoffs: handoffEvents.slice(-3).reverse(),
    minSeq,
    maxSeq: totalMaxSeq,
    activeMaxSeq,
    latestMessage
  }
}

/** Returns SVG polygon points string for a flat-top regular hexagon centered at (cx, cy). */
export function getFlatTopHexPoints(cx: number, cy: number, radius: number): string {
  const pts: string[] = []
  for (let i = 0; i < 6; i += 1) {
    const angle = (Math.PI / 3) * i
    const px = cx + radius * Math.cos(angle)
    const py = cy + radius * Math.sin(angle)
    pts.push(`${px.toFixed(1)},${py.toFixed(1)}`)
  }
  return pts.join(' ')
}

function toHiveMemberItem(member: SwarmMember, isCoordinator: boolean): HiveMemberItem {
  const phase = classifyMemberPhase(member)
  return {
    name: member.name,
    role: isCoordinator ? 'coordinator' : member.role || 'worker',
    phase,
    retired: phase === 'done',
    isCoordinator
  }
}

function sortHiveMembers(items: readonly HiveMemberItem[]): HiveMemberItem[] {
  const weight = (phase: HiveMemberItem['phase']): number => {
    if (phase === 'working') return 0
    if (phase === 'waiting') return 1
    if (phase === 'unknown') return 2
    return 3
  }
  return [...items].sort((a, b) => {
    const diff = weight(a.phase) - weight(b.phase)
    return diff !== 0 ? diff : a.name.localeCompare(b.name)
  })
}

/**
 * Builds the hexagonal Hive layout for the Graph -> Hive view:
 * - Central hexagon for the Coordinator / Orchestrator (`X of Y done`);
 * - Up to 6 surrounding hexagons in a honeycomb ring (1 per plan thread + optional `Other`,
 *   or a single `Team` / `Parallel Agents` hex when no threads are defined);
 * - Directed edges highlighting the latest message at `maxSeq`, subtle working links in
 *   parallel runs, and subtle waiting links.
 */
export function buildHiveLayout(
  plan: SwarmPlan | null,
  members: readonly SwarmMember[],
  messages: readonly BoardMessage[],
  maxSeq?: number,
  options?: BuildHiveLayoutOptions
): HiveLayout {
  const width = 380
  const height = 330
  const cx = width / 2
  const cy = height / 2
  const hexRadius = 52
  const ringDist = Math.round(Math.sqrt(3) * hexRadius + 6)
  const MAX_HEX_MEMBERS = 6

  const isParallel = Boolean(options?.isParallel)
  const excludeParallel = Boolean(options?.excludeParallelSubagents)
  const centerLabel = options?.centerLabel?.trim() || (isParallel ? 'Orchestrator' : 'Coordinator')
  const teamLabel = options?.teamLabel?.trim() || (isParallel ? 'Parallel Agents' : 'Team')

  const effectiveMembers = excludeParallel
    ? members.filter((m) => m.memberOrigin !== 'parallel')
    : members
  const excludedParallelNames = excludeParallel
    ? new Set(members.filter((m) => m.memberOrigin === 'parallel').map((m) => m.name))
    : null

  const allSortedMessages = [...messages].sort((a, b) => a.seq - b.seq)
  const minSeq = allSortedMessages.length > 0 ? allSortedMessages[0].seq : null
  const totalMaxSeq =
    allSortedMessages.length > 0 ? allSortedMessages[allSortedMessages.length - 1].seq : null
  const hasCutoff = typeof maxSeq === 'number' && Number.isFinite(maxSeq)
  const visibleMessages = hasCutoff
    ? allSortedMessages.filter((msg) => msg.seq <= maxSeq)
    : allSortedMessages
  const latestMessage =
    visibleMessages.length > 0 ? visibleMessages[visibleMessages.length - 1] : null
  const activeMaxSeq = latestMessage ? latestMessage.seq : null

  const coordinatorMember =
    effectiveMembers.find((m) => {
      const r = m.role.toLowerCase()
      return r === 'coordinator' || r === 'orchestrator'
    }) ??
    effectiveMembers.find((m) => {
      const n = m.name.toLowerCase()
      return n === 'coordinator' || n === 'orchestrator'
    }) ??
    null

  const workers = effectiveMembers.filter((m) => m !== coordinatorMember)

  // Compute task totals (prefer plan threads/tasks when present, fall back to workers)
  const workerDoneCount = workers.filter((w) => isMemberDone(w)).length
  const progress = computePhaseProgress(plan, workers)
  const planTaskKeys = plan
    ? Object.keys(plan.tasks).filter((key) => !excludedParallelNames?.has(key))
    : []
  const totalTasksCount =
    progress.threads.length > 0
      ? progress.threads.reduce((acc, t) => acc + t.totalCount, 0)
      : Math.max(planTaskKeys.length, workers.length)
  const totalTasksDone =
    progress.threads.length > 0
      ? progress.threads.reduce((acc, t) => acc + t.doneCount, 0)
      : workerDoneCount

  interface RawRingBucket {
    id: string
    label: string
    goal: string
    isOther: boolean
    members: SwarmMember[]
    totalCount: number
    doneCount: number
  }

  const buckets: RawRingBucket[] = []

  if (progress.threads.length > 0) {
    const assignedNames = new Set<string>()
    for (const thread of progress.threads) {
      for (const m of thread.members) {
        assignedNames.add(m.name)
      }
    }
    const unassigned = workers.filter((w) => !assignedNames.has(w.name))

    const needsOther = unassigned.length > 0 || progress.threads.length > 6
    const maxDirectThreads = needsOther ? Math.min(5, progress.threads.length) : progress.threads.length

    for (let i = 0; i < maxDirectThreads; i += 1) {
      const t = progress.threads[i]
      buckets.push({
        id: `thread:${i + 1}:${t.id || i + 1}`,
        label: t.title || t.id || `Thread ${i + 1}`,
        goal: t.goal,
        isOther: false,
        members: [...t.members],
        totalCount: t.totalCount,
        doneCount: t.doneCount
      })
    }

    if (needsOther) {
      const otherMembersMap = new Map<string, SwarmMember>()
      let overflowTotal = 0
      let overflowDone = 0
      for (let i = maxDirectThreads; i < progress.threads.length; i += 1) {
        const t = progress.threads[i]
        overflowTotal += t.totalCount
        overflowDone += t.doneCount
        for (const m of t.members) {
          otherMembersMap.set(m.name, m)
        }
      }
      for (const u of unassigned) {
        if (!otherMembersMap.has(u.name)) {
          otherMembersMap.set(u.name, u)
          overflowTotal += 1
          if (isMemberDone(u)) {
            overflowDone += 1
          }
        }
      }
      const otherList = [...otherMembersMap.values()]
      buckets.push({
        id: 'other',
        label: 'Other',
        goal: '',
        isOther: true,
        members: otherList,
        totalCount: Math.max(overflowTotal, otherList.length),
        doneCount: Math.max(overflowDone, otherList.filter((m) => isMemberDone(m)).length)
      })
    }
  } else if (workers.length > 0) {
    buckets.push({
      id: 'team',
      label: teamLabel,
      goal: '',
      isOther: false,
      members: [...workers],
      totalCount: Math.max(planTaskKeys.length, workers.length),
      doneCount: workerDoneCount
    })
  }

  // Flat-top honeycomb neighbor angles: top, top-right, bottom-right, bottom, bottom-left, top-left
  const RING_ANGLES = [
    -Math.PI / 2,
    -Math.PI / 6,
    Math.PI / 6,
    Math.PI / 2,
    (5 * Math.PI) / 6,
    (-5 * Math.PI) / 6
  ]

  const anyWorkerWorking = workers.some((w) => isMemberWorking(w))
  const centerMembers: HiveMemberItem[] = coordinatorMember
    ? [toHiveMemberItem(coordinatorMember, true)]
    : [
        {
          name: isParallel ? 'orchestrator' : 'coordinator',
          role: 'coordinator',
          phase: isParallel && anyWorkerWorking ? 'working' : 'unknown',
          retired: false,
          isCoordinator: true
        }
      ]

  const centerCell: HiveHexCell = {
    id: 'coordinator',
    label: centerLabel,
    goal: plan?.goalTitle ?? '',
    isCenter: true,
    isOther: false,
    cx,
    cy,
    radius: hexRadius,
    status:
      totalTasksCount > 0 && totalTasksDone >= totalTasksCount
        ? 'done'
        : anyWorkerWorking
          ? 'active'
          : workers.some((w) => !isMemberDone(w) && w.phase === 'waiting')
            ? 'waiting'
            : 'idle',
    doneCount: totalTasksDone,
    totalCount: totalTasksCount,
    members: centerMembers,
    allMemberNames: centerMembers.map((m) => m.name),
    overflowCount: 0,
    isMessageSource: false,
    isMessageTarget: false
  }

  const ringCells: HiveHexCell[] = buckets.slice(0, 6).map((bucket, idx) => {
    const angle = RING_ANGLES[idx]
    const hx = Math.round((cx + Math.cos(angle) * ringDist) * 10) / 10
    const hy = Math.round((cy + Math.sin(angle) * ringDist) * 10) / 10

    const sortedItems = sortHiveMembers(bucket.members.map((m) => toHiveMemberItem(m, false)))
    const visibleItems = sortedItems.slice(0, MAX_HEX_MEMBERS)
    const overflowCount = Math.max(0, sortedItems.length - MAX_HEX_MEMBERS)

    const hasWorking = sortedItems.some((m) => m.phase === 'working')
    const hasWaiting = sortedItems.some((m) => m.phase === 'waiting')
    let status: HiveHexCell['status'] = 'idle'
    if (bucket.totalCount > 0 && bucket.doneCount >= bucket.totalCount && !hasWorking) {
      status = 'done'
    } else if (hasWorking) {
      status = 'active'
    } else if (hasWaiting) {
      status = 'waiting'
    }

    return {
      id: bucket.id,
      label: bucket.label,
      goal: bucket.goal,
      isCenter: false,
      isOther: bucket.isOther,
      cx: hx,
      cy: hy,
      radius: hexRadius,
      status,
      doneCount: bucket.doneCount,
      totalCount: bucket.totalCount,
      members: visibleItems,
      allMemberNames: sortedItems.map((m) => m.name),
      overflowCount,
      isMessageSource: false,
      isMessageTarget: false
    }
  })

  // Map agent name (lowercase) -> cell
  const cellById = new Map<string, HiveHexCell>()
  const agentToCell = new Map<string, HiveHexCell>()
  cellById.set(centerCell.id, centerCell)
  agentToCell.set('coordinator', centerCell)
  agentToCell.set('orchestrator', centerCell)
  for (const name of centerCell.allMemberNames) {
    agentToCell.set(name.toLowerCase(), centerCell)
  }
  for (const cell of ringCells) {
    cellById.set(cell.id, cell)
    for (const name of cell.allMemberNames) {
      agentToCell.set(name.toLowerCase(), cell)
    }
  }

  const edges: HiveEdge[] = []
  const edgeKeys = new Set<string>()
  const addEdge = (
    fromCellId: string,
    toCellId: string,
    kind: 'message' | 'waiting' | 'working',
    seq: number | null
  ): void => {
    if (fromCellId === toCellId) return
    const key = `${kind}:${fromCellId}->${toCellId}`
    if (edgeKeys.has(key)) return
    edgeKeys.add(key)
    edges.push({ fromCellId, toCellId, kind, seq })
  }

  if (latestMessage) {
    const senderCell = agentToCell.get(latestMessage.agent.toLowerCase()) ?? null
    if (senderCell) {
      senderCell.isMessageSource = true
      let addedDirect = false
      for (const rawTarget of latestMessage.mentions) {
        const target = rawTarget.trim()
        if (!target || BROADCAST_TARGETS.has(target.toLowerCase())) continue
        const targetCell = agentToCell.get(target.toLowerCase())
        if (targetCell && targetCell.id !== senderCell.id) {
          targetCell.isMessageTarget = true
          addEdge(senderCell.id, targetCell.id, 'message', latestMessage.seq)
          addedDirect = true
        }
      }
      if (!addedDirect && !senderCell.isCenter) {
        centerCell.isMessageTarget = true
        addEdge(senderCell.id, centerCell.id, 'message', latestMessage.seq)
      }
    }
  }

  // Subtle working edges from Orchestrator -> active agent groups in parallel runs
  if (isParallel) {
    for (const cell of ringCells) {
      const hasWorking = cell.members.some((m) => m.phase === 'working')
      if (!hasWorking) continue
      const alreadyConnected =
        edgeKeys.has(`message:${centerCell.id}->${cell.id}`) ||
        edgeKeys.has(`message:${cell.id}->${centerCell.id}`)
      if (!alreadyConnected) {
        addEdge(centerCell.id, cell.id, 'working', null)
      }
    }
  }

  // Subtle waiting edges for cells with standing-by members (when not already connected)
  for (const cell of ringCells) {
    const hasWaiting = cell.members.some((m) => m.phase === 'waiting')
    if (!hasWaiting) continue
    const alreadyConnected =
      edgeKeys.has(`message:${cell.id}->${centerCell.id}`) ||
      edgeKeys.has(`message:${centerCell.id}->${cell.id}`) ||
      edgeKeys.has(`working:${centerCell.id}->${cell.id}`)
    if (!alreadyConnected) {
      addEdge(cell.id, centerCell.id, 'waiting', null)
    }
  }

  return {
    width,
    height,
    hexRadius,
    center: centerCell,
    ring: ringCells,
    edges,
    totalTasksDone,
    totalTasksCount,
    minSeq,
    maxSeq: totalMaxSeq,
    activeMaxSeq,
    latestMessage
  }
}

function isOrchestratorOrCoordinatorMember(member: Pick<SwarmMember, 'name' | 'role'>): boolean {
  const roleLower = member.role.trim().toLowerCase()
  const nameLower = member.name.trim().toLowerCase()
  return (
    roleLower === 'coordinator' ||
    roleLower === 'orchestrator' ||
    nameLower === 'coordinator' ||
    nameLower === 'orchestrator'
  )
}

function getSafePlanTask(plan: SwarmPlan | null, key: string): string {
  if (!plan || !plan.tasks || !Object.hasOwn(plan.tasks, key)) {
    return ''
  }
  const value = plan.tasks[key]
  return typeof value === 'string' ? value.trim() : ''
}

function fanoutPhaseWeight(category: FanoutLaneItem['phaseCategory']): number {
  if (category === 'working') return 0
  if (category === 'waiting') return 1
  if (category === 'unknown') return 2
  return 3
}

/**
 * Builds a dedicated 1->N fan-out layout for Parallel subagent runs:
 * - Single root `orchestrator` node with live working/waiting/done/total counts;
 * - Independent `lanes` ordered `working -> waiting -> unknown -> done/killed` (ties by name);
 * - Zero peer-to-peer edges between subagents.
 */
export function buildFanoutLayout(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null
): FanoutLayout {
  const orchestratorMember = members.find((m) => isOrchestratorOrCoordinatorMember(m)) ?? null
  const workers = members.filter((m) => m !== orchestratorMember)

  const lanes: FanoutLaneItem[] = workers
    .map((member) => {
      const phaseCategory = classifyMemberPhase(member)
      const explicitBrief = member.taskBrief?.trim() ?? ''
      const brief = explicitBrief || getSafePlanTask(plan, member.name)
      return {
        name: member.name,
        role: member.role || 'worker',
        model: member.model || '',
        phase: member.phase,
        phaseCategory,
        killed: member.killed,
        brief
      }
    })
    .sort((a, b) => {
      const diff = fanoutPhaseWeight(a.phaseCategory) - fanoutPhaseWeight(b.phaseCategory)
      return diff !== 0 ? diff : a.name.localeCompare(b.name)
    })

  let workingCount = 0
  let waitingCount = 0
  let doneCount = 0
  for (const lane of lanes) {
    if (lane.phaseCategory === 'working') workingCount += 1
    else if (lane.phaseCategory === 'waiting') waitingCount += 1
    else if (lane.phaseCategory === 'done') doneCount += 1
  }

  return {
    orchestrator: {
      name: orchestratorMember?.name || 'orchestrator',
      model: orchestratorMember?.model || '',
      workingCount,
      waitingCount,
      doneCount,
      totalCount: lanes.length
    },
    lanes
  }
}

/**
 * Synthesizes a deterministic timeline of virtual `BoardMessage` events for Parallel runs
 * so the Room tab can play an iterative fan-out choreography:
 * 1. Orchestrator dispatches a `brief` to each subagent (`orchestrator -> subagent`);
 * 2. Each completed subagent (`stopped` / `killed`) delivers its result back (`subagent -> orchestrator`).
 * Never emits peer-to-peer subagent mentions.
 */
export function buildParallelReplayEvents(
  members: readonly SwarmMember[],
  plan: SwarmPlan | null
): BoardMessage[] {
  const orchestratorMember = members.find((m) => isOrchestratorOrCoordinatorMember(m)) ?? null
  const workers = members
    .filter((m) => m !== orchestratorMember)
    .sort((a, b) => a.name.localeCompare(b.name))

  if (workers.length === 0) {
    return []
  }

  const events: BoardMessage[] = []
  let seq = 1

  // 1. Dispatch phase: Orchestrator -> each subagent
  for (const worker of workers) {
    const explicitBrief = worker.taskBrief?.trim() ?? ''
    const brief = explicitBrief || getSafePlanTask(plan, worker.name)
    events.push({
      seq,
      agent: 'orchestrator',
      text: `@${worker.name} ${brief || 'Run task'}`,
      time: '',
      kind: 'brief',
      mentions: [worker.name],
      seqRefs: [],
      truncated: false
    })
    seq += 1
  }

  // 2. Delivery phase: each finished subagent -> Orchestrator
  for (const worker of workers) {
    if (!isMemberDone(worker)) {
      continue
    }
    const explicitBrief = worker.taskBrief?.trim() ?? ''
    const brief = explicitBrief || getSafePlanTask(plan, worker.name)
    events.push({
      seq,
      agent: worker.name,
      text: `@orchestrator [done] ${brief || 'Completed'}`,
      time: '',
      kind: 'done',
      mentions: ['orchestrator'],
      seqRefs: [],
      truncated: false
    })
    seq += 1
  }

  return events
}
