import type {
  BoardMessage,
  BoardMessageKind,
  MemberPhase,
  NarratorSummary,
  SwarmMember,
  SwarmPanelSnapshot,
  SwarmPlan,
  SwarmPlanThread,
  SwarmScreenshotRef
} from './protocol'

export const MAX_INLINE_BOARD_MESSAGES = 120
export const MAX_SINGLE_MESSAGE_CHARS = 4000
export const MAX_SNAPSHOT_BYTES = 175 * 1024
export const MAX_SCREENSHOT_ITEMS = 20

export interface ParsedSwarmMeta {
  swarmId: string
  createdAt: string | null
  backend: string | null
  version: number | null
}

export interface ParsedMembersFile {
  title: string | null
  members: SwarmMember[]
}

export interface ParsedBoardResult {
  messages: BoardMessage[]
  totalMessageCount: number
  messagesTruncated: boolean
  skippedLines: number
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readString(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'string') {
      return val
    }
  }
  return null
}

export function readNonEmptyString(
  record: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  return null
}

export function readNumber(record: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val
    }
  }
  return null
}

export function readBoolean(record: Record<string, unknown>, ...keys: string[]): boolean | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'boolean') {
      return val
    }
  }
  return null
}

export function readStringArray(record: Record<string, unknown>, ...keys: string[]): string[] {
  for (const key of keys) {
    const val = record[key]
    if (Array.isArray(val)) {
      const out: string[] = []
      for (const item of val) {
        if (typeof item === 'string') {
          out.push(item)
        }
      }
      return out
    }
  }
  return []
}

export function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

/**
 * Safely decodes URI-encoded filesystem paths (e.g., `%20` in macOS Application Support paths)
 * without throwing on malformed or literal `%` characters.
 */
export function safeDecodePath(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return ''
  }
  const withoutScheme = trimmed.startsWith('file://') ? trimmed.slice('file://'.length) : trimmed
  try {
    return decodeURIComponent(withoutScheme)
  } catch {
    return withoutScheme.replace(/%(?:[0-9A-Fa-f]{2})+/g, (segment) => {
      try {
        return decodeURIComponent(segment)
      } catch {
        return segment
      }
    })
  }
}

export function parseSwarmJson(raw: string, fallbackSwarmId: string): ParsedSwarmMeta | null {
  const parsed = safeJsonParse(raw)
  if (!isRecord(parsed)) {
    return null
  }
  const swarmId = readNonEmptyString(parsed, 'swarm_id', 'swarmId') ?? fallbackSwarmId
  if (!swarmId) {
    return null
  }
  return {
    swarmId,
    createdAt: readNonEmptyString(parsed, 'created_at', 'createdAt'),
    backend: readNonEmptyString(parsed, 'backend'),
    version: readNumber(parsed, 'version')
  }
}

export function parsePlanJson(raw: string): SwarmPlan | null {
  const parsed = safeJsonParse(raw)
  if (!isRecord(parsed)) {
    return null
  }

  let goalTitle = ''
  let goalLine = ''
  const goalVal = parsed.goal
  if (isRecord(goalVal)) {
    goalTitle = readString(goalVal, 'title') ?? ''
    goalLine = readString(goalVal, 'line', 'description', 'summary') ?? ''
  } else {
    goalTitle = readString(parsed, 'goalTitle', 'goal_title', 'title') ?? ''
    goalLine = readString(parsed, 'goalLine', 'goal_line', 'line') ?? ''
  }

  const tasks: Record<string, string> = {}
  const rawTasks = parsed.tasks
  if (isRecord(rawTasks)) {
    for (const [key, value] of Object.entries(rawTasks)) {
      if (typeof value === 'string') {
        tasks[key] = value
      } else if (isRecord(value)) {
        const desc = readString(value, 'description', 'title', 'summary', 'goal')
        if (desc !== null) {
          tasks[key] = desc
        }
      }
    }
  }

  const threads: SwarmPlanThread[] = []
  const rawThreads = parsed.threads
  if (Array.isArray(rawThreads)) {
    for (let i = 0; i < rawThreads.length; i += 1) {
      const item = rawThreads[i]
      if (!isRecord(item)) {
        continue
      }
      const id = readNonEmptyString(item, 'id') ?? `thread-${i + 1}`
      const title = readString(item, 'title', 'name') ?? id
      const goal = readString(item, 'goal', 'description', 'summary') ?? ''
      const threadTasks = readStringArray(item, 'tasks')
      threads.push({ id, title, goal, tasks: threadTasks })
    }
  }

  if (
    goalTitle.length === 0 &&
    goalLine.length === 0 &&
    Object.keys(tasks).length === 0 &&
    threads.length === 0
  ) {
    return null
  }

  return {
    goalTitle,
    goalLine,
    tasks,
    threads
  }
}

