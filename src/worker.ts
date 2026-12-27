import { execFile } from 'node:child_process'
import { existsSync, watch, type FSWatcher } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Disposable, JsonValue, OrcaWorkerApi } from 'orca/worker'
import type {
  MemberTranscriptResponse,
  ScreenshotDataResponse,
  SwarmPanelSnapshot
} from './protocol'
import {
  collectSessionCorrelation,
  DEFAULT_ACTIVE_STALE_MS,
  discoverSwarms,
  RECENTLY_FINISHED_WINDOW_MS,
  resolveBrainRootsAsync,
  resolveFocusedWorkspace,
  resolveOrcaUserDataPath,
  type BrainRootConfig,
  type DiscoveredSwarmRecord,
  type RecentAgentStatusEvent,
  type SwarmDiscoveryCache
} from './discovery'
import {
  enforceSnapshotBudget,
  isRecord,
  MAX_SNAPSHOT_BYTES,
  readNonEmptyString,
  safeDecodePath,
  safeJsonParse
} from './parser'
import { getMemberTranscript } from './transcript'
import {
  clearAllSubagentCaches,
  discoverFocusedSoloActivity,
  invalidateSubagentDbCache
} from './subagents'

export { RECENTLY_FINISHED_WINDOW_MS }

export const PLUGIN_ID = 'agy-swarm-panel'
export const FALLBACK_PLUGIN_KEY = 'local.agy-swarm-panel'
export const DEFAULT_ORCA_MAC_CLI = '/Applications/Orca.app/Contents/Resources/bin/orca'
export const MIN_POLL_INTERVAL_MS = 1000
export const MAX_POLL_INTERVAL_MS = 15000
export const DEFAULT_POLL_INTERVAL_MS = 2000
const WATCH_DEBOUNCE_MS = 150
const RECENT_EVENT_TTL_MS = 10 * 60 * 1000
const MAX_RECENT_EVENTS = 100
const MAX_STATUS_BAR_TEXT_CHARS = 64
const MAX_STATUS_BAR_TOOLTIP_CHARS = 256
const MAX_WATCHED_SLOT_ROOTS = 8
const VALID_PLUGIN_KEY_RE = /^[a-zA-Z0-9._-]+$/
export const AUTO_OPENED_SWARM_IDS_STORAGE_KEY = 'autoOpenedSwarmIds'
export const MAX_PERSISTED_AUTO_OPENED_IDS = 50
export const AUTO_OPEN_MAX_ATTEMPTS = 3
export const AUTO_OPEN_BASE_BACKOFF_MS = 5_000
export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024
const MAX_NOTIFIED_KEYS = 200
const MAX_NOTIFICATION_SUMMARY_CHARS = 140

const ALLOWED_SCREENSHOT_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

export interface PluginSettings {
  autoOpenOnSwarmStart: boolean
  hideStatusBarWhenInactive: boolean
  pollIntervalMs: number
  keepFinishedSwarmVisible: boolean
  showOtherWorkspaces: boolean
  notifyOnSwarmEvents: boolean
  extraBrainPaths: string
}

export interface CliRunResult {
  stdout: string
  stderr: string
  exitCode: number
}

export type CliRunner = (command: string, args: readonly string[]) => Promise<CliRunResult>

export interface WorkerRuntimeOverrides {
  cliRunner?: CliRunner
  brainRoots?: readonly BrainRootConfig[]
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
  now?: () => number
  activeStaleMs?: number
  modulePath?: string
  disableWatchers?: boolean
  disablePolling?: boolean
}

let runtimeOverrides: WorkerRuntimeOverrides = {}

export function configureWorkerRuntimeForTest(overrides: WorkerRuntimeOverrides): void {
  runtimeOverrides = { ...overrides }
}

export function resetWorkerRuntimeForTest(): void {
  runtimeOverrides = {}
}

export function clampPollIntervalMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_POLL_INTERVAL_MS
  }
  const rounded = Math.round(value)
  return Math.max(MIN_POLL_INTERVAL_MS, Math.min(MAX_POLL_INTERVAL_MS, rounded))
}

export function parsePluginSettings(raw: Record<string, JsonValue> | undefined): PluginSettings {
  const autoOpenOnSwarmStart =
    typeof raw?.autoOpenOnSwarmStart === 'boolean' ? raw.autoOpenOnSwarmStart : false
  const hideStatusBarWhenInactive =
    typeof raw?.hideStatusBarWhenInactive === 'boolean' ? raw.hideStatusBarWhenInactive : true
  const pollIntervalMs = clampPollIntervalMs(raw?.pollIntervalMs)
  const keepFinishedSwarmVisible =
    typeof raw?.keepFinishedSwarmVisible === 'boolean' ? raw.keepFinishedSwarmVisible : false
  const showOtherWorkspaces =
    typeof raw?.showOtherWorkspaces === 'boolean' ? raw.showOtherWorkspaces : false
  const notifyOnSwarmEvents =
    typeof raw?.notifyOnSwarmEvents === 'boolean' ? raw.notifyOnSwarmEvents : true
  const extraBrainPaths =
    typeof raw?.extraBrainPaths === 'string' ? raw.extraBrainPaths : ''

  return {
    autoOpenOnSwarmStart,
    hideStatusBarWhenInactive,
    pollIntervalMs,
    keepFinishedSwarmVisible,
    showOtherWorkspaces,
    notifyOnSwarmEvents,
    extraBrainPaths
  }
}

const defaultCliRunner: CliRunner = (command, args) =>
  new Promise((resolve) => {
    execFile(
      command,
      [...args],
      { timeout: 5000, maxBuffer: 512 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          const exitCode = isRecord(err) && typeof err.code === 'number' ? err.code : 1
          resolve({
            stdout: typeof stdout === 'string' ? stdout : '',
            stderr: typeof stderr === 'string' && stderr.length > 0 ? stderr : err.message,
            exitCode
          })
          return
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          exitCode: 0
        })
      }
    )
  })

export function resolveOrcaCliCommand(options?: {
  env?: NodeJS.ProcessEnv
  exists?: (p: string) => boolean
  homeDir?: string
  platform?: NodeJS.Platform
}): string {
  const env = options?.env ?? runtimeOverrides.env ?? process.env
  const exists = options?.exists ?? existsSync
  const homeDir = options?.homeDir ?? runtimeOverrides.homeDir ?? os.homedir()
  const platform = options?.platform ?? runtimeOverrides.platform ?? process.platform

  const fromEnv = env.ORCA_CLI_COMMAND?.trim()
  if (fromEnv) {
    return fromEnv
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || path.join(homeDir, 'AppData', 'Local')
    const winCli = path.join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
    if (exists(winCli)) {
      return winCli
    }
    const programFiles = env.ProgramFiles?.trim() || env.PROGRAMFILES?.trim() || 'C:\\Program Files'
    const programFilesCli = path.join(programFiles, 'orca', 'resources', 'bin', 'orca.exe')
    if (exists(programFilesCli)) {
      return programFilesCli
    }
  }
  if (exists(DEFAULT_ORCA_MAC_CLI)) {
    return DEFAULT_ORCA_MAC_CLI
  }
  return 'orca'
}

function sanitizePluginKey(raw: string | null): string | null {
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0 || !VALID_PLUGIN_KEY_RE.test(trimmed)) {
    return null
  }
  return trimmed
}

