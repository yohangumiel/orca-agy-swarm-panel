import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  BoardMessage,
  NarratorSummary,
  SwarmDetail,
  SwarmMember,
  SwarmPlan,
  SwarmScreenshotRef,
  SwarmSourceKind,
  SwarmSummaryItem
} from './protocol'
import {
  extractBoardScreenshots,
  isRecord,
  parseBoardJsonl,
  parseMembersJson,
  parseNarratorViewJson,
  parsePlanJson,
  parseSwarmJson,
  safeDecodePath
} from './parser'
import { discoverParallelRuns } from './subagents'

export const MAX_RECENT_SWARMS = 20
export const DEFAULT_ACTIVE_STALE_MS = 30 * 60 * 1000
export const RECENTLY_FINISHED_WINDOW_MS = 15 * 60 * 1000
const DISCOVERY_CONCURRENCY = 12
const CANONICAL_PATH_CACHE_TTL_MS = 30_000
const CANONICAL_PATH_CACHE_MAX_SIZE = 512

export interface ParsedSwarmCacheEntry {
  signature: string
  cachedAtMs: number
  swarmDir: string
  swarmMetaDir: string
  viewDir: string
  source: SwarmSourceKind
  brainRoot: string
  swarmId: string
  createdAt: string | null
  updatedAtMs: number
  title: string
  plan: SwarmPlan | null
  members: SwarmMember[]
  messages: BoardMessage[]
  totalMessageCount: number
  messagesTruncated: boolean
  narrator: NarratorSummary | null
  screenshots: SwarmScreenshotRef[]
  totalWorkerCount: number
  activeWorkerCount: number
  allKilled: boolean
  candidateIds: string[]
}

export type SwarmDiscoveryCache = Map<string, ParsedSwarmCacheEntry>

const canonicalPathCache = new Map<string, { value: string; expiresAt: number }>()

export interface BrainRootConfig {
  source: SwarmSourceKind
  path: string
}

export interface ResolveBrainRootsOptions {
  extraBrainPaths?: string
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
}

export interface FocusedWorkspaceInfo {
  workspaceId: string | null
  displayName: string | null
  branch: string | null
  path: string | null
  canonicalPath: string | null
}

export interface SessionCorrelation {
  focusedSessionIds: Set<string>
  liveRunningSessionIds: Set<string>
  openAgentSessionIds?: Set<string>
  lastEventAtBySession: Map<string, number>
  warnings: string[]
}

export interface DiscoveredSwarmRecord {
  swarmDir: string
  swarmMetaDir: string
  viewDir: string
  lastEventAtMs: number
  hasOpenSession: boolean
  detail: SwarmDetail
  summary: SwarmSummaryItem
}

export interface DiscoveryResult {
  swarms: DiscoveredSwarmRecord[]
  recentSwarms: SwarmSummaryItem[]
  warnings: string[]
}

export interface RecentAgentStatusEvent {
  workspaceId: string | null
  workspaceListId?: string
  state: 'working' | 'blocked' | 'waiting' | 'done'
  sessionId?: string
  receivedAt: number
}

const SOURCE_PRIORITY: Record<SwarmSourceKind, number> = {
  acp: 0,
  cli: 1,
  app: 2,
  extra: 3
}

function expandHomePath(raw: string, homeDir: string): string {
  const trimmed = raw.trim()
  if (trimmed === '~') {
    return homeDir
  }
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(homeDir, trimmed.slice(2))
  }
  return trimmed
}

function normalizeResolvedFsPath(resolved: string, platform: NodeJS.Platform): string {
  const normalized = path.normalize(resolved)
  const root = path.parse(normalized).root
  let trimmed = normalized
  while (trimmed.length > root.length && (trimmed.endsWith('/') || trimmed.endsWith('\\'))) {
    trimmed = trimmed.slice(0, -1)
  }
  if (platform === 'darwin' || platform === 'win32') {
    return trimmed.toLowerCase()
  }
  return trimmed
}

function readCanonicalPathCache(cacheKey: string, nowMs: number): string | null {
  const cached = canonicalPathCache.get(cacheKey)
  if (!cached) {
    return null
  }
  if (cached.expiresAt <= nowMs) {
    canonicalPathCache.delete(cacheKey)
    return null
  }
  return cached.value
}

function writeCanonicalPathCache(cacheKey: string, value: string, nowMs: number): void {
  if (canonicalPathCache.size >= CANONICAL_PATH_CACHE_MAX_SIZE) {
    canonicalPathCache.clear()
  }
  canonicalPathCache.set(cacheKey, {
    value,
    expiresAt: nowMs + CANONICAL_PATH_CACHE_TTL_MS
  })
}