export function normalizeMemberPhase(
  rawPhase: string | null,
  wakeMode: string | null,
  killed: boolean,
  desiredState: string | null
): MemberPhase {
  const phaseLower = (rawPhase ?? '').trim().toLowerCase()
  const desiredLower = (desiredState ?? '').trim().toLowerCase()
  const wakeLower = (wakeMode ?? '').trim().toLowerCase()

  if (killed || phaseLower === 'killed' || desiredLower === 'killed') {
    return 'killed'
  }
  if (phaseLower === 'stopped' || desiredLower === 'stopped') {
    return 'stopped'
  }
  if (phaseLower === 'working') {
    return 'working'
  }
  if (phaseLower === 'waiting') {
    return 'waiting'
  }
  if (phaseLower === 'running') {
    if (wakeLower === 'working') {
      return 'working'
    }
    if (
      wakeLower === 'mentions' ||
      wakeLower === 'all' ||
      wakeLower === 'anything' ||
      wakeLower === 'waiting'
    ) {
      return 'waiting'
    }
    return 'running'
  }
  return 'unknown'
}

export function parseMembersJson(raw: string): ParsedMembersFile {
  const parsed = safeJsonParse(raw)
  if (!isRecord(parsed)) {
    return { title: null, members: [] }
  }

  const title = readNonEmptyString(parsed, 'title')
  const rawMembers = parsed.members
  if (!isRecord(rawMembers)) {
    return { title, members: [] }
  }

  const members: SwarmMember[] = []
  for (const [name, entry] of Object.entries(rawMembers)) {
    if (!isRecord(entry)) {
      continue
    }
    const conversationId = readString(entry, 'conversation_id', 'conversationId') ?? ''
    const role = readNonEmptyString(entry, 'role') ?? (name === 'coordinator' ? 'coordinator' : 'worker')
    const rawPhase = readString(entry, 'phase', 'state', 'status')
    const desiredState = readString(entry, 'desired_state', 'desiredState')
    const wakeMode = readString(entry, 'wake_mode', 'wakeMode') ?? ''
    const killed = readBoolean(entry, 'killed') ?? false
    const phase = normalizeMemberPhase(rawPhase, wakeMode, killed, desiredState)
    const model =
      readNonEmptyString(entry, 'applied_model', 'model', 'desired_model', 'appliedModel', 'desiredModel') ??
      ''
    const workspaceMode = readString(entry, 'workspace_mode', 'workspaceMode') ?? 'inherit'
    const rawWorkspacePath = readNonEmptyString(entry, 'workspace', 'workspace_path', 'workspacePath')
    const workspacePath = rawWorkspacePath ? safeDecodePath(rawWorkspacePath) : null
    const waitSince = readNumber(entry, 'wait_since', 'waitSince') ?? 0
    const lastReadSeq = readNumber(entry, 'last_read_seq', 'lastReadSeq') ?? 0

    members.push({
      name,
      conversationId,
      role,
      phase,
      wakeMode,
      model,
      workspaceMode,
      workspacePath,
      waitSince,
      lastReadSeq,
      killed: killed || phase === 'killed'
    })
  }

  members.sort((a, b) => {
    if (a.role === 'coordinator' && b.role !== 'coordinator') return -1
    if (b.role === 'coordinator' && a.role !== 'coordinator') return 1
    return a.name.localeCompare(b.name)
  })

  return { title, members }
}

