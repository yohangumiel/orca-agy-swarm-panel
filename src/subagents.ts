import { open, stat } from 'node:fs/promises'
import path from 'node:path'
import type {
  MemberPhase,
  SoloActivityInfo,
  SwarmDetail,
  SwarmMember,
  SwarmPlan,
  SwarmSourceKind,
  SwarmSummaryItem
} from './protocol'
import type {
  BrainRootConfig,
  DiscoveredSwarmRecord,
  FocusedWorkspaceInfo,
  SessionCorrelation
} from './discovery'
import { doesPathMatchWorkspace } from './discovery'
import { isRecord, readNonEmptyString, readString, safeDecodePath, safeJsonParse } from './parser'
import {
  clearTurnActivityCacheForTest,
  extractTurnActivityFromTail,
  resolveMemberTranscriptPath,
  type TurnActivityInfo
} from './transcript'

export const TRANSCRIPT_HEAD_MAX_BYTES = 24 * 1024
export const TRANSCRIPT_HEAD_CACHE_MAX_SIZE = 256
export const DB_CACHE_ACTIVE_TTL_MS = 2_000
export const DB_CACHE_IDLE_TTL_MS = 4_000
export const MAX_TASK_BRIEF_CHARS = 140
const MAX_SUBAGENT_ROWS = 200
const MAX_TOP_LEVEL_ROWS = 40
const SOLO_RECENCY_WINDOW_MS = 24 * 60 * 60 * 1000
const DEFAULT_SOLO_ACTIVE_STALE_MS = 30 * 60 * 1000
const DB_CACHE_MAX_SIZE = 64
const TURN_TIMESTAMP_TOLERANCE_MS = 2_000
const FALLBACK_WAVE_WINDOW_MS = 5 * 60_000
export const MAX_DELIVERY_ENRICH_PER_RUN = 8
const MAX_DELIVERY_ENRICH_ACTIVE_PER_RUN = 12
const MAX_RECENT_INACTIVE_DELIVERY_RUNS = 3

interface SqliteStatement {
  all(...params: unknown[]): unknown[]
}

interface SqliteDatabase {
  prepare(sql: string): SqliteStatement
  close(): void
}

type DatabaseSyncCtor = new (
  location: string,
  options?: { readOnly?: boolean }
) => SqliteDatabase

interface ConversationSummaryRow {
  conversationId: string
  title: string
  preview: string
  lastModifiedMs: number
  lastUserInputMs: number
  workspaceUris: string
  status: string
  agentName: string
  parentConversationId: string
  spawnerConversationId: string
  notFullyIdle: number
  killed: number
  hasWaitingSteps: number
}

interface FileStatMeta {
  mtimeMs: number
  ctimeMs: number
  size: number
}

interface DbCacheEntry {
  signature: string
  cachedAtMs: number
  hasActiveRows: boolean
  childRows: ConversationSummaryRow[]
  parentRowsById: Map<string, ConversationSummaryRow>
  topLevelRows: ConversationSummaryRow[]
}

export interface TranscriptHeadInfo {
  model: string
  taskBrief: string
}

interface TranscriptHeadCacheEntry {
  mtimeMs: number
  size: number
  info: TranscriptHeadInfo
}

let sqliteCtorPromise: Promise<DatabaseSyncCtor | null> | null = null
const dbCache = new Map<string, DbCacheEntry>()
const transcriptHeadCache = new Map<string, TranscriptHeadCacheEntry>()

export function invalidateSubagentDbCache(): void {
  dbCache.clear()
}

export function clearAllSubagentCaches(): void {
  dbCache.clear()
  transcriptHeadCache.clear()
  clearTurnActivityCacheForTest()
}

export function clearSubagentCachesForTest(): void {
  clearAllSubagentCaches()
}

async function loadDatabaseSync(): Promise<DatabaseSyncCtor | null> {
  if (!sqliteCtorPromise) {
    sqliteCtorPromise = (async () => {
      try {
        const specifier = 'node:sqlite'
        const mod = (await import(specifier)) as unknown
        if (isRecord(mod) && typeof mod.DatabaseSync === 'function') {
          return mod.DatabaseSync as DatabaseSyncCtor
        }
        return null
      } catch {
        return null
      }
    })()
  }
  return sqliteCtorPromise
}

async function statFileMeta(filePath: string): Promise<FileStatMeta | null> {
  try {
    const s = await stat(filePath)
    return { mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs, size: s.size }
  } catch {
    return null
  }
}

function formatFileMetaSig(meta: FileStatMeta | null): string {
  return meta ? `${meta.mtimeMs}:${meta.ctimeMs}:${meta.size}` : '-'
}

function toFlagNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value !== 0 && Number.isFinite(value) ? 1 : 0
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase()
    return trimmed === '1' || trimmed === 'true' ? 1 : 0
  }
  return 0
}

function parseDbTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw)
  }
  if (typeof raw !== 'string') {
    return 0
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return 0
  }
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed)
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? Math.round(num * 1000) : Math.round(num)
    }
    return 0
  }
  if (/^\d{4}-\d{2}-\d{2}\s/.test(trimmed)) {
    const normalized = trimmed.replace(/\s+/, 'T').replace(/(\.\d{3})\d+/, '$1')
    const parsed = Date.parse(normalized)
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0
  }
  const isoTrimmed = trimmed.replace(/(\.\d{3})\d+/, '$1')
  const direct = Date.parse(isoTrimmed)
  return Number.isFinite(direct) && direct > 0 ? Math.round(direct) : 0
}

function parseSummaryRow(raw: unknown): ConversationSummaryRow | null {
  if (!isRecord(raw)) {
    return null
  }
  const conversationId = readNonEmptyString(raw, 'conversation_id')
  if (!conversationId) {
    return null
  }
  return {
    conversationId,
    title: readString(raw, 'title') ?? '',
    preview: readString(raw, 'preview') ?? '',
    lastModifiedMs: parseDbTimestampMs(raw.last_modified_time),
    lastUserInputMs: parseDbTimestampMs(raw.last_user_input_time),
    workspaceUris: readString(raw, 'workspace_uris') ?? '',
    status: (readString(raw, 'status') ?? '').trim(),
    agentName: (readString(raw, 'agent_name') ?? '').trim(),
    parentConversationId: (readString(raw, 'parent_conversation_id') ?? '').trim(),
    spawnerConversationId: (readString(raw, 'spawner_conversation_id') ?? '').trim(),
    notFullyIdle: toFlagNumber(raw.not_fully_idle),
    killed: toFlagNumber(raw.killed),
    hasWaitingSteps: toFlagNumber(raw.has_waiting_steps)
  }
}

function isRunningStatus(status: string): boolean {
  const upper = status.trim().toUpperCase()
  return (
    upper === 'CASCADE_RUN_STATUS_RUNNING' ||
    upper === 'CASCADE_RUN_STATUS_BUSY' ||
    upper === 'CASCADE_RUN_STATUS_IN_PROGRESS' ||
    upper === 'CASCADE_RUN_STATUS_WORKING' ||
    upper === 'RUNNING' ||
    upper === 'BUSY' ||
    upper === 'IN_PROGRESS' ||
    upper === 'WORKING'
  )
}

export function mapSubagentPhase(row: {
  status: string
  killed: number
  notFullyIdle: number
  hasWaitingSteps: number
}): { phase: MemberPhase; killed: boolean } {
  if (row.killed === 1) {
    return { phase: 'killed', killed: true }
  }
  if (isRunningStatus(row.status) || row.notFullyIdle === 1) {
    return { phase: 'working', killed: false }
  }
  if (row.hasWaitingSteps === 1) {
    return { phase: 'waiting', killed: false }
  }
  return { phase: 'stopped', killed: false }
}

function isChatScratchPath(decodedPath: string): boolean {
  const normalized = decodedPath.replace(/\\/g, '/').toLowerCase()
  return (
    normalized.includes('/orca/chat-scratch/') ||
    normalized.endsWith('/orca/chat-scratch') ||
    /(?:^|\/)chat-scratch(?:\/|$)/.test(normalized)
  )
}

function decodeWorkspaceCandidate(raw: string): string {
  const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '').trim()
  if (cleaned.length === 0) {
    return ''
  }
  let decoded = safeDecodePath(cleaned)
  // Normalize Windows file:///C:/... URIs where stripping `file://` leaves a leading `/C:/...`.
  if (/^\/[A-Za-z]:[\\/]/.test(decoded)) {
    decoded = decoded.slice(1)
  }
  return decoded.trim()
}

export function extractPrimaryWorkspacePath(
  workspaceUris: string | null | undefined
): string | null {
  if (typeof workspaceUris !== 'string') {
    return null
  }
  const trimmed = workspaceUris.trim()
  if (trimmed.length === 0) {
    return null
  }

  let rawItems: string[] = []
  let parsedAsJsonArray = false
  if (trimmed.startsWith('[')) {
    const parsed = safeJsonParse(trimmed)
    if (Array.isArray(parsed)) {
      parsedAsJsonArray = true
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim().length > 0) {
          rawItems.push(item)
        }
      }
    }
  }
  if (!parsedAsJsonArray) {
    rawItems = trimmed
      .split(/\r?\n|,\s*/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
  }

  const decodedPaths: string[] = []
  for (const item of rawItems) {
    const decoded = decodeWorkspaceCandidate(item)
    if (decoded.length > 0) {
      decodedPaths.push(decoded)
    }
  }

  if (decodedPaths.length === 0) {
    return null
  }

  const realProjectPath = decodedPaths.find((p) => !isChatScratchPath(p))
  return realProjectPath ?? decodedPaths[0] ?? null
}

