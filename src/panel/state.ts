import type {
  BoardMessage,
  OrchestrationRunKind,
  SwarmDetail,
  SwarmMember,
  SwarmPanelSnapshot
} from '../protocol'
import { escapeHtml } from '../panel-format'
import { isCoordinatorBee } from '../bee-sprites'
import { summarizeBubbleText } from '../stage-sim'
import type {
  BoardKindFilter,
  OverviewViewMode,
  PanelContext,
  PanelDomRefs,
  PanelTab,
  PanelUiState,
  ReplaySpeed,
  TranscriptCacheEntry
} from './types'

export const TAB_ORDER: readonly PanelTab[] = ['overview', 'board', 'details', 'history']
export const BOARD_KIND_OPTIONS: readonly BoardKindFilter[] = [
  'all',
  'brief',
  'done',
  'stall',
  'escalate'
]
export const REPLAY_INTERVAL_MS: Readonly<Record<ReplaySpeed, number>> = {
  1: 1200,
  2: 650,
  4: 340
}

export const COMPACT_ENTER_PX = 440
export const COMPACT_EXIT_PX = 456
export const MAX_TRANSCRIPT_CACHE = 24
export const MAX_SCREENSHOT_CACHE = 20

const BROADCAST_MENTIONS = new Set(['all', 'everyone', 'swarm', 'here'])

export interface PartitionedSwarmMembers {
  coordinator: SwarmMember | null
  isParallel: boolean
  isHybrid: boolean
  detailsSwarmWorkers: SwarmMember[]
  detailsParallelSubagents: SwarmMember[]
  earlierSwarmWorkers: SwarmMember[]
  earlierParallelSubagents: SwarmMember[]
}

export function partitionSwarmMembers(swarm: SwarmDetail): PartitionedSwarmMembers {
  const isParallel = isParallelRun(swarm)
  const coordinator = isParallel
    ? swarm.members.find((m) => isOrchestratorOrCoordinator(m)) ?? null
    : swarm.members.find((m) => isOrchestratorOrCoordinator(m) && m.memberOrigin !== 'parallel') ??
      swarm.members.find((m) => isOrchestratorOrCoordinator(m)) ??
      null

  const allWorkers = swarm.members.filter((m) => m !== coordinator)
  const parallelSubagents = isParallel
    ? allWorkers
    : allWorkers.filter((m) => m.memberOrigin === 'parallel')
  const swarmWorkers = isParallel
    ? []
    : allWorkers.filter((m) => m.memberOrigin !== 'parallel')
  const isHybrid = !isParallel && parallelSubagents.length > 0

  if (!swarm.isActive) {
    // Finished or historical run selected for inspection: show all agents in Details
    return {
      coordinator,
      isParallel,
      isHybrid,
      detailsSwarmWorkers: swarmWorkers,
      detailsParallelSubagents: parallelSubagents,
      earlierSwarmWorkers: [],
      earlierParallelSubagents: []
    }
  }

  // Live run: keep Details focused on current turn / active workers, move older/retired to History
  const detailsSwarmWorkers = swarmWorkers.filter((m) => isSwarmWorkerLiveActive(m))
  const earlierSwarmWorkers = swarmWorkers.filter((m) => !isSwarmWorkerLiveActive(m))
  const detailsParallelSubagents = parallelSubagents.filter((m) => m.inCurrentTurn !== false)
  const earlierParallelSubagents = parallelSubagents.filter((m) => m.inCurrentTurn === false)

  return {
    coordinator,
    isParallel,
    isHybrid,
    detailsSwarmWorkers,
    detailsParallelSubagents,
    earlierSwarmWorkers,
    earlierParallelSubagents
  }
}

export function measureMainContentWidth(mainEl: HTMLElement, widthOverride?: number): number {
  if (typeof widthOverride === 'number') {
    return widthOverride > 0 ? widthOverride : 0
  }
  const clientW = mainEl.clientWidth
  if (clientW <= 0) {
    return 0
  }
  let padX = 24
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const cs = window.getComputedStyle(mainEl)
    const pl = Number.parseFloat(cs.paddingLeft || '0') || 0
    const pr = Number.parseFloat(cs.paddingRight || '0') || 0
    padX = pl + pr
  }
  return Math.max(0, clientW - padX)
}