export function extractMentions(text: string): string[] {
  const mentions: string[] = []
  const seen = new Set<string>()
  const regex = /(?:^|[^\w@])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,31})/g
  let match: RegExpExecArray | null = regex.exec(text)
  while (match !== null) {
    const name = match[1]
    if (name && !seen.has(name)) {
      seen.add(name)
      mentions.push(name)
    }
    match = regex.exec(text)
  }
  return mentions
}

export function extractSeqRefs(text: string): number[] {
  const refs: number[] = []
  const seen = new Set<number>()
  const regex = /(?:^|[^\w#])#(\d{1,7})\b/g
  let match: RegExpExecArray | null = regex.exec(text)
  while (match !== null) {
    const num = Number.parseInt(match[1] ?? '', 10)
    if (Number.isSafeInteger(num) && num > 0 && !seen.has(num)) {
      seen.add(num)
      refs.push(num)
    }
    match = regex.exec(text)
  }
  return refs
}

function hasNonNegatedStall(text: string): boolean {
  const stallRegex = /\bstall(?:ed|ing|s)?\b/gi
  let match: RegExpExecArray | null = stallRegex.exec(text)
  while (match !== null) {
    const lookbehindStart = Math.max(0, match.index - 40)
    const prefix = text.slice(lookbehindStart, match.index)
    const clausePrefix = prefix.replace(/^.*[.!?\n;:,]/s, '')
    const isNegated = /\b(?:no|not|without|zero|never)\b(?:\s+\w+){0,2}\s*$/i.test(clausePrefix)
    if (!isNegated) {
      return true
    }
    match = stallRegex.exec(text)
  }
  return false
}

export function classifyBoardMessageKind(
  rawKind: string | null,
  text: string,
  agent: string
): BoardMessageKind {
  const normalized = (rawKind ?? '').trim().toLowerCase()
  if (normalized === 'brief') return 'brief'
  if (normalized === 'done') return 'done'
  if (normalized === 'stall') return 'stall'
  if (normalized === 'escalate' || normalized === 'escalation') return 'escalate'

  // Prioritize explicit bracket tags at the beginning of the message or right after leading @mentions.
  const leadingTagMatch =
    /^\s*(?:@[a-zA-Z0-9][a-zA-Z0-9_-]*[\s,:;]*)*\[(brief|done|stall|escalat(?:e|ion))\]/i.exec(
      text
    )
  if (leadingTagMatch) {
    const tag = leadingTagMatch[1]?.toLowerCase() ?? ''
    if (tag === 'brief') return 'brief'
    if (tag === 'done') return 'done'
    if (tag === 'stall') return 'stall'
    if (tag.startsWith('escalat')) return 'escalate'
  }

  // Distinguish coordinator briefs (which may reference "ESCALATE IF:" or "[done]" instructions)
  // before falling back to inline keyword heuristics.
  const isBriefTemplate =
    agent === 'coordinator' && /^\s*@[a-zA-Z0-9_-]+\s+(?:JOB:|You are|你是)/i.test(text)
  if (isBriefTemplate) {
    return 'brief'
  }

  if (/\[done\]/i.test(text)) {
    return 'done'
  }
  if (/\[stall\]/i.test(text)) {
    return 'stall'
  }
  if (/\[escalat(?:e|ion)\]/i.test(text) || /(?:^|\n)\s*ESCALATE(?:\s+IF)?:/i.test(text)) {
    return 'escalate'
  }
  if (agent.toLowerCase().includes('monitor') && hasNonNegatedStall(text)) {
    return 'stall'
  }
  return 'message'
}

export function truncateMessageText(
  text: string,
  maxChars: number = MAX_SINGLE_MESSAGE_CHARS
): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false }
  }
  const cut = Math.max(1, maxChars - 1)
  return {
    text: `${text.slice(0, cut)}…`,
    truncated: true
  }
}