function truncateBrief(text: string, maxChars: number = MAX_TASK_BRIEF_CHARS): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) {
    return collapsed
  }
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function cleanBriefLine(raw: string): string {
  let s = raw.trim()
  // Unwrap markdown links [label](url) -> label
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
  // Strip leading bullets, numbering, blockquotes, heading hashes, dashes
  s = s.replace(/^(?:[-*•>—–]+|\d+[.)])\s+/, '')
  s = s.replace(/^#{1,6}\s+/, '')
  // Strip inline markdown emphasis and backticks without mangling snake_case identifiers.
  s = s.replace(/\*\*|__|[*`~]+/g, '')
  // Strip residual XML-like tags
  s = s.replace(/<\/?[A-Za-z][A-Za-z0-9_-]*(?:\s+[^>]*)?>/g, ' ')
  return s.replace(/\s+/g, ' ').trim()
}

function stripEnvelopeBoilerplate(raw: string): string {
  let text = raw.replace(/\r\n/g, '\n').trim()
  text = text.replace(/<\/?SYSTEM_MESSAGE>/gi, '\n')

  // Strip `[Message] timestamp=... sender=... priority=... content=` wrapper prefix
  const messageContentRe = /\[Message\][^\n]*?\bcontent=/i
  const msgMatch = messageContentRe.exec(text)
  if (msgMatch) {
    text = text.slice(msgMatch.index + msgMatch[0].length)
  }

  // Drop Created At / Completed At timestamp headers
  const lines = text.split('\n').filter((line) => {
    const t = line.trim()
    return !/^(?:Created At|Completed At):/i.test(t)
  })
  return lines.join('\n').trim()
}

const MIN_CLEAN_PERSONA_CHARS = 4
const MAX_PERSONA_CLEAN_INPUT_CHARS = 600

const AGENT_LABEL_WITH_ROLE_RE =
  /^(?:(?:you are|act as) (?:the )?|voc[êe] [ée] (?:o|a) |atue como (?:o|a) |(?:role|papel) ?: ?)(?:agent|subagent|worker|reviewer|agente|subagente) [A-Za-z0-9#_-]{1,16} ?\(([^()]{2,200}(?:\([^()]{1,24}\))?)\)/i

const PERSONA_PREFIX_RE =
  /^(?:you(?:'re| are) (?:an?|the) |act as (?:an?|the) |voc[êe] [ée] (?:um|uma|o|a) |atue como (?:um|uma|o|a) |(?:papel|role) ?: ?)/i

const INTRO_ADJECTIVE_RE =
  /^(?:independent|cross[- ]family|(?:strictly )?read[- ]only|(?:estritamente )?somente(?:[- ]em)?[- ]leitura)(?:, ?| )/i

const MODEL_PAREN_RE =
  /\((?:gemini|claude|gpt|codex|deepseek|qwen|llama|mistral|grok|openai|o[134])(?:[\s/_-]{1,2}(?:v?\d{1,3}(?:\.\d{1,3}){0,2}[a-z]?|opus|sonnet|haiku|fable|neon|pro|flash|lite|mini|nano|max|high|medium|low|ultra|turbo|preview|thinking|instant|reasoning|fast|plus|exp|r\d{1,2})){0,6}(?: \((?:high|medium|low)\))?\)/gi

const MODEL_ONLY_RE =
  /^(?:gemini|claude|gpt|codex|deepseek|qwen|llama|mistral|grok|openai|o[134])(?:[\s/_-]{1,2}(?:v?\d{1,3}(?:\.\d{1,3}){0,2}[a-z]?|opus|sonnet|haiku|fable|neon|pro|flash|lite|mini|nano|max|high|medium|low|ultra|turbo|preview|thinking|instant|reasoning|fast|plus|exp|r\d{1,2})){0,6}(?: \((?:high|medium|low)\))?$/i

const TRAILING_MODEL_SUFFIX_RE =
  /(?:[—–|] ?| - )(?:gemini|claude|gpt|codex|deepseek|qwen|llama|mistral|grok|openai|o[134])\b[^()]{0,60}(?:\([^()]{1,24}\))?$/i

const RESTRICTION_PAREN_RE =
  /\((?:strictly )?(?:read[- ]only|do not (?:edit|modify|write|commit|change)\b|n[ãa]o (?:edite|modifique|altere|escreva|fa[çc]a commit)\b|(?:estritamente )?somente(?:[- ]em)?[- ]leitura)[^()]{0,200}(?:\)|$)/gi

const PERFORMING_READONLY_AUDIT_RE =
  /(?:^|[,;:] ?|[—–] ?| - | )performing (?:a )?(?:strictly )?read[- ]only audit(?: of [^.,;\n]{1,120})?\.?(?=$|[.;\n])/gi

const BOUNDED_READONLY_CLAUSE_RE =
  /(?:^|[,;:] ?|[—–] ?| - )(?:(?:strictly )?read[- ]only|(?:estritamente )?somente(?:[- ]em)?[- ]leitura)(?=$|[,.;\n])/gi

const BOUNDED_PROHIBITION_CLAUSE_RE =
  /(^|[,;:] ?|[—–] ?| - )(?:do not (?:edit|modify|write|commit|change)\b|n[ãa]o (?:edite|modifique|altere|escreva|fa[çc]a commit)\b)[^,.;\n]{0,80}(?:[,;] ?(?:but|apenas|only|s[óo]) )?/gi

const INLINE_READONLY_RE =
  /\b(?:strictly read[- ]only|(?:estritamente )?somente(?:[- ]em)?[- ]leitura)\b/gi

function trimTrailingPersonaPunct(input: string): string {
  let end = input.length
  while (end > 0) {
    const ch = input[end - 1]
    if (
      ch === ' ' ||
      ch === '\t' ||
      ch === ',' ||
      ch === ';' ||
      ch === ':' ||
      ch === '-' ||
      ch === '—' ||
      ch === '–'
    ) {
      end -= 1
    } else if (ch === '.' && end >= 2 && input[end - 2] === ' ') {
      end -= 1
    } else {
      break
    }
  }
  return input.slice(0, end)
}

function trimLeadingSeparator(input: string): { sep: string; rest: string } {
  let i = 0
  while (i < input.length && (input[i] === ' ' || input[i] === '\t')) i += 1
  let sep = ''
  if (i < input.length) {
    const ch = input[i]
    if (ch === '—' || ch === '–' || ch === '-' || ch === ':' || ch === ';' || ch === ',') {
      sep = ch
      i += 1
    }
  }
  while (i < input.length && (input[i] === ' ' || input[i] === '\t')) i += 1
  return { sep, rest: input.slice(i) }
}

function stripPersonaOperationalNoise(input: string): string {
  let s = input.slice(0, MAX_PERSONA_CLEAN_INPUT_CHARS).replace(/\s+/g, ' ').trim()
  if (MODEL_ONLY_RE.test(s)) {
    return ''
  }
  s = s.replace(MODEL_PAREN_RE, ' ')
  s = s.replace(RESTRICTION_PAREN_RE, ' ')
  s = s.replace(/\s+/g, ' ').replace(/\s+([,;:])/g, '$1').trim()
  s = s.replace(PERFORMING_READONLY_AUDIT_RE, '')
  s = s.replace(BOUNDED_PROHIBITION_CLAUSE_RE, (_m, lead: string) => lead)
  s = s.replace(BOUNDED_READONLY_CLAUSE_RE, '')
  s = s.replace(INLINE_READONLY_RE, ' ')
  s = s.replace(/\s+/g, ' ').replace(/\s+([,;:])/g, '$1').trim()
  s = s.replace(TRAILING_MODEL_SUFFIX_RE, '').trim()
  s = trimTrailingPersonaPunct(s)
  return s
}

function cleanPersonaPreamble(raw: string): string {
  const normalized = raw.slice(0, MAX_PERSONA_CLEAN_INPUT_CHARS).replace(/\s+/g, ' ').trim()
  if (normalized.length < MIN_CLEAN_PERSONA_CHARS) {
    return normalized
  }

  const agentRoleMatch = AGENT_LABEL_WITH_ROLE_RE.exec(normalized)
  if (agentRoleMatch && agentRoleMatch[1]) {
    const cleanedRole = stripPersonaOperationalNoise(agentRoleMatch[1])
    const rawTail = normalized.slice(agentRoleMatch[0].length)
    const { sep, rest } = trimLeadingSeparator(rawTail)
    const cleanedTail = trimTrailingPersonaPunct(
      stripPersonaOperationalNoise(rest).replace(/^[.\s]+/, '')
    )
    if (cleanedRole.length >= MIN_CLEAN_PERSONA_CHARS) {
      if (cleanedTail.length >= MIN_CLEAN_PERSONA_CHARS) {
        const joiner = sep === ':' ? ': ' : ' — '
        return `${cleanedRole}${joiner}${cleanedTail}`
      }
      return cleanedRole
    }
  }

  const prefixMatch = PERSONA_PREFIX_RE.exec(normalized)
  if (!prefixMatch) {
    return normalized
  }

  let candidate = normalized.slice(prefixMatch[0].length).trim()
  for (let i = 0; i < 6; i += 1) {
    const next = candidate.replace(INTRO_ADJECTIVE_RE, '').trim()
    if (next === candidate) {
      break
    }
    candidate = next
  }

  candidate = stripPersonaOperationalNoise(candidate)
  if (candidate.length < MIN_CLEAN_PERSONA_CHARS) {
    return normalized
  }
  return candidate
}

function extractBriefFromSingleText(raw: string): string {
  const stripped = stripEnvelopeBoilerplate(raw)
  if (stripped.length === 0) {
    return ''
  }

  const lines = stripped.split('\n')

  // 1. Prefer explicit objective / goal / task section header if present.
  const objectiveHeaderRe =
    /^(?:\d+[.)]\s*)?(?:OBJETIVO|OBJECTIVE|GOAL|TASK|TAREFA|MISS[ÃA]O)(?:\s*[:—–]+\s*|\s+-(?:\s+|$)|\s*$)(.*)$/i
  for (let i = 0; i < lines.length; i += 1) {
    const trimmedLine = (lines[i] ?? '').trim()
    const normalizedHeaderLine = trimmedLine
      .replace(/^(?:[-*•>]+\s*)?#{1,6}\s*/, '')
      .replace(/^[-*•>]+\s*/, '')
      .replace(/\*\*|__/g, '')
      .trim()
    const match = objectiveHeaderRe.exec(normalizedHeaderLine)
    if (!match) {
      continue
    }
    const inlineTail = cleanBriefLine(match[1] ?? '')
    if (inlineTail.length >= 4) {
      return truncateBrief(inlineTail)
    }
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidateRaw = (lines[j] ?? '').trim()
      if (candidateRaw.length === 0 || /^[-=_*]{3,}$/.test(candidateRaw)) {
        continue
      }
      const cleaned = cleanBriefLine(candidateRaw)
      if (cleaned.length >= 4) {
        return truncateBrief(cleaned)
      }
    }
  }

  // 2. Otherwise take the first meaningful line / sentence (skipping boilerplate preamble labels).
  const boilerplatePreambleLineRe =
    /^(?:pedido\s+do\s+usu[áa]rio(?:\s*\(verbatim\))?|user\s+(?:request|prompt)(?:\s*\(verbatim\))?|contexto|context|brief)\s*:\s*$/i
  const boilerplatePreamblePrefixRe =
    /^(?:pedido\s+do\s+usu[áa]rio(?:\s*\(verbatim\))?|user\s+(?:request|prompt)(?:\s*\(verbatim\))?)\s*:\s*/i
  for (const line of lines) {
    const trimmed = line.trim()
    if (
      trimmed.length === 0 ||
      /^[-=_*]{3,}$/.test(trimmed) ||
      /^```/.test(trimmed)
    ) {
      continue
    }
    const cleanedRaw = cleanBriefLine(trimmed)
    if (boilerplatePreambleLineRe.test(cleanedRaw)) {
      continue
    }
    const withoutPrefix = cleanedRaw.replace(boilerplatePreamblePrefixRe, '').trim()
    if (withoutPrefix.length < 3) {
      continue
    }
    const cleaned = cleanPersonaPreamble(withoutPrefix)
    // If very long single paragraph, prefer first sentence if it is substantive.
    if (cleaned.length > MAX_TASK_BRIEF_CHARS) {
      const sentenceMatch = /^(.{24,}?[.!?])(?:\s|$)/.exec(cleaned)
      if (sentenceMatch && sentenceMatch[1] && sentenceMatch[1].length <= MAX_TASK_BRIEF_CHARS) {
        return sentenceMatch[1].trim()
      }
    }
    return truncateBrief(cleaned)
  }

  return ''
}