export function measureCompactOverview(
  mainEl: HTMLElement,
  widthOverride?: number,
  currentCompact?: boolean
): boolean {
  const measured = measureMainContentWidth(mainEl, widthOverride)
  if (measured <= 0) {
    return Boolean(currentCompact)
  }
  if (currentCompact === true) {
    return measured < COMPACT_EXIT_PX
  }
  return measured < COMPACT_ENTER_PX
}

export function createInitialState(mainEl: HTMLElement): PanelUiState {
  const bootFallbackCompact =
    typeof window !== 'undefined' && window.innerWidth > 0
      ? window.innerWidth < COMPACT_ENTER_PX
      : false

  return {
    snapshot: null,
    initialLoading: true,
    inFlightRefreshCount: 0,
    requestSeq: 0,
    pendingSelectSeq: null,
    error: null,
    activeTab: 'overview',
    lastRenderedTab: null,
    overviewViewMode: 'flow',
    lastRenderedOverviewMode: null,
    scrollTopByView: {},
    popoverOpen: false,
    showOtherWorkspacesOverride: false,
    historySearchQuery: '',
    historyKindFilter: 'all',
    expandedThreadIds: new Set(),
    overviewShowAllParallel: false,
    overviewShowWaveDone: false,
    overviewShowRetiredSwarm: false,
    overviewDiagramLayer: 'auto',
    resolvedAutoHybridLayer: null,
    isCompactOverview: measureCompactOverview(mainEl, undefined, bootFallbackCompact),
    diagramModalOpen: false,
    filterAgent: 'all',
    filterKind: 'all',
    searchQuery: '',
    boardFilterDrawerOpen: false,
    autoScroll: true,
    unseenBoardCount: 0,
    expandedMsgSeqs: new Set(),
    copiedFeedback: false,
    boardNotice: null,
    detailsSearchQuery: '',
    expandedMember: null,
    showTranscriptThinking: true,
    transcriptExpanded: false,
    transcriptCopiedFeedback: false,
    graphMode: 'hive',
    replayStepIndex: null,
    replayPlaying: false,
    replaySpeed: 1,
    roomReplayStepIndex: null,
    roomReplayPlaying: false,
    roomReplaySpeed: 1,
    roomSelectedAgent: null,
    lightboxScreenshot: null,
    lastWorkspaceKey: '',
    lastRenderedSwarmId: null,
    lastRenderedBoardTailSeq: 0,
    lastTabCountsSignature: '',
    lastPopoverSignature: '',
    lastBannerSignature: '',
    lastEmptySignature: '',
    lastOverviewSignature: '',
    lastDetailsSignature: '',
    lastHistorySignature: '',
    lastBoardFiltersSignature: '',
    lastBoardListSignature: '',
    lastGraphSvgSignature: '',
    lastDiagramModalSignature: '',
    transcripts: new Map(),
    screenshots: new Map()
  }
}

export function getViewScrollKey(tab: PanelTab, overviewMode: OverviewViewMode): string {
  return tab === 'overview' ? `overview:${overviewMode}` : tab
}

export function setTranscriptCacheEntry(
  cache: Map<string, TranscriptCacheEntry>,
  key: string,
  entry: TranscriptCacheEntry
): void {
  if (cache.has(key)) {
    cache.delete(key)
  }
  cache.set(key, entry)
  while (cache.size > MAX_TRANSCRIPT_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined || oldest === key) break
    cache.delete(oldest)
  }
}