export function canonicalizeFsPath(rawPath: string, platform: NodeJS.Platform = process.platform): string {
  const decoded = safeDecodePath(rawPath)
  if (!decoded) {
    return ''
  }
  const cacheKey = `${platform}\0${decoded}`
  const nowMs = Date.now()
  const cached = readCanonicalPathCache(cacheKey, nowMs)
  if (cached !== null) {
    return cached
  }
  try {
    const resolved = realpathSync(decoded)
    const normalized = normalizeResolvedFsPath(resolved, platform)
    writeCanonicalPathCache(cacheKey, normalized, nowMs)
    return normalized
  } catch {
    return normalizeResolvedFsPath(path.resolve(decoded), platform)
  }
}

export async function canonicalizeFsPathAsync(
  rawPath: string,
  platform: NodeJS.Platform = process.platform
): Promise<string> {
  const decoded = safeDecodePath(rawPath)
  if (!decoded) {
    return ''
  }
  const cacheKey = `${platform}\0${decoded}`
  const nowMs = Date.now()
  const cached = readCanonicalPathCache(cacheKey, nowMs)
  if (cached !== null) {
    return cached
  }
  try {
    const resolved = await realpath(decoded)
    const normalized = normalizeResolvedFsPath(resolved, platform)
    writeCanonicalPathCache(cacheKey, normalized, nowMs)
    return normalized
  } catch {
    return normalizeResolvedFsPath(path.resolve(decoded), platform)
  }
}

export function resolveOrcaUserDataPath(options?: {
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
}): string {
  const env = options?.env ?? process.env
  const homeDir = options?.homeDir ?? os.homedir()
  const platform = options?.platform ?? process.platform

  const envPath = env.ORCA_USER_DATA_PATH?.trim()
  if (envPath) {
    return path.resolve(expandHomePath(envPath, homeDir))
  }

  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'orca')
  }
  if (platform === 'win32') {
    const appData = env.APPDATA?.trim() || path.join(homeDir, 'AppData', 'Roaming')
    return path.join(appData, 'orca')
  }
  const xdgConfig = env.XDG_CONFIG_HOME?.trim() || path.join(homeDir, '.config')
  return path.join(xdgConfig, 'orca')
}

export function resolveBrainRoots(options?: ResolveBrainRootsOptions): BrainRootConfig[] {
  const env = options?.env ?? process.env
  const homeDir = options?.homeDir ?? os.homedir()
  const platform = options?.platform ?? process.platform

  const candidates: BrainRootConfig[] = []

  // 1. Orca ACP & isolated agy-sessions brain roots
  const orcaUserData = resolveOrcaUserDataPath({ env, homeDir, platform })
  candidates.push({
    source: 'acp',
    path: path.join(orcaUserData, 'antigravity-agy-chat', 'antigravity-acp', 'brain')
  })

  const directAcpBrain = path.join(orcaUserData, 'antigravity-acp', 'brain')
  if (existsSync(directAcpBrain)) {
    candidates.push({
      source: 'acp',
      path: directAcpBrain
    })
  }

  const agySessionsDir = path.join(orcaUserData, 'agy-sessions')
  try {
    const slotEntries = readdirSync(agySessionsDir, { withFileTypes: true })
    slotEntries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of slotEntries) {
      if (entry.name.startsWith('.')) continue
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      const slotBrain = path.join(agySessionsDir, entry.name, 'brain')
      if (existsSync(slotBrain)) {
        candidates.push({
          source: 'acp',
          path: slotBrain
        })
      }
    }
  } catch {
    // agy-sessions directory may not exist yet on this host.
  }

  // 2. AgY CLI brain root
  const agyCliBase = env.ANTIGRAVITY_APP_DATA_DIR?.trim()
    ? path.resolve(expandHomePath(env.ANTIGRAVITY_APP_DATA_DIR.trim(), homeDir))
    : path.join(homeDir, '.gemini', 'antigravity-cli')
  candidates.push({
    source: 'cli',
    path: path.join(agyCliBase, 'brain')
  })

  // 3. Antigravity App brain root
  candidates.push({
    source: 'app',
    path: path.join(homeDir, '.gemini', 'antigravity', 'brain')
  })

  // 4. Extra comma-separated brain paths from settings
  const extraRaw = options?.extraBrainPaths ?? ''
  if (extraRaw.trim().length > 0) {
    for (const part of extraRaw.split(',')) {
      const expanded = expandHomePath(part, homeDir)
      if (!expanded) continue
      const decoded = safeDecodePath(expanded)
      if (!decoded) continue
      candidates.push({
        source: 'extra',
        path: path.resolve(decoded)
      })
    }
  }

  // Deduplicate by canonical path while keeping highest priority source.
  const seen = new Set<string>()
  const unique: BrainRootConfig[] = []
  for (const item of candidates) {
    const key = canonicalizeFsPath(item.path, platform)
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    unique.push(item)
  }
  return unique
}