export function extractTaskBrief(
  rawText: string | null | undefined,
  fallbackText?: string | null
): string {
  if (typeof rawText === 'string' && rawText.trim().length > 0) {
    const primary = extractBriefFromSingleText(rawText)
    if (primary.length > 0) {
      return primary
    }
  }
  if (typeof fallbackText === 'string' && fallbackText.trim().length > 0) {
    return extractBriefFromSingleText(fallbackText)
  }
  return ''
}

function unescapeJsonFragment(fragment: string): string {
  try {
    return JSON.parse(`"${fragment}"`) as string
  } catch {
    return fragment
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, '\\')
  }
}

function parseTranscriptHeadChunk(chunk: string): TranscriptHeadInfo {
  let modelFromModelSource = ''
  let modelFallback = ''
  let promptContent = ''

  const lines = chunk.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim()
    if (trimmed.length === 0) {
      continue
    }
    const parsed = safeJsonParse(trimmed)
    if (!isRecord(parsed)) {
      // If line 0 itself exceeded 24 KiB and got truncated mid-JSON, extract content/model defensively.
      if (i === 0) {
        if (!promptContent) {
          const contentMatch = /"content"\s*:\s*"((?:\\.|[^"\\]){1,4000})/.exec(trimmed)
          if (contentMatch && contentMatch[1]) {
            promptContent = unescapeJsonFragment(contentMatch[1])
          }
        }
        if (!modelFallback) {
          const modelMatch = /"model"\s*:\s*"([^"\\]+)"/.exec(trimmed)
          if (modelMatch && modelMatch[1]) {
            modelFallback = modelMatch[1].trim()
          }
        }
      }
      continue
    }

    const source = (readString(parsed, 'source') ?? '').trim().toUpperCase()
    const lineModel = readNonEmptyString(parsed, 'model')
    if (lineModel) {
      if (source === 'MODEL' && !modelFromModelSource) {
        modelFromModelSource = lineModel
      } else if (!modelFallback) {
        modelFallback = lineModel
      }
    }

    if (!promptContent && (source === 'SYSTEM' || source === 'USER')) {
      const content = readNonEmptyString(parsed, 'content', 'text', 'message')
      if (content) {
        promptContent = content
      }
    }

    if (modelFromModelSource && promptContent) {
      break
    }
  }

  return {
    model: modelFromModelSource || modelFallback,
    taskBrief: promptContent ? extractTaskBrief(promptContent) : ''
  }
}

function readTranscriptHeadCache(
  transcriptPath: string,
  mtimeMs: number,
  size: number
): TranscriptHeadInfo | null {
  const cached = transcriptHeadCache.get(transcriptPath)
  if (!cached) {
    return null
  }
  if (cached.mtimeMs !== mtimeMs || cached.size !== size) {
    transcriptHeadCache.delete(transcriptPath)
    return null
  }
  // Refresh LRU recency.
  transcriptHeadCache.delete(transcriptPath)
  transcriptHeadCache.set(transcriptPath, cached)
  return cached.info
}

function writeTranscriptHeadCache(
  transcriptPath: string,
  mtimeMs: number,
  size: number,
  info: TranscriptHeadInfo
): void {
  if (transcriptHeadCache.has(transcriptPath)) {
    transcriptHeadCache.delete(transcriptPath)
  } else if (transcriptHeadCache.size >= TRANSCRIPT_HEAD_CACHE_MAX_SIZE) {
    const oldestKey = transcriptHeadCache.keys().next().value
    if (oldestKey !== undefined) {
      transcriptHeadCache.delete(oldestKey)
    }
  }
  transcriptHeadCache.set(transcriptPath, { mtimeMs, size, info })
}

export async function readTranscriptHeadInfo(
  brainRoot: string,
  conversationId: string
): Promise<TranscriptHeadInfo> {
  const empty: TranscriptHeadInfo = { model: '', taskBrief: '' }
  const transcriptPath = resolveMemberTranscriptPath(brainRoot, conversationId)
  if (!transcriptPath) {
    return empty
  }

  const meta = await statFileMeta(transcriptPath)
  if (!meta || meta.size <= 0) {
    return empty
  }

  const cached = readTranscriptHeadCache(transcriptPath, meta.mtimeMs, meta.size)
  if (cached) {
    return cached
  }

  let fileHandle: Awaited<ReturnType<typeof open>> | null = null
  try {
    fileHandle = await open(transcriptPath, 'r')
    const lengthToRead = Math.min(meta.size, TRANSCRIPT_HEAD_MAX_BYTES)
    const buffer = Buffer.allocUnsafe(lengthToRead)
    let totalBytesRead = 0
    while (totalBytesRead < lengthToRead) {
      const { bytesRead } = await fileHandle.read(
        buffer,
        totalBytesRead,
        lengthToRead - totalBytesRead,
        totalBytesRead
      )
      if (bytesRead <= 0) {
        break
      }
      totalBytesRead += bytesRead
    }
    const chunk = buffer.subarray(0, totalBytesRead).toString('utf8')
    const info = parseTranscriptHeadChunk(chunk)
    writeTranscriptHeadCache(transcriptPath, meta.mtimeMs, meta.size, info)
    return info
  } catch {
    return empty
  } finally {
    if (fileHandle) {
      try {
        await fileHandle.close()
      } catch {
        // Ignore close errors.
      }
    }
  }
}