export function extractPluginKeyFromPath(modulePath: string): string | null {
  const normalized = modulePath.replace(/\\/g, '/')
  const match = /\/plugins\/([^/]+)\//.exec(normalized)
  if (match && match[1]) {
    return sanitizePluginKey(match[1])
  }
  return null
}

function getCurrentModulePath(): string {
  if (runtimeOverrides.modulePath) {
    return runtimeOverrides.modulePath
  }
  try {
    return fileURLToPath(import.meta.url)
  } catch {
    return ''
  }
}

function extractPluginKeyFromListJson(stdout: string): string | null {
  const parsed = safeJsonParse(stdout)
  let entries: unknown[] = []
  if (Array.isArray(parsed)) {
    entries = parsed
  } else if (isRecord(parsed)) {
    if (Array.isArray(parsed.plugins)) {
      entries = parsed.plugins
    } else if (isRecord(parsed.result) && Array.isArray(parsed.result.plugins)) {
      entries = parsed.result.plugins
    } else if (Array.isArray(parsed.result)) {
      entries = parsed.result
    }
  }

  for (const item of entries) {
    if (!isRecord(item)) continue
    const pluginKey = sanitizePluginKey(readNonEmptyString(item, 'pluginKey', 'key'))
    const id =
      readNonEmptyString(item, 'id') ??
      (isRecord(item.manifest) ? readNonEmptyString(item.manifest, 'id') : null)
    if (id === PLUGIN_ID && pluginKey) {
      return pluginKey
    }
    if (pluginKey && pluginKey.endsWith(`.${PLUGIN_ID}`)) {
      return pluginKey
    }
  }
  return null
}

async function resolveOwnPluginKeyWithStatus(options?: {
  modulePath?: string
  orcaCli?: string
  cliRunner?: CliRunner
}): Promise<{ pluginKey: string; fromFallback: boolean }> {
  const modulePath = options?.modulePath ?? getCurrentModulePath()
  const fromPath = extractPluginKeyFromPath(modulePath)
  if (fromPath) {
    return { pluginKey: fromPath, fromFallback: false }
  }

  const orcaCli = options?.orcaCli ?? resolveOrcaCliCommand()
  const runner = options?.cliRunner ?? runtimeOverrides.cliRunner ?? defaultCliRunner

  try {
    const res = await runner(orcaCli, ['plugin', 'list', '--json'])
    if (res.exitCode === 0 && res.stdout.trim().length > 0) {
      const discovered = extractPluginKeyFromListJson(res.stdout)
      if (discovered) {
        return { pluginKey: discovered, fromFallback: false }
      }
    }
  } catch {
    // Fall back to local key below without caching it permanently.
  }

  return { pluginKey: FALLBACK_PLUGIN_KEY, fromFallback: true }
}

export async function resolveOwnPluginKey(options?: {
  modulePath?: string
  orcaCli?: string
  cliRunner?: CliRunner
}): Promise<string> {
  const { pluginKey } = await resolveOwnPluginKeyWithStatus(options)
  return pluginKey
}

function computeSnapshotFingerprint(snapshot: SwarmPanelSnapshot): string {
  const { generatedAt: _ignored, ...rest } = snapshot
  return JSON.stringify(rest)
}

interface WorkerRuntime {
  orca: OrcaWorkerApi
  disposed: boolean
  disposables: Disposable[]
  watchers: Map<string, FSWatcher>
  pollTimer: ReturnType<typeof setInterval> | null
  debounceTimer: ReturnType<typeof setTimeout> | null
  settings: PluginSettings
  cachedWorkspaceContext:
    | {
        workspaceId?: string
        branch: string
        displayName: string
        terminals: { id: string; title?: string }[]
      }
    | null
    | undefined
  lastFocusedWorkspaceKey: string | null
  stateRevision: number
  recentAgentEvents: RecentAgentStatusEvent[]
  selectionMode: 'auto' | 'manual'
  selectedSwarmId: string | null
  dismissedFinishedSwarmId: string | null
  hasCompletedInitialRefresh: boolean
  prevActiveSwarmIds: Set<string>
  notifiedKeys: Set<string>
  lastDiscoveredSwarms: DiscoveredSwarmRecord[]
  lastSnapshot: SwarmPanelSnapshot
  lastSnapshotFingerprint: string
  lastStatusBarSignature: string
  autoOpenedSwarmIds: Set<string>
  autoOpenInFlight: Set<string>
  autoOpenFailures: Map<string, { attempts: number; nextRetryAtMs: number }>
  discoveryCache: SwarmDiscoveryCache
  cachedPluginKey: string | null
  refreshInFlight: Promise<SwarmPanelSnapshot> | null
  refreshPending: boolean
  refreshPendingPostIfChanged: boolean
  refreshPendingForcePost: boolean
}

let activeRuntime: WorkerRuntime | null = null

function createEmptySnapshot(nowMs: number, showOtherWorkspaces = false): SwarmPanelSnapshot {
  return {
    generatedAt: nowMs,
    workspace: { workspaceId: null, displayName: null, branch: null, path: null },
    selectionMode: 'auto',
    selectedSwarmId: null,
    activeSwarmId: null,
    activeSwarm: null,
    soloActivity: null,
    isRecentlyFinished: false,
    showOtherWorkspaces,
    recentSwarms: [],
    warnings: []
  }
}

function getNowMs(): number {
  return runtimeOverrides.now ? runtimeOverrides.now() : Date.now()
}

async function getBrainRootsForRuntime(rt: WorkerRuntime): Promise<readonly BrainRootConfig[]> {
  if (runtimeOverrides.brainRoots) {
    return runtimeOverrides.brainRoots
  }
  return resolveBrainRootsAsync({
    extraBrainPaths: rt.settings.extraBrainPaths,
    env: runtimeOverrides.env,
    homeDir: runtimeOverrides.homeDir,
    platform: runtimeOverrides.platform
  })
}

function pruneRecentAgentEvents(rt: WorkerRuntime, nowMs: number): void {
  const cutoff = nowMs - RECENT_EVENT_TTL_MS
  rt.recentAgentEvents = rt.recentAgentEvents.filter((evt) => evt.receivedAt >= cutoff)
  if (rt.recentAgentEvents.length > MAX_RECENT_EVENTS) {
    rt.recentAgentEvents = rt.recentAgentEvents.slice(
      rt.recentAgentEvents.length - MAX_RECENT_EVENTS
    )
  }
}

function computeWorkspaceKey(
  workspaceId: string | null | undefined,
  canonicalPath?: string | null
): string | null {
  const trimmedId = typeof workspaceId === 'string' ? workspaceId.trim() : ''
  if (trimmedId.length > 0) {
    return `id:${trimmedId}`
  }
  const trimmedPath = typeof canonicalPath === 'string' ? canonicalPath.trim() : ''
  if (trimmedPath.length > 0) {
    return `path:${trimmedPath}`
  }
  return null
}

function pickActiveSwarmForWorkspace(
  swarms: readonly DiscoveredSwarmRecord[]
): DiscoveredSwarmRecord | null {
  let best: DiscoveredSwarmRecord | null = null
  for (const item of swarms) {
    if (!item.summary.isActive || !item.summary.matchesWorkspace) {
      continue
    }
    if (!best) {
      best = item
      continue
    }
    if (item.lastEventAtMs !== best.lastEventAtMs) {
      if (item.lastEventAtMs > best.lastEventAtMs) {
        best = item
      }
      continue
    }
    if (item.summary.updatedAtMs !== best.summary.updatedAtMs) {
      if (item.summary.updatedAtMs > best.summary.updatedAtMs) {
        best = item
      }
      continue
    }
    if (item.summary.swarmId.localeCompare(best.summary.swarmId) < 0) {
      best = item
    }
  }
  return best
}