export function pruneTranscriptCache(
  cache: Map<string, TranscriptCacheEntry>,
  keepSwarmId: string | null
): void {
  for (const [key, entry] of cache.entries()) {
    if (!keepSwarmId || entry.swarmId !== keepSwarmId) {
      cache.delete(key)
    }
  }
  while (cache.size > MAX_TRANSCRIPT_CACHE) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

export function resetSwarmScopedUi(ctx: PanelContext, nextSwarmId: string | null = null): void {
  const { state, dom, actions } = ctx
  actions.stopReplay(false)
  actions.stopRoomReplay(false)
  actions.stopRoomLoop()
  actions.resetRoomForSwarm()
  actions.closeLightbox()
  actions.closeDiagramModal(false)

  state.overviewViewMode = 'flow'
  state.lastRenderedOverviewMode = null
  state.lastRenderedTab = null
  state.lastRenderedSwarmId = null
  state.scrollTopByView = {}
  if (nextSwarmId === null) {
    dom.main.scrollTop = 0
  }
  state.diagramModalOpen = false
  state.lastDiagramModalSignature = ''
  state.replayStepIndex = null
  state.roomReplayStepIndex = null
  state.roomSelectedAgent = null
  state.screenshots.clear()
  pruneTranscriptCache(state.transcripts, nextSwarmId)
  state.expandedThreadIds.clear()
  state.overviewShowAllParallel = false
  state.overviewShowWaveDone = false
  state.overviewShowRetiredSwarm = false
  state.overviewDiagramLayer = 'auto'
  state.resolvedAutoHybridLayer = null
  state.expandedMember = null
  state.expandedMsgSeqs.clear()
  state.filterAgent = 'all'
  state.filterKind = 'all'
  state.searchQuery = ''
  state.boardFilterDrawerOpen = false
  state.boardNotice = null
  state.detailsSearchQuery = ''
  state.unseenBoardCount = 0
  state.lastRenderedBoardTailSeq = 0
  state.lastOverviewSignature = ''
  state.lastDetailsSignature = ''
  state.lastHistorySignature = ''
  state.lastBoardFiltersSignature = ''
  state.lastBoardListSignature = ''
  state.lastGraphSvgSignature = ''
  dom.boardSearchInput.value = ''
  dom.detailsSearchInput.value = ''

  actions.updateNewMsgsButton()
}

export function applySnapshot(
  ctx: PanelContext,
  next: SwarmPanelSnapshot,
  clearError = true
): void {
  const { state, dom, actions } = ctx
  const prevSwarmId = state.snapshot?.activeSwarm?.swarmId ?? null
  const nextSwarmId = next.activeSwarm?.swarmId ?? null
  const nextWsKey = next.workspace.workspaceId || next.workspace.path || ''
  if (state.lastWorkspaceKey && nextWsKey && state.lastWorkspaceKey !== nextWsKey) {
    state.historySearchQuery = ''
    state.historyKindFilter = 'all'
    dom.historySearchInput.value = ''
    actions.closePopover()
  }
  if (nextWsKey) {
    state.lastWorkspaceKey = nextWsKey
  }

  state.snapshot = next
  state.initialLoading = false
  if (clearError) {
    state.error = null
  }

  if (prevSwarmId !== nextSwarmId) {
    resetSwarmScopedUi(ctx, nextSwarmId)
  } else if (state.expandedMember && next.activeSwarm) {
    const stillExists = next.activeSwarm.members.some((m) => m.name === state.expandedMember)
    if (!stillExists) {
      state.expandedMember = null
    } else if (next.activeSwarm.isActive) {
      const key = transcriptKey(next.activeSwarm.swarmId, state.expandedMember)
      const existing = state.transcripts.get(key)
      if (existing && existing.lastFetchedUpdatedAtMs < next.activeSwarm.updatedAtMs) {
        void actions.fetchMemberTranscript(next.activeSwarm.swarmId, state.expandedMember, true)
      }
    }
  }

  const visibleTabs = getVisibleTabs(next.activeSwarm)
  if (!visibleTabs.includes(state.activeTab)) {
    state.activeTab = 'overview'
  }

  if (isParallelRun(next.activeSwarm)) {
    if (state.overviewViewMode === 'hive') {
      actions.stopReplay(false)
      state.overviewViewMode = 'flow'
    }
    if (state.graphMode === 'mentions' && next.activeSwarm && next.activeSwarm.messages.length === 0) {
      state.graphMode = 'hive'
    }
  }

  actions.render()
}

export function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return 'Request failed'
}