function writeDbCache(dbPath: string, entry: DbCacheEntry): void {
  if (dbCache.has(dbPath)) {
    dbCache.delete(dbPath)
  } else if (dbCache.size >= DB_CACHE_MAX_SIZE) {
    const oldestKey = dbCache.keys().next().value
    if (oldestKey !== undefined) {
      dbCache.delete(oldestKey)
    }
  }
  dbCache.set(dbPath, entry)
}

async function queryConversationSummariesDb(
  dbPath: string,
  nowMs: number
): Promise<{
  childRows: ConversationSummaryRow[]
  parentRowsById: Map<string, ConversationSummaryRow>
  topLevelRows: ConversationSummaryRow[]
} | null> {
  const [dbStat, walStat, shmStat] = await Promise.all([
    statFileMeta(dbPath),
    statFileMeta(`${dbPath}-wal`),
    statFileMeta(`${dbPath}-shm`)
  ])
  if (!dbStat) {
    dbCache.delete(dbPath)
    return null
  }

  const signature = `${formatFileMetaSig(dbStat)}|${formatFileMetaSig(walStat)}|${formatFileMetaSig(shmStat)}`
  const cached = dbCache.get(dbPath)
  const ttlMs = cached?.hasActiveRows ? DB_CACHE_ACTIVE_TTL_MS : DB_CACHE_IDLE_TTL_MS
  const cacheStillFresh =
    cached !== undefined &&
    cached.signature === signature &&
    nowMs >= cached.cachedAtMs &&
    nowMs - cached.cachedAtMs <= ttlMs
  if (cacheStillFresh) {
    return {
      childRows: cached.childRows,
      parentRowsById: cached.parentRowsById,
      topLevelRows: cached.topLevelRows
    }
  }

  const DatabaseSync = await loadDatabaseSync()
  if (!DatabaseSync) {
    return null
  }

  let db: SqliteDatabase | null = null
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })

    // Inspect schema columns dynamically so older conversation_summaries.db schemas
    // without spawner_conversation_id or has_waiting_steps degrade cleanly.
    const colRows = db.prepare('PRAGMA table_info(conversation_summaries)').all()
    const colSet = new Set<string>()
    for (const row of colRows) {
      if (isRecord(row) && typeof row.name === 'string') {
        colSet.add(row.name.toLowerCase())
      }
    }
    if (!colSet.has('conversation_id')) {
      return cached
        ? {
            childRows: cached.childRows,
            parentRowsById: cached.parentRowsById,
            topLevelRows: cached.topLevelRows
          }
        : null
    }
    const hasSpawner = colSet.has('spawner_conversation_id')
    const hasParent = colSet.has('parent_conversation_id')

    const colExpr = (name: string, fallbackSql: string): string =>
      colSet.has(name) ? name : `${fallbackSql} AS ${name}`

    const selectCols = [
      'conversation_id',
      colExpr('title', "''"),
      colExpr('preview', "''"),
      colExpr('last_modified_time', "''"),
      colExpr('last_user_input_time', "''"),
      colExpr('workspace_uris', "''"),
      colExpr('status', "''"),
      colExpr('agent_name', "''"),
      colExpr('parent_conversation_id', "''"),
      colExpr('spawner_conversation_id', "''"),
      colExpr('not_fully_idle', '0'),
      colExpr('killed', '0'),
      colExpr('has_waiting_steps', '0')
    ].join(',\n          ')

    const childRows: ConversationSummaryRow[] = []
    const parentIdSet = new Set<string>()
    let hasActiveRows = false

    if (hasSpawner || hasParent) {
      const whereClause =
        hasSpawner && hasParent
          ? "(COALESCE(spawner_conversation_id, '') != '' OR COALESCE(parent_conversation_id, '') != '')"
          : hasSpawner
            ? "COALESCE(spawner_conversation_id, '') != ''"
            : "COALESCE(parent_conversation_id, '') != ''"

      const rawChildRows = db
        .prepare(
          `SELECT
            ${selectCols}
          FROM conversation_summaries
          WHERE ${whereClause}
          ORDER BY last_modified_time DESC
          LIMIT ${MAX_SUBAGENT_ROWS}`
        )
        .all()

      for (const raw of rawChildRows) {
        const parsed = parseSummaryRow(raw)
        if (!parsed) {
          continue
        }
        const parentId = parsed.spawnerConversationId || parsed.parentConversationId
        if (!parentId || parentId === parsed.conversationId) {
          continue
        }
        childRows.push(parsed)
        parentIdSet.add(parentId)
        const mapped = mapSubagentPhase(parsed)
        if (!mapped.killed && (mapped.phase === 'working' || mapped.phase === 'waiting')) {
          hasActiveRows = true
        }
      }
    }

    const parentRowsById = new Map<string, ConversationSummaryRow>()
    const parentIds = Array.from(parentIdSet)
    if (parentIds.length > 0) {
      const placeholders = parentIds.map(() => '?').join(', ')
      const rawParentRows = db
        .prepare(
          `SELECT
            ${selectCols}
          FROM conversation_summaries
          WHERE conversation_id IN (${placeholders})`
        )
        .all(...parentIds)

      for (const raw of rawParentRows) {
        const parsed = parseSummaryRow(raw)
        if (parsed) {
          parentRowsById.set(parsed.conversationId, parsed)
          const mapped = mapSubagentPhase(parsed)
          if (!mapped.killed && (mapped.phase === 'working' || mapped.phase === 'waiting')) {
            hasActiveRows = true
          }
        }
      }
    }

    const topLevelWhereClause =
      hasSpawner && hasParent
        ? "COALESCE(spawner_conversation_id, '') = '' AND COALESCE(parent_conversation_id, '') = ''"
        : hasSpawner
          ? "COALESCE(spawner_conversation_id, '') = ''"
          : hasParent
            ? "COALESCE(parent_conversation_id, '') = ''"
            : '1 = 1'

    const rawTopLevelRows = db
      .prepare(
        `SELECT
          ${selectCols}
        FROM conversation_summaries
        WHERE ${topLevelWhereClause}
        ORDER BY last_modified_time DESC
        LIMIT ${MAX_TOP_LEVEL_ROWS}`
      )
      .all()

    const topLevelRows: ConversationSummaryRow[] = []
    for (const raw of rawTopLevelRows) {
      const parsed = parseSummaryRow(raw)
      if (!parsed) {
        continue
      }
      topLevelRows.push(parsed)
      const mapped = mapSubagentPhase(parsed)
      if (!mapped.killed && (mapped.phase === 'working' || mapped.phase === 'waiting')) {
        hasActiveRows = true
      }
    }

    writeDbCache(dbPath, {
      signature,
      cachedAtMs: nowMs,
      hasActiveRows,
      childRows,
      parentRowsById,
      topLevelRows
    })

    return { childRows, parentRowsById, topLevelRows }
  } catch {
    // Preserve previous cached snapshot on transient SQLITE_BUSY / lock errors
    // so parallel runs do not flicker or disappear mid-session.
    if (cached) {
      return {
        childRows: cached.childRows,
        parentRowsById: cached.parentRowsById,
        topLevelRows: cached.topLevelRows
      }
    }
    return null
  } finally {
    if (db) {
      try {
        db.close()
      } catch {
        // Ignore close errors.
      }
    }
  }
}

function sanitizeAgentBaseName(agentName: string): string {
  const cleaned = agentName.trim().replace(/\s+/g, '-')
  if (cleaned.length === 0 || cleaned.toLowerCase() === 'coordinator') {
    return 'subagent'
  }
  return cleaned
}

export function assignUniqueChildNames(
  rows: readonly Pick<ConversationSummaryRow, 'conversationId' | 'agentName' | 'title'>[],
  existingNames: ReadonlySet<string>
): Map<string, string> {
  // Never derive member identity from async row.title (which arrives late and may contain
  // spaces, breaking @mentions and expandedMember state; title/brief lives in taskBrief).
  // Anchor duplicate names with a short conversationId suffix (e.g. coder-a1b2) using
  // strictly case-insensitive collision tracking so names stay stable across ticks.
  const ordered = [...rows].sort((a, b) => a.conversationId.localeCompare(b.conversationId))

  const baseCandidates = ordered.map((row) => {
    const base = sanitizeAgentBaseName(row.agentName)
    return {
      conversationId: row.conversationId,
      base,
      baseLower: base.toLowerCase()
    }
  })

  const baseCounts = new Map<string, number>()
  for (const item of baseCandidates) {
    baseCounts.set(item.baseLower, (baseCounts.get(item.baseLower) ?? 0) + 1)
  }

  const usedNamesLower = new Set<string>()
  for (const name of existingNames) {
    usedNamesLower.add(name.toLowerCase())
  }
  const assigned = new Map<string, string>()

  for (const item of baseCandidates) {
    const count = baseCounts.get(item.baseLower) ?? 1
    let chosen: string

    if (count === 1 && !usedNamesLower.has(item.baseLower)) {
      chosen = item.base
    } else {
      const cleanedId = item.conversationId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()
      const shortId = cleanedId.slice(0, 4) || '0000'
      let candidate = `${item.base}-${shortId}`
      let suffixLen = 4
      while (usedNamesLower.has(candidate.toLowerCase()) && suffixLen < 8) {
        suffixLen += 2
        const longerId = cleanedId.slice(0, suffixLen) || shortId
        candidate = `${item.base}-${longerId}`
      }
      let bump = 2
      while (usedNamesLower.has(candidate.toLowerCase())) {
        candidate = `${item.base}-${shortId}-${bump}`
        bump += 1
      }
      chosen = candidate
    }

    usedNamesLower.add(chosen.toLowerCase())
    assigned.set(item.conversationId, chosen)
  }

  return assigned
}