async function pathExistsAsync(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath)
    return true
  } catch {
    return false
  }
}

export async function resolveBrainRootsAsync(
  options?: ResolveBrainRootsOptions
): Promise<BrainRootConfig[]> {
  const env = options?.env ?? process.env
  const homeDir = options?.homeDir ?? os.homedir()
  const platform = options?.platform ?? process.platform

  const candidates: BrainRootConfig[] = []

  // 1. Orca ACP & isolated agy-sessions brain roots
  const orcaUserData = resolveOrcaUserDataPath({ env, homeDir, platform })
  candidates.push({
    source: 'acp',
    path: path.join(orcaUserData, 'antigravity-agy-chat', 'antigravity-acp', 'brain')
  })

  const directAcpBrain = path.join(orcaUserData, 'antigravity-acp', 'brain')
  if (await pathExistsAsync(directAcpBrain)) {
    candidates.push({
      source: 'acp',
      path: directAcpBrain
    })
  }

  const agySessionsDir = path.join(orcaUserData, 'agy-sessions')
  try {
    const slotEntries = await readdir(agySessionsDir, { withFileTypes: true })
    slotEntries.sort((a, b) => a.name.localeCompare(b.name))
    const slotBrainPaths: string[] = []
    for (const entry of slotEntries) {
      if (entry.name.startsWith('.')) continue
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
      slotBrainPaths.push(path.join(agySessionsDir, entry.name, 'brain'))
    }
    const existingFlags = await runWithConcurrency(
      slotBrainPaths,
      DISCOVERY_CONCURRENCY,
      (slotBrain) => pathExistsAsync(slotBrain)
    )
    for (let i = 0; i < slotBrainPaths.length; i += 1) {
      if (existingFlags[i]) {
        candidates.push({
          source: 'acp',
          path: slotBrainPaths[i]
        })
      }
    }
  } catch {
    // agy-sessions directory may not exist yet on this host.
  }

  // 2. AgY CLI brain root
  const agyCliBase = env.ANTIGRAVITY_APP_DATA_DIR?.trim()
    ? path.resolve(expandHomePath(env.ANTIGRAVITY_APP_DATA_DIR.trim(), homeDir))
    : path.join(homeDir, '.gemini', 'antigravity-cli')
  candidates.push({
    source: 'cli',
    path: path.join(agyCliBase, 'brain')
  })

  // 3. Antigravity App brain root
  candidates.push({
    source: 'app',
    path: path.join(homeDir, '.gemini', 'antigravity', 'brain')
  })

  // 4. Extra comma-separated brain paths from settings
  const extraRaw = options?.extraBrainPaths ?? ''
  if (extraRaw.trim().length > 0) {
    for (const part of extraRaw.split(',')) {
      const expanded = expandHomePath(part, homeDir)
      if (!expanded) continue
      const decoded = safeDecodePath(expanded)
      if (!decoded) continue
      candidates.push({
        source: 'extra',
        path: path.resolve(decoded)
      })
    }
  }

  // Deduplicate by canonical path while keeping highest priority source.
  const canonicalKeys = await runWithConcurrency(
    candidates,
    DISCOVERY_CONCURRENCY,
    (item) => canonicalizeFsPathAsync(item.path, platform)
  )
  const seen = new Set<string>()
  const unique: BrainRootConfig[] = []
  for (let i = 0; i < candidates.length; i += 1) {
    const key = canonicalKeys[i]
    if (!key || seen.has(key)) {
      continue
    }
    seen.add(key)
    unique.push(candidates[i])
  }
  return unique
}

export function doesPathMatchWorkspace(
  memberWorkspacePath: string | null,
  focusedCanonicalPath: string | null,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!memberWorkspacePath || !focusedCanonicalPath) {
    return false
  }
  const memberCanon = canonicalizeFsPath(memberWorkspacePath, platform)
  if (!memberCanon) {
    return false
  }
  if (memberCanon === focusedCanonicalPath) {
    return true
  }
  const root = path.parse(focusedCanonicalPath).root.toLowerCase()
  if (focusedCanonicalPath === root) {
    return false
  }
  const sep = platform === 'win32' ? '\\' : '/'
  const prefix = focusedCanonicalPath.endsWith(sep)
    ? focusedCanonicalPath
    : `${focusedCanonicalPath}${sep}`
  return memberCanon.startsWith(prefix)
}