export function parseBoardJsonl(
  raw: string,
  options?: { maxInlineMessages?: number; maxMessageChars?: number }
): ParsedBoardResult {
  const maxInlineMessages = options?.maxInlineMessages ?? MAX_INLINE_BOARD_MESSAGES
  const maxMessageChars = options?.maxMessageChars ?? MAX_SINGLE_MESSAGE_CHARS

  const allMessages: BoardMessage[] = []
  let skippedLines = 0
  const lines = raw.split(/\r?\n/)

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.length === 0) {
      continue
    }
    const parsed = safeJsonParse(trimmed)
    if (!isRecord(parsed)) {
      skippedLines += 1
      continue
    }
    const seq = readNumber(parsed, 'seq')
    const agent = readString(parsed, 'agent', 'sender')
    const rawText = readString(parsed, 'text', 'message', 'content')
    if (seq === null || agent === null || rawText === null) {
      skippedLines += 1
      continue
    }
    const time = readString(parsed, 'time', 'timestamp', 'created_at', 'createdAt') ?? ''
    const rawKind = readString(parsed, 'kind', 'type')

    const mentions = extractMentions(rawText)
    const seqRefs = extractSeqRefs(rawText)
    const kind = classifyBoardMessageKind(rawKind, rawText, agent)
    const { text, truncated } = truncateMessageText(rawText, maxMessageChars)

    allMessages.push({
      seq,
      agent,
      text,
      time,
      kind,
      mentions,
      seqRefs,
      truncated
    })
  }

  allMessages.sort((a, b) => a.seq - b.seq)

  const totalMessageCount = allMessages.length
  const messagesTruncated = totalMessageCount > maxInlineMessages
  const messages = messagesTruncated
    ? allMessages.slice(totalMessageCount - maxInlineMessages)
    : allMessages

  return {
    messages,
    totalMessageCount,
    messagesTruncated,
    skippedLines
  }
}

function screenshotBasename(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const idx = normalized.lastIndexOf('/')
  return idx >= 0 ? normalized.slice(idx + 1) : normalized
}

export function extractBoardScreenshots(
  messages: readonly BoardMessage[],
  maxItems: number = MAX_SCREENSHOT_ITEMS
): SwarmScreenshotRef[] {
  if (maxItems <= 0) {
    return []
  }

  const results: SwarmScreenshotRef[] = []
  const seen = new Set<string>()
  const lineWithCaptionRe = /^\s*Screenshot:\s*(.+?)\s*\|\s*(.+?)\s*$/gm
  const lineAnyRe = /^\s*Screenshot:\s*(.+)$/gm

  for (const msg of messages) {
    if (!msg.text || !msg.text.includes('Screenshot:')) {
      continue
    }
    lineAnyRe.lastIndex = 0
    let match: RegExpExecArray | null = lineAnyRe.exec(msg.text)
    while (match !== null) {
      const fullLine = match[0] ?? ''
      const rawBody = (match[1] ?? '').trim()
      lineWithCaptionRe.lastIndex = 0
      const pipeMatch = lineWithCaptionRe.exec(fullLine)

      const screenshotPath = (pipeMatch ? (pipeMatch[1] ?? '') : rawBody).trim()
      if (screenshotPath.length > 0) {
        const dedupKey = `${msg.seq}\0${screenshotPath}`
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey)
          const rawCaption = pipeMatch ? (pipeMatch[2] ?? '').trim() : ''
          const caption = rawCaption.length > 0 ? rawCaption : screenshotBasename(screenshotPath)
          results.push({
            seq: msg.seq,
            agent: msg.agent,
            path: screenshotPath,
            caption,
            time: msg.time
          })
        }
      }

      match = lineAnyRe.exec(msg.text)
    }
  }

  if (results.length > maxItems) {
    return results.slice(results.length - maxItems)
  }
  return results
}