function pickParallelRunTitle(
  parentId: string,
  parentRow: ConversationSummaryRow | undefined
): string {
  if (parentRow) {
    const titleTrimmed = parentRow.title.trim()
    if (titleTrimmed.length > 0) {
      return truncateBrief(titleTrimmed, 120)
    }
    const previewBrief = extractTaskBrief(parentRow.preview)
    if (previewBrief.length > 0) {
      return truncateBrief(previewBrief, 100)
    }
  }
  return `Parallel Run ${parentId.slice(0, 8)}`
}

function isChildLiveActive(
  childRow: ConversationSummaryRow,
  mapped: { phase: MemberPhase; killed: boolean },
  correlation: SessionCorrelation,
  nowMs: number,
  activeStaleMs: number
): boolean {
  if (mapped.killed) {
    return false
  }
  if (mapped.phase !== 'working' && mapped.phase !== 'waiting') {
    return false
  }
  if (correlation.liveRunningSessionIds.has(childRow.conversationId)) {
    return true
  }
  return childRow.lastModifiedMs > 0 && nowMs - childRow.lastModifiedMs <= activeStaleMs
}

function isParentLiveRunning(
  parentRow: ConversationSummaryRow | undefined,
  parentId: string,
  correlation: SessionCorrelation,
  nowMs: number,
  activeStaleMs: number
): boolean {
  if (!parentRow || parentRow.killed === 1) {
    return false
  }
  const runningSignal =
    isRunningStatus(parentRow.status) ||
    correlation.liveRunningSessionIds.has(parentId)
  if (!runningSignal) {
    return false
  }
  return parentRow.lastModifiedMs > 0 && nowMs - parentRow.lastModifiedMs <= activeStaleMs
}

function computeChildInCurrentTurn(params: {
  child: ConversationSummaryRow
  isLiveActive: boolean
  parentLastUserInputMs: number
  anyChildLiveActive: boolean
  latestActiveChildMs: number
  nowMs: number
}): boolean | undefined {
  const {
    child,
    isLiveActive,
    parentLastUserInputMs,
    anyChildLiveActive,
    latestActiveChildMs,
    nowMs
  } = params

  if (isLiveActive) {
    return true
  }
  if (parentLastUserInputMs > 0) {
    if (child.lastModifiedMs > 0) {
      return child.lastModifiedMs >= parentLastUserInputMs - TURN_TIMESTAMP_TOLERANCE_MS
    }
    return false
  }
  if (anyChildLiveActive) {
    if (child.lastModifiedMs > 0) {
      const referenceMs = latestActiveChildMs > 0 ? latestActiveChildMs : nowMs
      return child.lastModifiedMs >= referenceMs - FALLBACK_WAVE_WINDOW_MS
    }
    return false
  }
  return undefined
}