function pickRecentlyFinishedSwarmForWorkspace(
  swarms: readonly DiscoveredSwarmRecord[],
  nowMs: number
): DiscoveredSwarmRecord | null {
  return (
    swarms.find(
      (item) =>
        !item.summary.isActive &&
        item.summary.matchesWorkspace &&
        (item.hasOpenSession ||
          (item.summary.updatedAtMs > 0 &&
            nowMs - item.summary.updatedAtMs <= RECENTLY_FINISHED_WINDOW_MS))
    ) ?? null
  )
}

function rememberNotifiedKey(
  rt: WorkerRuntime,
  key: string,
  activeSwarmIds?: ReadonlySet<string>
): boolean {
  if (rt.notifiedKeys.has(key)) {
    return false
  }
  rt.notifiedKeys.add(key)
  if (rt.notifiedKeys.size > MAX_NOTIFIED_KEYS) {
    // Prefer pruning keys for swarms that are no longer active so active swarm
    // messages never get evicted and re-notified on the next poll.
    if (activeSwarmIds && activeSwarmIds.size > 0) {
      for (const existing of rt.notifiedKeys) {
        if (rt.notifiedKeys.size <= MAX_NOTIFIED_KEYS) break
        const parts = existing.split(':')
        const keySwarmId = parts[1]
        if (keySwarmId && !activeSwarmIds.has(keySwarmId)) {
          rt.notifiedKeys.delete(existing)
        }
      }
    }
    const hardCap = Math.max(MAX_NOTIFIED_KEYS, 1000)
    while (rt.notifiedKeys.size > hardCap) {
      const oldest = rt.notifiedKeys.values().next().value
      if (oldest === undefined) {
        break
      }
      rt.notifiedKeys.delete(oldest)
    }
  }
  return true
}

function formatNotificationSummary(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim()
  if (collapsed.length <= MAX_NOTIFICATION_SUMMARY_CHARS) {
    return collapsed
  }
  return `${collapsed.slice(0, MAX_NOTIFICATION_SUMMARY_CHARS - 1)}…`
}