export function transcriptKey(swarmId: string, memberName: string): string {
  return `${swarmId}::${memberName}`
}

export function screenshotKey(swarmId: string, imgPath: string): string {
  return `${swarmId}::${imgPath}`
}

export function isSafeImageDataUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false
  return /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(url.trim())
}

export function isParallelRun(run: { runKind?: OrchestrationRunKind } | null | undefined): boolean {
  return run?.runKind === 'parallel'
}

export function isOrchestratorOrCoordinator(member: { name: string; role?: string }): boolean {
  if (isCoordinatorBee(member.name, member.role)) return true
  const roleLower = (member.role ?? '').trim().toLowerCase()
  const nameLower = (member.name ?? '').trim().toLowerCase()
  return roleLower === 'orchestrator' || nameLower === 'orchestrator'
}

export function isSwarmWorkerLiveActive(member: SwarmMember): boolean {
  return !member.killed && member.phase !== 'killed' && member.phase !== 'stopped'
}

export function getVisibleTabs(swarm: SwarmDetail | null): readonly PanelTab[] {
  if (!swarm) return ['overview', 'history'] as const
  if (isParallelRun(swarm)) return ['overview', 'details', 'history'] as const
  return TAB_ORDER
}

export function getTabButton(dom: PanelDomRefs, tab: PanelTab): HTMLButtonElement {
  if (tab === 'overview') return dom.tabOverviewBtn
  if (tab === 'board') return dom.tabBoardBtn
  if (tab === 'details') return dom.tabDetailsBtn
  return dom.tabHistoryBtn
}

export function isNearBottom(mainEl: HTMLElement): boolean {
  return mainEl.scrollHeight - mainEl.scrollTop - mainEl.clientHeight <= 44
}

export function shouldShowOtherWorkspaces(
  snap: SwarmPanelSnapshot,
  state: PanelUiState
): boolean {
  return Boolean(snap.showOtherWorkspaces || state.showOtherWorkspacesOverride)
}

export function sortBoardMessages(messages: readonly BoardMessage[]): BoardMessage[] {
  return [...messages].sort((a, b) => a.seq - b.seq)
}

export function buildLatestMessageByAgent(
  messages: readonly BoardMessage[]
): Map<string, BoardMessage> {
  const map = new Map<string, BoardMessage>()
  for (const msg of sortBoardMessages(messages)) {
    if (msg.agent) {
      map.set(msg.agent.toLowerCase(), msg)
    }
  }
  return map
}

export function buildLatestExchangeByAgent(
  messages: readonly BoardMessage[]
): Map<string, BoardMessage> {
  const map = new Map<string, BoardMessage>()
  for (const msg of sortBoardMessages(messages)) {
    if (msg.agent) {
      map.set(msg.agent.toLowerCase(), msg)
    }
    for (const rawTarget of msg.mentions) {
      const clean = rawTarget.trim().toLowerCase()
      if (!clean || BROADCAST_MENTIONS.has(clean)) continue
      map.set(clean, msg)
    }
  }
  return map
}

