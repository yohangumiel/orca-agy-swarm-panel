import { open, stat } from 'node:fs/promises'
import path from 'node:path'
import type { MemberTranscriptResponse, TranscriptStep } from './protocol'
import { isRecord, readNonEmptyString, readNumber, readString, safeJsonParse } from './parser'

export const TRANSCRIPT_TAIL_MAX_BYTES = 65536
export const TRANSCRIPT_TAIL_HARD_CAP_BYTES = 512 * 1024
export const DEFAULT_TRANSCRIPT_STEP_LIMIT = 20
export const MAX_TRANSCRIPT_STEP_LIMIT = 100
export const TURN_ACTIVITY_CACHE_MAX_SIZE = 128
export const MAX_ACTIVE_SKILLS = 3
export const MAX_TOUCHED_FILES = 5
const MAX_SKILL_NAME_CHARS = 40
const MAX_TOUCHED_FILE_NAME_CHARS = 48
const MAX_CURRENT_ACTIVITY_CHARS = 100
const MAX_ERROR_SUMMARY_CHARS = 80
export const MAX_DELIVERY_SUMMARY_CHARS = 220
const MAX_SUMMARY_CHARS = 320
const MAX_THINKING_PREVIEW_CHARS = 240
const VALID_CONVERSATION_ID_RE = /^[a-zA-Z0-9._-]+$/
const SKILL_PATH_RE = /skills[\\/]+([A-Za-z0-9_.-]+)[\\/]+SKILL\.md/i
const SKILLS_GET_CMD_RE = /\bskills\s+get\s+([A-Za-z0-9_.-]{2,40})\b/gi
const API_KEY_TOKEN_RE =
  /(?:^|[=:/?&'"`(\[{])(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|gh[pousr]_[0-9A-Za-z]{8,}|github_pat_[0-9A-Za-z_]{16,})/
const ENV_FILE_TOKEN_RE =
  /(?:^|[\\/=:'"`(\[{])[^\\/=:'"`(\[{\s]*\.env(?:\.[A-Za-z0-9_-]+)*(?:[:#?/\\]|$)/i
const MAX_DELIVERY_CLEAN_INPUT_CHARS = 4000
const MAX_DELIVERY_LINE_CHARS = 600
const GENERIC_HEADER_ONLY_RE =
  /^(?:relat[óo]rio(?:\s+(?:final|curto))?|resumo|summary|overview|resultado(?:s)?|result(?:s)?|conclus[ãa]o|conclusion|entrega|deliverables?|arquivos?\s+(?:alterados?|modificados?|criados?)(?:\s+e\s+o\s+que\s+mudou(?:\s+em\s+cada\s+um)?)?|files?\s+(?:changed|modified|updated)|o\s+que\s+(?:mudou|foi\s+(?:feito|alterado|verificado))|changes?|what\s+changed|verifica[çc][ãa]o|verification|pend[êe]ncias?)\s*[:—–-]*$/i
const GENERIC_HEADER_PREFIX_RE =
  /^(?:relat[óo]rio(?:\s+(?:final|curto))?|resumo|summary|overview|resultado(?:s)?|result(?:s)?|conclus[ãa]o|conclusion|entrega|arquivos?\s+(?:alterados?|modificados?|criados?)|files?\s+(?:changed|modified|updated))\s*[:—–-]\s*/i

export interface TurnActivityInfo {
  model: string
  activeSkills: string[]
  currentActivity: string | null
  deliverySummary: string | null
  touchedFiles: string[]
  stepCount: number
  totalTokens: number
  hasRecentError: boolean
  lastErrorSummary: string | null
  lastActivityAtMs: number
}

interface TurnActivityCacheEntry {
  mtimeMs: number
  size: number
  info: TurnActivityInfo
}

const turnActivityCache = new Map<string, TurnActivityCacheEntry>()

export function clearTurnActivityCacheForTest(): void {
  turnActivityCache.clear()
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_TRANSCRIPT_STEP_LIMIT
  }
  return Math.max(1, Math.min(MAX_TRANSCRIPT_STEP_LIMIT, Math.floor(limit)))
}

function truncateText(text: string, maxChars: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= maxChars) {
    return collapsed
  }
  return `${collapsed.slice(0, Math.max(1, maxChars - 1))}…`
}

function stripTimestampHeaders(content: string): string {
  const lines = content.split(/\r?\n/)
  const kept: string[] = []
  for (const line of lines) {
    if (/^(?:Created At|Completed At):/.test(line.trim())) {
      continue
    }
    kept.push(line)
  }
  return kept.join('\n').trim()
}

function extractToolCallNames(record: Record<string, unknown>): string[] {
  const rawCalls = record.tool_calls ?? record.toolCalls
  if (!Array.isArray(rawCalls)) {
    return []
  }
  const names: string[] = []
  for (const call of rawCalls) {
    if (!isRecord(call)) continue
    const name = readString(call, 'name', 'tool')
    if (name && name.trim().length > 0) {
      names.push(name.trim())
    }
  }
  return names
}

function buildStepSummary(record: Record<string, unknown>, type: string, status: string): string {
  const toolNames = extractToolCallNames(record)
  const rawContent =
    readString(record, 'response', 'content', 'text', 'message') ??
    readString(record, 'output', 'error')
  const cleanedContent = rawContent ? stripTimestampHeaders(rawContent) : ''

  if (toolNames.length > 0) {
    const toolPart = `Tools: ${toolNames.join(', ')}`
    if (cleanedContent.length > 0) {
      return truncateText(`${toolPart} — ${cleanedContent}`, MAX_SUMMARY_CHARS)
    }
    return truncateText(toolPart, MAX_SUMMARY_CHARS)
  }

  if (cleanedContent.length > 0) {
    return truncateText(cleanedContent, MAX_SUMMARY_CHARS)
  }

  const thinking = readString(record, 'thinking')
  if (thinking && thinking.trim().length > 0) {
    return truncateText(thinking, MAX_SUMMARY_CHARS)
  }

  return `${type} (${status})`
}

export function parseTranscriptLine(line: string): TranscriptStep | null {
  const trimmed = line.trim()
  if (trimmed.length === 0) {
    return null
  }
  const parsed = safeJsonParse(trimmed)
  if (!isRecord(parsed)) {
    return null
  }

  const stepIndex = readNumber(parsed, 'step_index', 'stepIndex', 'index')
  if (stepIndex === null) {
    return null
  }

  const source = readString(parsed, 'source') ?? 'UNKNOWN'
  const type = readString(parsed, 'type') ?? 'GENERIC'
  const status = readString(parsed, 'status') ?? 'UNKNOWN'
  const createdAt = readString(parsed, 'created_at', 'createdAt', 'timestamp') ?? ''
  const model = readString(parsed, 'model')
  const thinking = readString(parsed, 'thinking')
  const thinkingPreview =
    thinking && thinking.trim().length > 0
      ? truncateText(thinking, MAX_THINKING_PREVIEW_CHARS)
      : null
  const inputTokens = readNumber(parsed, 'input_tokens', 'inputTokens')
  const outputTokens = readNumber(parsed, 'output_tokens', 'outputTokens')
  const summary = buildStepSummary(parsed, type, status)

  return {
    stepIndex,
    source,
    type,
    status,
    createdAt,
    model,
    summary,
    thinkingPreview,
    inputTokens,
    outputTokens
  }
}

export function resolveMemberTranscriptPath(
  brainRoot: string,
  conversationId: string
): string | null {
  const trimmedId = conversationId.trim()
  if (
    trimmedId.length === 0 ||
    trimmedId === '.' ||
    trimmedId === '..' ||
    trimmedId.includes('..') ||
    !VALID_CONVERSATION_ID_RE.test(trimmedId)
  ) {
    return null
  }
  const resolvedRoot = path.resolve(brainRoot)
  const targetPath = path.resolve(
    resolvedRoot,
    trimmedId,
    '.system_generated',
    'logs',
    'transcript.jsonl'
  )
  const rootPrefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`
  if (!targetPath.startsWith(rootPrefix)) {
    return null
  }
  return targetPath
}

export interface TailReadResult {
  steps: TranscriptStep[]
  truncatedFromTail: boolean
  bytesRead: number
  fileSize: number
}

async function readTailBytes(
  fileHandle: Awaited<ReturnType<typeof open>>,
  fileSize: number,
  windowBytes: number
): Promise<{ chunk: string; startOffset: number; bytesRead: number }> {
  const startOffset = Math.max(0, fileSize - windowBytes)
  const lengthToRead = fileSize - startOffset
  const buffer = Buffer.allocUnsafe(lengthToRead)
  let totalBytesRead = 0

  while (totalBytesRead < lengthToRead) {
    const { bytesRead } = await fileHandle.read(
      buffer,
      totalBytesRead,
      lengthToRead - totalBytesRead,
      startOffset + totalBytesRead
    )
    if (bytesRead <= 0) {
      break
    }
    totalBytesRead += bytesRead
  }

  let chunk = buffer.subarray(0, totalBytesRead).toString('utf8')
  if (startOffset > 0) {
    // Drop the leading partial line cut at the tail window boundary.
    const firstNewline = chunk.indexOf('\n')
    chunk = firstNewline >= 0 ? chunk.slice(firstNewline + 1) : ''
  }

  return { chunk, startOffset, bytesRead: totalBytesRead }
}

/**
 * Reads the tail of a transcript.jsonl file starting at `<= maxTailBytes` (default 64 KiB) using
 * `fs.open` + positioned `fs.read` from `Math.max(0, size - windowBytes)`.
 * If the initial tail window lands inside a single oversized line (`steps.length === 0 && startOffset > 0`),
 * progressively doubles the window up to `TRANSCRIPT_TAIL_HARD_CAP_BYTES` (512 KiB).
 */
export async function readTranscriptTail(
  transcriptPath: string,
  options?: { limit?: number; maxTailBytes?: number }
): Promise<TailReadResult> {
  const limit = clampLimit(options?.limit)
  const initialTailBytes = Math.max(
    1024,
    Math.min(TRANSCRIPT_TAIL_MAX_BYTES, options?.maxTailBytes ?? TRANSCRIPT_TAIL_MAX_BYTES)
  )

  const fileHandle = await open(transcriptPath, 'r')
  try {
    const fileStat = await fileHandle.stat()
    const fileSize = fileStat.size
    if (fileSize <= 0) {
      return { steps: [], truncatedFromTail: false, bytesRead: 0, fileSize: 0 }
    }

    let windowBytes = initialTailBytes
    let result: TailReadResult = {
      steps: [],
      truncatedFromTail: false,
      bytesRead: 0,
      fileSize
    }

    while (true) {
      const { chunk, startOffset, bytesRead: totalBytesRead } = await readTailBytes(
        fileHandle,
        fileSize,
        windowBytes
      )
      const truncatedFromTail = startOffset > 0

      const parsedSteps: TranscriptStep[] = []
      for (const line of chunk.split(/\r?\n/)) {
        const step = parseTranscriptLine(line)
        if (step !== null) {
          parsedSteps.push(step)
        }
      }

      const steps =
        parsedSteps.length > limit ? parsedSteps.slice(parsedSteps.length - limit) : parsedSteps

      result = {
        steps,
        truncatedFromTail,
        bytesRead: totalBytesRead,
        fileSize
      }

      if (
        steps.length > 0 ||
        startOffset === 0 ||
        windowBytes >= TRANSCRIPT_TAIL_HARD_CAP_BYTES
      ) {
        break
      }

      windowBytes = Math.min(TRANSCRIPT_TAIL_HARD_CAP_BYTES, windowBytes * 2)
    }

    return result
  } finally {
    await fileHandle.close()
  }
}

export async function getMemberTranscript(params: {
  swarmId: string
  memberName: string
  brainRoot: string | null
  conversationId: string | null
  limit?: number
  maxTailBytes?: number
}): Promise<MemberTranscriptResponse> {
  const { swarmId, memberName, brainRoot, conversationId, limit, maxTailBytes } = params

  if (!brainRoot || !conversationId) {
    return {
      swarmId,
      memberName,
      conversationId: conversationId ?? null,
      transcriptPath: null,
      steps: [],
      truncatedFromTail: false,
      error: 'Member conversation transcript is unavailable.'
    }
  }

  const transcriptPath = resolveMemberTranscriptPath(brainRoot, conversationId)
  if (!transcriptPath) {
    return {
      swarmId,
      memberName,
      conversationId,
      transcriptPath: null,
      steps: [],
      truncatedFromTail: false,
      error: 'Invalid member conversation id.'
    }
  }

  try {
    const result = await readTranscriptTail(transcriptPath, { limit, maxTailBytes })
    return {
      swarmId,
      memberName,
      conversationId,
      transcriptPath,
      steps: result.steps,
      truncatedFromTail: result.truncatedFromTail,
      error: null
    }
  } catch (err: unknown) {
    const errCode =
      isRecord(err) && typeof err.code === 'string' ? err.code : null
    const message =
      errCode === 'ENOENT'
        ? 'Transcript file has not been created yet.'
        : err instanceof Error
          ? err.message
          : 'Failed to read member transcript.'
    return {
      swarmId,
      memberName,
      conversationId,
      transcriptPath,
      steps: [],
      truncatedFromTail: false,
      error: message
    }
  }
}

export function unwrapToolArgString(val: unknown): string {
  if (typeof val !== 'string') {
    return ''
  }
  const trimmed = val.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed)
      if (typeof parsed === 'string') {
        return parsed.trim()
      }
    } catch {
      // Fall back to trimmed raw string if not valid JSON string literal.
    }
  }
  return trimmed
}

export function parseToolArgArray(val: unknown): unknown[] {
  if (Array.isArray(val)) {
    return val
  }
  if (typeof val !== 'string') {
    return []
  }
  const trimmed = val.trim()
  if (trimmed.length === 0) {
    return []
  }
  try {
    const parsed = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      return parsed
    }
    if (typeof parsed === 'string') {
      const inner = JSON.parse(parsed)
      if (Array.isArray(inner)) {
        return inner
      }
    }
  } catch {
    return []
  }
  return []
}

function sanitizeSkillName(raw: string): string | null {
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, MAX_SKILL_NAME_CHARS)
  if (cleaned.length === 0 || cleaned === '.' || cleaned === '..') {
    return null
  }
  return cleaned
}

function extractSkillFromPath(rawPath: string): string | null {
  if (rawPath.length === 0) {
    return null
  }
  const match = SKILL_PATH_RE.exec(rawPath)
  if (!match || !match[1]) {
    return null
  }
  return sanitizeSkillName(match[1])
}

function isSensitivePathOrText(raw: string): boolean {
  const lower = raw.toLowerCase()
  return lower.includes('.env') || lower.includes('segredo')
}

const LEAD_PUNCT_CHARS = new Set(["'", '"', '`', '(', '[', '{'])
const TRAIL_PUNCT_CHARS = new Set(['.', ',', ';', ':', '!', '?', "'", '"', '`', ')', ']', '}'])

function redactSensitiveTokens(text: string): string {
  return text.replace(/\S+/g, (token) => {
    let start = 0
    let end = token.length
    while (start < end && LEAD_PUNCT_CHARS.has(token[start])) {
      start += 1
    }
    while (end > start && TRAIL_PUNCT_CHARS.has(token[end - 1])) {
      end -= 1
    }
    if (start >= end) {
      return token
    }
    const lead = token.slice(0, start)
    const core = token.slice(start, end)
    const trail = token.slice(end)
    const lowerCore = core.toLowerCase()
    if (
      lowerCore.includes('segredo') ||
      ENV_FILE_TOKEN_RE.test(core) ||
      API_KEY_TOKEN_RE.test(core)
    ) {
      return `${lead}[redacted]${trail}`
    }
    return token
  })
}

export function cleanDeliverySummary(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  let text = raw.slice(0, MAX_DELIVERY_CLEAN_INPUT_CHARS).replace(/\r\n/g, '\n').trim()
  if (text.length === 0) {
    return null
  }

  // Strip fenced code blocks before line processing.
  text = text.replace(/```[\s\S]*?(?:```|$)/g, '\n')

  const substantiveLines: string[] = []
  let accumulatedChars = 0

  for (const rawLine of text.split('\n')) {
    let line = rawLine.slice(0, MAX_DELIVERY_LINE_CHARS).trim()
    if (
      line.length === 0 ||
      /^[-=_*]{3,}$/.test(line) ||
      /^(?:Created At|Completed At):/i.test(line)
    ) {
      continue
    }

    // Unwrap bounded markdown links [label](url) -> label (linear-time, no ReDoS).
    line = line.replace(/\[([^\]\n]{1,120})\]\([^)\n]{1,300}\)/g, '$1')
    // Strip heading hashes, list bullets/numbering, and blockquotes.
    line = line.replace(/^#{1,6}\s+/, '')
    line = line.replace(/^(?:[-*•>—–]+|\d+[.)])\s+/, '')
    line = line.replace(/^#{1,6}\s+/, '')
    // Strip inline markdown markers without mangling snake_case identifiers.
    line = line.replace(/\*\*|__|[*`~]+/g, '')
    line = line.replace(/^(?:[-*•>—–]+|\d+[.)])\s+/, '')
    line = line.replace(/\s+/g, ' ').trim()

    if (line.length === 0 || GENERIC_HEADER_ONLY_RE.test(line)) {
      continue
    }

    line = line.replace(GENERIC_HEADER_PREFIX_RE, '').trim()
    if (line.length === 0 || GENERIC_HEADER_ONLY_RE.test(line)) {
      continue
    }

    line = redactSensitiveTokens(line)
    line = line.replace(/\s+/g, ' ').trim()
    if (line.length === 0) {
      continue
    }

    substantiveLines.push(line)
    accumulatedChars += line.length + 1
    if (accumulatedChars >= MAX_DELIVERY_SUMMARY_CHARS + 80) {
      break
    }
  }

  if (substantiveLines.length === 0) {
    return null
  }

  const joined = substantiveLines.join(' ').replace(/\s+/g, ' ').trim()
  if (joined.length === 0 || /^(?:\[redacted\]|[\s.,;:!?—–-])*$/i.test(joined)) {
    return null
  }

  if (joined.length <= MAX_DELIVERY_SUMMARY_CHARS) {
    return joined
  }
  return `${joined.slice(0, MAX_DELIVERY_SUMMARY_CHARS - 1).trimEnd()}…`
}

function safeBasenameFromPath(rawPath: string): string | null {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '')
  if (trimmed.length === 0 || isSensitivePathOrText(trimmed)) {
    return null
  }
  const normalized = trimmed.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  const base = (idx >= 0 ? normalized.slice(idx + 1) : normalized).trim()
  if (base.length === 0 || base === '.' || base === '..') {
    return null
  }
  return base
}

function recordRecentSkill(skills: string[], skill: string): void {
  const existingIdx = skills.indexOf(skill)
  if (existingIdx >= 0) {
    skills.splice(existingIdx, 1)
  }
  skills.unshift(skill)
  if (skills.length > MAX_ACTIVE_SKILLS) {
    skills.length = MAX_ACTIVE_SKILLS
  }
}

const TOUCHED_FILE_TOOLS = new Set([
  'edit_file',
  'write_file',
  'replace_file_content',
  'multi_replace_file_content'
])

function sanitizeTouchedFileName(rawPath: string): string | null {
  const trimmed = rawPath.trim().replace(/[\\/]+$/, '')
  if (trimmed.length === 0 || isSensitivePathOrText(trimmed)) {
    return null
  }
  const normalized = trimmed.replace(/\\/g, '/')
  const base = path.posix.basename(normalized).trim()
  if (base.length === 0 || base === '.' || base === '..' || base.includes(':')) {
    return null
  }
  const cleaned = base.replace(/[/\\:\u0000-\u001f]+/g, '').trim()
  if (
    cleaned.length === 0 ||
    cleaned === '.' ||
    cleaned === '..' ||
    isSensitivePathOrText(cleaned) ||
    ENV_FILE_TOKEN_RE.test(cleaned)
  ) {
    return null
  }
  if (cleaned.length <= MAX_TOUCHED_FILE_NAME_CHARS) {
    return cleaned
  }
  return `${cleaned.slice(0, MAX_TOUCHED_FILE_NAME_CHARS - 1)}…`
}

function recordTouchedFile(files: string[], fileName: string): void {
  const existingIdx = files.indexOf(fileName)
  if (existingIdx >= 0) {
    files.splice(existingIdx, 1)
  }
  files.unshift(fileName)
  if (files.length > MAX_TOUCHED_FILES) {
    files.length = MAX_TOUCHED_FILES
  }
}

function formatCommandErrorSummary(cmdSummary: string | null, exitCode: number): string {
  if (cmdSummary) {
    const sanitizedSummary = redactSensitiveTokens(cmdSummary).replace(/\s+/g, ' ').trim()
    if (
      sanitizedSummary.length > 0 &&
      !/^(?:\[redacted\]|[\s.,;:!?—–-])*$/i.test(sanitizedSummary)
    ) {
      const suffix = ` (exit ${exitCode})`
      const maxSummaryChars = Math.max(1, MAX_ERROR_SUMMARY_CHARS - suffix.length)
      const trimmedSummary = truncateText(sanitizedSummary, maxSummaryChars)
      return truncateText(`${trimmedSummary}${suffix}`, MAX_ERROR_SUMMARY_CHARS)
    }
  }
  return truncateText(`Command exited with code ${exitCode}`, MAX_ERROR_SUMMARY_CHARS)
}

function parseToolCallArgs(rawArgs: unknown): Record<string, unknown> {
  if (isRecord(rawArgs)) {
    return rawArgs
  }
  if (typeof rawArgs === 'string') {
    const parsed = safeJsonParse(rawArgs)
    if (isRecord(parsed)) {
      return parsed
    }
  }
  return {}
}

function formatToolActivity(toolLower: string, args: Record<string, unknown>): string | null {
  if (toolLower === 'edit_file') {
    const rawPath = unwrapToolArgString(
      args.Path ?? args.path ?? args.AbsolutePath ?? args.absolutePath ?? args.TargetFile ?? args.targetFile
    )
    const base = safeBasenameFromPath(rawPath)
    return base ? `Editing ${base}` : 'Editing file'
  }
  if (toolLower === 'write_file') {
    const rawPath = unwrapToolArgString(
      args.Path ?? args.path ?? args.AbsolutePath ?? args.absolutePath ?? args.TargetFile ?? args.targetFile
    )
    const base = safeBasenameFromPath(rawPath)
    return base ? `Creating ${base}` : 'Creating file'
  }
  if (toolLower === 'read_file' || toolLower === 'view_file') {
    const rawPath = unwrapToolArgString(
      args.Path ?? args.path ?? args.AbsolutePath ?? args.absolutePath
    )
    const skill = extractSkillFromPath(rawPath)
    if (skill) {
      return `Reading skill ${skill}`
    }
    const base = safeBasenameFromPath(rawPath)
    return base ? `Reading ${base}` : 'Reading file'
  }
  if (toolLower === 'run_command') {
    const summary = unwrapToolArgString(args.toolSummary ?? args.ToolSummary)
    if (summary.length > 0 && !isSensitivePathOrText(summary)) {
      return summary
    }
    return 'Running command'
  }
  if (toolLower === 'search_web') {
    return 'Searching the web'
  }
  if (toolLower === 'invoke_subagent') {
    const role = unwrapToolArgString(args.Role ?? args.role)
    return role.length > 0 ? `Delegating: ${role}` : 'Delegating subagent'
  }
  if (toolLower === 'swarm') {
    return 'Coordinating swarm'
  }
  if (toolLower === 'call_mcp_tool') {
    const mcpTool = unwrapToolArgString(args.ToolName ?? args.toolName)
    return mcpTool.length > 0 ? `MCP: ${mcpTool}` : null
  }
  return null
}

function parseTurnActivityDetailed(lines: readonly string[]): {
  info: TurnActivityInfo
  sawUserInput: boolean
} {
  const records: Record<string, unknown>[] = []
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      continue
    }
    const parsed = safeJsonParse(trimmed)
    if (isRecord(parsed)) {
      records.push(parsed)
    }
  }

  let model = ''
  let lastUserInputIdx = -1
  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i]
    const recType = (readString(rec, 'type') ?? '').trim().toUpperCase()
    if (recType === 'USER_INPUT') {
      lastUserInputIdx = i
    } else if (recType === 'PLANNER_RESPONSE') {
      const lineModel = readNonEmptyString(rec, 'model')
      if (lineModel) {
        model = lineModel
      }
    }
  }

  const turnRecords = lastUserInputIdx >= 0 ? records.slice(lastUserInputIdx) : records
  const activeSkills: string[] = []
  const touchedFiles: string[] = []
  let maxStepIndex = -1
  let ioTokensSum = 0
  let cacheReadTokensSum = 0
  let hasRecentError = false
  let lastErrorSummary: string | null = null
  let lastRunCommandSummary: string | null = null
  let lastInProgressStepTitle: string | null = null
  let lastToolActivity: string | null = null
  let lastSendMessageSummary: string | null = null
  let lastPlannerResponseSummary: string | null = null

  for (const rec of turnRecords) {
    const stepIdx = readNumber(rec, 'step_index', 'stepIndex', 'index')
    if (stepIdx !== null && stepIdx >= 0) {
      const floored = Math.floor(stepIdx)
      if (floored > maxStepIndex) {
        maxStepIndex = floored
      }
    }

    const inTok = readNumber(rec, 'input_tokens', 'inputTokens')
    if (inTok !== null && inTok > 0) {
      ioTokensSum += Math.round(inTok)
    }
    const outTok = readNumber(rec, 'output_tokens', 'outputTokens')
    if (outTok !== null && outTok > 0) {
      ioTokensSum += Math.round(outTok)
    }
    const cacheTok = readNumber(rec, 'cache_read_tokens', 'cacheReadTokens')
    if (cacheTok !== null && cacheTok > 0) {
      cacheReadTokensSum += Math.round(cacheTok)
    }

    const recType = (readString(rec, 'type') ?? '').trim().toUpperCase()
    if (recType === 'USER_INPUT') {
      continue
    }
    if (recType === 'PLANNER_RESPONSE') {
      const plannerContent = readNonEmptyString(rec, 'content')
      if (plannerContent) {
        const cleaned = cleanDeliverySummary(plannerContent)
        if (cleaned) {
          lastPlannerResponseSummary = cleaned
        }
      }
    }
    const rawCalls = rec.tool_calls ?? rec.toolCalls
    if (Array.isArray(rawCalls)) {
      for (const call of rawCalls) {
        if (!isRecord(call)) {
          continue
        }
        const toolName = (readString(call, 'name', 'tool') ?? '').trim()
        if (toolName.length === 0) {
          continue
        }
        const toolLower = toolName.toLowerCase()
        const args = parseToolCallArgs(call.args ?? call.arguments)

        if (TOUCHED_FILE_TOOLS.has(toolLower)) {
          const rawPath = unwrapToolArgString(
            args.Path ??
              args.path ??
              args.TargetFile ??
              args.targetFile ??
              args.AbsolutePath ??
              args.absolutePath
          )
          const touchedName = sanitizeTouchedFileName(rawPath)
          if (touchedName) {
            recordTouchedFile(touchedFiles, touchedName)
          }
        }

        if (toolLower === 'send_message') {
          const msg = unwrapToolArgString(args.Message ?? args.message)
          if (msg.length > 0) {
            const cleaned = cleanDeliverySummary(msg)
            if (cleaned) {
              lastSendMessageSummary = cleaned
            }
          }
        } else if (toolLower === 'read_file' || toolLower === 'view_file') {
          const rawPath = unwrapToolArgString(
            args.Path ?? args.path ?? args.AbsolutePath ?? args.absolutePath
          )
          const skill = extractSkillFromPath(rawPath)
          if (skill) {
            recordRecentSkill(activeSkills, skill)
          }
        } else if (toolLower === 'run_command') {
          const cmdSummary = unwrapToolArgString(args.toolSummary ?? args.ToolSummary)
          lastRunCommandSummary = cmdSummary.length > 0 ? cmdSummary : null
          const cmd = unwrapToolArgString(args.CommandLine ?? args.commandLine ?? args.command)
          if (cmd.length > 0) {
            SKILLS_GET_CMD_RE.lastIndex = 0
            let match: RegExpExecArray | null = SKILLS_GET_CMD_RE.exec(cmd)
            while (match !== null) {
              const skill = match[1] ? sanitizeSkillName(match[1]) : null
              if (skill) {
                recordRecentSkill(activeSkills, skill)
              }
              match = SKILLS_GET_CMD_RE.exec(cmd)
            }
          }
        }

        if (toolLower === 'update_steps') {
          const steps = parseToolArgArray(args.steps ?? args.Steps)
          let inProgressTitle: string | null = null
          for (const step of steps) {
            if (!isRecord(step)) {
              continue
            }
            const status = (readString(step, 'status') ?? '').trim().toLowerCase()
            if (status === 'in_progress') {
              const title = readNonEmptyString(step, 'title')
              if (title) {
                inProgressTitle = truncateText(title, MAX_CURRENT_ACTIVITY_CHARS)
                break
              }
            }
          }
          lastInProgressStepTitle = inProgressTitle
        } else {
          const activity = formatToolActivity(toolLower, args)
          if (activity !== null) {
            lastToolActivity = truncateText(activity, MAX_CURRENT_ACTIVITY_CHARS)
          }
        }
      }
    }

    const exitCode = readNumber(rec, 'exit_code', 'exitCode')
    if (exitCode !== null) {
      if (exitCode !== 0) {
        hasRecentError = true
        lastErrorSummary = formatCommandErrorSummary(lastRunCommandSummary, exitCode)
      } else {
        hasRecentError = false
        lastErrorSummary = null
      }
    }
  }

  const stepCount = maxStepIndex >= 0 ? maxStepIndex + 1 : turnRecords.length
  const totalTokens = ioTokensSum > 0 ? ioTokensSum : cacheReadTokensSum

  return {
    info: {
      model,
      activeSkills,
      currentActivity: lastInProgressStepTitle ?? lastToolActivity ?? null,
      deliverySummary: lastSendMessageSummary ?? lastPlannerResponseSummary ?? null,
      touchedFiles,
      stepCount,
      totalTokens,
      hasRecentError,
      lastErrorSummary,
      lastActivityAtMs: 0
    },
    sawUserInput: lastUserInputIdx >= 0
  }
}

export function parseTurnActivityFromLines(lines: readonly string[]): TurnActivityInfo {
  return parseTurnActivityDetailed(lines).info
}

function cloneTurnActivityInfo(info: TurnActivityInfo): TurnActivityInfo {
  return {
    model: info.model,
    activeSkills: [...info.activeSkills],
    currentActivity: info.currentActivity,
    deliverySummary: info.deliverySummary,
    touchedFiles: [...info.touchedFiles],
    stepCount: info.stepCount,
    totalTokens: info.totalTokens,
    hasRecentError: info.hasRecentError,
    lastErrorSummary: info.lastErrorSummary,
    lastActivityAtMs: info.lastActivityAtMs
  }
}

function readTurnActivityCache(
  transcriptPath: string,
  mtimeMs: number,
  size: number
): TurnActivityInfo | null {
  const cached = turnActivityCache.get(transcriptPath)
  if (!cached) {
    return null
  }
  if (cached.mtimeMs !== mtimeMs || cached.size !== size) {
    turnActivityCache.delete(transcriptPath)
    return null
  }
  turnActivityCache.delete(transcriptPath)
  turnActivityCache.set(transcriptPath, cached)
  return cloneTurnActivityInfo(cached.info)
}

function writeTurnActivityCache(
  transcriptPath: string,
  mtimeMs: number,
  size: number,
  info: TurnActivityInfo
): void {
  if (turnActivityCache.has(transcriptPath)) {
    turnActivityCache.delete(transcriptPath)
  } else if (turnActivityCache.size >= TURN_ACTIVITY_CACHE_MAX_SIZE) {
    const oldestKey = turnActivityCache.keys().next().value
    if (oldestKey !== undefined) {
      turnActivityCache.delete(oldestKey)
    }
  }
  turnActivityCache.set(transcriptPath, { mtimeMs, size, info })
}

export async function extractTurnActivityFromTail(
  brainRoot: string,
  conversationId: string
): Promise<TurnActivityInfo> {
  const empty: TurnActivityInfo = {
    model: '',
    activeSkills: [],
    currentActivity: null,
    deliverySummary: null,
    touchedFiles: [],
    stepCount: 0,
    totalTokens: 0,
    hasRecentError: false,
    lastErrorSummary: null,
    lastActivityAtMs: 0
  }
  const transcriptPath = resolveMemberTranscriptPath(brainRoot, conversationId)
  if (!transcriptPath) {
    return empty
  }

  let fileSize = 0
  let mtimeMs = 0
  try {
    const fileStat = await stat(transcriptPath)
    fileSize = fileStat.size
    mtimeMs = fileStat.mtimeMs
  } catch {
    turnActivityCache.delete(transcriptPath)
    return empty
  }

  if (fileSize <= 0) {
    turnActivityCache.delete(transcriptPath)
    return empty
  }

  const cached = readTurnActivityCache(transcriptPath, mtimeMs, fileSize)
  if (cached) {
    return cached
  }

  const lastActivityAtMs =
    mtimeMs > 0 && Number.isFinite(mtimeMs) ? Math.round(mtimeMs) : 0

  let fileHandle: Awaited<ReturnType<typeof open>> | null = null
  try {
    fileHandle = await open(transcriptPath, 'r')
    let windowBytes = TRANSCRIPT_TAIL_MAX_BYTES
    let info: TurnActivityInfo = { ...empty, lastActivityAtMs }

    while (true) {
      const { chunk, startOffset } = await readTailBytes(fileHandle, fileSize, windowBytes)

      const lines = chunk.split(/\r?\n/).filter((l) => l.trim().length > 0)
      const parsed = parseTurnActivityDetailed(lines)
      info = {
        ...parsed.info,
        lastActivityAtMs
      }
      const hasUsefulData =
        Boolean(info.model) ||
        info.activeSkills.length > 0 ||
        Boolean(info.currentActivity) ||
        Boolean(info.deliverySummary) ||
        info.touchedFiles.length > 0 ||
        info.hasRecentError
      const needsEarlierTurnContext = !parsed.sawUserInput && info.activeSkills.length === 0

      if (
        startOffset === 0 ||
        windowBytes >= TRANSCRIPT_TAIL_HARD_CAP_BYTES ||
        (hasUsefulData && !needsEarlierTurnContext)
      ) {
        break
      }
      windowBytes = Math.min(windowBytes * 2, TRANSCRIPT_TAIL_HARD_CAP_BYTES)
    }

    writeTurnActivityCache(transcriptPath, mtimeMs, fileSize, info)
    return cloneTurnActivityInfo(info)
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