function dispatchNotification(rt: WorkerRuntime, title: string, body: string): void {
  void rt.orca.host
    .call('notifications.show', { title, body })
    .catch((err: unknown) => {
      if (!rt.disposed) {
        rt.orca.log(
          `notifications.show failed: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    })
}

function processSwarmNotifications(
  rt: WorkerRuntime,
  swarms: readonly DiscoveredSwarmRecord[]
): void {
  // Cold boot: seed baseline state without emitting notifications for historical events.
  if (!rt.hasCompletedInitialRefresh) {
    rt.prevActiveSwarmIds.clear()
    for (const record of swarms) {
      if (record.summary.isActive) {
        rt.prevActiveSwarmIds.add(record.summary.swarmId)
        for (const msg of record.detail.messages) {
          if (msg.kind === 'stall' || msg.kind === 'escalate') {
            rememberNotifiedKey(rt, `msg:${record.summary.swarmId}:${msg.kind}:${msg.seq}`)
          }
        }
      }
    }
    rt.hasCompletedInitialRefresh = true
    return
  }

  const canNotify =
    !rt.disposed &&
    rt.settings.notifyOnSwarmEvents &&
    rt.orca.host.has('notifications.show')

  const nextActiveSwarmIds = new Set<string>()
  for (const record of swarms) {
    if (record.summary.isActive) {
      nextActiveSwarmIds.add(record.summary.swarmId)
    }
  }

  for (const record of swarms) {
    const swarmId = record.summary.swarmId
    const nowActive = record.summary.isActive
    const wasActive = rt.prevActiveSwarmIds.has(swarmId)

    if (nowActive) {
      for (const msg of record.detail.messages) {
        if (msg.kind !== 'stall' && msg.kind !== 'escalate') {
          continue
        }
        const key = `msg:${swarmId}:${msg.kind}:${msg.seq}`
        if (!rememberNotifiedKey(rt, key, nextActiveSwarmIds) || !canNotify) {
          continue
        }
        const title = msg.kind === 'stall' ? 'AgY Swarm · Stall' : 'AgY Swarm · Escalation'
        const summary = formatNotificationSummary(msg.text)
        const body = `${record.summary.title} — ${msg.agent}: ${summary}`
        dispatchNotification(rt, title, body)
      }
    } else if (wasActive) {
      const workers = record.detail.members.filter((m) => m.role !== 'coordinator')
      const workersEnded =
        workers.length > 0
          ? workers.every((m) => m.killed || m.phase === 'killed' || m.phase === 'stopped')
          : record.detail.members.length > 0 &&
            record.detail.members.every((m) => m.killed || m.phase === 'killed' || m.phase === 'stopped')
      if (!workersEnded) {
        continue
      }
      const isParallel = record.detail.runKind === 'parallel'
      const key = isParallel
        ? `done:${swarmId}:${record.summary.totalWorkerCount}`
        : `done:${swarmId}`
      if (rememberNotifiedKey(rt, key, nextActiveSwarmIds) && canNotify) {
        const title = isParallel ? 'AgY Parallel · Finished' : 'AgY Swarm · Finished'
        const body = isParallel
          ? `${record.summary.title} (${record.summary.totalWorkerCount} subagents done)`
          : `${record.summary.title} (${record.summary.totalWorkerCount} workers, ${record.detail.totalMessageCount} msgs)`
        dispatchNotification(rt, title, body)
      }
    }
  }

  rt.prevActiveSwarmIds = nextActiveSwarmIds
}

function truncateStatusBarField(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value
  }
  return `${value.slice(0, Math.max(1, maxChars - 1))}…`
}

export function computeStatusBarPayload(
  activeSwarm: DiscoveredSwarmRecord | null,
  settings: PluginSettings
): {
  id: 'swarm-status'
  visible: boolean
  icon?: 'layers'
  text?: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
  tooltip?: string
} {
  if (!activeSwarm) {
    if (settings.hideStatusBarWhenInactive) {
      return { id: 'swarm-status', visible: false }
    }
    return {
      id: 'swarm-status',
      visible: true,
      icon: 'layers',
      text: 'Solo',
      tone: 'neutral',
      tooltip: 'Open AgY Swarm Panel (Solo chat — no active Swarm or parallel subagents)'
    }
  }

  const allWorkers = activeSwarm.detail.members.filter((m) => m.role !== 'coordinator')
  const hasTurnScopedWorkers = allWorkers.some((m) => m.inCurrentTurn !== undefined)
  const waveWorkers = hasTurnScopedWorkers
    ? allWorkers.filter((m) => m.inCurrentTurn !== false)
    : allWorkers
  const workers = waveWorkers.length > 0 ? waveWorkers : allWorkers
  const workingCount = workers.filter(
    (m) => !m.killed && (m.phase === 'working' || m.phase === 'running')
  ).length
  const waitingCount = workers.filter((m) => !m.killed && m.phase === 'waiting').length
  const totalWorkers = workers.length
  const isFinishing =
    activeSwarm.detail.isActive &&
    workingCount === 0 &&
    activeSwarm.detail.orchestratorState === 'running'

  const latestMsg =
    activeSwarm.detail.messages.length > 0
      ? activeSwarm.detail.messages[activeSwarm.detail.messages.length - 1]
      : null

  let tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' = 'success'
  if (latestMsg && (latestMsg.kind === 'stall' || latestMsg.kind === 'escalate')) {
    tone = 'warning'
  } else if (workingCount > 0 || isFinishing) {
    tone = 'accent'
  }

  const isParallel = activeSwarm.detail.runKind === 'parallel'
  const modeLabel = isParallel ? 'Parallel' : 'Swarm'

  const text = truncateStatusBarField(
    isFinishing
      ? `${modeLabel} · Finishing`
      : totalWorkers > 0
        ? `${modeLabel} ${workingCount}/${totalWorkers}`
        : `${modeLabel} Active`,
    MAX_STATUS_BAR_TEXT_CHARS
  )
  const tooltip = truncateStatusBarField(
    isFinishing
      ? isParallel
        ? `Parallel · ${activeSwarm.detail.title} — Orchestrator finishing (${totalWorkers} subagents)`
        : `Swarm · ${activeSwarm.detail.title} — Orchestrator finishing (${activeSwarm.detail.totalMessageCount} msgs)`
      : isParallel
        ? `Parallel · ${activeSwarm.detail.title} — ${workingCount} working, ${waitingCount} waiting (${totalWorkers} subagents)`
        : `Swarm · ${activeSwarm.detail.title} — ${workingCount} working, ${waitingCount} waiting (${activeSwarm.detail.totalMessageCount} msgs)`,
    MAX_STATUS_BAR_TOOLTIP_CHARS
  )

  return {
    id: 'swarm-status',
    visible: true,
    icon: 'layers',
    text,
    tone,
    tooltip
  }
}

async function updateStatusBar(
  rt: WorkerRuntime,
  activeSwarm: DiscoveredSwarmRecord | null
): Promise<void> {
  if (rt.disposed || !rt.orca.host.has('statusBar.update')) {
    return
  }
  const payload = computeStatusBarPayload(activeSwarm, rt.settings)
  const signature = JSON.stringify(payload)
  if (signature === rt.lastStatusBarSignature) {
    return
  }
  try {
    await rt.orca.host.call('statusBar.update', payload)
    if (!rt.disposed) {
      rt.lastStatusBarSignature = signature
    }
  } catch (err: unknown) {
    rt.orca.log(
      `statusBar.update failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

async function openSwarmPanelViaCli(
  rt: WorkerRuntime
): Promise<{ opened: boolean; pluginKey: string; error?: string }> {
  const orcaCli = resolveOrcaCliCommand()
  const runner = runtimeOverrides.cliRunner ?? defaultCliRunner

  let pluginKey = rt.cachedPluginKey
  if (!pluginKey) {
    const resolved = await resolveOwnPluginKeyWithStatus({ orcaCli, cliRunner: runner })
    pluginKey = resolved.pluginKey
    if (!resolved.fromFallback) {
      rt.cachedPluginKey = pluginKey
    }
  }

  const validatedKey = sanitizePluginKey(pluginKey)
  if (!validatedKey) {
    const errMsg = `Invalid plugin key: ${pluginKey}`
    rt.orca.log(`Auto/command open panel aborted: ${errMsg}`)
    return { opened: false, pluginKey, error: errMsg }
  }

  try {
    const res = await runner(orcaCli, ['plugin', 'open', validatedKey, '--panel', 'swarm'])
    if (res.exitCode !== 0) {
      const errMsg = res.stderr.trim() || `exit code ${res.exitCode}`
      rt.orca.log(`Auto/command open panel failed (${validatedKey}): ${errMsg}`)
      return { opened: false, pluginKey: validatedKey, error: errMsg }
    }
    return { opened: true, pluginKey: validatedKey }
  } catch (err: unknown) {
    const errMsg = err instanceof Error ? err.message : String(err)
    rt.orca.log(`Auto/command open panel threw (${validatedKey}): ${errMsg}`)
    return { opened: false, pluginKey: validatedKey, error: errMsg }
  }
}

async function loadAutoOpenedSwarmIds(rt: WorkerRuntime): Promise<void> {
  try {
    const stored = await rt.orca.storage.get(AUTO_OPENED_SWARM_IDS_STORAGE_KEY)
    if (!Array.isArray(stored)) {
      return
    }
    const validIds: string[] = []
    for (const item of stored) {
      if (typeof item === 'string' && item.trim().length > 0) {
        validIds.push(item.trim())
      }
    }
    const bounded =
      validIds.length > MAX_PERSISTED_AUTO_OPENED_IDS
        ? validIds.slice(validIds.length - MAX_PERSISTED_AUTO_OPENED_IDS)
        : validIds
    rt.autoOpenedSwarmIds = new Set(bounded)
  } catch (err: unknown) {
    rt.orca.log(
      `storage.get(${AUTO_OPENED_SWARM_IDS_STORAGE_KEY}) failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

async function persistAutoOpenedSwarmIds(rt: WorkerRuntime): Promise<void> {
  const all = Array.from(rt.autoOpenedSwarmIds)
  const bounded =
    all.length > MAX_PERSISTED_AUTO_OPENED_IDS
      ? all.slice(all.length - MAX_PERSISTED_AUTO_OPENED_IDS)
      : all
  if (bounded.length !== all.length) {
    rt.autoOpenedSwarmIds = new Set(bounded)
  }
  try {
    await rt.orca.storage.set(AUTO_OPENED_SWARM_IDS_STORAGE_KEY, bounded)
  } catch (err: unknown) {
    rt.orca.log(
      `storage.set(${AUTO_OPENED_SWARM_IDS_STORAGE_KEY}) failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }
}

async function maybeAutoOpenSwarmPanel(
  rt: WorkerRuntime,
  activeSwarm: DiscoveredSwarmRecord | null
): Promise<void> {
  if (rt.disposed || !rt.settings.autoOpenOnSwarmStart) {
    return
  }
  if (!activeSwarm || !activeSwarm.summary.isActive) {
    return
  }
  const swarmId = activeSwarm.summary.swarmId
  if (rt.autoOpenedSwarmIds.has(swarmId) || rt.autoOpenInFlight.has(swarmId)) {
    return
  }
  const failState = rt.autoOpenFailures.get(swarmId)
  if (
    failState &&
    (failState.attempts >= AUTO_OPEN_MAX_ATTEMPTS || getNowMs() < failState.nextRetryAtMs)
  ) {
    return
  }
  rt.autoOpenInFlight.add(swarmId)
  try {
    const result = await openSwarmPanelViaCli(rt)
    if (rt.disposed) {
      return
    }
    if (result.opened) {
      rt.autoOpenFailures.delete(swarmId)
      rt.autoOpenedSwarmIds.add(swarmId)
      await persistAutoOpenedSwarmIds(rt)
    } else {
      const attempts = (failState?.attempts ?? 0) + 1
      const backoffMs = AUTO_OPEN_BASE_BACKOFF_MS * Math.pow(3, attempts - 1)
      rt.autoOpenFailures.set(swarmId, {
        attempts,
        nextRetryAtMs: getNowMs() + backoffMs
      })
    }
  } finally {
    rt.autoOpenInFlight.delete(swarmId)
  }
}

function syncFileWatchers(
  rt: WorkerRuntime,
  roots: readonly BrainRootConfig[],
  swarms: readonly DiscoveredSwarmRecord[],
  selectedRecord: DiscoveredSwarmRecord | null
): void {
  if (rt.disposed || runtimeOverrides.disableWatchers) {
    return
  }

  const platform = runtimeOverrides.platform ?? process.platform
  const agySessionsDir = path.join(
    resolveOrcaUserDataPath({
      env: runtimeOverrides.env,
      homeDir: runtimeOverrides.homeDir,
      platform
    }),
    'agy-sessions'
  )
  const agySessionsPrefix = `${path.resolve(agySessionsDir)}${path.sep}`
  const isAgySessionSlot = (dirPath: string): boolean => {
    const resolved = path.resolve(dirPath)
    if (platform === 'win32' || platform === 'darwin') {
      return resolved.toLowerCase().startsWith(agySessionsPrefix.toLowerCase())
    }
    return resolved.startsWith(agySessionsPrefix)
  }

  const desiredDirs = new Set<string>()
  if (!runtimeOverrides.brainRoots && existsSync(agySessionsDir)) {
    desiredDirs.add(agySessionsDir)
  }

  // Only watch agy-sessions slot roots that hold active or recent swarms (or active WAL DBs, bounded),
  // avoiding unbounded OS file-watch handles across historical empty slots.
  const activeOrRecentSlotRoots = new Set<string>()
  for (const record of swarms) {
    if (activeOrRecentSlotRoots.size >= MAX_WATCHED_SLOT_ROOTS) {
      break
    }
    if (isAgySessionSlot(record.detail.brainRoot)) {
      activeOrRecentSlotRoots.add(record.detail.brainRoot)
    }
  }

  // Fill remaining bounded slot quota with active agy-sessions slots that have a live
  // conversation_summaries.db-wal (first) or conversation_summaries.db (second) so Solo
  // and fresh Parallel sessions react promptly without waiting for the 2s poll.
  if (activeOrRecentSlotRoots.size < MAX_WATCHED_SLOT_ROOTS) {
    const walSlotRoots: string[] = []
    const dbSlotRoots: string[] = []
    for (const root of roots) {
      if (!isAgySessionSlot(root.path) || activeOrRecentSlotRoots.has(root.path)) {
        continue
      }
      const resolvedBrain = path.resolve(root.path)
      if (path.basename(resolvedBrain).toLowerCase() !== 'brain') {
        continue
      }
      const parentDir = path.dirname(resolvedBrain)
      if (existsSync(path.join(parentDir, 'conversation_summaries.db-wal'))) {
        walSlotRoots.push(root.path)
      } else if (existsSync(path.join(parentDir, 'conversation_summaries.db'))) {
        dbSlotRoots.push(root.path)
      }
    }
    for (const candidate of [...walSlotRoots, ...dbSlotRoots]) {
      if (activeOrRecentSlotRoots.size >= MAX_WATCHED_SLOT_ROOTS) {
        break
      }
      activeOrRecentSlotRoots.add(candidate)
    }
  }

  const dbParentDirs = new Set<string>()
  for (const root of roots) {
    if (!existsSync(root.path)) {
      continue
    }
    if (!isAgySessionSlot(root.path) || activeOrRecentSlotRoots.has(root.path)) {
      desiredDirs.add(root.path)
      const resolvedBrain = path.resolve(root.path)
      if (path.basename(resolvedBrain).toLowerCase() === 'brain') {
        const parentDir = path.dirname(resolvedBrain)
        if (
          existsSync(parentDir) &&
          (activeOrRecentSlotRoots.has(root.path) ||
            existsSync(path.join(parentDir, 'conversation_summaries.db')))
        ) {
          desiredDirs.add(parentDir)
          dbParentDirs.add(parentDir)
        }
      }
    }
  }
  if (selectedRecord) {
    if (existsSync(selectedRecord.swarmMetaDir)) {
      desiredDirs.add(selectedRecord.swarmMetaDir)
    }
    if (existsSync(selectedRecord.viewDir)) {
      desiredDirs.add(selectedRecord.viewDir)
    }
  }

  // Close stale watchers.
  for (const [dir, watcher] of rt.watchers.entries()) {
    if (!desiredDirs.has(dir)) {
      try {
        watcher.close()
      } catch {
        // Ignore watcher teardown errors.
      }
      rt.watchers.delete(dir)
    }
  }

  // Open new watchers.
  for (const dir of desiredDirs) {
    if (rt.watchers.has(dir)) {
      continue
    }
    const isDbParent = dbParentDirs.has(dir)
    try {
      const watcher = watch(dir, { persistent: false }, (_eventType, filename) => {
        if (isDbParent) {
          if (typeof filename === 'string' && filename.length > 0) {
            const lower = filename.toLowerCase()
            if (!lower.startsWith('conversation_summaries.db') && lower !== 'brain') {
              return
            }
          }
          invalidateSubagentDbCache()
        }
        scheduleDebouncedRefresh(rt)
      })
      const removeWatcher = () => {
        if (rt.watchers.get(dir) === watcher) {
          rt.watchers.delete(dir)
        }
      }
      watcher.on('error', () => {
        try {
          watcher.close()
        } catch {
          // Ignore.
        }
        removeWatcher()
      })
      watcher.on('close', () => {
        removeWatcher()
      })
      rt.watchers.set(dir, watcher)
    } catch {
      // Directory may have disappeared or OS watcher limit reached; polling still covers updates.
    }
  }
}

function scheduleDebouncedRefresh(rt: WorkerRuntime): void {
  if (rt.disposed) {
    return
  }
  if (rt.debounceTimer !== null) {
    clearTimeout(rt.debounceTimer)
  }
  rt.debounceTimer = setTimeout(() => {
    rt.debounceTimer = null
    void refreshState(rt, { postIfChanged: true }).catch((err: unknown) => {
      if (!rt.disposed) {
        rt.orca.log(
          `Debounced refresh failed: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    })
  }, WATCH_DEBOUNCE_MS)
}

function restartPollTimer(rt: WorkerRuntime): void {
  if (rt.pollTimer !== null) {
    clearInterval(rt.pollTimer)
    rt.pollTimer = null
  }
  if (rt.disposed || runtimeOverrides.disablePolling) {
    return
  }
  rt.pollTimer = setInterval(() => {
    if (rt.disposed) return
    void refreshState(rt, { postIfChanged: true }).catch((err: unknown) => {
      if (!rt.disposed) {
        rt.orca.log(
          `Poll refresh failed: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    })
  }, rt.settings.pollIntervalMs)
  if (typeof rt.pollTimer.unref === 'function') {
    rt.pollTimer.unref()
  }
}

async function performRefresh(
  rt: WorkerRuntime,
  options: { postIfChanged: boolean; forcePost?: boolean }
): Promise<SwarmPanelSnapshot> {
  const startRevision = rt.stateRevision
  const hadPendingDebounce = rt.debounceTimer !== null
  if (hadPendingDebounce) {
    clearTimeout(rt.debounceTimer)
    rt.debounceTimer = null
  }
  const shouldPostIfChanged = options.postIfChanged || hadPendingDebounce

  const isStale = (): boolean => {
    if (rt.disposed) {
      return true
    }
    if (rt.stateRevision !== startRevision) {
      rt.refreshPending = true
      rt.refreshPendingPostIfChanged = rt.refreshPendingPostIfChanged || shouldPostIfChanged
      rt.refreshPendingForcePost = rt.refreshPendingForcePost || Boolean(options.forcePost)
      return true
    }
    return false
  }

  const nowMs = getNowMs()
  pruneRecentAgentEvents(rt, nowMs)

  const { workspace, warnings: workspaceWarnings } = await resolveFocusedWorkspace(
    rt.orca,
    rt.cachedWorkspaceContext
  )
  if (isStale()) {
    return rt.lastSnapshot
  }

  const resolvedWorkspaceKey = computeWorkspaceKey(workspace.workspaceId, workspace.canonicalPath)
  if (resolvedWorkspaceKey !== null) {
    if (
      rt.lastFocusedWorkspaceKey !== null &&
      rt.lastFocusedWorkspaceKey !== resolvedWorkspaceKey
    ) {
      rt.selectionMode = 'auto'
      rt.selectedSwarmId = null
      rt.dismissedFinishedSwarmId = null
    }
    rt.lastFocusedWorkspaceKey = resolvedWorkspaceKey
  }

  const correlation = await collectSessionCorrelation(
    rt.orca,
    workspace.workspaceId,
    rt.recentAgentEvents
  )
  if (isStale()) {
    return rt.lastSnapshot
  }

  const roots = await getBrainRootsForRuntime(rt)
  if (isStale()) {
    return rt.lastSnapshot
  }
  const discovery = await discoverSwarms({
    roots,
    workspace,
    correlation,
    nowMs,
    activeStaleMs: runtimeOverrides.activeStaleMs ?? DEFAULT_ACTIVE_STALE_MS,
    platform: runtimeOverrides.platform,
    cache: rt.discoveryCache
  })
  if (isStale()) {
    return rt.lastSnapshot
  }

  rt.lastDiscoveredSwarms = discovery.swarms

  const activeSwarmRecord = pickActiveSwarmForWorkspace(discovery.swarms)
  const activeSwarmId = activeSwarmRecord ? activeSwarmRecord.summary.swarmId : null

  let selectedRecord: DiscoveredSwarmRecord | null = null
  let isRecentlyFinished = false

  if (rt.selectionMode === 'manual' && rt.selectedSwarmId) {
    selectedRecord =
      discovery.swarms.find((item) => item.summary.swarmId === rt.selectedSwarmId) ?? null
    if (!selectedRecord) {
      rt.selectionMode = 'auto'
      rt.selectedSwarmId = null
    }
  }
  if (rt.selectionMode === 'auto') {
    if (activeSwarmRecord) {
      selectedRecord = activeSwarmRecord
      rt.selectedSwarmId = activeSwarmId
      isRecentlyFinished = false
      if (rt.dismissedFinishedSwarmId === activeSwarmId) {
        rt.dismissedFinishedSwarmId = null
      }
    } else if (rt.settings.keepFinishedSwarmVisible) {
      const recentCandidate = pickRecentlyFinishedSwarmForWorkspace(discovery.swarms, nowMs)
      if (
        recentCandidate &&
        rt.dismissedFinishedSwarmId !== recentCandidate.summary.swarmId
      ) {
        selectedRecord = recentCandidate
        rt.selectedSwarmId = recentCandidate.summary.swarmId
        isRecentlyFinished = true
      } else {
        selectedRecord = null
        rt.selectedSwarmId = null
        isRecentlyFinished = false
      }
    } else {
      selectedRecord = null
      rt.selectedSwarmId = null
      isRecentlyFinished = false
    }
  }

  const recentSwarms = [...discovery.recentSwarms]
  if (
    selectedRecord &&
    !recentSwarms.some((item) => item.swarmId === selectedRecord.summary.swarmId)
  ) {
    recentSwarms.unshift(selectedRecord.summary)
    if (recentSwarms.length > 20) {
      recentSwarms.length = 20
    }
  }

  const soloActivity =
    selectedRecord === null
      ? await discoverFocusedSoloActivity({
          roots,
          workspace,
          correlation,
          nowMs,
          activeStaleMs: runtimeOverrides.activeStaleMs ?? DEFAULT_ACTIVE_STALE_MS,
          platform: runtimeOverrides.platform
        })
      : null
  if (isStale()) {
    return rt.lastSnapshot
  }

  const warnings = [...workspaceWarnings, ...discovery.warnings]

  const rawSnapshot: SwarmPanelSnapshot = {
    generatedAt: nowMs,
    workspace: {
      workspaceId: workspace.workspaceId,
      displayName: workspace.displayName,
      branch: workspace.branch,
      path: workspace.path
    },
    selectionMode: rt.selectionMode,
    selectedSwarmId: selectedRecord ? selectedRecord.summary.swarmId : null,
    activeSwarmId,
    activeSwarm: selectedRecord ? selectedRecord.detail : null,
    soloActivity,
    isRecentlyFinished,
    showOtherWorkspaces: rt.settings.showOtherWorkspaces,
    recentSwarms,
    warnings
  }

  const snapshot = enforceSnapshotBudget(rawSnapshot, MAX_SNAPSHOT_BYTES)
  const fingerprint = computeSnapshotFingerprint(snapshot)
  const changed = fingerprint !== rt.lastSnapshotFingerprint

  rt.lastSnapshot = snapshot
  rt.lastSnapshotFingerprint = fingerprint

  processSwarmNotifications(rt, discovery.swarms)
  syncFileWatchers(rt, roots, discovery.swarms, selectedRecord)
  await updateStatusBar(rt, activeSwarmRecord)

  if (isStale()) {
    return rt.lastSnapshot
  }

  if (options.forcePost || (shouldPostIfChanged && changed)) {
    try {
      rt.orca.panels.post('swarm.updated', snapshot)
    } catch (err: unknown) {
      rt.orca.log(`panels.post failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // Fire auto-open outside the refresh critical section so slow CLI calls never block
  // snapshot posting or panel swarm.getState requests.
  void maybeAutoOpenSwarmPanel(rt, activeSwarmRecord).catch((err: unknown) => {
    if (!rt.disposed) {
      rt.orca.log(
        `maybeAutoOpenSwarmPanel failed: ${err instanceof Error ? err.message : String(err)}`
      )
    }
  })

  return snapshot
}

async function refreshState(
  rt: WorkerRuntime,
  options: { postIfChanged: boolean; forcePost?: boolean }
): Promise<SwarmPanelSnapshot> {
  if (rt.disposed) {
    return rt.lastSnapshot
  }
  if (rt.refreshInFlight) {
    rt.refreshPending = true
    rt.refreshPendingPostIfChanged = rt.refreshPendingPostIfChanged || options.postIfChanged
    rt.refreshPendingForcePost = rt.refreshPendingForcePost || Boolean(options.forcePost)

    await rt.refreshInFlight
    if (rt.disposed) {
      return rt.lastSnapshot
    }
    if (rt.refreshInFlight) {
      return rt.refreshInFlight
    }
    if (rt.refreshPending) {
      const nextPostIfChanged = rt.refreshPendingPostIfChanged
      const nextForcePost = rt.refreshPendingForcePost
      rt.refreshPending = false
      rt.refreshPendingPostIfChanged = false
      rt.refreshPendingForcePost = false
      return refreshState(rt, {
        postIfChanged: nextPostIfChanged,
        forcePost: nextForcePost
      })
    }
    return rt.lastSnapshot
  }

  const runLoop = async (initialOptions: {
    postIfChanged: boolean
    forcePost?: boolean
  }): Promise<SwarmPanelSnapshot> => {
    let nextOptions = initialOptions
    let latest = rt.lastSnapshot
    while (!rt.disposed) {
      latest = await performRefresh(rt, nextOptions)
      if (!rt.refreshPending || rt.disposed) {
        break
      }
      nextOptions = {
        postIfChanged: rt.refreshPendingPostIfChanged,
        forcePost: rt.refreshPendingForcePost
      }
      rt.refreshPending = false
      rt.refreshPendingPostIfChanged = false
      rt.refreshPendingForcePost = false
    }
    return latest
  }

  const promise = runLoop(options).finally(() => {
    if (rt.refreshInFlight === promise) {
      rt.refreshInFlight = null
    }
  })
  rt.refreshInFlight = promise
  return promise
}

async function reloadSettings(rt: WorkerRuntime): Promise<void> {
  try {
    const rawSettings = await rt.orca.settings.get()
    rt.settings = parsePluginSettings(rawSettings)
  } catch (err: unknown) {
    rt.orca.log(`settings.get failed: ${err instanceof Error ? err.message : String(err)}`)
    rt.settings = parsePluginSettings(undefined)
  }
}

async function handleGetMemberTranscript(
  rt: WorkerRuntime,
  input: { swarmId: string; memberName: string; limit?: number }
): Promise<MemberTranscriptResponse> {
  const swarmId = typeof input?.swarmId === 'string' ? input.swarmId.trim() : ''
  const memberName = typeof input?.memberName === 'string' ? input.memberName.trim() : ''
  if (!swarmId || !memberName) {
    return {
      swarmId,
      memberName,
      conversationId: null,
      transcriptPath: null,
      steps: [],
      truncatedFromTail: false,
      error: 'Missing swarmId or memberName.'
    }
  }

  let swarmRecord = rt.lastDiscoveredSwarms.find((item) => item.summary.swarmId === swarmId)
  if (!swarmRecord) {
    await refreshState(rt, { postIfChanged: false })
    swarmRecord = rt.lastDiscoveredSwarms.find((item) => item.summary.swarmId === swarmId)
  }

  if (!swarmRecord) {
    return {
      swarmId,
      memberName,
      conversationId: null,
      transcriptPath: null,
      steps: [],
      truncatedFromTail: false,
      error: `Swarm not found: ${swarmId}`
    }
  }

  const member = swarmRecord.detail.members.find((m) => m.name === memberName)
  if (!member) {
    return {
      swarmId,
      memberName,
      conversationId: null,
      transcriptPath: null,
      steps: [],
      truncatedFromTail: false,
      error: `Member not found: ${memberName}`
    }
  }

  return getMemberTranscript({
    swarmId,
    memberName,
    brainRoot: swarmRecord.detail.brainRoot,
    conversationId: member.conversationId || null,
    limit: input.limit
  })
}

function isPathStrictlyInsideRoot(
  targetReal: string,
  rootReal: string,
  platform: NodeJS.Platform
): boolean {
  const normTarget = path.normalize(targetReal)
  const normRoot = path.normalize(rootReal)
  const foldCase = platform === 'win32' || platform === 'darwin'
  const t = foldCase ? normTarget.toLowerCase() : normTarget
  const r = foldCase ? normRoot.toLowerCase() : normRoot
  const sep = platform === 'win32' ? '\\' : '/'
  const prefix = r.endsWith(sep) ? r : `${r}${sep}`
  return t.length > prefix.length && t.startsWith(prefix)
}

async function handleGetScreenshot(
  rt: WorkerRuntime,
  input: { swarmId: string; path: string }
): Promise<ScreenshotDataResponse> {
  const swarmId = typeof input?.swarmId === 'string' ? input.swarmId.trim() : ''
  const rawPath = typeof input?.path === 'string' ? input.path.trim() : ''
  if (!swarmId || !rawPath) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Missing swarmId or screenshot path.'
    }
  }

  let swarmRecord = rt.lastDiscoveredSwarms.find((item) => item.summary.swarmId === swarmId)
  if (!swarmRecord) {
    await refreshState(rt, { postIfChanged: false })
    swarmRecord = rt.lastDiscoveredSwarms.find((item) => item.summary.swarmId === swarmId)
  }

  if (!swarmRecord) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: `Swarm not found: ${swarmId}`
    }
  }

  const isRegisteredScreenshot = swarmRecord.detail.screenshots.some((item) => item.path === rawPath)
  if (!isRegisteredScreenshot) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Screenshot is not referenced in this swarm board.'
    }
  }

  const decodedPath = safeDecodePath(rawPath)
  if (!decodedPath) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Invalid screenshot path.'
    }
  }

  const platform = runtimeOverrides.platform ?? process.platform

  let brainRootReal: string
  try {
    brainRootReal = await realpath(swarmRecord.detail.brainRoot)
  } catch {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Swarm brain root directory is unavailable.'
    }
  }

  const candidatePath = path.isAbsolute(decodedPath)
    ? decodedPath
    : path.resolve(swarmRecord.swarmDir, decodedPath)

  let targetReal: string
  try {
    targetReal = await realpath(candidatePath)
  } catch {
    if (!isPathStrictlyInsideRoot(path.resolve(candidatePath), brainRootReal, platform)) {
      return {
        swarmId,
        path: rawPath,
        mimeType: null,
        dataUrl: null,
        error: 'Screenshot path is outside the swarm brain directory.'
      }
    }
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Screenshot file not found.'
    }
  }

  if (!isPathStrictlyInsideRoot(targetReal, brainRootReal, platform)) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: 'Screenshot path is outside the swarm brain directory.'
    }
  }

  const ext = path.extname(targetReal).toLowerCase()
  const mimeType = ALLOWED_SCREENSHOT_MIME[ext] ?? null
  if (!mimeType) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: `Unsupported screenshot format (${ext || 'unknown'}). Allowed: .png, .jpg, .jpeg, .webp, .gif.`
    }
  }

  try {
    const fileStat = await stat(targetReal)
    if (!fileStat.isFile()) {
      return {
        swarmId,
        path: rawPath,
        mimeType: null,
        dataUrl: null,
        error: 'Screenshot path is not a regular file.'
      }
    }
    if (fileStat.size > MAX_SCREENSHOT_BYTES) {
      return {
        swarmId,
        path: rawPath,
        mimeType: null,
        dataUrl: null,
        error: `Screenshot file exceeds the 2 MiB size limit (${fileStat.size} bytes).`
      }
    }
    const buf = await readFile(targetReal)
    if (buf.byteLength > MAX_SCREENSHOT_BYTES) {
      return {
        swarmId,
        path: rawPath,
        mimeType: null,
        dataUrl: null,
        error: `Screenshot file exceeds the 2 MiB size limit (${buf.byteLength} bytes).`
      }
    }
    return {
      swarmId,
      path: rawPath,
      mimeType,
      dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
      error: null
    }
  } catch (err: unknown) {
    return {
      swarmId,
      path: rawPath,
      mimeType: null,
      dataUrl: null,
      error: `Failed to read screenshot: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  // Ensure clean state if re-activated without prior deactivate.
  if (activeRuntime) {
    deactivate()
  }

  const rt: WorkerRuntime = {
    orca,
    disposed: false,
    disposables: [],
    watchers: new Map(),
    pollTimer: null,
    debounceTimer: null,
    settings: parsePluginSettings(undefined),
    cachedWorkspaceContext: undefined,
    lastFocusedWorkspaceKey: null,
    stateRevision: 0,
    recentAgentEvents: [],
    selectionMode: 'auto',
    selectedSwarmId: null,
    dismissedFinishedSwarmId: null,
    hasCompletedInitialRefresh: false,
    prevActiveSwarmIds: new Set(),
    notifiedKeys: new Set(),
    lastDiscoveredSwarms: [],
    lastSnapshot: createEmptySnapshot(getNowMs()),
    lastSnapshotFingerprint: '',
    lastStatusBarSignature: '',
    autoOpenedSwarmIds: new Set(),
    autoOpenInFlight: new Set(),
    autoOpenFailures: new Map(),
    discoveryCache: new Map(),
    cachedPluginKey: null,
    refreshInFlight: null,
    refreshPending: false,
    refreshPendingPostIfChanged: false,
    refreshPendingForcePost: false
  }
  activeRuntime = rt

  await reloadSettings(rt)
  if (rt.disposed) {
    return
  }
  await loadAutoOpenedSwarmIds(rt)
  if (rt.disposed) {
    return
  }

  // Panel request handlers
  rt.disposables.push(
    orca.panels.handle('swarm.getState', async (input) => {
      if (input && typeof input === 'object' && 'selectedSwarmId' in input) {
        if (typeof input.selectedSwarmId === 'string' && input.selectedSwarmId.trim().length > 0) {
          rt.selectionMode = 'manual'
          rt.selectedSwarmId = input.selectedSwarmId.trim()
          rt.stateRevision += 1
        } else if (input.selectedSwarmId === null) {
          rt.selectionMode = 'auto'
          rt.selectedSwarmId = null
          rt.stateRevision += 1
        }
      }
      return refreshState(rt, { postIfChanged: false })
    })
  )

  rt.disposables.push(
    orca.panels.handle('swarm.select', async (input) => {
      const rawId = input?.swarmId
      if (rawId === '' || rawId === '__clear__') {
        const stickyId =
          rt.lastSnapshot.isRecentlyFinished && rt.lastSnapshot.selectedSwarmId
            ? rt.lastSnapshot.selectedSwarmId
            : pickRecentlyFinishedSwarmForWorkspace(rt.lastDiscoveredSwarms, getNowMs())?.summary
                .swarmId ?? null
        rt.dismissedFinishedSwarmId = stickyId
        rt.selectionMode = 'auto'
        rt.selectedSwarmId = null
      } else if (typeof rawId === 'string' && rawId.trim().length > 0) {
        rt.selectionMode = 'manual'
        rt.selectedSwarmId = rawId.trim()
      } else {
        rt.selectionMode = 'auto'
        rt.selectedSwarmId = null
        rt.dismissedFinishedSwarmId = null
      }
      rt.stateRevision += 1
      return refreshState(rt, { postIfChanged: true, forcePost: true })
    })
  )

  rt.disposables.push(
    orca.panels.handle('swarm.refresh', async () => {
      invalidateSubagentDbCache()
      return refreshState(rt, { postIfChanged: true, forcePost: true })
    })
  )

  rt.disposables.push(
    orca.panels.handle('swarm.getMemberTranscript', async (input) => {
      return handleGetMemberTranscript(rt, input)
    })
  )

  rt.disposables.push(
    orca.panels.handle('swarm.getScreenshot', async (input) => {
      return handleGetScreenshot(rt, input)
    })
  )

  // Commands
  rt.disposables.push(
    orca.commands.register('agySwarm.openPanel', async () => {
      return openSwarmPanelViaCli(rt)
    })
  )

  rt.disposables.push(
    orca.commands.register('agySwarm.refresh', async () => {
      invalidateSubagentDbCache()
      const snapshot = await refreshState(rt, { postIfChanged: true, forcePost: true })
      return `Refreshed AgY Swarm (${snapshot.recentSwarms.length} swarms)`
    })
  )

  // Events
  rt.disposables.push(
    orca.events.on('workspace.changed', async (payload) => {
      const prevKey =
        rt.lastFocusedWorkspaceKey ??
        computeWorkspaceKey(rt.cachedWorkspaceContext?.workspaceId)
      rt.cachedWorkspaceContext = payload.context
      const nextKey = computeWorkspaceKey(payload.context?.workspaceId)
      if (prevKey !== null && nextKey !== null && prevKey !== nextKey) {
        rt.selectionMode = 'auto'
        rt.selectedSwarmId = null
        rt.dismissedFinishedSwarmId = null
      }
      if (nextKey !== null) {
        rt.lastFocusedWorkspaceKey = nextKey
      }
      rt.stateRevision += 1
      await refreshState(rt, { postIfChanged: true })
    })
  )

  rt.disposables.push(
    orca.events.on('agent.status.changed', (payload) => {
      rt.recentAgentEvents.push({
        workspaceId: payload.workspaceId,
        workspaceListId: payload.workspaceListId,
        state: payload.state,
        sessionId: payload.sessionId,
        receivedAt: payload.receivedAt || getNowMs()
      })
      if (rt.recentAgentEvents.length > MAX_RECENT_EVENTS * 2) {
        pruneRecentAgentEvents(rt, getNowMs())
      }
      invalidateSubagentDbCache()
      scheduleDebouncedRefresh(rt)
    })
  )

  // Settings change subscription
  rt.disposables.push(
    orca.settings.onDidChange(() => {
      void (async () => {
        const prevPollMs = rt.settings.pollIntervalMs
        await reloadSettings(rt)
        if (rt.disposed) return
        if (rt.settings.pollIntervalMs !== prevPollMs) {
          restartPollTimer(rt)
        }
        await refreshState(rt, { postIfChanged: true })
      })().catch((err: unknown) => {
        if (!rt.disposed) {
          rt.orca.log(
            `Settings change refresh failed: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      })
    })
  )

  await refreshState(rt, { postIfChanged: false })
  restartPollTimer(rt)
}

export function deactivate(): void {
  const rt = activeRuntime
  if (!rt) {
    return
  }
  rt.disposed = true
  activeRuntime = null

  if (rt.pollTimer !== null) {
    clearInterval(rt.pollTimer)
    rt.pollTimer = null
  }
  if (rt.debounceTimer !== null) {
    clearTimeout(rt.debounceTimer)
    rt.debounceTimer = null
  }

  for (const watcher of rt.watchers.values()) {
    try {
      watcher.close()
    } catch {
      // Ignore watcher teardown errors.
    }
  }
  rt.watchers.clear()
  rt.autoOpenInFlight.clear()
  rt.autoOpenFailures.clear()
  rt.discoveryCache.clear()
  rt.prevActiveSwarmIds.clear()
  rt.notifiedKeys.clear()
  rt.lastFocusedWorkspaceKey = null
  clearAllSubagentCaches()

  for (const disposable of rt.disposables) {
    try {
      disposable.dispose()
    } catch {
      // Ignore disposal errors.
    }
  }
  rt.disposables.length = 0
}