export function parseCreatedAtMs(createdAt: string | null | undefined): number | null {
  if (!createdAt) return null
  const trimmed = createdAt.trim()
  if (!trimmed) return null
  if (/^\d{10,16}$/.test(trimmed)) {
    const n = Number(trimmed)
    return Number.isFinite(n) && n > 0 ? n : null
  }
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ''
  if (ms < 1000) return '<1s'
  const totalSec = Math.floor(ms / 1000)
  if (totalSec < 60) return `${totalSec}s`
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`
}

export function getPlanTaskSafe(plan: SwarmDetail['plan'], memberName: string): string {
  if (!plan || !plan.tasks) return ''
  if (!Object.hasOwn(plan.tasks, memberName)) return ''
  const raw = plan.tasks[memberName]
  return typeof raw === 'string' ? raw.trim() : ''
}

export function resolveMemberBrief(
  swarm: SwarmDetail,
  member: SwarmMember,
  latestByAgent: ReadonlyMap<string, BoardMessage>,
  maxMsgLen = 120
): string {
  const explicitBrief = member.taskBrief?.trim()
  if (explicitBrief) return explicitBrief
  const planTask = getPlanTaskSafe(swarm.plan, member.name)
  if (planTask) return planTask
  const lastMsg = latestByAgent.get(member.name.toLowerCase())
  if (lastMsg) return summarizeBubbleText(lastMsg.text, maxMsgLen)
  return ''
}

export function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
}

export function renderMemberSkillsHtml(
  skills: readonly string[] | undefined,
  maxCount = 3
): string {
  if (!Array.isArray(skills) || skills.length === 0) return ''
  const seen = new Set<string>()
  const list: string[] = []
  for (const raw of skills) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.replace(/\s+/g, ' ').trim()
    if (!trimmed) continue
    const key = trimmed.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    list.push(trimmed)
    if (list.length >= maxCount) break
  }
  if (list.length === 0) return ''
  return `<div class="skill-badges-row">${list
    .map(
      (skill) =>
        `<span class="skill-badge" title="${escapeHtml(skill)}">⚡ ${escapeHtml(skill)}</span>`
    )
    .join('')}</div>`
}

export function renderMemberActivityHtml(
  activity: string | null | undefined,
  maxChars = 72
): string {
  if (typeof activity !== 'string') return ''
  const trimmed = activity.trim()
  if (!trimmed) return ''
  const clean = summarizeBubbleText(trimmed, maxChars)
  if (!clean) return ''
  return `<div class="compact-node-activity" title="${escapeHtml(clean)}">▸ ${escapeHtml(clean)}</div>`
}

export function renderProgressRingSvg(
  percent: number,
  size = 14,
  color = 'var(--agy-green)'
): string {
  const r = 5.2
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, percent))
  const offset = circ * (1 - clamped / 100)
  return `<svg viewBox="0 0 14 14" width="${size}" height="${size}" aria-hidden="true"><circle cx="7" cy="7" r="${r}" fill="none" stroke="color-mix(in srgb, currentColor 18%, transparent)" stroke-width="1.7"/><circle cx="7" cy="7" r="${r}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 7 7)"/></svg>`
}

export function renderAgentStatusDot(
  phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'
): string {
  if (phaseCategory === 'done') {
    return '<span class="agent-status-dot is-done" aria-hidden="true"><svg viewBox="0 0 10 10" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.2L4.2 7.4L8.2 2.8"/></svg></span>'
  }
  return `<span class="agent-status-dot is-${phaseCategory}" aria-hidden="true"></span>`
}

export function formatPhaseStatusLabel(
  phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'
): string {
  if (phaseCategory === 'working') return 'Running'
  if (phaseCategory === 'waiting') return 'Waiting'
  if (phaseCategory === 'done') return 'Done'
  return 'Idle'
}

export function formatBoardKindLabel(kind: BoardKindFilter): string {
  if (kind === 'all') return 'All types'
  if (kind === 'brief') return 'Brief'
  if (kind === 'done') return 'Done'
  if (kind === 'stall') return 'Stall'
  if (kind === 'escalate') return 'Escalate'
  return kind
}

export function phaseOrderWeight(
  phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'
): number {
  if (phaseCategory === 'working') return 0
  if (phaseCategory === 'waiting') return 1
  if (phaseCategory === 'unknown') return 2
  return 3
}

export function firstDirectMention(msg: BoardMessage): string | null {
  for (const raw of msg.mentions) {
    const clean = raw.trim()
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (lower === msg.agent.toLowerCase() || BROADCAST_MENTIONS.has(lower)) continue
    return clean
  }
  return null
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
    } else {
      const helper = document.createElement('textarea')
      helper.value = text
      helper.style.position = 'fixed'
      helper.style.opacity = '0'
      document.body.appendChild(helper)
      helper.select()
      document.execCommand('copy')
      helper.remove()
    }
    return true
  } catch {
    return false
  }
}