export async function discoverParallelRuns(params: {
  roots: readonly BrainRootConfig[]
  bySwarmId: Map<string, DiscoveredSwarmRecord>
  workspace: FocusedWorkspaceInfo
  correlation: SessionCorrelation
  nowMs: number
  activeStaleMs: number
  platform: NodeJS.Platform
  sourcePriority: Readonly<Record<SwarmSourceKind, number>>
}): Promise<void> {
  const {
    roots,
    bySwarmId,
    workspace,
    correlation,
    nowMs,
    activeStaleMs,
    platform,
    sourcePriority
  } = params

  const seenDbPaths = new Set<string>()
  const dbRowsById = new Map<string, ConversationSummaryRow>()

  for (const root of roots) {
    const resolvedBrainPath = path.resolve(root.path)
    if (path.basename(resolvedBrainPath).toLowerCase() !== 'brain') {
      continue
    }
    const dbPath = path.join(path.dirname(resolvedBrainPath), 'conversation_summaries.db')
    const dbKey = platform === 'win32' || platform === 'darwin' ? dbPath.toLowerCase() : dbPath
    if (seenDbPaths.has(dbKey)) {
      continue
    }
    seenDbPaths.add(dbKey)

    const queryResult = await queryConversationSummariesDb(dbPath, nowMs)
    if (!queryResult) {
      continue
    }
    for (const [id, row] of queryResult.parentRowsById.entries()) {
      const prev = dbRowsById.get(id)
      if (!prev || row.lastModifiedMs >= prev.lastModifiedMs) {
        dbRowsById.set(id, row)
      }
    }
    for (const row of queryResult.topLevelRows) {
      const prev = dbRowsById.get(row.conversationId)
      if (!prev || row.lastModifiedMs >= prev.lastModifiedMs) {
        dbRowsById.set(row.conversationId, row)
      }
    }
    if (queryResult.childRows.length === 0) {
      continue
    }

    // Group child rows by parentId.
    const groupsByParent = new Map<string, ConversationSummaryRow[]>()
    for (const child of queryResult.childRows) {
      const parentId = child.spawnerConversationId || child.parentConversationId
      if (!parentId) {
        continue
      }
      const list = groupsByParent.get(parentId)
      if (list) {
        list.push(child)
      } else {
        groupsByParent.set(parentId, [child])
      }
    }

    for (const [parentId, childRows] of groupsByParent.entries()) {
      if (childRows.length === 0) {
        continue
      }

      const parentRow = queryResult.parentRowsById.get(parentId)
      const parentLastUserInputMs =
        parentRow && parentRow.lastUserInputMs > 0 ? parentRow.lastUserInputMs : 0
      const parentIsRunning = isParentLiveRunning(
        parentRow,
        parentId,
        correlation,
        nowMs,
        activeStaleMs
      )
      const parentWorkspacePath = parentRow
        ? extractPrimaryWorkspacePath(parentRow.workspaceUris)
        : null
      const existing = bySwarmId.get(parentId)

      if (existing && existing.detail.runKind !== 'parallel') {
        // Hybrid mode: enrich an existing /swarm with extra invoke_subagent children
        // whose conversation_id is not already present in existing.detail.members.
        const existingConvIds = new Set<string>([existing.detail.swarmId])
        const existingNames = new Set<string>()
        const existingNamesLower = new Set<string>()
        for (const m of existing.detail.members) {
          existingNames.add(m.name)
          existingNamesLower.add(m.name.toLowerCase())
          if (m.conversationId) {
            existingConvIds.add(m.conversationId)
          }
        }

        const extraChildRows = childRows.filter((c) => {
          if (existingConvIds.has(c.conversationId)) return false
          // Avoid resurrecting a previously killed/restarted swarm worker as a ghost duplicate
          // when members.json already has a live/current entry with that exact agentName.
          const agentLower = c.agentName.trim().toLowerCase()
          if (agentLower && existingNamesLower.has(agentLower)) {
            return false
          }
          return true
        })
        if (extraChildRows.length === 0) {
          continue
        }

        const assignedNames = assignUniqueChildNames(extraChildRows, existingNames)
        const headInfos = await Promise.all(
          extraChildRows.map((c) => readTranscriptHeadInfo(root.path, c.conversationId))
        )

        const extraChildStates = extraChildRows.map((child) => {
          const mapped = mapSubagentPhase(child)
          const liveActive = isChildLiveActive(child, mapped, correlation, nowMs, activeStaleMs)
          return { child, mapped, liveActive }
        })
        let hasLiveAddedSubagent = false
        let latestActiveAddedMs = 0
        for (const state of extraChildStates) {
          if (state.liveActive) {
            hasLiveAddedSubagent = true
            if (state.child.lastModifiedMs > latestActiveAddedMs) {
              latestActiveAddedMs = state.child.lastModifiedMs
            }
          }
        }

        const addedMembers: SwarmMember[] = []
        let maxAddedUpdatedAtMs = 0
        let addedHasOpenSession = false
        let addedMatchesWorkspace = false
        let maxAddedEventAtMs = 0

        for (let i = 0; i < extraChildStates.length; i += 1) {
          const { child, mapped, liveActive } = extraChildStates[i]
          const head = headInfos[i]
          const childWorkspacePath =
            extractPrimaryWorkspacePath(child.workspaceUris) ?? parentWorkspacePath
          const taskBrief =
            head.taskBrief || extractTaskBrief(child.preview, child.title)
          const role =
            child.agentName && child.agentName.toLowerCase() !== 'coordinator'
              ? child.agentName
              : 'subagent'
          const inCurrentTurn = computeChildInCurrentTurn({
            child,
            isLiveActive: liveActive,
            parentLastUserInputMs,
            anyChildLiveActive: hasLiveAddedSubagent,
            latestActiveChildMs: latestActiveAddedMs,
            nowMs
          })

          const member: SwarmMember = {
            name: assignedNames.get(child.conversationId) ?? `subagent-${i + 1}`,
            conversationId: child.conversationId,
            role,
            phase: mapped.phase,
            wakeMode: 'subagent',
            model: head.model,
            workspaceMode: 'inherit',
            workspacePath: childWorkspacePath,
            waitSince: 0,
            lastReadSeq: 0,
            killed: mapped.killed,
            memberOrigin: 'parallel',
            ...(taskBrief ? { taskBrief } : {}),
            ...(child.lastModifiedMs > 0 ? { updatedAtMs: child.lastModifiedMs } : {}),
            ...(inCurrentTurn !== undefined ? { inCurrentTurn } : {})
          }
          addedMembers.push(member)

          if (child.lastModifiedMs > maxAddedUpdatedAtMs) {
            maxAddedUpdatedAtMs = child.lastModifiedMs
          }
          if (correlation.focusedSessionIds.has(child.conversationId)) {
            addedMatchesWorkspace = true
            if (
              correlation.liveRunningSessionIds.has(child.conversationId) ||
              Boolean(correlation.openAgentSessionIds?.has(child.conversationId))
            ) {
              addedHasOpenSession = true
            }
          }
          if (
            !addedMatchesWorkspace &&
            workspace.canonicalPath &&
            doesPathMatchWorkspace(childWorkspacePath, workspace.canonicalPath, platform)
          ) {
            addedMatchesWorkspace = true
          }
          const evtMs = correlation.lastEventAtBySession.get(child.conversationId) ?? 0
          if (evtMs > maxAddedEventAtMs) {
            maxAddedEventAtMs = evtMs
          }
        }

        // Sort added subagents deterministically by stable name (matching pure Parallel mode)
        // so Room desks and member lists never shuffle between SQLite ticks.
        addedMembers.sort((a, b) => a.name.localeCompare(b.name))

        const mergedMembers: SwarmMember[] = [...existing.detail.members, ...addedMembers]
        const workers = mergedMembers.filter((m) => m.role !== 'coordinator')
        const totalWorkerCount = workers.length
        const activeWorkerCount = workers.filter(
          (m) => !m.killed && (m.phase === 'working' || m.phase === 'waiting' || m.phase === 'running')
        ).length
        const updatedAtMs = Math.max(existing.detail.updatedAtMs, maxAddedUpdatedAtMs)
        const hasCurrentTurnAddedChildren = addedMembers.some((m) => m.inCurrentTurn === true)
        const parentSynthesizing =
          !hasLiveAddedSubagent && hasCurrentTurnAddedChildren && parentIsRunning
        const isActive = existing.detail.isActive || hasLiveAddedSubagent || parentSynthesizing
        const hasExistingActiveWorker = existing.detail.members.some(
          (m) =>
            m.role !== 'coordinator' &&
            !m.killed &&
            (m.phase === 'working' || m.phase === 'waiting' || m.phase === 'running')
        )
        let orchestratorState: 'running' | 'waiting' | 'idle'
        if (hasLiveAddedSubagent || (existing.detail.isActive && hasExistingActiveWorker)) {
          orchestratorState = 'waiting'
        } else if (parentSynthesizing || (existing.detail.isActive && parentIsRunning)) {
          orchestratorState = 'running'
        } else {
          orchestratorState = 'idle'
        }
        const hasOpenSession =
          existing.hasOpenSession || hasLiveAddedSubagent || addedHasOpenSession
        const matchesWorkspace = existing.detail.matchesWorkspace || addedMatchesWorkspace
        const lastEventAtMs = Math.max(existing.lastEventAtMs, maxAddedEventAtMs)

        let updatedPlan: SwarmPlan | null = existing.detail.plan
        if (existing.detail.plan) {
          const nextTasks = { ...existing.detail.plan.tasks }
          for (const m of addedMembers) {
            if (m.taskBrief && !nextTasks[m.name]) {
              nextTasks[m.name] = m.taskBrief
            }
          }
          updatedPlan = {
            ...existing.detail.plan,
            tasks: nextTasks
          }
        }

        const nextSummary: SwarmSummaryItem = {
          ...existing.summary,
          runKind: 'swarm',
          updatedAtMs,
          isActive,
          matchesWorkspace,
          activeWorkerCount,
          totalWorkerCount
        }
        const nextDetail: SwarmDetail = {
          ...existing.detail,
          runKind: 'swarm',
          updatedAtMs,
          isActive,
          matchesWorkspace,
          plan: updatedPlan,
          members: mergedMembers,
          ...(parentLastUserInputMs > 0 ? { lastUserInputAtMs: parentLastUserInputMs } : {}),
          orchestratorState
        }

        bySwarmId.set(parentId, {
          ...existing,
          lastEventAtMs,
          hasOpenSession,
          detail: nextDetail,
          summary: nextSummary
        })
        continue
      }

      // Pure parallel mode: build a DiscoveredSwarmRecord with runKind: 'parallel'.
      const title = pickParallelRunTitle(parentId, parentRow)
      const assignedNames = assignUniqueChildNames(childRows, new Set<string>(['orchestrator']))

      const [parentHead, ...childHeads] = await Promise.all([
        readTranscriptHeadInfo(root.path, parentId),
        ...childRows.map((c) => readTranscriptHeadInfo(root.path, c.conversationId))
      ])

      const childStates = childRows.map((child) => {
        const mapped = mapSubagentPhase(child)
        const liveActive = isChildLiveActive(child, mapped, correlation, nowMs, activeStaleMs)
        return { child, mapped, liveActive }
      })
      let anyChildLiveActive = false
      let latestActiveChildMs = 0
      for (const state of childStates) {
        if (state.liveActive) {
          anyChildLiveActive = true
          if (state.child.lastModifiedMs > latestActiveChildMs) {
            latestActiveChildMs = state.child.lastModifiedMs
          }
        }
      }

      const childMembers: SwarmMember[] = []
      let maxUpdatedAtMs = parentRow?.lastModifiedMs ?? 0
      let minCreatedAtMs = parentRow && parentRow.lastModifiedMs > 0 ? parentRow.lastModifiedMs : 0
      let firstChildWorkspacePath: string | null = null

      for (let i = 0; i < childStates.length; i += 1) {
        const { child, mapped, liveActive } = childStates[i]
        const head = childHeads[i]
        const childWorkspacePath =
          extractPrimaryWorkspacePath(child.workspaceUris) ?? parentWorkspacePath
        if (!firstChildWorkspacePath && childWorkspacePath) {
          firstChildWorkspacePath = childWorkspacePath
        }
        const taskBrief =
          head.taskBrief || extractTaskBrief(child.preview, child.title)
        const role =
          child.agentName && child.agentName.toLowerCase() !== 'coordinator'
            ? child.agentName
            : 'subagent'
        const inCurrentTurn = computeChildInCurrentTurn({
          child,
          isLiveActive: liveActive,
          parentLastUserInputMs,
          anyChildLiveActive,
          latestActiveChildMs,
          nowMs
        })

        childMembers.push({
          name: assignedNames.get(child.conversationId) ?? `subagent-${i + 1}`,
          conversationId: child.conversationId,
          role,
          phase: mapped.phase,
          wakeMode: 'subagent',
          model: head.model,
          workspaceMode: 'inherit',
          workspacePath: childWorkspacePath,
          waitSince: 0,
          lastReadSeq: 0,
          killed: mapped.killed,
          memberOrigin: 'parallel',
          ...(taskBrief ? { taskBrief } : {}),
          ...(child.lastModifiedMs > 0 ? { updatedAtMs: child.lastModifiedMs } : {}),
          ...(inCurrentTurn !== undefined ? { inCurrentTurn } : {})
        })

        if (child.lastModifiedMs > maxUpdatedAtMs) {
          maxUpdatedAtMs = child.lastModifiedMs
        }
        if (
          child.lastModifiedMs > 0 &&
          (minCreatedAtMs === 0 || child.lastModifiedMs < minCreatedAtMs)
        ) {
          minCreatedAtMs = child.lastModifiedMs
        }
      }

      // Sort workers alphabetically by stable name to keep UI order deterministic.
      childMembers.sort((a, b) => a.name.localeCompare(b.name))

      const parentMapped = parentRow
        ? mapSubagentPhase(parentRow)
        : { phase: (anyChildLiveActive ? 'working' : 'stopped') as MemberPhase, killed: false }

      const orchestratorMember: SwarmMember = {
        name: 'orchestrator',
        conversationId: parentId,
        role: 'coordinator',
        phase: parentMapped.phase,
        wakeMode: 'orchestrator',
        model: parentHead.model,
        workspaceMode: 'inherit',
        workspacePath: parentWorkspacePath ?? firstChildWorkspacePath,
        waitSince: 0,
        lastReadSeq: 0,
        killed: parentMapped.killed,
        memberOrigin: 'parallel',
        ...(parentRow && parentRow.lastModifiedMs > 0
          ? { updatedAtMs: parentRow.lastModifiedMs }
          : {})
      }

      const members: SwarmMember[] = [orchestratorMember, ...childMembers]
      const totalWorkerCount = childMembers.length
      const runningCount = childMembers.filter(
        (m) => !m.killed && (m.phase === 'working' || m.phase === 'waiting')
      ).length
      const doneCount = childMembers.filter(
        (m) => m.killed || m.phase === 'killed' || m.phase === 'stopped'
      ).length
      const activeWorkerCount = runningCount

      const candidateIds = [parentId, ...childMembers.map((m) => m.conversationId)]
      let matchedBySession = false
      let hasOpenSession = false
      let lastEventAtMs = 0
      for (const id of candidateIds) {
        if (correlation.focusedSessionIds.has(id)) {
          matchedBySession = true
          if (
            correlation.liveRunningSessionIds.has(id) ||
            Boolean(correlation.openAgentSessionIds?.has(id))
          ) {
            hasOpenSession = true
          }
        }
        const evtMs = correlation.lastEventAtBySession.get(id) ?? 0
        if (evtMs > lastEventAtMs) {
          lastEventAtMs = evtMs
        }
      }

      let matchedByPath = false
      if (!matchedBySession && workspace.canonicalPath) {
        for (const member of members) {
          if (doesPathMatchWorkspace(member.workspacePath, workspace.canonicalPath, platform)) {
            matchedByPath = true
            break
          }
        }
      }

      const matchesWorkspace = matchedBySession || matchedByPath
      const hasCurrentTurnChildren = childMembers.some((m) => m.inCurrentTurn === true)
      const parentSynthesizing =
        !anyChildLiveActive && hasCurrentTurnChildren && parentIsRunning
      let orchestratorState: 'running' | 'waiting' | 'idle'
      if (anyChildLiveActive) {
        orchestratorState = 'waiting'
      } else if (parentSynthesizing) {
        orchestratorState = 'running'
      } else {
        orchestratorState = 'idle'
      }
      const isActive = anyChildLiveActive || parentSynthesizing
      const createdAt = minCreatedAtMs > 0 ? new Date(minCreatedAtMs).toISOString() : null

      const plan: SwarmPlan = {
        goalTitle: title,
        goalLine: `${runningCount} running · ${doneCount}/${totalWorkerCount} done`,
        tasks: Object.fromEntries(childMembers.map((m) => [m.name, m.taskBrief || ''])),
        threads: []
      }

      const summary: SwarmSummaryItem = {
        swarmId: parentId,
        title,
        runKind: 'parallel',
        source: root.source,
        brainRoot: root.path,
        createdAt,
        updatedAtMs: maxUpdatedAtMs,
        isActive,
        matchesWorkspace,
        activeWorkerCount,
        totalWorkerCount,
        messageCount: 0
      }

      const detail: SwarmDetail = {
        swarmId: parentId,
        title,
        runKind: 'parallel',
        source: root.source,
        brainRoot: root.path,
        createdAt,
        updatedAtMs: maxUpdatedAtMs,
        isActive,
        matchesWorkspace,
        plan,
        members,
        messages: [],
        totalMessageCount: 0,
        messagesTruncated: false,
        narrator: null,
        screenshots: [],
        ...(parentLastUserInputMs > 0 ? { lastUserInputAtMs: parentLastUserInputMs } : {}),
        orchestratorState
      }

      const record: DiscoveredSwarmRecord = {
        swarmDir: path.join(root.path, parentId),
        swarmMetaDir: path.join(root.path, parentId, '.system_generated', 'swarm'),
        viewDir: path.join(root.path, parentId, '.system_generated', 'swarm_view'),
        lastEventAtMs,
        hasOpenSession,
        detail,
        summary
      }

      if (!existing) {
        bySwarmId.set(parentId, record)
      } else {
        const preferNew =
          record.detail.updatedAtMs > existing.detail.updatedAtMs ||
          (record.detail.updatedAtMs === existing.detail.updatedAtMs &&
            sourcePriority[record.detail.source] < sourcePriority[existing.detail.source])
        if (preferNew) {
          bySwarmId.set(parentId, record)
        }
      }
    }
  }

  // Populate orchestratorState for pure /swarm runs (without extraChildRows) using SQLite
  // parentRow when available or coordinator phase from members.json, for status bar parity.
  for (const [swarmId, record] of bySwarmId.entries()) {
    if (record.detail.runKind !== 'swarm' || record.detail.orchestratorState !== undefined) {
      continue
    }
    const activeWorkerCount = record.detail.members.filter(
      (m) =>
        m.role !== 'coordinator' &&
        !m.killed &&
        (m.phase === 'working' || m.phase === 'waiting' || m.phase === 'running')
    ).length
    const coord = record.detail.members.find((m) => m.role === 'coordinator')
    const coordRunningFromMembers = Boolean(
      coord && !coord.killed && (coord.phase === 'working' || coord.phase === 'running')
    )
    const parentRow = dbRowsById.get(swarmId)
    const parentRunningFromDb = parentRow
      ? isParentLiveRunning(parentRow, swarmId, correlation, nowMs, activeStaleMs)
      : false

    let orchestratorState: 'running' | 'waiting' | 'idle'
    if (record.detail.isActive && activeWorkerCount > 0) {
      orchestratorState = 'waiting'
    } else if (
      record.detail.isActive &&
      (parentRow ? parentRunningFromDb || coordRunningFromMembers : true)
    ) {
      orchestratorState = 'running'
    } else {
      orchestratorState = 'idle'
    }

    bySwarmId.set(swarmId, {
      ...record,
      detail: {
        ...record.detail,
        orchestratorState
      }
    })
  }

  // Enrich active runs (Pure Swarm, Hybrid Swarm, and Pure Parallel) with live activeSkills
  // and currentActivity for coordinator/orchestrator and active members, plus deliverySummary
  // for completed parallel subagents in the current turn. Also enrich deliverySummary for up
  // to the 8 most recent completed parallel subagents across the 3 most recent inactive runs
  // (all backed by the (mtimeMs, size) LRU cache in transcript.ts).
  const isDoneParallelSubagent = (m: SwarmMember): boolean =>
    (m.killed || m.phase === 'stopped' || m.phase === 'killed') &&
    m.role !== 'coordinator' &&
    m.memberOrigin === 'parallel' &&
    m.conversationId.length > 0

  const activeEntries = Array.from(bySwarmId.entries()).filter(
    ([, record]) => record.detail.isActive
  )
  const inactiveDeliveryEntries = Array.from(bySwarmId.entries())
    .filter(
      ([, record]) =>
        !record.detail.isActive && record.detail.members.some(isDoneParallelSubagent)
    )
    .sort(([idA, recA], [idB, recB]) => {
      if (recA.detail.matchesWorkspace !== recB.detail.matchesWorkspace) {
        return recA.detail.matchesWorkspace ? -1 : 1
      }
      if (recA.detail.updatedAtMs !== recB.detail.updatedAtMs) {
        return recB.detail.updatedAtMs - recA.detail.updatedAtMs
      }
      return idA.localeCompare(idB)
    })
    .slice(0, MAX_RECENT_INACTIVE_DELIVERY_RUNS)

  const enrichMemberFromTail = (
    member: SwarmMember,
    tailInfo: TurnActivityInfo,
    mode: 'active' | 'done'
  ): SwarmMember | null => {
    const fillModel = !member.model && tailInfo.model.length > 0
    const hasSkills = mode === 'active' && tailInfo.activeSkills.length > 0
    const hasActivity = mode === 'active' && tailInfo.currentActivity !== null
    const hasDelivery = mode === 'done' && tailInfo.deliverySummary !== null
    const hasTouchedFiles = tailInfo.touchedFiles.length > 0
    const hasStepCount = tailInfo.stepCount > 0
    const hasTotalTokens = tailInfo.totalTokens > 0
    const hasRecentError = tailInfo.hasRecentError
    const fillUpdatedAtMs = !member.updatedAtMs && tailInfo.lastActivityAtMs > 0

    if (
      !fillModel &&
      !hasSkills &&
      !hasActivity &&
      !hasDelivery &&
      !hasTouchedFiles &&
      !hasStepCount &&
      !hasTotalTokens &&
      !hasRecentError &&
      !fillUpdatedAtMs
    ) {
      return null
    }

    return {
      ...member,
      ...(fillModel ? { model: tailInfo.model } : {}),
      ...(hasSkills ? { activeSkills: tailInfo.activeSkills } : {}),
      ...(hasActivity ? { currentActivity: tailInfo.currentActivity ?? undefined } : {}),
      ...(hasDelivery ? { deliverySummary: tailInfo.deliverySummary ?? undefined } : {}),
      ...(hasTouchedFiles ? { touchedFiles: tailInfo.touchedFiles } : {}),
      ...(hasStepCount ? { stepCount: tailInfo.stepCount } : {}),
      ...(hasTotalTokens ? { totalTokens: tailInfo.totalTokens } : {}),
      ...(hasRecentError
        ? {
            hasRecentError: true,
            ...(tailInfo.lastErrorSummary !== null
              ? { lastErrorSummary: tailInfo.lastErrorSummary }
              : {})
          }
        : {}),
      ...(fillUpdatedAtMs ? { updatedAtMs: tailInfo.lastActivityAtMs } : {})
    }
  }

  await Promise.all([
    ...activeEntries.map(async ([swarmId, record]) => {
      const activeTargetIndices: number[] = []
      const doneDeliveryCandidates: number[] = []
      for (let i = 0; i < record.detail.members.length; i += 1) {
        const m = record.detail.members[i]
        if (
          !m.killed &&
          m.conversationId.length > 0 &&
          (m.role === 'coordinator' ||
            m.phase === 'working' ||
            m.phase === 'waiting' ||
            m.phase === 'running')
        ) {
          activeTargetIndices.push(i)
        } else if (isDoneParallelSubagent(m) && m.inCurrentTurn === true) {
          doneDeliveryCandidates.push(i)
        }
      }

      doneDeliveryCandidates.sort((a, b) => {
        const mA = record.detail.members[a]
        const mB = record.detail.members[b]
        const diff = (mB.updatedAtMs ?? 0) - (mA.updatedAtMs ?? 0)
        return diff !== 0 ? diff : mA.name.localeCompare(mB.name)
      })
      const doneDeliveryIndices = doneDeliveryCandidates.slice(
        0,
        MAX_DELIVERY_ENRICH_ACTIVE_PER_RUN
      )

      if (activeTargetIndices.length === 0 && doneDeliveryIndices.length === 0) {
        return
      }

      const [activeTailInfos, doneTailInfos] = await Promise.all([
        Promise.all(
          activeTargetIndices.map((idx) =>
            extractTurnActivityFromTail(
              record.detail.brainRoot,
              record.detail.members[idx].conversationId
            )
          )
        ),
        Promise.all(
          doneDeliveryIndices.map((idx) =>
            extractTurnActivityFromTail(
              record.detail.brainRoot,
              record.detail.members[idx].conversationId
            )
          )
        )
      ])

      let changed = false
      const nextMembers = [...record.detail.members]

      for (let i = 0; i < activeTargetIndices.length; i += 1) {
        const memberIdx = activeTargetIndices[i]
        const enriched = enrichMemberFromTail(nextMembers[memberIdx], activeTailInfos[i], 'active')
        if (enriched) {
          changed = true
          nextMembers[memberIdx] = enriched
        }
      }

      for (let i = 0; i < doneDeliveryIndices.length; i += 1) {
        const memberIdx = doneDeliveryIndices[i]
        const enriched = enrichMemberFromTail(nextMembers[memberIdx], doneTailInfos[i], 'done')
        if (enriched) {
          changed = true
          nextMembers[memberIdx] = enriched
        }
      }

      if (changed) {
        bySwarmId.set(swarmId, {
          ...record,
          detail: {
            ...record.detail,
            members: nextMembers
          }
        })
      }
    }),
    ...inactiveDeliveryEntries.map(async ([swarmId, record]) => {
      const doneCandidates: number[] = []
      for (let i = 0; i < record.detail.members.length; i += 1) {
        if (isDoneParallelSubagent(record.detail.members[i])) {
          doneCandidates.push(i)
        }
      }
      if (doneCandidates.length === 0) {
        return
      }

      doneCandidates.sort((a, b) => {
        const mA = record.detail.members[a]
        const mB = record.detail.members[b]
        const curA = mA.inCurrentTurn === true ? 1 : 0
        const curB = mB.inCurrentTurn === true ? 1 : 0
        if (curA !== curB) {
          return curB - curA
        }
        const diff = (mB.updatedAtMs ?? 0) - (mA.updatedAtMs ?? 0)
        return diff !== 0 ? diff : mA.name.localeCompare(mB.name)
      })
      const targetIndices = doneCandidates.slice(0, MAX_DELIVERY_ENRICH_PER_RUN)

      const tailInfos = await Promise.all(
        targetIndices.map((idx) =>
          extractTurnActivityFromTail(
            record.detail.brainRoot,
            record.detail.members[idx].conversationId
          )
        )
      )

      let changed = false
      const nextMembers = [...record.detail.members]
      for (let i = 0; i < targetIndices.length; i += 1) {
        const memberIdx = targetIndices[i]
        const enriched = enrichMemberFromTail(nextMembers[memberIdx], tailInfos[i], 'done')
        if (enriched) {
          changed = true
          nextMembers[memberIdx] = enriched
        }
      }

      if (changed) {
        bySwarmId.set(swarmId, {
          ...record,
          detail: {
            ...record.detail,
            members: nextMembers
          }
        })
      }
    })
  ])
}