export function parseNarratorViewJson(raw: string): NarratorSummary | null {
  const parsed = safeJsonParse(raw)
  if (!isRecord(parsed)) {
    return null
  }

  const updatedAt = readNonEmptyString(parsed, 'updated_at', 'updatedAt', 'timestamp') ?? undefined
  const headline = readNonEmptyString(parsed, 'headline', 'title', 'status_line', 'statusLine') ?? undefined
  const summary = readNonEmptyString(parsed, 'summary', 'narrative', 'overview', 'body', 'text') ?? undefined

  const boundedRaw = JSON.stringify(parsed).length <= 8192 ? parsed : undefined

  const result: NarratorSummary = {}
  if (updatedAt !== undefined) result.updatedAt = updatedAt
  if (headline !== undefined) result.headline = headline
  if (summary !== undefined) result.summary = summary
  if (boundedRaw !== undefined) result.raw = boundedRaw

  if (
    result.updatedAt === undefined &&
    result.headline === undefined &&
    result.summary === undefined &&
    result.raw === undefined
  ) {
    return null
  }
  return result
}

function measureJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

function truncateString(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`
}

/**
 * Guarantees that the serialized SwarmPanelSnapshot stays strictly below maxBytes (default 175 KiB,
 * well under Orca's 256 KiB panels.post limit and the 180 KiB spec ceiling).
 */
export function enforceSnapshotBudget(
  snapshot: SwarmPanelSnapshot,
  maxBytes: number = MAX_SNAPSHOT_BYTES
): SwarmPanelSnapshot {
  if (measureJsonBytes(snapshot) < maxBytes) {
    return snapshot
  }

  const cloned: SwarmPanelSnapshot = {
    generatedAt: snapshot.generatedAt,
    workspace: { ...snapshot.workspace },
    selectionMode: snapshot.selectionMode,
    selectedSwarmId: snapshot.selectedSwarmId,
    activeSwarmId: snapshot.activeSwarmId,
    activeSwarm: snapshot.activeSwarm
      ? {
          ...snapshot.activeSwarm,
          ...(snapshot.activeSwarm.runKind !== undefined
            ? { runKind: snapshot.activeSwarm.runKind }
            : {}),
          ...(snapshot.activeSwarm.lastUserInputAtMs !== undefined
            ? { lastUserInputAtMs: snapshot.activeSwarm.lastUserInputAtMs }
            : {}),
          ...(snapshot.activeSwarm.orchestratorState !== undefined
            ? { orchestratorState: snapshot.activeSwarm.orchestratorState }
            : {}),
          plan: snapshot.activeSwarm.plan
            ? {
                goalTitle: snapshot.activeSwarm.plan.goalTitle,
                goalLine: snapshot.activeSwarm.plan.goalLine,
                tasks: { ...snapshot.activeSwarm.plan.tasks },
                threads: snapshot.activeSwarm.plan.threads.map((t) => ({
                  ...t,
                  tasks: [...t.tasks]
                }))
              }
            : null,
          members: snapshot.activeSwarm.members.map((m) => ({
            ...m,
            ...(m.taskBrief !== undefined ? { taskBrief: m.taskBrief } : {}),
            ...(m.memberOrigin !== undefined ? { memberOrigin: m.memberOrigin } : {}),
            ...(m.updatedAtMs !== undefined ? { updatedAtMs: m.updatedAtMs } : {}),
            ...(m.inCurrentTurn !== undefined ? { inCurrentTurn: m.inCurrentTurn } : {}),
            ...(m.activeSkills !== undefined ? { activeSkills: [...m.activeSkills] } : {}),
            ...(m.currentActivity !== undefined ? { currentActivity: m.currentActivity } : {}),
            ...(m.deliverySummary !== undefined ? { deliverySummary: m.deliverySummary } : {}),
            ...(m.touchedFiles !== undefined ? { touchedFiles: [...m.touchedFiles] } : {}),
            ...(m.stepCount !== undefined ? { stepCount: m.stepCount } : {}),
            ...(m.totalTokens !== undefined ? { totalTokens: m.totalTokens } : {}),
            ...(m.hasRecentError !== undefined ? { hasRecentError: m.hasRecentError } : {}),
            ...(m.lastErrorSummary !== undefined ? { lastErrorSummary: m.lastErrorSummary } : {})
          })),
          messages: snapshot.activeSwarm.messages.map((m) => ({
            ...m,
            mentions: [...m.mentions],
            seqRefs: [...m.seqRefs]
          })),
          narrator: snapshot.activeSwarm.narrator ? { ...snapshot.activeSwarm.narrator } : null,
          screenshots: snapshot.activeSwarm.screenshots.map((s) => ({ ...s }))
        }
      : null,
    ...(snapshot.soloActivity !== undefined
      ? {
          soloActivity: snapshot.soloActivity
            ? {
                ...snapshot.soloActivity,
                activeSkills: [...snapshot.soloActivity.activeSkills]
              }
            : null
        }
      : {}),
    isRecentlyFinished: snapshot.isRecentlyFinished,
    showOtherWorkspaces: snapshot.showOtherWorkspaces,
    recentSwarms: snapshot.recentSwarms.map((item) => ({
      ...item,
      ...(item.runKind !== undefined ? { runKind: item.runKind } : {})
    })),
    warnings: [...snapshot.warnings]
  }

  // Step 1: Drop optional narrator.raw payload first.
  if (cloned.activeSwarm?.narrator?.raw !== undefined) {
    delete cloned.activeSwarm.narrator.raw
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  // Step 2: Trim oldest inline messages in chunks, then one-by-one.
  if (cloned.activeSwarm && cloned.activeSwarm.messages.length > 0) {
    while (cloned.activeSwarm.messages.length > 0 && measureJsonBytes(cloned) >= maxBytes) {
      const dropCount = Math.max(1, Math.floor(cloned.activeSwarm.messages.length / 4))
      cloned.activeSwarm.messages = cloned.activeSwarm.messages.slice(dropCount)
      cloned.activeSwarm.messagesTruncated = true
    }
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  // Step 3: Truncate narrator summary / plan strings if still above budget.
  if (cloned.activeSwarm?.narrator) {
    if (cloned.activeSwarm.narrator.summary) {
      cloned.activeSwarm.narrator.summary = truncateString(cloned.activeSwarm.narrator.summary, 1000)
    }
    if (cloned.activeSwarm.narrator.headline) {
      cloned.activeSwarm.narrator.headline = truncateString(cloned.activeSwarm.narrator.headline, 240)
    }
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  if (cloned.activeSwarm?.plan) {
    cloned.activeSwarm.plan.goalTitle = truncateString(cloned.activeSwarm.plan.goalTitle, 240)
    cloned.activeSwarm.plan.goalLine = truncateString(cloned.activeSwarm.plan.goalLine, 400)
    for (const [k, v] of Object.entries(cloned.activeSwarm.plan.tasks)) {
      cloned.activeSwarm.plan.tasks[k] = truncateString(v, 240)
    }
    cloned.activeSwarm.plan.threads = cloned.activeSwarm.plan.threads.map((t) => ({
      ...t,
      title: truncateString(t.title, 160),
      goal: truncateString(t.goal, 240)
    }))
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  if (cloned.activeSwarm && cloned.activeSwarm.members.length > 0) {
    cloned.activeSwarm.members = cloned.activeSwarm.members.map((m) => {
      const nextTaskBrief = m.taskBrief ? truncateString(m.taskBrief, 140) : m.taskBrief
      const nextDelivery = m.deliverySummary
        ? truncateString(m.deliverySummary, 120)
        : m.deliverySummary
      if (nextTaskBrief === m.taskBrief && nextDelivery === m.deliverySummary) {
        return m
      }
      return {
        ...m,
        ...(nextTaskBrief !== undefined ? { taskBrief: nextTaskBrief } : {}),
        ...(nextDelivery !== undefined ? { deliverySummary: nextDelivery } : {})
      }
    })
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  if (cloned.activeSwarm && cloned.activeSwarm.screenshots.length > 0) {
    cloned.activeSwarm.screenshots = cloned.activeSwarm.screenshots.map((s) => ({
      ...s,
      caption: truncateString(s.caption, 200)
    }))
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  // Step 4: Trim warnings and recentSwarms if still over budget.
  for (let i = 0; i < cloned.warnings.length; i += 1) {
    cloned.warnings[i] = truncateString(cloned.warnings[i] ?? '', 160)
  }
  while (cloned.warnings.length > 3 && measureJsonBytes(cloned) >= maxBytes) {
    cloned.warnings.pop()
  }
  while (cloned.recentSwarms.length > 5 && measureJsonBytes(cloned) >= maxBytes) {
    cloned.recentSwarms.pop()
  }
  if (measureJsonBytes(cloned) < maxBytes) {
    return cloned
  }

  // Step 5 (last-resort hard trim): drop remaining optional/heavy fields to strictly stay under maxBytes.
  if (cloned.activeSwarm) {
    while (cloned.activeSwarm.screenshots.length > 0 && measureJsonBytes(cloned) >= maxBytes) {
      const drop = Math.max(1, Math.floor(cloned.activeSwarm.screenshots.length / 2))
      cloned.activeSwarm.screenshots = cloned.activeSwarm.screenshots.slice(drop)
    }
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
    if (cloned.activeSwarm.narrator !== null) {
      cloned.activeSwarm.narrator = null
      if (measureJsonBytes(cloned) < maxBytes) {
        return cloned
      }
    }
    if (cloned.activeSwarm.plan !== null) {
      cloned.activeSwarm.plan = null
      if (measureJsonBytes(cloned) < maxBytes) {
        return cloned
      }
    }
    if (cloned.activeSwarm.members.some((m) => m.deliverySummary !== undefined)) {
      cloned.activeSwarm.members = cloned.activeSwarm.members.map((m) => {
        if (m.deliverySummary === undefined) {
          return m
        }
        const { deliverySummary: _dropped, ...rest } = m
        return rest
      })
      if (measureJsonBytes(cloned) < maxBytes) {
        return cloned
      }
    }
    if (
      cloned.activeSwarm.members.some(
        (m) => m.touchedFiles !== undefined || m.lastErrorSummary !== undefined
      )
    ) {
      cloned.activeSwarm.members = cloned.activeSwarm.members.map((m) => {
        if (m.touchedFiles === undefined && m.lastErrorSummary === undefined) {
          return m
        }
        const { touchedFiles: _droppedFiles, lastErrorSummary: _droppedErr, ...rest } = m
        return rest
      })
      if (measureJsonBytes(cloned) < maxBytes) {
        return cloned
      }
    }
    while (cloned.activeSwarm.members.length > 0 && measureJsonBytes(cloned) >= maxBytes) {
      const drop = Math.max(1, Math.floor(cloned.activeSwarm.members.length / 4))
      cloned.activeSwarm.members = cloned.activeSwarm.members.slice(
        0,
        cloned.activeSwarm.members.length - drop
      )
    }
    if (measureJsonBytes(cloned) < maxBytes) {
      return cloned
    }
  }

  while (cloned.warnings.length > 0 && measureJsonBytes(cloned) >= maxBytes) {
    cloned.warnings.pop()
  }
  while (cloned.recentSwarms.length > 0 && measureJsonBytes(cloned) >= maxBytes) {
    cloned.recentSwarms.pop()
  }
  if (cloned.activeSwarm && measureJsonBytes(cloned) >= maxBytes) {
    cloned.activeSwarm.title = truncateString(cloned.activeSwarm.title, 120)
  }

  return cloned
}