export async function resolveFocusedWorkspace(
  orca: OrcaWorkerApi,
  overrideContext?: {
    workspaceId?: string
    branch: string
    displayName: string
    terminals: { id: string; title?: string }[]
  } | null
): Promise<{ workspace: FocusedWorkspaceInfo; warnings: string[] }> {
  const warnings: string[] = []

  let context = overrideContext
  if (context === undefined) {
    if (orca.host.has('workspace.readContext')) {
      try {
        context = await orca.host.call('workspace.readContext')
      } catch (err: unknown) {
        warnings.push(
          `workspace.readContext failed: ${err instanceof Error ? err.message : String(err)}`
        )
        context = null
      }
    } else {
      context = null
    }
  }

  const workspaceId =
    context && typeof context.workspaceId === 'string' && context.workspaceId.trim().length > 0
      ? context.workspaceId.trim()
      : null
  const displayName = context?.displayName ?? null
  const branch = context?.branch ?? null

  let workspacePath: string | null = null
  if (workspaceId && orca.host.has('workspace.list')) {
    try {
      const listRes = await orca.host.call('workspace.list')
      const matched = listRes.workspaces.find((ws) => ws.id === workspaceId)
      if (matched && typeof matched.path === 'string' && matched.path.trim().length > 0) {
        workspacePath = safeDecodePath(matched.path)
      }
    } catch (err: unknown) {
      warnings.push(`workspace.list failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const canonicalPath = workspacePath ? await canonicalizeFsPathAsync(workspacePath) : null
  return {
    workspace: {
      workspaceId,
      displayName,
      branch,
      path: workspacePath,
      canonicalPath
    },
    warnings
  }
}

export async function collectSessionCorrelation(
  orca: OrcaWorkerApi,
  workspaceId: string | null,
  recentEvents: readonly RecentAgentStatusEvent[]
): Promise<SessionCorrelation> {
  const focusedSessionIds = new Set<string>()
  const liveRunningSessionIds = new Set<string>()
  const openAgentSessionIds = new Set<string>()
  const lastEventAtBySession = new Map<string, number>()
  const hostStateTsBySession = new Map<string, number>()
  const warnings: string[] = []

  // 1. agents.list — pass { workspaceId } ONLY if host API minor >= 10.
  //    On host API >= 1.10 the response is already filtered to `workspaceId` even when items
  //    omit `workspaceId`; on older unscoped APIs, never assume `agentWorkspaceId === null`
  //    belongs to the focused workspace.
  if (orca.host.has('agents.list')) {
    try {
      const canPassWorkspaceId =
        orca.api.major > 1 || (orca.api.major === 1 && orca.api.minor >= 10)
      const scopedByHostQuery = Boolean(canPassWorkspaceId && workspaceId)
      const agentsRes = scopedByHostQuery
        ? await orca.host.call('agents.list', { workspaceId: workspaceId as string })
        : await orca.host.call('agents.list')

      for (const agent of agentsRes.agents) {
        const agentKind = typeof agent.agent === 'string' ? agent.agent.toLowerCase() : ''
        if (agentKind !== 'antigravity') {
          continue
        }
        const sessionId =
          typeof agent.sessionId === 'string' && agent.sessionId.trim().length > 0
            ? agent.sessionId.trim()
            : null
        if (!sessionId) {
          continue
        }
        const agentWorkspaceId =
          isRecord(agent) &&
          typeof agent.workspaceId === 'string' &&
          agent.workspaceId.trim().length > 0
            ? agent.workspaceId.trim()
            : null
        const matchesFocusedAgent =
          workspaceId !== null &&
          (agentWorkspaceId !== null
            ? agentWorkspaceId === workspaceId
            : scopedByHostQuery)
        if (matchesFocusedAgent) {
          focusedSessionIds.add(sessionId)
          openAgentSessionIds.add(sessionId)
        }
        if (
          typeof agent.stateStartedAt === 'number' &&
          Number.isFinite(agent.stateStartedAt) &&
          agent.stateStartedAt > 0
        ) {
          const prevTs = hostStateTsBySession.get(sessionId) ?? 0
          if (agent.stateStartedAt > prevTs) {
            hostStateTsBySession.set(sessionId, agent.stateStartedAt)
          }
        }
        if (agent.state === 'working' || agent.state === 'waiting' || agent.state === 'blocked') {
          liveRunningSessionIds.add(sessionId)
        }
      }
    } catch (err: unknown) {
      warnings.push(`agents.list failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // 2. agent.listSessions — query latest 50 sessions for focused workspace (if available).
  if (orca.host.has('agent.listSessions')) {
    try {
      const sessionsRes = workspaceId
        ? await orca.host.call('agent.listSessions', { workspaceId, limit: 50 })
        : await orca.host.call('agent.listSessions', { limit: 50 })

      for (const session of sessionsRes.sessions) {
        if (session.agent.toLowerCase() !== 'antigravity') {
          continue
        }
        const sessionId = session.sessionId.trim()
        if (!sessionId) {
          continue
        }
        // Never mark workspaceId=null sessions as focused indiscriminately when no workspace is focused.
        const matchesFocused = workspaceId !== null && session.workspaceId === workspaceId
        if (matchesFocused) {
          focusedSessionIds.add(sessionId)
        }
        if (
          typeof session.updatedAt === 'number' &&
          Number.isFinite(session.updatedAt) &&
          session.updatedAt > 0
        ) {
          const prevTs = hostStateTsBySession.get(sessionId) ?? 0
          if (session.updatedAt > prevTs) {
            hostStateTsBySession.set(sessionId, session.updatedAt)
          }
        }
        if (session.running) {
          liveRunningSessionIds.add(sessionId)
        }
      }
    } catch (err: unknown) {
      warnings.push(
        `agent.listSessions failed: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }

  // 3. Fold in recent agent.status.changed events (latest state per sessionId wins),
  //    reconciling timestamps so obsolete events never overwrite newer host state and
  //    `done` transitions never bump lastEventAtBySession over active chats.
  const latestBySession = new Map<string, RecentAgentStatusEvent>()
  for (const evt of recentEvents) {
    const sid = evt.sessionId?.trim()
    if (!sid) continue
    const prev = latestBySession.get(sid)
    if (!prev || evt.receivedAt >= prev.receivedAt) {
      latestBySession.set(sid, evt)
    }
  }
  for (const [sid, evt] of latestBySession.entries()) {
    const matchesFocused =
      workspaceId !== null &&
      (evt.workspaceId === workspaceId || evt.workspaceListId === workspaceId)
    if (matchesFocused) {
      focusedSessionIds.add(sid)
    }
    const hostTs = hostStateTsBySession.get(sid)
    const isObsolete = hostTs !== undefined && evt.receivedAt < hostTs
    if (isObsolete) {
      continue
    }
    if (evt.state === 'working' || evt.state === 'waiting' || evt.state === 'blocked') {
      liveRunningSessionIds.add(sid)
      if (matchesFocused) {
        lastEventAtBySession.set(sid, evt.receivedAt)
      }
    } else if (evt.state === 'done') {
      liveRunningSessionIds.delete(sid)
    }
  }

  return {
    focusedSessionIds,
    liveRunningSessionIds,
    openAgentSessionIds,
    lastEventAtBySession,
    warnings
  }
}

interface FileStatMeta {
  mtimeMs: number
  ctimeMs: number
  size: number
}

const SWARM_CACHE_ACTIVE_TTL_MS = 60_000

async function statFileMeta(filePath: string): Promise<FileStatMeta | null> {
  try {
    const fileStat = await stat(filePath)
    return { mtimeMs: fileStat.mtimeMs, ctimeMs: fileStat.ctimeMs, size: fileStat.size }
  } catch {
    return null
  }
}

async function readTextSafe(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}

function formatFileMetaSig(meta: FileStatMeta | null): string {
  return meta ? `${meta.mtimeMs}:${meta.ctimeMs}:${meta.size}` : '-'
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let nextIndex = 0

  async function loop(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex
      nextIndex += 1
      results[current] = await worker(items[current])
    }
  }

  const runners: Promise<void>[] = []
  const count = Math.min(concurrency, items.length)
  for (let i = 0; i < count; i += 1) {
    runners.push(loop())
  }
  await Promise.all(runners)
  return results
}

function buildDiscoveredRecordFromEntry(
  entry: ParsedSwarmCacheEntry,
  workspace: FocusedWorkspaceInfo,
  correlation: SessionCorrelation,
  nowMs: number,
  activeStaleMs: number,
  platform: NodeJS.Platform
): DiscoveredSwarmRecord {
  let matchedBySession = false
  let hasLiveSession = false
  let hasOpenSession = false
  let lastEventAtMs = 0
  for (const id of entry.candidateIds) {
    if (correlation.focusedSessionIds.has(id)) {
      matchedBySession = true
      if (
        correlation.liveRunningSessionIds.has(id) ||
        Boolean(correlation.openAgentSessionIds?.has(id))
      ) {
        hasOpenSession = true
      }
    }
    if (correlation.liveRunningSessionIds.has(id)) {
      hasLiveSession = true
    }
    const evtTime = correlation.lastEventAtBySession.get(id) ?? 0
    if (evtTime > lastEventAtMs) {
      lastEventAtMs = evtTime
    }
  }

  let matchedByPath = false
  if (!matchedBySession && workspace.canonicalPath) {
    for (const member of entry.members) {
      if (doesPathMatchWorkspace(member.workspacePath, workspace.canonicalPath, platform)) {
        matchedByPath = true
        break
      }
    }
  }

  const matchesWorkspace = matchedBySession || matchedByPath
  const isFreshOnDisk = entry.updatedAtMs > 0 && nowMs - entry.updatedAtMs <= activeStaleMs
  const isActive =
    !entry.allKilled && (hasLiveSession || (entry.activeWorkerCount > 0 && isFreshOnDisk))

  const summary: SwarmSummaryItem = {
    swarmId: entry.swarmId,
    title: entry.title,
    runKind: 'swarm',
    source: entry.source,
    brainRoot: entry.brainRoot,
    createdAt: entry.createdAt,
    updatedAtMs: entry.updatedAtMs,
    isActive,
    matchesWorkspace,
    activeWorkerCount: entry.activeWorkerCount,
    totalWorkerCount: entry.totalWorkerCount,
    messageCount: entry.totalMessageCount
  }

  const members: SwarmMember[] = entry.members.map((member) =>
    member.memberOrigin ? member : { ...member, memberOrigin: 'swarm' }
  )

  const detail: SwarmDetail = {
    swarmId: entry.swarmId,
    title: entry.title,
    runKind: 'swarm',
    source: entry.source,
    brainRoot: entry.brainRoot,
    createdAt: entry.createdAt,
    updatedAtMs: entry.updatedAtMs,
    isActive,
    matchesWorkspace,
    plan: entry.plan,
    members,
    messages: entry.messages,
    totalMessageCount: entry.totalMessageCount,
    messagesTruncated: entry.messagesTruncated,
    narrator: entry.narrator,
    screenshots: entry.screenshots
  }

  return {
    swarmDir: entry.swarmDir,
    swarmMetaDir: entry.swarmMetaDir,
    viewDir: entry.viewDir,
    lastEventAtMs,
    hasOpenSession,
    detail,
    summary
  }
}

async function parseSwarmCandidate(
  root: BrainRootConfig,
  entryName: string,
  workspace: FocusedWorkspaceInfo,
  correlation: SessionCorrelation,
  nowMs: number,
  activeStaleMs: number,
  platform: NodeJS.Platform,
  cache?: SwarmDiscoveryCache
): Promise<DiscoveredSwarmRecord | null> {
  const swarmDir = path.join(root.path, entryName)
  const swarmMetaDir = path.join(swarmDir, '.system_generated', 'swarm')
  const viewDir = path.join(swarmDir, '.system_generated', 'swarm_view')
  const swarmJsonPath = path.join(swarmMetaDir, 'swarm.json')
  const membersPath = path.join(swarmMetaDir, 'members.json')
  const planPath = path.join(swarmMetaDir, 'plan.json')
  const boardPath = path.join(swarmMetaDir, 'board.jsonl')
  const viewPath = path.join(viewDir, 'view.json')

  const swarmStat = await statFileMeta(swarmJsonPath)
  if (!swarmStat) {
    cache?.delete(swarmDir)
    return null
  }

  const [membersStat, planStat, boardStat, viewStat] = await Promise.all([
    statFileMeta(membersPath),
    statFileMeta(planPath),
    statFileMeta(boardPath),
    statFileMeta(viewPath)
  ])

  const signature = [
    root.source,
    formatFileMetaSig(swarmStat),
    formatFileMetaSig(membersStat),
    formatFileMetaSig(planStat),
    formatFileMetaSig(boardStat),
    formatFileMetaSig(viewStat)
  ].join('|')

  const cached = cache?.get(swarmDir)
  const cacheStillFresh =
    cached &&
    cached.signature === signature &&
    (cached.allKilled || nowMs - cached.cachedAtMs <= SWARM_CACHE_ACTIVE_TTL_MS)
  if (cacheStillFresh) {
    return buildDiscoveredRecordFromEntry(
      cached,
      workspace,
      correlation,
      nowMs,
      activeStaleMs,
      platform
    )
  }

  const [swarmJsonText, membersText, planText, boardText, viewText] = await Promise.all([
    readTextSafe(swarmJsonPath),
    membersStat ? readTextSafe(membersPath) : Promise.resolve(null),
    planStat ? readTextSafe(planPath) : Promise.resolve(null),
    boardStat ? readTextSafe(boardPath) : Promise.resolve(null),
    viewStat ? readTextSafe(viewPath) : Promise.resolve(null)
  ])

  if (!swarmJsonText) {
    cache?.delete(swarmDir)
    return null
  }

  const meta = parseSwarmJson(swarmJsonText, entryName)
  if (!meta) {
    cache?.delete(swarmDir)
    return null
  }

  const parsedMembers = membersText
    ? parseMembersJson(membersText)
    : { title: null, members: [] }
  const plan = planText ? parsePlanJson(planText) : null
  const membersWithBriefs: SwarmMember[] = parsedMembers.members.map((member) => {
    const planTask = plan?.tasks[member.name]
    if (!member.taskBrief && typeof planTask === 'string' && planTask.trim().length > 0) {
      return { ...member, taskBrief: planTask.trim(), memberOrigin: 'swarm' }
    }
    return { ...member, memberOrigin: 'swarm' }
  })
  const parsedBoard = boardText
    ? parseBoardJsonl(boardText)
    : { messages: [], totalMessageCount: 0, messagesTruncated: false, skippedLines: 0 }
  const screenshots = extractBoardScreenshots(parsedBoard.messages)
  const narrator = viewText ? parseNarratorViewJson(viewText) : null

  const mtimes = [
    swarmStat.mtimeMs,
    membersStat?.mtimeMs ?? 0,
    planStat?.mtimeMs ?? 0,
    boardStat?.mtimeMs ?? 0,
    viewStat?.mtimeMs ?? 0
  ]
  const maxMtimeMs = Math.max(...mtimes)
  const createdAtMs = meta.createdAt ? Date.parse(meta.createdAt) : Number.NaN
  const updatedAtMs =
    maxMtimeMs > 0
      ? Math.round(maxMtimeMs)
      : Number.isFinite(createdAtMs)
        ? Math.round(createdAtMs)
        : 0

  const workers = parsedMembers.members.filter((m) => m.role !== 'coordinator')
  const totalWorkerCount = workers.length
  const activeWorkerCount = workers.filter(
    (m) => !m.killed && (m.phase === 'working' || m.phase === 'waiting' || m.phase === 'running')
  ).length

  // Evaluate worker kill state when workers exist so swarms whose workers are all killed
  // do not stay "Live 0/N" merely because the coordinator remains RUNNING.
  const allKilled =
    totalWorkerCount > 0
      ? workers.every((m) => m.killed || m.phase === 'killed')
      : parsedMembers.members.length > 0 &&
        parsedMembers.members.every((m) => m.killed || m.phase === 'killed')

  const candidateIdSet = new Set<string>([meta.swarmId, entryName])
  for (const member of parsedMembers.members) {
    if (member.conversationId) {
      candidateIdSet.add(member.conversationId)
    }
  }

  const title =
    parsedMembers.title ??
    (plan && plan.goalTitle.trim().length > 0 ? plan.goalTitle.trim() : null) ??
    `Swarm ${meta.swarmId.slice(0, 8)}`

  const entry: ParsedSwarmCacheEntry = {
    signature,
    cachedAtMs: nowMs,
    swarmDir,
    swarmMetaDir,
    viewDir,
    source: root.source,
    brainRoot: root.path,
    swarmId: meta.swarmId,
    createdAt: meta.createdAt,
    updatedAtMs,
    title,
    plan,
    members: membersWithBriefs,
    messages: parsedBoard.messages,
    totalMessageCount: parsedBoard.totalMessageCount,
    messagesTruncated: parsedBoard.messagesTruncated,
    narrator,
    screenshots,
    totalWorkerCount,
    activeWorkerCount,
    allKilled,
    candidateIds: Array.from(candidateIdSet)
  }

  cache?.set(swarmDir, entry)

  return buildDiscoveredRecordFromEntry(
    entry,
    workspace,
    correlation,
    nowMs,
    activeStaleMs,
    platform
  )
}

export async function discoverSwarms(params: {
  roots: readonly BrainRootConfig[]
  workspace: FocusedWorkspaceInfo
  correlation: SessionCorrelation
  nowMs?: number
  activeStaleMs?: number
  platform?: NodeJS.Platform
  cache?: SwarmDiscoveryCache
}): Promise<DiscoveryResult> {
  const nowMs = params.nowMs ?? Date.now()
  const activeStaleMs = params.activeStaleMs ?? DEFAULT_ACTIVE_STALE_MS
  const platform = params.platform ?? process.platform
  const warnings: string[] = [...params.correlation.warnings]

  const scanTasks: { root: BrainRootConfig; entryName: string }[] = []
  const scannedRootPaths = new Set<string>()
  const seenSwarmDirs = new Set<string>()

  for (const root of params.roots) {
    try {
      const entries = await readdir(root.path, { withFileTypes: true })
      scannedRootPaths.add(root.path)
      for (const entry of entries) {
        if (entry.name.startsWith('.')) {
          continue
        }
        if (entry.isDirectory() || entry.isSymbolicLink()) {
          scanTasks.push({ root, entryName: entry.name })
          seenSwarmDirs.add(path.join(root.path, entry.name))
        }
      }
    } catch (err: unknown) {
      const errCode = isRecord(err) && typeof err.code === 'string' ? err.code : null
      if (errCode !== 'ENOENT' || root.source === 'extra') {
        warnings.push(
          `Cannot scan ${root.source} brain root (${root.path}): ${errCode ?? (err instanceof Error ? err.message : String(err))}`
        )
      }
    }
  }

  if (params.cache) {
    const configuredRootPaths = new Set(params.roots.map((r) => r.path))
    for (const [swarmDir, cached] of params.cache.entries()) {
      if (
        !configuredRootPaths.has(cached.brainRoot) ||
        (scannedRootPaths.has(cached.brainRoot) && !seenSwarmDirs.has(swarmDir))
      ) {
        params.cache.delete(swarmDir)
      }
    }
  }

  const rawDiscovered = await runWithConcurrency(scanTasks, DISCOVERY_CONCURRENCY, (task) =>
    parseSwarmCandidate(
      task.root,
      task.entryName,
      params.workspace,
      params.correlation,
      nowMs,
      activeStaleMs,
      platform,
      params.cache
    )
  )

  const bySwarmId = new Map<string, DiscoveredSwarmRecord>()
  for (const record of rawDiscovered) {
    if (!record) continue
    const existing = bySwarmId.get(record.detail.swarmId)
    if (!existing) {
      bySwarmId.set(record.detail.swarmId, record)
      continue
    }
    const preferNew =
      record.detail.updatedAtMs > existing.detail.updatedAtMs ||
      (record.detail.updatedAtMs === existing.detail.updatedAtMs &&
        SOURCE_PRIORITY[record.detail.source] < SOURCE_PRIORITY[existing.detail.source])
    if (preferNew) {
      bySwarmId.set(record.detail.swarmId, record)
    }
  }

  await discoverParallelRuns({
    roots: params.roots,
    bySwarmId,
    workspace: params.workspace,
    correlation: params.correlation,
    nowMs,
    activeStaleMs,
    platform,
    sourcePriority: SOURCE_PRIORITY
  })

  const swarms = Array.from(bySwarmId.values())
  swarms.sort((a, b) => {
    if (a.summary.matchesWorkspace !== b.summary.matchesWorkspace) {
      return a.summary.matchesWorkspace ? -1 : 1
    }
    if (a.summary.isActive !== b.summary.isActive) {
      return a.summary.isActive ? -1 : 1
    }
    if (a.summary.updatedAtMs !== b.summary.updatedAtMs) {
      return b.summary.updatedAtMs - a.summary.updatedAtMs
    }
    return a.summary.swarmId.localeCompare(b.summary.swarmId)
  })

  // Guarantee focused-workspace quota first before filling remaining slots up to MAX_RECENT_SWARMS
  // with runs from other workspaces, so other projects never evict the current workspace history.
  const focusedRuns: SwarmSummaryItem[] = []
  const otherRuns: SwarmSummaryItem[] = []
  for (const item of swarms) {
    if (item.summary.matchesWorkspace) {
      focusedRuns.push(item.summary)
    } else {
      otherRuns.push(item.summary)
    }
  }
  const recentSwarms = [...focusedRuns, ...otherRuns].slice(0, MAX_RECENT_SWARMS)

  return {
    swarms,
    recentSwarms,
    warnings
  }
}