function pickSoloTitle(row: ConversationSummaryRow): string {
  const titleTrimmed = row.title.trim()
  if (titleTrimmed.length > 0) {
    return truncateBrief(titleTrimmed, 120)
  }
  const previewBrief = extractTaskBrief(row.preview)
  if (previewBrief.length > 0) {
    return truncateBrief(previewBrief, 100)
  }
  return row.conversationId.slice(0, 8)
}

export async function discoverFocusedSoloActivity(params: {
  roots: readonly BrainRootConfig[]
  workspace: FocusedWorkspaceInfo
  correlation: SessionCorrelation
  nowMs: number
  activeStaleMs?: number
  platform?: NodeJS.Platform
}): Promise<SoloActivityInfo | null> {
  const {
    roots,
    workspace,
    correlation,
    nowMs,
    activeStaleMs = DEFAULT_SOLO_ACTIVE_STALE_MS,
    platform = process.platform
  } = params

  interface SoloCandidate {
    brainRoot: string
    row: ConversationSummaryRow
    isWorking: boolean
    lastEventAtMs: number
  }

  const seenDbPaths = new Set<string>()
  const candidatesById = new Map<string, SoloCandidate>()

  for (const root of roots) {
    const resolvedBrainPath = path.resolve(root.path)
    if (path.basename(resolvedBrainPath).toLowerCase() !== 'brain') {
      continue
    }
    const dbPath = path.join(path.dirname(resolvedBrainPath), 'conversation_summaries.db')
    const dbKey = platform === 'win32' || platform === 'darwin' ? dbPath.toLowerCase() : dbPath
    if (seenDbPaths.has(dbKey)) {
      continue
    }
    seenDbPaths.add(dbKey)

    const queryResult = await queryConversationSummariesDb(dbPath, nowMs)
    if (!queryResult || queryResult.topLevelRows.length === 0) {
      continue
    }

    for (const row of queryResult.topLevelRows) {
      if (row.killed === 1) {
        continue
      }

      const matchedBySession = correlation.focusedSessionIds.has(row.conversationId)
      const rowWorkspacePath = extractPrimaryWorkspacePath(row.workspaceUris)
      const matchedByPath = Boolean(
        !matchedBySession &&
          workspace.canonicalPath &&
          doesPathMatchWorkspace(rowWorkspacePath, workspace.canonicalPath, platform)
      )
      if (!matchedBySession && !matchedByPath) {
        continue
      }

      const isWorking = isParentLiveRunning(
        row,
        row.conversationId,
        correlation,
        nowMs,
        activeStaleMs
      )
      const hasOpenSession =
        correlation.liveRunningSessionIds.has(row.conversationId) ||
        Boolean(correlation.openAgentSessionIds?.has(row.conversationId))
      const within24h =
        row.lastModifiedMs > 0 && nowMs - row.lastModifiedMs <= SOLO_RECENCY_WINDOW_MS

      if (!isWorking && !hasOpenSession && !within24h) {
        continue
      }

      const lastEventAtMs = correlation.lastEventAtBySession.get(row.conversationId) ?? 0
      const candidate: SoloCandidate = {
        brainRoot: root.path,
        row,
        isWorking,
        lastEventAtMs
      }

      const existing = candidatesById.get(row.conversationId)
      if (!existing || row.lastModifiedMs > existing.row.lastModifiedMs) {
        candidatesById.set(row.conversationId, candidate)
      }
    }
  }

  if (candidatesById.size === 0) {
    return null
  }

  const candidates = Array.from(candidatesById.values())
  candidates.sort((a, b) => {
    if (a.isWorking !== b.isWorking) {
      return a.isWorking ? -1 : 1
    }
    if (a.lastEventAtMs !== b.lastEventAtMs) {
      return b.lastEventAtMs - a.lastEventAtMs
    }
    if (a.row.lastModifiedMs !== b.row.lastModifiedMs) {
      return b.row.lastModifiedMs - a.row.lastModifiedMs
    }
    return a.row.conversationId.localeCompare(b.row.conversationId)
  })

  const best = candidates[0]
  const tailInfo = await extractTurnActivityFromTail(best.brainRoot, best.row.conversationId)

  return {
    conversationId: best.row.conversationId,
    title: pickSoloTitle(best.row),
    model: tailInfo.model,
    isWorking: best.isWorking,
    activeSkills: tailInfo.activeSkills,
    currentActivity: best.isWorking ? tailInfo.currentActivity : null,
    updatedAtMs: Math.max(best.row.lastModifiedMs, best.lastEventAtMs)
  }
}
