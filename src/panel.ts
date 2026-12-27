import type {
  BoardMessage,
  BoardMessageKind,
  MemberTranscriptResponse,
  OrchestrationRunKind,
  SwarmDetail,
  SwarmMember,
  SwarmPanelSnapshot,
  SwarmScreenshotRef,
  SwarmSummaryItem,
  TranscriptStep
} from './protocol'
import {
  buildHandoffGraph,
  buildHiveLayout,
  buildParallelReplayEvents,
  classifyMemberPhase,
  computePhaseProgress,
  escapeHtml,
  filterBoardMessages,
  filterSwarmHistory,
  formatBoardPlainText,
  formatModelLabel,
  formatRelativeTime,
  formatTokenCount,
  formatTranscriptPlainText,
  getFlatTopHexPoints,
  isLongBoardMessage,
  isMemberDone,
  isMemberWorking,
  renderBoardMarkdownHtml
} from './panel-format'
import type {
  HandoffGraph,
  HandoffGraphNode,
  HiveHexCell,
  HiveLayout
} from './panel-format'
import {
  drawBeeOnCanvas,
  isCoordinatorBee,
  pickBeePalette,
  renderBeeAvatarSvg,
  renderBeeSvgGroup
} from './bee-sprites'
import { StageSimulation, summarizeBubbleText } from './stage-sim'
import type { StageActor } from './stage-sim'
import {
  renderParallelDiagramCompactHtml,
  renderParallelDiagramSvg,
  renderSoloDiagramCompactHtml,
  renderSoloDiagramSvg,
  renderSwarmCycleDiagramCompactHtml,
  renderSwarmCycleDiagramSvg
} from './flow-diagrams'

type PanelTab = 'overview' | 'board' | 'members'
type OverviewViewMode = 'flow' | 'room' | 'hive'
type GraphMode = 'hive' | 'mentions'
type OverviewDiagramLayer = 'auto' | 'swarm' | 'parallel'
type ReplaySpeed = 1 | 2 | 4
type BoardKindFilter = BoardMessageKind | 'all'

interface TranscriptCacheEntry {
  swarmId: string
  memberName: string
  loading: boolean
  data: MemberTranscriptResponse | null
  error: string | null
  lastFetchedUpdatedAtMs: number
}

interface ScreenshotCacheEntry {
  swarmId: string
  path: string
  loading: boolean
  dataUrl: string | null
  error: string | null
}

interface LightboxScreenshotState {
  swarmId: string
  item: SwarmScreenshotRef
}

interface PanelUiState {
  snapshot: SwarmPanelSnapshot | null
  initialLoading: boolean
  refreshing: boolean
  error: string | null
  activeTab: PanelTab
  lastRenderedTab: PanelTab | null
  overviewViewMode: OverviewViewMode
  lastRenderedOverviewMode: OverviewViewMode | null
  popoverOpen: boolean
  showOtherWorkspacesOverride: boolean
  historySearchQuery: string
  // Overview state
  expandedThreadIds: Set<string>
  overviewShowAllParallel: boolean
  overviewShowWaveDone: boolean
  overviewShowRetiredSwarm: boolean
  overviewDiagramLayer: OverviewDiagramLayer
  isCompactOverview: boolean
  diagramModalOpen: boolean
  // Board state
  filterAgent: string
  filterKind: BoardKindFilter
  searchQuery: string
  boardFilterDrawerOpen: boolean
  autoScroll: boolean
  unseenBoardCount: number
  expandedMsgSeqs: Set<number>
  copiedFeedback: boolean
  // Members state
  membersSearchQuery: string
  retiredCollapsed: boolean
  expandedMember: string | null
  showTranscriptThinking: boolean
  transcriptExpanded: boolean
  transcriptCopiedFeedback: boolean
  // Colmeia state (Swarm: Hive | Mentions inside Agora)
  graphMode: GraphMode
  replayStepIndex: number | null
  replayPlaying: boolean
  replaySpeed: ReplaySpeed
  // Sala state (interactive 2D stage inside Agora for Swarm & Parallel)
  roomReplayStepIndex: number | null
  roomReplayPlaying: boolean
  roomReplaySpeed: ReplaySpeed
  roomSelectedAgent: string | null
  // Lightbox
  lightboxScreenshot: LightboxScreenshotState | null
  // Memoization signatures
  lastWorkspaceKey: string
  lastRenderedSwarmId: string | null
  lastRenderedBoardTailSeq: number
  lastTabCountsSignature: string
  lastPopoverSignature: string
  lastBannerSignature: string
  lastEmptySignature: string
  lastOverviewSignature: string
  lastMembersListSignature: string
  lastBoardFiltersSignature: string
  lastBoardListSignature: string
  lastGraphSvgSignature: string
  lastDiagramModalSignature: string
  transcripts: Map<string, TranscriptCacheEntry>
  screenshots: Map<string, ScreenshotCacheEntry>
}

interface PanelDomRefs {
  root: HTMLElement
  header: HTMLElement
  titleBtn: HTMLButtonElement
  titleText: HTMLElement
  titleChevron: HTMLElement
  runKindTag: HTMLElement
  statusIndicator: HTMLElement
  statusText: HTMLElement
  refreshBtn: HTMLButtonElement
  popover: HTMLElement
  tabsBar: HTMLElement
  tabOverviewBtn: HTMLButtonElement
  tabBoardBtn: HTMLButtonElement
  tabMembersBtn: HTMLButtonElement
  tabBoardCount: HTMLElement
  tabMembersCount: HTMLElement
  main: HTMLElement
  bannerHost: HTMLElement
  loadingView: HTMLElement
  errorView: HTMLElement
  emptyView: HTMLElement
  emptyHero: HTMLElement
  emptySearchWrap: HTMLElement
  emptySearchInput: HTMLInputElement
  emptyList: HTMLElement
  agoraPanel: HTMLElement
  agoraModeBar: HTMLElement
  agoraModeFlowBtn: HTMLButtonElement
  agoraModeRoomBtn: HTMLButtonElement
  agoraModeHiveBtn: HTMLButtonElement
  overviewView: HTMLElement
  boardView: HTMLElement
  boardSearchInput: HTMLInputElement
  boardFilterBtn: HTMLButtonElement
  boardActivePills: HTMLElement
  boardFilterDrawer: HTMLElement
  boardList: HTMLElement
  boardNewMsgBtn: HTMLButtonElement
  membersView: HTMLElement
  membersSearchInput: HTMLInputElement
  membersList: HTMLElement
  graphView: HTMLElement
  graphControls: HTMLElement
  graphReplayRow: HTMLElement
  graphReplayStartBtn: HTMLButtonElement
  graphReplayPrevBtn: HTMLButtonElement
  graphReplayPlayBtn: HTMLButtonElement
  graphReplayNextBtn: HTMLButtonElement
  graphReplaySlider: HTMLInputElement
  graphReplayLiveBtn: HTMLButtonElement
  graphPostsLabel: HTMLElement
  graphModeHiveBtn: HTMLButtonElement
  graphModeMentionsBtn: HTMLButtonElement
  graphSpeedSelect: HTMLSelectElement
  graphCaption: HTMLElement
  graphSvgHost: HTMLElement
  roomView: HTMLElement
  roomReplayRow: HTMLElement
  roomReplayStartBtn: HTMLButtonElement
  roomReplayPrevBtn: HTMLButtonElement
  roomReplayPlayBtn: HTMLButtonElement
  roomReplayNextBtn: HTMLButtonElement
  roomReplaySlider: HTMLInputElement
  roomSpeedSelect: HTMLSelectElement
  roomReplayLiveBtn: HTMLButtonElement
  roomStepLabel: HTMLElement
  roomModeSubtitle: HTMLElement
  roomCaption: HTMLElement
  roomCanvas: HTMLCanvasElement
  roomFooter: HTMLElement
  lightbox: HTMLElement
  diagramModal: HTMLElement
}

const TAB_ORDER: readonly PanelTab[] = ['overview', 'board', 'members']
const BOARD_KIND_OPTIONS: readonly BoardKindFilter[] = ['all', 'brief', 'done', 'stall', 'escalate']
const REPLAY_INTERVAL_MS: Readonly<Record<ReplaySpeed, number>> = {
  1: 1200,
  2: 650,
  4: 340
}
const ROOM_FRAME_MS = 42 // ~24 FPS cap

const SVG_REFRESH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 3.5v3.25h-3.25"/><path d="M2.5 12.5V9.25h3.25"/><path d="M3.3 6.2a5 5 0 0 1 8.5-1.7l1.7 1.7"/><path d="M12.7 9.8a5 5 0 0 1-8.5 1.7L2.5 9.8"/></svg>'

const SVG_SEARCH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.25" cy="7.25" r="4.5"/><path d="m10.7 10.7 2.8 2.8"/></svg>'

const SVG_FILTER =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M4.5 8h7M6.5 12h3"/></svg>'

const SVG_COPY =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h.5"/></svg>'

const SVG_KIND_SWARM =
  '<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><polygon points="5,1 8.5,3 8.5,7 5,9 1.5,7 1.5,3"/></svg>'

const SVG_KIND_PARALLEL =
  '<svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="2" r="1.1" fill="currentColor" stroke="none"/><path d="M5 3.2V8.2M5 3.4L2 8.2M5 3.4L8 8.2"/></svg>'

const SVG_KIND_SOLO =
  '<svg viewBox="0 0 8 8" width="8" height="8" fill="currentColor" aria-hidden="true"><circle cx="4" cy="4" r="2.2"/></svg>'

const PANEL_STYLES = `
:root {
  color-scheme: dark;
  --agy-green: #4ade80;
  --agy-green-soft: color-mix(in srgb, #22c55e 14%, transparent);
  --agy-blue: #60a5fa;
  --agy-blue-soft: color-mix(in srgb, #3b82f6 15%, transparent);
  --agy-amber: #fbbf24;
  --agy-amber-soft: color-mix(in srgb, #f59e0b 15%, transparent);
  --agy-red: var(--orca-destructive, #f87171);
  --agy-red-soft: color-mix(in srgb, var(--orca-destructive, #ef4444) 15%, transparent);
  --agy-surface: color-mix(in srgb, var(--orca-card, #181b22) 86%, var(--orca-background, #111318));
  --agy-border: var(--orca-border, rgba(148, 163, 184, 0.16));
  --agy-muted: var(--orca-muted-foreground, #8b949e);
}

html.light,
html[data-theme="light"] {
  color-scheme: light;
  --agy-green: #16a34a;
  --agy-green-soft: color-mix(in srgb, #16a34a 12%, transparent);
  --agy-blue: #2563eb;
  --agy-blue-soft: color-mix(in srgb, #2563eb 11%, transparent);
  --agy-amber: #b45309;
  --agy-amber-soft: color-mix(in srgb, #d97706 12%, transparent);
  --agy-red: var(--orca-destructive, #dc2626);
  --agy-red-soft: color-mix(in srgb, var(--orca-destructive, #dc2626) 11%, transparent);
  --agy-surface: var(--orca-card, #f8fafc);
  --agy-border: var(--orca-border, rgba(15, 23, 42, 0.12));
  --agy-muted: var(--orca-muted-foreground, #64748b);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow-x: hidden;
  background: var(--orca-background, #111318);
  color: var(--orca-foreground, #e6edf3);
  font-family: var(--orca-font-sans, system-ui, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 12px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

button, input, select {
  font: inherit;
  color: inherit;
}

button {
  cursor: pointer;
}

button:focus-visible,
input:focus-visible,
select:focus-visible,
[tabindex="0"]:focus-visible {
  outline: 1.5px solid var(--agy-blue);
  outline-offset: 1px;
}

.is-hidden {
  display: none !important;
}

.panel-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  min-width: 0;
  max-width: 100%;
  overflow-x: hidden;
}

/* Header: clean single row + underline tabs */
.panel-header {
  position: relative;
  z-index: 30;
  background: var(--orca-background, #111318);
  flex-shrink: 0;
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px 6px;
  min-width: 0;
}

.header-title-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  padding: 2px 4px;
  margin-left: -4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--orca-foreground);
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  transition: background 120ms ease;
}

.header-title-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.header-title-btn:disabled {
  cursor: default;
}

.header-title-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-chevron {
  font-size: 10px;
  color: var(--agy-muted);
  flex-shrink: 0;
}

.header-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.header-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  white-space: nowrap;
}

.header-status .status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.header-status.is-live {
  color: var(--agy-green);
}

.header-status.is-live .status-dot {
  animation: pulse-dot 2s ease-in-out infinite;
}

.header-status.is-finished {
  color: var(--agy-blue);
}

.run-kind-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 32%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
  flex-shrink: 0;
}

.run-kind-tag svg,
.run-kind-pill svg {
  flex-shrink: 0;
  display: block;
}

.run-kind-tag.is-swarm,
.run-kind-pill.is-swarm {
  border-color: color-mix(in srgb, var(--agy-amber) 34%, transparent);
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.run-kind-tag.is-parallel,
.run-kind-pill.is-parallel {
  border-color: color-mix(in srgb, var(--agy-blue) 32%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.run-kind-tag.is-solo {
  border-color: var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
  color: var(--agy-muted);
}

.run-kind-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 28%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  flex-shrink: 0;
}

.icon-ghost-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--agy-muted);
  flex-shrink: 0;
  transition: color 120ms ease, background 120ms ease;
}

.icon-ghost-btn:hover:not(:disabled) {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.icon-ghost-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.icon-ghost-btn.is-spinning svg {
  animation: spin 0.85s linear infinite;
}

/* Swarm switcher popover */
.swarm-popover {
  position: absolute;
  top: 40px;
  left: 10px;
  right: 10px;
  max-height: 320px;
  overflow-y: auto;
  background: var(--orca-card, #161920);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.38);
  padding: 6px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.popover-group-label {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--agy-muted);
  padding: 6px 8px 3px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--orca-foreground);
  text-align: left;
  font-size: 11.5px;
  transition: background 100ms ease;
}

.popover-item:hover {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.popover-item.is-selected {
  background: color-mix(in srgb, var(--orca-foreground) 10%, transparent);
  font-weight: 600;
}

.popover-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--agy-muted);
  flex-shrink: 0;
}

.popover-dot.is-live {
  background: var(--agy-green);
}

.popover-item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popover-item-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.popover-divider {
  height: 1px;
  background: var(--agy-border);
  margin: 4px 2px;
}

.popover-footer-btn {
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  text-align: left;
  transition: color 100ms ease, background 100ms ease;
}

.popover-footer-btn:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

/* Underline top-level tab bar (scrollable without cut-off down to 219px) */
.tabs-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 12px;
  border-bottom: 1px solid var(--agy-border);
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.tabs-bar::-webkit-scrollbar {
  display: none;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 7px 1px 8px;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 120ms ease, border-color 120ms ease;
}

@media (max-width: 300px) {
  .tabs-bar {
    gap: 10px;
    padding: 0 8px;
  }

  .tab-btn {
    padding: 6px 1px 7px;
    font-size: 11px;
  }
}

.tab-btn:hover {
  color: var(--orca-foreground);
}

.tab-btn.is-active {
  color: var(--orca-foreground);
  font-weight: 600;
  border-bottom-color: var(--orca-foreground);
}

.tab-count {
  font-size: 11px;
  color: var(--agy-muted);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.tab-btn.is-active .tab-count {
  color: var(--agy-muted);
}

/* Mode selector bar inside Agora ([ Fluxo | Sala | Colmeia ]) */
.agora-mode-bar {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.agora-mode-switch {
  display: flex;
  width: 100%;
}

.agora-mode-switch .seg-btn {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Main scroll container */
.panel-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.view-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.surface-card {
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  padding: 11px 12px;
  min-width: 0;
}

.section-label {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
  margin: 0 0 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.section-heading-plain {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  margin: 0 0 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Banners */
.banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 11.5px;
}

.banner.is-error {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.banner.is-warn {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.banner-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

/* Overview: Compact Goal Strip */
.overview-goal-strip {
  padding: 8px 11px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.overview-goal-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.overview-goal-label-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.overview-goal-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
}

.overview-goal-counter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.goal-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  line-height: 1.32;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.goal-line {
  margin: 0;
  font-size: 11px;
  color: var(--agy-muted);
  line-height: 1.38;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.running-alert-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.alert-badge-btn {
  border: none;
  border-radius: 999px;
  padding: 1px 6px;
  font-size: 9.5px;
  font-weight: 600;
  transition: filter 120ms ease;
}

.alert-badge-btn.is-escalate {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.alert-badge-btn.is-stall {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.alert-badge-btn:hover {
  filter: brightness(1.12);
}

/* Overview: Inline Visual Graph Card (Hive / Fan-out) */
.overview-graph-card {
  padding: 8px 10px 9px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.overview-graph-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.overview-graph-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
}

.overview-graph-sub {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
}

.overview-graph-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.overview-hive-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.overview-hive-body .hive-svg {
  max-width: 330px;
  max-height: 226px;
}

/* v0.8.0 / v0.9.0 Architecture Flow Diagrams (Solo / Parallel / Swarm / Hybrid) */
.flow-diagram-box {
  background: color-mix(in srgb, var(--orca-background, #0d1016) 82%, transparent);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  padding: 8px;
  overflow: hidden;
  width: 100%;
}

.flow-diagram-box.is-compact {
  padding: 7px;
  overflow: visible;
}

.diagram-zoom-btn {
  min-width: 24px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 1;
}

.compact-flow-root {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.compact-flow-node {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 8px 9px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--orca-foreground);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

button.compact-flow-node:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 58%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.compact-flow-node.is-orchestrator {
  border-color: color-mix(in srgb, var(--agy-amber) 45%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-amber) 9%, var(--agy-surface));
}

button.compact-flow-node.is-orchestrator:hover {
  border-color: var(--agy-amber);
}

.compact-flow-node.is-parallel,
.compact-flow-node.is-swarm {
  border-left-width: 3px;
}

.compact-flow-node.is-working {
  border-left-color: var(--agy-blue);
}

.compact-flow-node.is-waiting {
  border-left-color: var(--agy-amber);
}

.compact-flow-node.is-done {
  border-left-color: var(--agy-green);
}

.compact-flow-node.is-unknown {
  border-left-color: var(--agy-muted);
}

.compact-node-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  width: 100%;
}

.compact-node-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.compact-node-heading {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.compact-node-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-node-sub {
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-node-status {
  margin-left: auto;
  flex-shrink: 0;
}

.compact-node-brief {
  font-size: 11.5px;
  line-height: 1.38;
  color: var(--orca-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.compact-node-activity {
  font-size: 10.5px;
  line-height: 1.35;
  color: #7dd3fc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  max-width: 100%;
  margin-top: 1px;
}

html.light .compact-node-activity,
html[data-theme="light"] .compact-node-activity {
  color: #0369a1;
}

.skill-badges-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  margin-top: 2px;
}

.skill-badge {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, #818cf8 38%, var(--agy-border));
  background: color-mix(in srgb, #6366f1 14%, transparent);
  color: #a5b4fc;
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

html.light .skill-badge,
html[data-theme="light"] .skill-badge {
  border-color: color-mix(in srgb, #4f46e5 32%, var(--agy-border));
  background: color-mix(in srgb, #4f46e5 10%, transparent);
  color: #4338ca;
}

.compact-flow-node.is-solo-agent.is-working {
  border-color: color-mix(in srgb, var(--agy-blue) 58%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-blue) 8%, var(--agy-surface));
}

.compact-node-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.compact-node-handle {
  font-size: 10.5px;
  color: var(--agy-muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.compact-node-seq {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.compact-flow-connector {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 6px;
  min-width: 0;
}

.compact-flow-connector.is-cycle {
  justify-content: center;
  gap: 6px;
  padding: 1px 4px;
}

.compact-connector-svg {
  display: block;
  flex-shrink: 0;
}

.compact-connector-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.compact-connector-pills {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.compact-connector-note {
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.3;
  word-break: break-word;
}

.compact-dir-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  flex-shrink: 0;
}

.compact-dir-badge.is-brief {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  border: 1px solid color-mix(in srgb, var(--agy-blue) 35%, transparent);
}

.compact-dir-badge.is-delivery {
  background: var(--agy-green-soft);
  color: var(--agy-green);
  border: 1px solid color-mix(in srgb, var(--agy-green) 38%, transparent);
}

.compact-dir-badge.is-neutral {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  color: var(--agy-muted);
  border: 1px solid var(--agy-border);
}

.compact-cycle-symbol {
  font-size: 12px;
  font-weight: 700;
  color: var(--agy-amber);
}

.compact-flow-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.compact-mural-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-amber) 42%, transparent);
  background: color-mix(in srgb, var(--agy-amber) 9%, var(--agy-surface));
  min-width: 0;
}

.compact-mural-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.compact-mural-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: var(--agy-amber);
}

.compact-mural-sub {
  font-size: 10.5px;
  color: var(--orca-foreground);
}

.compact-exchange-chips {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.compact-exchange-chip {
  display: block;
  width: 100%;
  padding: 4px 7px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 38%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-background, #111318) 70%, transparent);
  color: var(--agy-blue);
  font-size: 10.5px;
  font-weight: 600;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: border-color 120ms ease, background 120ms ease;
}

.compact-exchange-chip:hover {
  border-color: var(--agy-blue);
  background: var(--agy-blue-soft);
}

.compact-exchange-chip.is-bidir {
  color: var(--agy-amber);
  border-color: color-mix(in srgb, var(--agy-amber) 45%, var(--agy-border));
}

.compact-exchange-chip.is-bidir:hover {
  border-color: var(--agy-amber);
  background: var(--agy-amber-soft);
}

.compact-exchange-chip.is-done {
  color: var(--agy-green);
  border-color: color-mix(in srgb, var(--agy-green) 45%, var(--agy-border));
}

.compact-exchange-chip.is-done:hover {
  border-color: var(--agy-green);
  background: var(--agy-green-soft);
}

.compact-cycle-rail {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-left: 16px;
  margin-left: 4px;
  border-left: 2px solid color-mix(in srgb, var(--agy-amber) 60%, var(--agy-blue));
  min-width: 0;
}

.compact-rail-item {
  position: relative;
  display: flex;
  align-items: stretch;
  min-width: 0;
}

.compact-rail-mark {
  position: absolute;
  left: -24px;
  top: 12px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--orca-background, #111318);
  border: 1px solid color-mix(in srgb, var(--agy-amber) 55%, var(--agy-blue));
  color: var(--agy-amber);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
}

.compact-flow-legend {
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, var(--agy-border) 75%, transparent);
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.35;
}

.compact-flow-empty {
  padding: 10px 8px;
  border-radius: 7px;
  border: 1px dashed var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  text-align: center;
}

.compact-wave-summary {
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-green) 42%, var(--agy-border));
  background: var(--agy-green-soft);
  color: var(--agy-green);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.38;
  text-align: center;
}

.wave-pills-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 6px;
}

.wave-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-green) 42%, var(--agy-border));
  background: var(--agy-green-soft);
  color: var(--agy-green);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}

.wave-pill-btn:hover {
  border-color: var(--agy-green);
  background: color-mix(in srgb, var(--agy-green) 22%, transparent);
}

.wave-pill-btn.is-expanded {
  border-color: var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  color: var(--agy-muted);
}

.wave-pill-btn.is-expanded:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, var(--agy-border));
}

.wave-history-link {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 10.5px;
  font-weight: 500;
  transition: color 120ms ease, background 120ms ease;
}

.wave-history-link:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.history-mode-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 32%, var(--agy-border));
  background: var(--agy-blue-soft);
  font-size: 11px;
}

.history-mode-text {
  color: var(--agy-blue);
  font-weight: 600;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-return-btn {
  flex-shrink: 0;
}

.overview-history-link-btn {
  width: 100%;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}

.overview-history-link-btn:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.compact-flow-caption {
  font-size: 10.5px;
  color: var(--agy-muted);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diagram-modal-dialog {
  width: 100%;
  max-width: 720px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--orca-card, #161920);
  min-width: 0;
}

.diagram-modal-scroll {
  overflow: auto;
  max-height: 74vh;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-background, #0d1016) 85%, transparent);
  padding: 8px;
  -webkit-overflow-scrolling: touch;
}

.diagram-modal-canvas {
  min-width: 620px;
}

.flow-stage-svg {
  display: block;
  width: 100%;
  height: auto;
}

.flow-node-hit,
.flow-edge-hit {
  cursor: pointer;
  transition: opacity 120ms ease, filter 120ms ease;
}

.flow-node-hit:hover,
.flow-edge-hit:hover {
  filter: brightness(1.12);
}

.flow-legend-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding-top: 7px;
  border-top: 1px solid color-mix(in srgb, var(--agy-border) 75%, transparent);
  font-size: 10.5px;
  color: var(--agy-muted);
}

.flow-legend-items {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}

.flow-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.flow-swatch {
  width: 14px;
  height: 2px;
  border-radius: 2px;
  display: inline-block;
  flex-shrink: 0;
}

.flow-legend-latest {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hybrid-layer-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  border: 1px solid var(--agy-border);
  gap: 2px;
  flex-shrink: 0;
}

.hybrid-layer-pill {
  border: none;
  background: transparent;
  color: var(--agy-muted);
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease;
}

.hybrid-layer-pill:hover {
  color: var(--orca-foreground);
}

.hybrid-layer-pill.is-on-swarm {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.hybrid-layer-pill.is-on-parallel {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.solo-diagram-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.solo-diagram-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.solo-diagram-title-row {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.fanout-diagram-shell {
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
}

.anim-flow {
  stroke-dasharray: 6 6;
  animation: flow-dash-down 1.1s linear infinite;
}

.anim-pulse {
  animation: flow-pulse-ring 1.5s ease-in-out infinite;
}

html.is-page-hidden .anim-flow,
html.is-page-hidden .anim-pulse {
  animation: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .anim-flow,
  .anim-pulse,
  .header-status.is-live .status-dot,
  .agent-status-dot.is-working {
    animation: none !important;
  }
}

/* Overview: Readable Agent / Task Rows */
.overview-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.overview-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.overview-section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
}

.overview-section-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.agent-task-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.agent-task-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  border-left: 3px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.agent-task-row:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.agent-task-row.is-working {
  border-left-color: var(--agy-blue);
}

.agent-task-row.is-waiting {
  border-left-color: var(--agy-amber);
}

.agent-task-row.is-done {
  border-left-color: var(--agy-green);
}

.agent-task-row.is-unknown {
  border-left-color: var(--agy-muted);
}

.agent-task-avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  margin-top: 1px;
}

.agent-status-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid var(--agy-surface);
}

.agent-status-dot.is-working {
  background: var(--agy-blue);
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.agent-status-dot.is-waiting {
  background: var(--agy-amber);
}

.agent-status-dot.is-done {
  width: 12px;
  height: 12px;
  background: var(--agy-green);
  color: #052e16;
}

html.light .agent-status-dot.is-done,
html[data-theme="light"] .agent-status-dot.is-done {
  color: #ffffff;
}

.agent-status-dot.is-unknown {
  background: var(--agy-muted);
}

.agent-task-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agent-task-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 7px;
  min-width: 0;
}

.agent-task-title {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.38;
  color: var(--orca-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.agent-task-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.agent-task-handle {
  font-size: 10.5px;
  color: var(--agy-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 150px;
}

.overview-show-all-btn {
  width: 100%;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px dashed var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}

.overview-show-all-btn:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.model-badge {
  display: inline-block;
  max-width: 160px;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--agy-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-working-count {
  color: var(--agy-blue);
  font-weight: 600;
}

.worker-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px 2px 5px;
  border-radius: 999px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--orca-foreground);
  font-size: 11px;
  font-weight: 500;
  max-width: 140px;
  flex-shrink: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.worker-pill-btn:hover {
  border-color: var(--agy-blue);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.worker-pill-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Overview: Threads */
.threads-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thread-card {
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  overflow: hidden;
  transition: border-color 120ms ease;
}

.thread-card:hover {
  border-color: color-mix(in srgb, var(--orca-foreground) 22%, transparent);
}

.thread-card-btn {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  background: transparent;
  text-align: left;
}

.thread-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}

.thread-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thread-status {
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  flex-shrink: 0;
}

.thread-status.is-done {
  color: var(--agy-green);
}

.thread-status.is-moving {
  color: var(--agy-blue);
}

.thread-goal {
  margin: 0;
  font-size: 11px;
  color: var(--agy-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.thread-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.thread-track {
  flex: 1;
  height: 3px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--orca-foreground) 11%, transparent);
  overflow: hidden;
}

.thread-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--agy-blue);
  transition: width 220ms ease;
}

.thread-fill.is-done {
  background: var(--agy-green);
}

.thread-count {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.thread-members-drawer {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 0 12px 10px;
}

/* Overview: Coordinator card */
.coord-card-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  transition: border-color 120ms ease;
}

.coord-card-btn:hover {
  border-color: color-mix(in srgb, var(--orca-foreground) 24%, transparent);
}

.coord-card-body {
  flex: 1;
  min-width: 0;
}

.coord-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.coord-card-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.coord-card-snippet {
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: 2px;
}

/* Screenshots Timeline (only rendered when > 0) */
.screenshots-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 8px;
}

.screenshot-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--agy-border);
  border-radius: 7px;
  padding: 5px;
  background: var(--agy-surface);
  min-width: 0;
}

.screenshot-thumb-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 16 / 10;
  padding: 0;
  border: none;
  border-radius: 4px;
  overflow: hidden;
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

.screenshot-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.screenshot-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px;
  font-size: 10px;
  color: var(--agy-muted);
  text-align: center;
}

.screenshot-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: var(--agy-muted);
}

.screenshot-agent {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.screenshot-caption {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Search inputs */
.search-bar-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.search-box {
  flex: 1;
  min-width: 0;
  position: relative;
  display: flex;
  align-items: center;
}

.search-box-icon {
  position: absolute;
  left: 9px;
  display: inline-flex;
  color: var(--agy-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 30px;
  padding: 0 10px 0 28px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--orca-foreground);
  font-size: 12px;
}

.search-input::placeholder {
  color: var(--agy-muted);
}

.filter-icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--agy-muted);
  flex-shrink: 0;
  transition: color 120ms ease, border-color 120ms ease;
}

.filter-icon-btn:hover,
.filter-icon-btn[aria-expanded="true"] {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--orca-foreground) 26%, transparent);
}

.filter-icon-btn.has-active::after {
  content: '';
  position: absolute;
  top: 5px;
  right: 5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--agy-blue);
}

.active-filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.removable-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 40%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 11px;
  font-weight: 500;
}

.filter-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
}

.filter-chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  transition: border-color 120ms ease, color 120ms ease, background 120ms ease;
}

.filter-chip:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--orca-foreground) 28%, transparent);
}

.filter-chip.is-active {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, transparent);
  font-weight: 500;
}

.filter-drawer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--agy-border);
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  transition: color 120ms ease, background 120ms ease, border-color 120ms ease;
}

.mini-btn:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

.mini-btn[aria-pressed="true"] {
  color: var(--agy-blue);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, transparent);
  background: var(--agy-blue-soft);
}

/* Board Messages: clean divided feed (no heavy boxes) */
.board-feed {
  display: flex;
  flex-direction: column;
}

.board-msg {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 2px;
  border-bottom: 1px solid var(--agy-border);
  min-width: 0;
  transition: background 260ms ease;
}

.board-msg:last-child {
  border-bottom: none;
}

.board-msg.is-flash {
  background: var(--agy-blue-soft);
  border-radius: 6px;
}

.board-msg-avatar {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.board-msg-content {
  flex: 1;
  min-width: 0;
}

.board-msg-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
  min-width: 0;
}

.board-msg-route {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-wrap: wrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.board-msg-arrow {
  color: var(--agy-muted);
  font-weight: 400;
}

.board-msg-author-btn {
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  font-weight: 600;
  color: var(--orca-foreground);
}

.board-msg-author-btn:hover {
  color: var(--agy-blue);
}

.board-msg-target-btn {
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  font-weight: 500;
  color: var(--agy-muted);
}

.board-msg-target-btn:hover {
  color: var(--agy-blue);
}

.board-msg-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.kind-tag {
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.kind-tag.is-done {
  background: var(--agy-green-soft);
  color: var(--agy-green);
}

.kind-tag.is-stall {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.kind-tag.is-escalate {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.msg-body {
  font-size: 12px;
  line-height: 1.5;
  color: color-mix(in srgb, var(--orca-foreground) 90%, transparent);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.msg-body.is-collapsed {
  position: relative;
  max-height: 136px;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
}

.msg-body .md-p {
  margin: 0 0 5px;
}

.msg-body .md-p:last-child {
  margin-bottom: 0;
}

.msg-body .md-heading {
  font-weight: 600;
  margin: 5px 0 3px;
  color: var(--orca-foreground);
}

.msg-body .md-h1 { font-size: 13px; }
.msg-body .md-h2 { font-size: 12.5px; }
.msg-body .md-h3 { font-size: 12px; }

.msg-body .md-list {
  margin: 3px 0 5px;
  padding-left: 16px;
}

.msg-body .md-list li {
  margin: 2px 0;
}

.msg-body .md-code-block {
  margin: 5px 0;
  padding: 7px 9px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
  border: 1px solid var(--agy-border);
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  overflow-x: auto;
  white-space: pre;
}

.tok-code {
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
}

.tok-mention,
.tok-seq {
  display: inline;
  padding: 0 3px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font: inherit;
  font-weight: 500;
  color: var(--agy-blue);
}

.tok-mention:hover,
.tok-seq:hover {
  background: var(--agy-blue-soft);
}

.msg-expand-btn {
  margin-top: 4px;
  padding: 0;
  border: none;
  background: transparent;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
}

.msg-expand-btn:hover {
  color: var(--orca-foreground);
}

.new-msgs-btn {
  position: sticky;
  bottom: 10px;
  align-self: center;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 45%, transparent);
  background: var(--orca-card, #181c24);
  color: var(--agy-blue);
  font-size: 11px;
  font-weight: 600;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

/* Members */
.members-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.members-group-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  border: none;
  background: transparent;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
  text-align: left;
}

.members-group-toggle:hover {
  color: var(--orca-foreground);
}

.member-item {
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  overflow: hidden;
}

.member-row-btn {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 11px;
  border: none;
  background: transparent;
  text-align: left;
  transition: background 120ms ease;
}

.member-row-btn:hover {
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.member-avatar-col {
  flex-shrink: 0;
  margin-top: 1px;
}

.member-info-col {
  flex: 1;
  min-width: 0;
}

.member-top-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.member-name-wrap {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.member-handle {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-subrole {
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
}

.member-subrole.is-working {
  color: var(--agy-blue);
  font-weight: 500;
}

.member-subrole.is-waiting {
  color: var(--agy-amber);
  font-weight: 500;
}

.member-right-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.member-snippet {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--agy-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

/* Inline Live Transcript Drawer */
.transcript-drawer {
  border-top: 1px solid var(--agy-border);
  padding: 9px 11px 10px;
  background: color-mix(in srgb, var(--orca-background, #111318) 55%, var(--agy-surface));
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.transcript-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.transcript-title {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--agy-muted);
}

.transcript-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.transcript-steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}

.transcript-steps.is-expanded {
  max-height: 440px;
}

.step-item {
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  font-size: 11px;
}

.step-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 10px;
  color: var(--agy-muted);
  margin-bottom: 3px;
}

.step-summary {
  color: var(--orca-foreground);
  white-space: pre-wrap;
  word-break: break-word;
}

.step-thinking {
  margin-top: 4px;
  padding-left: 7px;
  border-left: 2px solid var(--agy-border);
  color: var(--agy-muted);
  font-style: italic;
  white-space: pre-wrap;
  word-break: break-word;
}

/* Graph Tab: Replay Bar + Hive / Mentions / Room */
.graph-controls {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.replay-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.replay-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 600;
  transition: color 100ms ease, background 100ms ease;
}

.replay-btn:hover:not(:disabled) {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.replay-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.replay-slider {
  flex: 1;
  min-width: 60px;
  height: 4px;
  accent-color: var(--agy-blue);
  cursor: pointer;
}

.replay-live-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.replay-live-btn:hover {
  color: var(--orca-foreground);
}

.replay-live-btn[aria-pressed="true"] {
  color: var(--agy-green);
}

.replay-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.graph-subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.graph-posts-label {
  font-size: 11px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.graph-right-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.segmented-control {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  border: 1px solid var(--agy-border);
}

.seg-btn {
  height: 21px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  transition: color 100ms ease, background 100ms ease;
}

.seg-btn:hover {
  color: var(--orca-foreground);
}

.seg-btn.is-active {
  background: var(--orca-card, #1d222b);
  color: var(--orca-foreground);
  font-weight: 600;
}

.speed-select {
  height: 25px;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--agy-muted);
  font-size: 11px;
  cursor: pointer;
}

.graph-caption {
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.graph-caption:hover {
  color: var(--orca-foreground);
}

/* Hive & Mentions SVG canvas */
.graph-svg-stage {
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  padding: 10px 8px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.hive-svg,
.mentions-svg {
  width: 100%;
  max-width: 420px;
  height: auto;
  display: block;
  overflow: visible;
}

.hive-hex-poly {
  fill: color-mix(in srgb, var(--orca-background, #111318) 65%, var(--agy-surface));
  stroke: var(--agy-border);
  stroke-width: 1.4;
  transition: stroke 160ms ease, fill 160ms ease;
}

.hive-hex-poly.is-done {
  stroke: color-mix(in srgb, var(--agy-green) 72%, transparent);
}

.hive-hex-poly.is-msg {
  stroke: var(--agy-blue);
  stroke-width: 1.9;
}

.hive-hex-poly.is-center {
  fill: color-mix(in srgb, var(--orca-foreground) 4%, var(--orca-background, #111318));
}

.hive-hex-title {
  font-size: 8.5px;
  font-weight: 600;
  fill: var(--orca-foreground);
  text-anchor: middle;
}

.hive-hex-sub {
  font-size: 7.5px;
  fill: var(--agy-muted);
  text-anchor: middle;
}

.hive-member-hit {
  cursor: pointer;
}

.hive-member-hit:hover {
  filter: brightness(1.18);
}

.hive-overflow-badge {
  font-size: 7.5px;
  font-weight: 600;
  fill: var(--agy-muted);
  text-anchor: middle;
}

.hive-edge-msg {
  fill: none;
  stroke: var(--agy-blue);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.hive-edge-work {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-blue) 68%, transparent);
  stroke-width: 1.4;
  stroke-dasharray: 4 3;
  stroke-linecap: round;
}

.hive-edge-wait {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-muted) 55%, transparent);
  stroke-width: 1.2;
  stroke-dasharray: 3 3;
}

.graph-legend {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 10.5px;
  color: var(--agy-muted);
  padding-top: 2px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-line {
  width: 14px;
  height: 2px;
  border-radius: 1px;
  display: inline-block;
}

.legend-line.is-done { background: var(--agy-green); }
.legend-line.is-msg { background: var(--agy-blue); }
.legend-line.is-wait {
  height: 0;
  border-top: 1.5px dashed var(--agy-muted);
}

/* Mentions SVG styles */
.mentions-edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
  cursor: pointer;
}

.mentions-edge-line {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-muted) 45%, transparent);
  stroke-width: 1.3;
  cursor: pointer;
}

.mentions-edge-line.is-latest {
  stroke: var(--agy-blue);
  stroke-width: 2;
}

.mentions-count-bg {
  fill: var(--orca-background, #111318);
  stroke: var(--agy-border);
  stroke-width: 0.8;
}

.mentions-count-text {
  font-size: 8px;
  font-weight: 600;
  fill: var(--orca-foreground);
  text-anchor: middle;
  dominant-baseline: central;
}

.mentions-node {
  cursor: pointer;
}

.mentions-node-ring {
  fill: color-mix(in srgb, var(--orca-background, #111318) 80%, transparent);
  stroke: var(--agy-border);
  stroke-width: 1.2;
}

.mentions-node-ring.is-working {
  stroke: var(--agy-green);
}

.mentions-node-ring.is-waiting {
  stroke: var(--agy-amber);
}

.mentions-node-label {
  font-size: 8.5px;
  font-weight: 500;
  fill: var(--orca-foreground);
  text-anchor: middle;
}

/* Parallel Fan-out Diagram (1 -> N independent lanes, zero peer links) */
.graph-svg-stage.is-fanout {
  background: transparent;
  border: none;
  padding: 0;
  align-items: stretch;
  gap: 0;
}

.fanout-stage {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  min-width: 0;
}

.fanout-orch-card {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 9px 11px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--agy-amber) 36%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-amber) 6%, var(--agy-surface));
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease;
}

.fanout-orch-card:hover {
  border-color: var(--agy-amber);
}

.fanout-orch-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fanout-orch-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.fanout-orch-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fanout-orch-meta {
  font-size: 11px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
}

.fanout-orch-meta .is-working-num {
  color: var(--agy-blue);
  font-weight: 600;
}

.fanout-connectors {
  width: 100%;
  height: 34px;
  display: block;
  overflow: visible;
}

.fanout-branch {
  fill: none;
  stroke-width: 1.6;
  stroke-linecap: round;
}

.fanout-branch.is-working {
  stroke: var(--agy-blue);
}

.fanout-branch.is-done {
  stroke: var(--agy-green);
}

.fanout-branch.is-waiting {
  stroke: var(--agy-amber);
  stroke-dasharray: 3 3;
}

.fanout-branch.is-unknown {
  stroke: color-mix(in srgb, var(--agy-muted) 60%, transparent);
}

.fanout-lanes {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.fanout-lane-card {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  border-left: 3px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.fanout-lane-card:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.fanout-lane-card.is-working {
  border-left-color: var(--agy-blue);
}

.fanout-lane-card.is-done {
  border-left-color: var(--agy-green);
}

.fanout-lane-card.is-waiting {
  border-left-color: var(--agy-amber);
}

.fanout-lane-card.is-unknown {
  border-left-color: var(--agy-muted);
}

.fanout-status-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.fanout-status-badge.is-working {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.fanout-status-badge.is-waiting {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.fanout-status-badge.is-done {
  background: var(--agy-green-soft);
  color: var(--agy-green);
}

.fanout-status-badge.is-unknown {
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
  color: var(--agy-muted);
}

.fanout-legend {
  margin-top: 9px;
  font-size: 10.5px;
  color: var(--agy-muted);
  text-align: center;
  line-height: 1.35;
}

/* Room Top-Level Tab (2D canvas + replay controls) */
.room-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.room-subbar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.room-mode-subtitle {
  font-size: 10.5px;
  line-height: 1.35;
  color: var(--agy-muted);
  min-width: 0;
  word-break: break-word;
}

.room-stage-wrap {
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.room-canvas {
  width: 100%;
  height: 290px;
  display: block;
  cursor: pointer;
}

.room-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-top: 1px solid var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  min-height: 32px;
}

.room-footer-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.room-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

/* Empty & Loading states */
.empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: 26px 14px 12px;
}

.empty-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.empty-sub {
  margin: 0;
  font-size: 11.5px;
  color: var(--agy-muted);
}

.empty-swarm-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.empty-swarm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease;
}

.empty-swarm-row:hover {
  border-color: var(--agy-blue);
}

.empty-swarm-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
}

.empty-swarm-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-swarm-bottom {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  min-width: 0;
}

.empty-swarm-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

@media (max-width: 340px) {
  .empty-swarm-row {
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
    padding: 8px 9px;
  }

  .empty-swarm-top {
    align-items: flex-start;
    width: 100%;
  }

  .empty-swarm-top .popover-dot {
    margin-top: 5px;
  }

  .empty-swarm-title {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.35;
    word-break: break-word;
  }

  .empty-swarm-bottom {
    width: 100%;
    padding-left: 13px;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 5px 6px;
  }
}

.empty-footer-link {
  align-self: center;
  border: none;
  background: transparent;
  padding: 4px 8px;
  font-size: 11px;
  color: var(--agy-muted);
}

.empty-footer-link:hover {
  color: var(--orca-foreground);
}

.muted-note {
  font-size: 11.5px;
  color: var(--agy-muted);
  padding: 8px 2px;
}

.skeleton-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-block {
  border-radius: 8px;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--orca-foreground) 6%, transparent) 25%,
    color-mix(in srgb, var(--orca-foreground) 12%, transparent) 50%,
    color-mix(in srgb, var(--orca-foreground) 6%, transparent) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}

/* Lightbox */
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: rgba(0, 0, 0, 0.76);
}

.lightbox-dialog {
  width: 100%;
  max-width: 520px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--orca-card, #161920);
}

.lightbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--agy-muted);
}

.lightbox-body {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: auto;
  max-height: 68vh;
}

.lightbox-img {
  max-width: 100%;
  max-height: 66vh;
  border-radius: 6px;
  display: block;
}

.lightbox-caption {
  font-size: 11px;
  color: var(--agy-muted);
  word-break: break-word;
}

.bee-avatar {
  display: block;
  flex-shrink: 0;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.4; transform: scale(0.85); }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@keyframes flow-dash-down {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}

@keyframes flow-pulse-ring {
  0%, 100% { opacity: 0.92; }
  50% { opacity: 0.35; }
}
`

const BROADCAST_MENTIONS = new Set(['all', 'everyone', 'swarm', 'here'])

function applyTheme(colorScheme: 'light' | 'dark'): void {
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(colorScheme)
  root.dataset.theme = colorScheme
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return 'Falha na requisição'
}

function transcriptKey(swarmId: string, memberName: string): string {
  return `${swarmId}::${memberName}`
}

function screenshotKey(swarmId: string, imgPath: string): string {
  return `${swarmId}::${imgPath}`
}

function isSafeImageDataUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false
  return /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(url.trim())
}

function isParallelRun(run: { runKind?: OrchestrationRunKind } | null | undefined): boolean {
  return run?.runKind === 'parallel'
}

function isOrchestratorOrCoordinator(member: { name: string; role?: string }): boolean {
  if (isCoordinatorBee(member.name, member.role)) return true
  const roleLower = (member.role ?? '').trim().toLowerCase()
  const nameLower = (member.name ?? '').trim().toLowerCase()
  return roleLower === 'orchestrator' || nameLower === 'orchestrator'
}

function getVisibleTabs(swarm: SwarmDetail | null): readonly PanelTab[] {
  return isParallelRun(swarm)
    ? (['overview', 'members'] as const)
    : TAB_ORDER
}

function getPlanTaskSafe(plan: SwarmDetail['plan'], memberName: string): string {
  if (!plan || !plan.tasks) return ''
  if (!Object.hasOwn(plan.tasks, memberName)) return ''
  const raw = plan.tasks[memberName]
  return typeof raw === 'string' ? raw.trim() : ''
}

function resolveMemberBrief(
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

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
}

function renderMemberSkillsHtml(skills: readonly string[] | undefined, maxCount = 3): string {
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

function renderMemberActivityHtml(activity: string | null | undefined, maxChars = 72): string {
  if (typeof activity !== 'string') return ''
  const trimmed = activity.trim()
  if (!trimmed) return ''
  const clean = summarizeBubbleText(trimmed, maxChars)
  if (!clean) return ''
  return `<div class="compact-node-activity" title="${escapeHtml(clean)}">▸ ${escapeHtml(clean)}</div>`
}

function renderProgressRingSvg(percent: number, size = 14, color = 'var(--agy-green)'): string {
  const r = 5.2
  const circ = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, percent))
  const offset = circ * (1 - clamped / 100)
  return `<svg viewBox="0 0 14 14" width="${size}" height="${size}" aria-hidden="true"><circle cx="7" cy="7" r="${r}" fill="none" stroke="color-mix(in srgb, currentColor 18%, transparent)" stroke-width="1.7"/><circle cx="7" cy="7" r="${r}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 7 7)"/></svg>`
}

function renderAgentStatusDot(phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'): string {
  if (phaseCategory === 'done') {
    return '<span class="agent-status-dot is-done" aria-hidden="true"><svg viewBox="0 0 10 10" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.2L4.2 7.4L8.2 2.8"/></svg></span>'
  }
  return `<span class="agent-status-dot is-${phaseCategory}" aria-hidden="true"></span>`
}

function formatPhaseStatusLabel(phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'): string {
  if (phaseCategory === 'working') return 'Em andamento'
  if (phaseCategory === 'waiting') return 'Aguardando'
  if (phaseCategory === 'done') return 'Concluído'
  return 'Inativo'
}

function formatBoardKindLabel(kind: BoardKindFilter): string {
  if (kind === 'all') return 'Todos os tipos'
  if (kind === 'brief') return 'Brief'
  if (kind === 'done') return 'Concluído'
  if (kind === 'stall') return 'Travado'
  if (kind === 'escalate') return 'Escalonado'
  return kind
}

function phaseOrderWeight(phaseCategory: 'working' | 'waiting' | 'done' | 'unknown'): number {
  if (phaseCategory === 'working') return 0
  if (phaseCategory === 'waiting') return 1
  if (phaseCategory === 'unknown') return 2
  return 3
}

function firstDirectMention(msg: BoardMessage): string | null {
  for (const raw of msg.mentions) {
    const clean = raw.trim()
    if (!clean) continue
    const lower = clean.toLowerCase()
    if (lower === msg.agent.toLowerCase() || BROADCAST_MENTIONS.has(lower)) continue
    return clean
  }
  return null
}

function computeEdgeGeometry(
  from: HandoffGraphNode,
  to: HandoffGraphNode,
  hasReverse: boolean
): { d: string; labelX: number; labelY: number } {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dist = Math.hypot(dx, dy) || 1
  const ux = dx / dist
  const uy = dy / dist
  const rFrom = from.isCoordinator ? 16 : 13
  const rTo = to.isCoordinator ? 16 : 13

  const sx = from.x + ux * (rFrom + 2)
  const sy = from.y + uy * (rFrom + 2)
  const ex = to.x - ux * (rTo + 6)
  const ey = to.y - uy * (rTo + 6)

  const px = -uy
  const py = ux
  const bend = hasReverse ? 18 : 6
  const cx = (sx + ex) / 2 + px * bend
  const cy = (sy + ey) / 2 + py * bend

  const labelX = 0.25 * sx + 0.5 * cx + 0.25 * ex
  const labelY = 0.25 * sy + 0.5 * cy + 0.25 * ey

  return {
    d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    labelX: Math.round(labelX * 10) / 10,
    labelY: Math.round(labelY * 10) / 10
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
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

function buildShellDom(): PanelDomRefs {
  const styleEl = document.createElement('style')
  styleEl.textContent = PANEL_STYLES
  document.head.appendChild(styleEl)

  document.body.innerHTML = ''

  const root = document.createElement('div')
  root.className = 'panel-shell'

  root.innerHTML = `
    <header class="panel-header">
      <div class="header-row">
        <button type="button" class="header-title-btn" data-ref="titleBtn" aria-haspopup="menu" aria-expanded="false">
          <span class="header-title-text" data-ref="titleText">AgY Swarm</span>
          <span class="header-chevron is-hidden" data-ref="titleChevron">▾</span>
        </button>
        <div class="header-right">
          <span class="run-kind-tag is-hidden" data-ref="runKindTag"></span>
          <span class="header-status" data-ref="statusIndicator"><span class="status-dot"></span><span data-ref="statusText">Carregando</span></span>
          <button type="button" class="icon-ghost-btn" data-ref="refreshBtn" title="Atualizar" aria-label="Atualizar">${SVG_REFRESH}</button>
        </div>
      </div>
      <div class="swarm-popover is-hidden" data-ref="popover" role="menu" aria-label="Trocar execução"></div>
      <nav class="tabs-bar is-hidden" data-ref="tabsBar" role="tablist" aria-label="Abas do painel">
        <button type="button" class="tab-btn is-active" id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" tabindex="0" data-tab="overview">Agora</button>
        <button type="button" class="tab-btn" id="tab-board" role="tab" aria-selected="false" aria-controls="panel-board" tabindex="-1" data-tab="board">Mural <span class="tab-count" data-ref="tabBoardCount"></span></button>
        <button type="button" class="tab-btn" id="tab-members" role="tab" aria-selected="false" aria-controls="panel-members" tabindex="-1" data-tab="members">Agentes <span class="tab-count" data-ref="tabMembersCount"></span></button>
      </nav>
    </header>
    <main class="panel-main" data-ref="main">
      <div data-ref="bannerHost"></div>
      <section class="skeleton-stack" data-ref="loadingView" aria-label="Carregando painel">
        <div class="skeleton-block" style="height: 68px;"></div>
        <div class="skeleton-block" style="height: 92px;"></div>
        <div class="skeleton-block" style="height: 80px;"></div>
      </section>
      <section class="is-hidden" data-ref="errorView"></section>
      <section class="is-hidden view-stack" data-ref="emptyView">
        <div data-ref="emptyHero"></div>
        <div class="search-box is-hidden" data-ref="emptySearchWrap">
          <span class="search-box-icon">${SVG_SEARCH}</span>
          <input type="search" class="search-input" data-ref="emptySearchInput" placeholder="Buscar histórico" aria-label="Buscar histórico" />
        </div>
        <div class="view-stack" data-ref="emptyList"></div>
      </section>
      <section class="is-hidden view-stack" id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" data-ref="agoraPanel">
        <div class="agora-mode-bar" data-ref="agoraModeBar" role="group" aria-label="Modo de visualização">
          <div class="segmented-control agora-mode-switch">
            <button type="button" class="seg-btn is-active" data-ref="agoraModeFlowBtn" data-agora-mode="flow" aria-pressed="true">Fluxo</button>
            <button type="button" class="seg-btn" data-ref="agoraModeRoomBtn" data-agora-mode="room" aria-pressed="false">Sala</button>
            <button type="button" class="seg-btn" data-ref="agoraModeHiveBtn" data-agora-mode="hive" aria-pressed="false">Colmeia</button>
          </div>
        </div>
        <div class="view-stack" data-ref="overviewView"></div>
        <div class="is-hidden view-stack" data-ref="graphView">
          <div class="graph-controls" data-ref="graphControls">
            <div class="replay-row" data-ref="graphReplayRow">
              <button type="button" class="replay-btn" data-ref="graphReplayStartBtn" title="Ir para o início" aria-label="Ir para o início">|&lt;</button>
              <button type="button" class="replay-btn" data-ref="graphReplayPrevBtn" title="Post anterior" aria-label="Post anterior">&lt;</button>
              <button type="button" class="replay-btn" data-ref="graphReplayPlayBtn" title="Reproduzir ou pausar" aria-label="Reproduzir replay">▶</button>
              <button type="button" class="replay-btn" data-ref="graphReplayNextBtn" title="Próximo post" aria-label="Próximo post">&gt;</button>
              <input type="range" class="replay-slider" data-ref="graphReplaySlider" min="0" max="0" step="1" value="0" aria-label="Linha do tempo do replay" />
              <button type="button" class="replay-live-btn" data-ref="graphReplayLiveBtn" aria-pressed="true" title="Voltar ao vivo"><span class="replay-live-dot"></span><span>Ao vivo</span></button>
            </div>
            <div class="graph-subbar">
              <span class="graph-posts-label" data-ref="graphPostsLabel">0 posts</span>
              <div class="graph-right-tools">
                <div class="segmented-control" role="group" aria-label="Modo da colmeia">
                  <button type="button" class="seg-btn is-active" data-ref="graphModeHiveBtn" data-graph-mode="hive">Colmeia</button>
                  <button type="button" class="seg-btn" data-ref="graphModeMentionsBtn" data-graph-mode="mentions">Menções</button>
                </div>
                <select class="speed-select" data-ref="graphSpeedSelect" aria-label="Velocidade do replay" title="Velocidade do replay">
                  <option value="1">1x</option>
                  <option value="2">2x</option>
                  <option value="4">4x</option>
                </select>
              </div>
            </div>
            <div class="graph-caption is-hidden" data-ref="graphCaption" title="Clique para abrir este post no Mural"></div>
          </div>
          <div class="graph-svg-stage" data-ref="graphSvgHost"></div>
        </div>
        <div class="is-hidden view-stack" data-ref="roomView">
          <div class="room-controls">
            <div class="replay-row" data-ref="roomReplayRow">
              <button type="button" class="replay-btn" data-ref="roomReplayStartBtn" title="Ir para o início" aria-label="Ir para o início">|&lt;</button>
              <button type="button" class="replay-btn" data-ref="roomReplayPrevBtn" title="Passo anterior" aria-label="Passo anterior">&lt;</button>
              <button type="button" class="replay-btn" data-ref="roomReplayPlayBtn" title="Reproduzir ou pausar" aria-label="Reproduzir replay">▶</button>
              <button type="button" class="replay-btn" data-ref="roomReplayNextBtn" title="Próximo passo" aria-label="Próximo passo">&gt;</button>
              <input type="range" class="replay-slider" data-ref="roomReplaySlider" min="0" max="0" step="1" value="0" aria-label="Linha do tempo da sala" />
              <select class="speed-select" data-ref="roomSpeedSelect" aria-label="Velocidade do replay" title="Velocidade do replay">
                <option value="1">1x</option>
                <option value="2">2x</option>
                <option value="4">4x</option>
              </select>
              <button type="button" class="replay-live-btn" data-ref="roomReplayLiveBtn" aria-pressed="true" title="Voltar ao vivo"><span class="replay-live-dot"></span><span>Ao vivo</span></button>
            </div>
            <div class="room-subbar">
              <span class="room-mode-subtitle" data-ref="roomModeSubtitle"></span>
              <span class="graph-posts-label" data-ref="roomStepLabel"></span>
            </div>
            <div class="graph-caption is-hidden" data-ref="roomCaption"></div>
          </div>
          <div class="room-stage-wrap">
            <canvas class="room-canvas" data-ref="roomCanvas"></canvas>
            <div class="room-footer" data-ref="roomFooter"></div>
          </div>
        </div>
      </section>
      <section class="is-hidden view-stack" id="panel-board" role="tabpanel" aria-labelledby="tab-board" data-ref="boardView">
        <div class="search-bar-row">
          <div class="search-box">
            <span class="search-box-icon">${SVG_SEARCH}</span>
            <input type="search" class="search-input" data-ref="boardSearchInput" placeholder="Buscar no mural" aria-label="Buscar no mural" />
          </div>
          <button type="button" class="filter-icon-btn" data-ref="boardFilterBtn" aria-expanded="false" title="Filtros" aria-label="Filtros">${SVG_FILTER}</button>
        </div>
        <div class="active-filter-pills is-hidden" data-ref="boardActivePills"></div>
        <div class="filter-drawer is-hidden" data-ref="boardFilterDrawer"></div>
        <div class="board-feed" data-ref="boardList"></div>
        <button type="button" class="new-msgs-btn is-hidden" data-ref="boardNewMsgBtn"></button>
      </section>
      <section class="is-hidden view-stack" id="panel-members" role="tabpanel" aria-labelledby="tab-members" data-ref="membersView">
        <div class="search-box">
          <span class="search-box-icon">${SVG_SEARCH}</span>
          <input type="search" class="search-input" data-ref="membersSearchInput" placeholder="Buscar agentes" aria-label="Buscar agentes" />
        </div>
        <div class="view-stack" data-ref="membersList"></div>
      </section>
    </main>
    <div class="lightbox-backdrop is-hidden" data-ref="lightbox" role="dialog" aria-modal="true" aria-label="Visualização da captura"></div>
    <div class="lightbox-backdrop is-hidden" data-ref="diagramModal" role="dialog" aria-modal="true" aria-label="Diagrama panorâmico"></div>
  `

  document.body.appendChild(root)

  const req = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector(sel)
    if (!el) throw new Error(`Missing panel element: ${sel}`)
    return el as T
  }

  return {
    root,
    header: req('.panel-header'),
    titleBtn: req('[data-ref="titleBtn"]'),
    titleText: req('[data-ref="titleText"]'),
    titleChevron: req('[data-ref="titleChevron"]'),
    runKindTag: req('[data-ref="runKindTag"]'),
    statusIndicator: req('[data-ref="statusIndicator"]'),
    statusText: req('[data-ref="statusText"]'),
    refreshBtn: req('[data-ref="refreshBtn"]'),
    popover: req('[data-ref="popover"]'),
    tabsBar: req('[data-ref="tabsBar"]'),
    tabOverviewBtn: req('[data-tab="overview"]'),
    tabBoardBtn: req('[data-tab="board"]'),
    tabMembersBtn: req('[data-tab="members"]'),
    tabBoardCount: req('[data-ref="tabBoardCount"]'),
    tabMembersCount: req('[data-ref="tabMembersCount"]'),
    main: req('[data-ref="main"]'),
    bannerHost: req('[data-ref="bannerHost"]'),
    loadingView: req('[data-ref="loadingView"]'),
    errorView: req('[data-ref="errorView"]'),
    emptyView: req('[data-ref="emptyView"]'),
    emptyHero: req('[data-ref="emptyHero"]'),
    emptySearchWrap: req('[data-ref="emptySearchWrap"]'),
    emptySearchInput: req('[data-ref="emptySearchInput"]'),
    emptyList: req('[data-ref="emptyList"]'),
    agoraPanel: req('[data-ref="agoraPanel"]'),
    agoraModeBar: req('[data-ref="agoraModeBar"]'),
    agoraModeFlowBtn: req('[data-ref="agoraModeFlowBtn"]'),
    agoraModeRoomBtn: req('[data-ref="agoraModeRoomBtn"]'),
    agoraModeHiveBtn: req('[data-ref="agoraModeHiveBtn"]'),
    overviewView: req('[data-ref="overviewView"]'),
    boardView: req('[data-ref="boardView"]'),
    boardSearchInput: req('[data-ref="boardSearchInput"]'),
    boardFilterBtn: req('[data-ref="boardFilterBtn"]'),
    boardActivePills: req('[data-ref="boardActivePills"]'),
    boardFilterDrawer: req('[data-ref="boardFilterDrawer"]'),
    boardList: req('[data-ref="boardList"]'),
    boardNewMsgBtn: req('[data-ref="boardNewMsgBtn"]'),
    membersView: req('[data-ref="membersView"]'),
    membersSearchInput: req('[data-ref="membersSearchInput"]'),
    membersList: req('[data-ref="membersList"]'),
    graphView: req('[data-ref="graphView"]'),
    graphControls: req('[data-ref="graphControls"]'),
    graphReplayRow: req('[data-ref="graphReplayRow"]'),
    graphReplayStartBtn: req('[data-ref="graphReplayStartBtn"]'),
    graphReplayPrevBtn: req('[data-ref="graphReplayPrevBtn"]'),
    graphReplayPlayBtn: req('[data-ref="graphReplayPlayBtn"]'),
    graphReplayNextBtn: req('[data-ref="graphReplayNextBtn"]'),
    graphReplaySlider: req('[data-ref="graphReplaySlider"]'),
    graphReplayLiveBtn: req('[data-ref="graphReplayLiveBtn"]'),
    graphPostsLabel: req('[data-ref="graphPostsLabel"]'),
    graphModeHiveBtn: req('[data-ref="graphModeHiveBtn"]'),
    graphModeMentionsBtn: req('[data-ref="graphModeMentionsBtn"]'),
    graphSpeedSelect: req('[data-ref="graphSpeedSelect"]'),
    graphCaption: req('[data-ref="graphCaption"]'),
    graphSvgHost: req('[data-ref="graphSvgHost"]'),
    roomView: req('[data-ref="roomView"]'),
    roomReplayRow: req('[data-ref="roomReplayRow"]'),
    roomReplayStartBtn: req('[data-ref="roomReplayStartBtn"]'),
    roomReplayPrevBtn: req('[data-ref="roomReplayPrevBtn"]'),
    roomReplayPlayBtn: req('[data-ref="roomReplayPlayBtn"]'),
    roomReplayNextBtn: req('[data-ref="roomReplayNextBtn"]'),
    roomReplaySlider: req('[data-ref="roomReplaySlider"]'),
    roomSpeedSelect: req('[data-ref="roomSpeedSelect"]'),
    roomReplayLiveBtn: req('[data-ref="roomReplayLiveBtn"]'),
    roomStepLabel: req('[data-ref="roomStepLabel"]'),
    roomModeSubtitle: req('[data-ref="roomModeSubtitle"]'),
    roomCaption: req('[data-ref="roomCaption"]'),
    roomCanvas: req('[data-ref="roomCanvas"]'),
    roomFooter: req('[data-ref="roomFooter"]'),
    lightbox: req('[data-ref="lightbox"]'),
    diagramModal: req('[data-ref="diagramModal"]')
  }
}

function initPanel(): void {
  const dom = buildShellDom()

  const COMPACT_ENTER_PX = 440
  const COMPACT_EXIT_PX = 456

  const measureMainContentWidth = (widthOverride?: number): number => {
    if (typeof widthOverride === 'number' && widthOverride > 0) {
      return widthOverride
    }
    const clientW = dom.main.clientWidth
    if (clientW > 0) {
      let padX = 24
      if (typeof window.getComputedStyle === 'function') {
        const cs = window.getComputedStyle(dom.main)
        const pl = Number.parseFloat(cs.paddingLeft || '0') || 0
        const pr = Number.parseFloat(cs.paddingRight || '0') || 0
        padX = pl + pr
      }
      return Math.max(0, clientW - padX)
    }
    return window.innerWidth
  }

  const measureCompactOverview = (
    widthOverride?: number,
    currentCompact?: boolean
  ): boolean => {
    const measured = measureMainContentWidth(widthOverride)
    if (measured <= 0) return Boolean(currentCompact)
    if (currentCompact === true) {
      return measured < COMPACT_EXIT_PX
    }
    return measured < COMPACT_ENTER_PX
  }

  const state: PanelUiState = {
    snapshot: null,
    initialLoading: true,
    refreshing: false,
    error: null,
    activeTab: 'overview',
    lastRenderedTab: null,
    overviewViewMode: 'flow',
    lastRenderedOverviewMode: null,
    popoverOpen: false,
    showOtherWorkspacesOverride: false,
    historySearchQuery: '',
    expandedThreadIds: new Set(),
    overviewShowAllParallel: false,
    overviewShowWaveDone: false,
    overviewShowRetiredSwarm: false,
    overviewDiagramLayer: 'auto',
    isCompactOverview: measureCompactOverview(),
    diagramModalOpen: false,
    filterAgent: 'all',
    filterKind: 'all',
    searchQuery: '',
    boardFilterDrawerOpen: false,
    autoScroll: true,
    unseenBoardCount: 0,
    expandedMsgSeqs: new Set(),
    copiedFeedback: false,
    membersSearchQuery: '',
    retiredCollapsed: true,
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
    lastMembersListSignature: '',
    lastBoardFiltersSignature: '',
    lastBoardListSignature: '',
    lastGraphSvgSignature: '',
    lastDiagramModalSignature: '',
    transcripts: new Map(),
    screenshots: new Map()
  }

  // Room 2D simulation (top-level Room tab)
  const roomSim = new StageSimulation(360, 290)
  let roomRafId: number | null = null
  let roomLastFrameMs = 0
  let roomLastSyncedSwarmId: string | null = null
  let roomLastLiveSeq = 0
  const roomSeenParallelKeys = new Set<string>()
  let roomCanvasCssW = 360
  let roomCanvasCssH = 290

  const inFlightTranscripts = new Set<string>()
  const inFlightScreenshots = new Set<string>()
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  let transcriptCopyTimer: ReturnType<typeof setTimeout> | null = null
  let flashTimer: ReturnType<typeof setTimeout> | null = null
  let replayTimer: ReturnType<typeof setInterval> | null = null
  let roomReplayTimer: ReturnType<typeof setInterval> | null = null

  // Boot theme detection
  const rootEl = document.documentElement
  const explicitDark = rootEl.classList.contains('dark') || rootEl.dataset.theme === 'dark'
  const isLightBoot =
    rootEl.classList.contains('light') ||
    rootEl.dataset.theme === 'light' ||
    (!explicitDark && Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches))
  applyTheme(isLightBoot ? 'light' : 'dark')

  const isNearBottom = (): boolean =>
    dom.main.scrollHeight - dom.main.scrollTop - dom.main.clientHeight <= 44

  const shouldShowOtherWorkspaces = (snap: SwarmPanelSnapshot): boolean =>
    Boolean(snap.showOtherWorkspaces || state.showOtherWorkspacesOverride)

  const getTabButton = (tab: PanelTab): HTMLButtonElement => {
    if (tab === 'overview') return dom.tabOverviewBtn
    if (tab === 'board') return dom.tabBoardBtn
    return dom.tabMembersBtn
  }

  const updateNewMsgsButton = (): void => {
    const show = state.activeTab === 'board' && state.unseenBoardCount > 0
    dom.boardNewMsgBtn.classList.toggle('is-hidden', !show)
    if (show) {
      dom.boardNewMsgBtn.textContent =
        state.unseenBoardCount === 1 ? '↓ 1 nova' : `↓ ${state.unseenBoardCount} novas`
    }
  }

  const scrollBoardToBottom = (smooth = false): void => {
    state.unseenBoardCount = 0
    updateNewMsgsButton()
    if (smooth && typeof dom.main.scrollTo === 'function') {
      dom.main.scrollTo({ top: dom.main.scrollHeight, behavior: 'smooth' })
    } else {
      dom.main.scrollTop = dom.main.scrollHeight
    }
  }

  const closePopover = (): void => {
    if (!state.popoverOpen) return
    state.popoverOpen = false
    dom.popover.classList.add('is-hidden')
    dom.titleBtn.setAttribute('aria-expanded', 'false')
  }

  const closeLightbox = (): void => {
    if (!state.lightboxScreenshot) return
    state.lightboxScreenshot = null
    renderLightbox()
  }

  let diagramModalOpener: HTMLElement | null = null
  let compactResizeRafId: number | null = null

  const closeDiagramModal = (restoreFocus = true): void => {
    if (!state.diagramModalOpen) return
    state.diagramModalOpen = false
    state.lastDiagramModalSignature = ''
    renderDiagramModal()
    const opener = diagramModalOpener
    diagramModalOpener = null
    if (restoreFocus && opener && opener.isConnected) {
      opener.focus()
    }
  }

  const openDiagramModal = (): void => {
    diagramModalOpener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    state.diagramModalOpen = true
    state.lastDiagramModalSignature = ''
    renderDiagramModal()
    const focusTarget =
      dom.diagramModal.querySelector<HTMLElement>('[data-close-diagram-modal]') ??
      dom.diagramModal.querySelector<HTMLElement>('.diagram-modal-dialog')
    focusTarget?.focus()
  }

  const syncCompactOverview = (widthOverride?: number): void => {
    const nextCompact = measureCompactOverview(widthOverride, state.isCompactOverview)
    if (nextCompact === state.isCompactOverview) return
    state.isCompactOverview = nextCompact
    const snap = state.snapshot
    if (!snap) return
    if (snap.activeSwarm) {
      if (state.activeTab === 'overview' && state.overviewViewMode === 'flow') {
        renderOverview(snap.activeSwarm)
      }
    } else {
      renderEmpty(snap)
    }
  }

  const scheduleCompactOverviewSync = (widthOverride?: number): void => {
    if (compactResizeRafId !== null) {
      cancelAnimationFrame(compactResizeRafId)
    }
    compactResizeRafId = requestAnimationFrame(() => {
      compactResizeRafId = null
      syncCompactOverview(widthOverride)
    })
  }

  let mainResizeObserver: ResizeObserver | null = null
  if (typeof ResizeObserver === 'function') {
    mainResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width
      scheduleCompactOverviewSync(width && width > 0 ? width : undefined)
    })
    mainResizeObserver.observe(dom.main)
  }

  const stopRoomLoop = (): void => {
    if (roomRafId !== null) {
      cancelAnimationFrame(roomRafId)
      roomRafId = null
    }
  }

  const isRoomActiveView = (): boolean =>
    state.activeTab === 'overview' &&
    state.overviewViewMode === 'room' &&
    Boolean(state.snapshot?.activeSwarm) &&
    !document.hidden

  const isHiveActiveView = (): boolean =>
    state.activeTab === 'overview' &&
    state.overviewViewMode === 'hive' &&
    Boolean(state.snapshot?.activeSwarm) &&
    !isParallelRun(state.snapshot?.activeSwarm)

  const stopReplay = (updateDom = false): void => {
    if (replayTimer !== null) {
      clearInterval(replayTimer)
      replayTimer = null
    }
    const wasPlaying = state.replayPlaying
    state.replayPlaying = false
    if (updateDom && wasPlaying && state.snapshot?.activeSwarm && isHiveActiveView()) {
      renderGraph(state.snapshot.activeSwarm)
    }
  }

  const stopRoomReplay = (updateDom = false): void => {
    if (roomReplayTimer !== null) {
      clearInterval(roomReplayTimer)
      roomReplayTimer = null
    }
    const wasPlaying = state.roomReplayPlaying
    state.roomReplayPlaying = false
    if (
      updateDom &&
      wasPlaying &&
      state.snapshot?.activeSwarm &&
      state.activeTab === 'overview' &&
      state.overviewViewMode === 'room'
    ) {
      renderRoom(state.snapshot.activeSwarm)
    }
  }

  const setOverviewViewMode = (mode: OverviewViewMode): void => {
    const resolvedMode: OverviewViewMode =
      mode === 'hive' && isParallelRun(state.snapshot?.activeSwarm) ? 'flow' : mode
    const changed = state.overviewViewMode !== resolvedMode
    if (!changed) return
    if (resolvedMode !== 'hive') {
      stopReplay(false)
    }
    if (resolvedMode !== 'room') {
      stopRoomReplay(false)
      stopRoomLoop()
    }
    state.overviewViewMode = resolvedMode
    if (state.activeTab === 'overview') {
      render()
    }
  }

  const setActiveTab = (tab: PanelTab, focusTabBtn = false): void => {
    const resolvedTab: PanelTab =
      tab === 'board' && isParallelRun(state.snapshot?.activeSwarm) ? 'overview' : tab
    const changed = state.activeTab !== resolvedTab
    if (changed && resolvedTab !== 'overview') {
      stopReplay(false)
      stopRoomReplay(false)
      stopRoomLoop()
    }
    state.activeTab = resolvedTab
    if (changed) {
      render()
    }
    const activeBtn = getTabButton(resolvedTab)
    if (typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    if (focusTabBtn) {
      activeBtn.focus()
    }
  }

  const resetSwarmScopedUi = (): void => {
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
    closeLightbox()
    closeDiagramModal(false)
    state.overviewViewMode = 'flow'
    state.lastRenderedOverviewMode = null
    state.diagramModalOpen = false
    state.lastDiagramModalSignature = ''
    state.replayStepIndex = null
    state.roomReplayStepIndex = null
    state.roomSelectedAgent = null
    roomLastSyncedSwarmId = null
    roomLastLiveSeq = 0
    roomSeenParallelKeys.clear()
    state.screenshots.clear()
    state.expandedThreadIds.clear()
    state.overviewShowAllParallel = false
    state.overviewShowWaveDone = false
    state.overviewShowRetiredSwarm = false
    state.overviewDiagramLayer = 'auto'
    state.expandedMember = null
    state.expandedMsgSeqs.clear()
    state.retiredCollapsed = true
    state.filterAgent = 'all'
    state.filterKind = 'all'
    state.searchQuery = ''
    state.boardFilterDrawerOpen = false
    state.membersSearchQuery = ''
    state.unseenBoardCount = 0
    state.lastRenderedSwarmId = null
    state.lastRenderedBoardTailSeq = 0
    state.lastOverviewSignature = ''
    state.lastMembersListSignature = ''
    state.lastBoardFiltersSignature = ''
    state.lastBoardListSignature = ''
    state.lastGraphSvgSignature = ''
    state.lastDiagramModalSignature = ''
    dom.boardSearchInput.value = ''
    dom.membersSearchInput.value = ''

    updateNewMsgsButton()
  }

  const applySnapshot = (next: SwarmPanelSnapshot, clearError = true): void => {
    const prevSwarmId = state.snapshot?.activeSwarm?.swarmId ?? null
    const nextSwarmId = next.activeSwarm?.swarmId ?? null
    const nextWsKey = next.workspace.workspaceId || next.workspace.path || ''
    if (state.lastWorkspaceKey && nextWsKey && state.lastWorkspaceKey !== nextWsKey) {
      state.historySearchQuery = ''
      dom.emptySearchInput.value = ''
      closePopover()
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
      resetSwarmScopedUi()
    } else if (state.expandedMember && next.activeSwarm) {
      const stillExists = next.activeSwarm.members.some((m) => m.name === state.expandedMember)
      if (!stillExists) {
        state.expandedMember = null
      } else if (next.activeSwarm.isActive) {
        const key = transcriptKey(next.activeSwarm.swarmId, state.expandedMember)
        const existing = state.transcripts.get(key)
        if (existing && existing.lastFetchedUpdatedAtMs < next.activeSwarm.updatedAtMs) {
          void fetchMemberTranscript(next.activeSwarm.swarmId, state.expandedMember, true)
        }
      }
    }

    if (isParallelRun(next.activeSwarm)) {
      if (state.activeTab === 'board') {
        state.activeTab = 'overview'
      }
      if (state.overviewViewMode === 'hive') {
        stopReplay(false)
        state.overviewViewMode = 'flow'
      }
      if (state.graphMode === 'mentions' && next.activeSwarm && next.activeSwarm.messages.length === 0) {
        state.graphMode = 'hive'
      }
    }

    render()
  }

  const requestState = async (): Promise<void> => {
    state.refreshing = true
    renderHeader()
    try {
      const snap = await orca.plugin.request('swarm.getState')
      applySnapshot(snap)
    } catch (err) {
      state.initialLoading = false
      state.error = getErrorMessage(err)
      render()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  const requestRefresh = async (): Promise<void> => {
    state.refreshing = true
    renderHeader()
    try {
      const snap = state.snapshot
        ? await orca.plugin.request('swarm.refresh')
        : await orca.plugin.request('swarm.getState')
      applySnapshot(snap)
    } catch (err) {
      state.initialLoading = false
      state.error = getErrorMessage(err)
      render()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  const requestSelectSwarm = async (swarmId: string | null): Promise<void> => {
    closePopover()
    state.refreshing = true
    renderHeader()
    try {
      const snap = await orca.plugin.request('swarm.select', { swarmId })
      applySnapshot(snap)
    } catch (err) {
      state.error = getErrorMessage(err)
      render()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  const fetchMemberTranscript = async (
    swarmId: string,
    memberName: string,
    silent = false
  ): Promise<void> => {
    const key = transcriptKey(swarmId, memberName)
    if (inFlightTranscripts.has(key)) return
    inFlightTranscripts.add(key)

    const prev = state.transcripts.get(key)
    state.transcripts.set(key, {
      swarmId,
      memberName,
      loading: silent && prev?.data ? false : true,
      data: prev?.data ?? null,
      error: silent ? prev?.error ?? null : null,
      lastFetchedUpdatedAtMs: prev?.lastFetchedUpdatedAtMs ?? 0
    })
    if (!silent) {
      renderMembers()
    }

    try {
      const res = await orca.plugin.request('swarm.getMemberTranscript', {
        swarmId,
        memberName,
        limit: 40
      })
      const activeUpdatedAt =
        state.snapshot?.activeSwarm?.swarmId === swarmId
          ? state.snapshot.activeSwarm.updatedAtMs
          : Date.now()
      state.transcripts.set(key, {
        swarmId,
        memberName,
        loading: false,
        data: res,
        error: res.error,
        lastFetchedUpdatedAtMs: activeUpdatedAt
      })
    } catch (err) {
      state.transcripts.set(key, {
        swarmId,
        memberName,
        loading: false,
        data: prev?.data ?? null,
        error: getErrorMessage(err),
        lastFetchedUpdatedAtMs: prev?.lastFetchedUpdatedAtMs ?? 0
      })
    } finally {
      inFlightTranscripts.delete(key)
      if (state.activeTab === 'members' && state.expandedMember === memberName) {
        renderMembers()
      }
    }
  }

  const toggleMemberExpand = (memberName: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    if (state.expandedMember === memberName) {
      state.expandedMember = null
      renderMembers()
      return
    }
    state.expandedMember = memberName
    const key = transcriptKey(swarm.swarmId, memberName)
    const cached = state.transcripts.get(key)
    renderMembers()
    if (!cached || (!cached.loading && (!cached.data || swarm.isActive))) {
      void fetchMemberTranscript(swarm.swarmId, memberName, Boolean(cached?.data))
    }
  }

  const jumpToMember = (memberName: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const target = swarm.members.find((m) => m.name.toLowerCase() === memberName.toLowerCase())
    if (!target) {
      if (isParallelRun(swarm)) {
        setActiveTab('members')
      } else {
        filterBoardByAgent(memberName)
      }
      return
    }
    if (isMemberDone(target)) {
      state.retiredCollapsed = false
    }
    state.membersSearchQuery = ''
    dom.membersSearchInput.value = ''
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
    state.activeTab = 'members'
    state.expandedMember = target.name
    render()
    const key = transcriptKey(swarm.swarmId, target.name)
    const cached = state.transcripts.get(key)
    if (!cached || (!cached.loading && !cached.data)) {
      void fetchMemberTranscript(swarm.swarmId, target.name, false)
    }
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(target.name)
        : target.name.replace(/"/g, '\\"')
    const card = dom.membersList.querySelector(`[data-member-card="${escaped}"]`)
    if (card instanceof HTMLElement) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }

  const flashBoardCard = (seq: number): void => {
    const card = dom.boardList.querySelector(`[data-msg-seq="${seq}"]`)
    if (!(card instanceof HTMLElement)) return
    card.scrollIntoView({ behavior: 'smooth', block: 'center' })
    card.classList.remove('is-flash')
    void card.offsetWidth
    card.classList.add('is-flash')
    if (flashTimer) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => {
      card.classList.remove('is-flash')
    }, 1100)
  }

  const jumpToBoardSeq = (seq: number): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const currentlyVisible = filterBoardMessages(swarm.messages, {
      agent: state.filterAgent,
      kind: state.filterKind,
      query: state.searchQuery
    }).some((m) => m.seq === seq)

    if (!currentlyVisible) {
      state.filterAgent = 'all'
      state.filterKind = 'all'
      state.searchQuery = ''
      dom.boardSearchInput.value = ''
    }

    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
    state.activeTab = 'board'
    render()
    flashBoardCard(seq)
  }

  const filterBoardByAgent = (agentName: string, highlightSeq?: number): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    state.filterAgent = agentName
    state.filterKind = 'all'
    state.searchQuery = ''
    dom.boardSearchInput.value = ''
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
    state.activeTab = 'board'
    render()
    if (typeof highlightSeq === 'number' && highlightSeq > 0) {
      flashBoardCard(highlightSeq)
    }
  }

  const filterBoardByKind = (kind: BoardKindFilter): void => {
    state.filterKind = kind
    state.filterAgent = 'all'
    state.searchQuery = ''
    dom.boardSearchInput.value = ''
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
    state.activeTab = 'board'
    render()
  }

  const copyVisibleBoard = async (): Promise<void> => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const filtered = filterBoardMessages(swarm.messages, {
      agent: state.filterAgent,
      kind: state.filterKind,
      query: state.searchQuery
    })
    const ok = await copyTextToClipboard(formatBoardPlainText(filtered))
    if (!ok) return
    state.copiedFeedback = true
    renderBoardFilterControls()
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      state.copiedFeedback = false
      renderBoardFilterControls()
    }, 1500)
  }

  const copyMemberTranscript = async (memberName: string): Promise<void> => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const entry = state.transcripts.get(transcriptKey(swarm.swarmId, memberName))
    const steps = entry?.data?.steps ?? []
    const ok = await copyTextToClipboard(formatTranscriptPlainText(steps, state.showTranscriptThinking))
    if (!ok) return
    state.transcriptCopiedFeedback = true
    renderMembers()
    if (transcriptCopyTimer) clearTimeout(transcriptCopyTimer)
    transcriptCopyTimer = setTimeout(() => {
      state.transcriptCopiedFeedback = false
      renderMembers()
    }, 1500)
  }

  const fetchScreenshot = async (
    swarmId: string,
    imgPath: string,
    force = false
  ): Promise<void> => {
    const key = screenshotKey(swarmId, imgPath)
    if (inFlightScreenshots.has(key)) return
    if (!force && state.screenshots.has(key)) return
    inFlightScreenshots.add(key)

    state.screenshots.set(key, {
      swarmId,
      path: imgPath,
      loading: true,
      dataUrl: null,
      error: null
    })
    while (state.screenshots.size > 20) {
      const oldest = state.screenshots.keys().next().value
      if (oldest === undefined || oldest === key) break
      state.screenshots.delete(oldest)
    }
    updateScreenshotsInPlace(imgPath)
    if (state.lightboxScreenshot?.swarmId === swarmId && state.lightboxScreenshot.item.path === imgPath) {
      renderLightbox()
    }

    try {
      const res = await orca.plugin.request('swarm.getScreenshot', { swarmId, path: imgPath })
      const safeUrl = isSafeImageDataUrl(res.dataUrl) ? res.dataUrl.trim() : null
      state.screenshots.set(key, {
        swarmId,
        path: imgPath,
        loading: false,
        dataUrl: safeUrl,
        error: res.error || (safeUrl ? null : 'Prévia indisponível')
      })
    } catch (err) {
      state.screenshots.set(key, {
        swarmId,
        path: imgPath,
        loading: false,
        dataUrl: null,
        error: getErrorMessage(err)
      })
    } finally {
      inFlightScreenshots.delete(key)
      updateScreenshotsInPlace(imgPath)
      if (state.lightboxScreenshot?.swarmId === swarmId && state.lightboxScreenshot.item.path === imgPath) {
        renderLightbox()
      }
    }
  }

  const ensureScreenshotsLoaded = (swarm: SwarmDetail): void => {
    for (const item of swarm.screenshots ?? []) {
      const key = screenshotKey(swarm.swarmId, item.path)
      if (!state.screenshots.has(key) && !inFlightScreenshots.has(key)) {
        void fetchScreenshot(swarm.swarmId, item.path)
      }
    }
  }

  // ---- Room 2D Canvas Engine (top-level Room tab) ----

  const getRoomEvents = (swarm: SwarmDetail): BoardMessage[] =>
    isParallelRun(swarm)
      ? buildParallelReplayEvents(swarm.members, swarm.plan)
      : [...swarm.messages].sort((a, b) => a.seq - b.seq)

  const resizeRoomCanvasIfNeeded = (): void => {
    const rect = dom.roomCanvas.getBoundingClientRect()
    const cssW = Math.max(240, Math.round(rect.width || 360))
    const cssH = Math.max(220, Math.round(rect.height || 290))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const targetW = Math.round(cssW * dpr)
    const targetH = Math.round(cssH * dpr)

    if (dom.roomCanvas.width !== targetW || dom.roomCanvas.height !== targetH) {
      dom.roomCanvas.width = targetW
      dom.roomCanvas.height = targetH
    }
    roomCanvasCssW = cssW
    roomCanvasCssH = cssH
    roomSim.resize(cssW, cssH)
  }

  const renderRoomFooter = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.roomFooter.innerHTML = ''
      return
    }
    const isParallel = isParallelRun(swarm)
    const selected = state.roomSelectedAgent ? roomSim.getActor(state.roomSelectedAgent) : null
    const speaker = selected ?? (roomSim.getLastSpeakerName() ? roomSim.getActor(roomSim.getLastSpeakerName()!) : null)

    if (!speaker) {
      dom.roomFooter.innerHTML = isParallel
        ? '<span class="room-footer-text">Clique em uma abelha para inspecionar ou pressione ▶ para acompanhar as entregas.</span>'
        : '<span class="room-footer-text">Clique em uma abelha para inspecionar ou pressione ▶ para rever o debate.</span>'
      return
    }

    const memberRec = swarm.members.find((m) => m.name.toLowerCase() === speaker.name.toLowerCase())
    const modelTag = memberRec ? formatModelLabel(memberRec.model) : formatModelLabel(speaker.model)
    const phaseCategory = memberRec
      ? classifyMemberPhase(memberRec)
      : speaker.killed || speaker.phase === 'stopped' || speaker.phase === 'killed'
        ? 'done'
        : speaker.phase === 'working' || speaker.phase === 'running'
          ? 'working'
          : speaker.phase === 'waiting'
            ? 'waiting'
            : 'unknown'
    const statusLabel =
      phaseCategory === 'working'
        ? 'Em andamento'
        : phaseCategory === 'waiting'
          ? 'Aguardando'
          : phaseCategory === 'done'
            ? isParallel
              ? 'Concluído'
              : 'Encerrado'
            : ''
    const lastMsg = speaker.lastMessage
    const brief = memberRec?.taskBrief?.trim() || getPlanTaskSafe(swarm.plan, speaker.name)
    const detail = isParallel
      ? brief || (lastMsg ? summarizeBubbleText(lastMsg.text, 64) : '')
      : lastMsg
        ? `#${lastMsg.seq} · ${summarizeBubbleText(lastMsg.text, 64)}`
        : brief
    const snippet = [modelTag, statusLabel, detail].filter(Boolean).join(' · ')

    const boardBtnHtml = isParallel
      ? ''
      : `<button type="button" class="mini-btn" data-room-board="${escapeHtml(speaker.name)}">Mural</button>`

    dom.roomFooter.innerHTML = `
      <span class="room-footer-text" title="@${escapeHtml(speaker.name)} ${escapeHtml(snippet)}"><strong>@${escapeHtml(speaker.name)}</strong>${snippet ? ` · ${escapeHtml(snippet)}` : ''}</span>
      <span class="room-footer-actions">
        ${boardBtnHtml}
        <button type="button" class="mini-btn" data-room-member="${escapeHtml(speaker.name)}">Transcrição</button>
      </span>
    `
  }

  const drawRoomFrame = (): void => {
    const ctx = dom.roomCanvas.getContext('2d')
    if (!ctx) return
    resizeRoomCanvasIfNeeded()

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const w = roomCanvasCssW
    const h = roomCanvasCssH
    const isLight = document.documentElement.classList.contains('light')
    const swarm = state.snapshot?.activeSwarm ?? null
    const isParallel = isParallelRun(swarm)
    const pulse = 0.72 + 0.28 * Math.sin(roomSim.getElapsedMs() / 320)

    ctx.save()
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Subtle dark/light honeycomb room floor
    ctx.fillStyle = isLight ? '#f4f6fa' : '#12151c'
    ctx.fillRect(0, 0, w, h)

    // Subtle dot grid floor texture
    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)'
    for (let gx = 16; gx < w; gx += 24) {
      for (let gy = 56; gy < h; gy += 24) {
        ctx.fillRect(gx, gy, 1.5, 1.5)
      }
    }

    const layout = roomSim.getLayout()

    // Central banner at top (ORCHESTRATOR for parallel, SWARM BOARD for swarm)
    const bx = layout.boardX - layout.boardW / 2
    const by = layout.boardY - layout.boardH / 2
    ctx.fillStyle = isLight ? '#e2e8f0' : '#1b202b'
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 163, 184, 0.22)'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.roundRect(bx, by, layout.boardW, layout.boardH, 6)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = isLight ? '#334155' : '#94a3b8'
    ctx.font = '600 9px system-ui, -apple-system, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(isParallel ? 'ORQUESTRADOR' : 'MURAL DO ENXAME', layout.boardX, layout.boardY)

    // Desk pads + compact monitors (glowing blue when working, green ✓ when done)
    const actors = roomSim.getActors()
    for (const actor of actors) {
      const actorRetired = actor.killed || actor.phase === 'killed' || actor.phase === 'stopped'
      const actorWorking = !actorRetired && (actor.phase === 'working' || actor.phase === 'running')
      const actorWaiting = !actorRetired && actor.phase === 'waiting'

      ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)'
      ctx.beginPath()
      ctx.roundRect(actor.deskX - 18, actor.deskY - 5, 36, 10, 4)
      ctx.fill()

      // Pixel monitor perched on the desk
      const mx = Math.round(actor.deskX - 7)
      const my = Math.round(actor.deskY - 12)
      if (actorWorking) {
        ctx.save()
        ctx.fillStyle = isLight
          ? `rgba(37, 99, 235, ${(0.22 * pulse).toFixed(2)})`
          : `rgba(56, 189, 248, ${(0.28 * pulse).toFixed(2)})`
        ctx.beginPath()
        ctx.roundRect(mx - 3, my - 3, 20, 14, 4)
        ctx.fill()
        ctx.restore()
      }

      // Monitor frame
      ctx.fillStyle = isLight ? '#334155' : '#0f172a'
      ctx.fillRect(mx, my, 14, 9)
      // Monitor stand
      ctx.fillRect(mx + 5, my + 9, 4, 2)

      // Monitor screen
      if (actorWorking) {
        ctx.fillStyle = isLight ? '#3b82f6' : '#38bdf8'
        ctx.fillRect(mx + 1.5, my + 1.5, 11, 6)
        ctx.fillStyle = isLight ? '#dbeafe' : '#e0f2fe'
        ctx.fillRect(mx + 2.5, my + 3, 7, 1.2)
        ctx.fillRect(mx + 2.5, my + 5, 5, 1.2)
      } else if (actorWaiting) {
        ctx.fillStyle = isLight ? '#d97706' : '#fbbf24'
        ctx.fillRect(mx + 1.5, my + 1.5, 11, 6)
      } else {
        ctx.fillStyle = isLight ? '#64748b' : '#1e293b'
        ctx.fillRect(mx + 1.5, my + 1.5, 11, 6)
      }

      // Crisp green ✓ badge for finished agents
      if (actorRetired) {
        ctx.save()
        ctx.fillStyle = isLight ? '#16a34a' : '#22c55e'
        ctx.beginPath()
        ctx.arc(actor.deskX + 13, actor.deskY - 9, 5.5, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = isLight ? '#ffffff' : '#052e16'
        ctx.lineWidth = 1.5
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.beginPath()
        ctx.moveTo(actor.deskX + 10.7, actor.deskY - 9)
        ctx.lineTo(actor.deskX + 12.3, actor.deskY - 7.3)
        ctx.lineTo(actor.deskX + 15.4, actor.deskY - 10.8)
        ctx.stroke()
        ctx.restore()
      }
    }

    // Active message link line
    const link = roomSim.getActiveLink()
    if (link) {
      const sender = roomSim.getActor(link.from)
      if (sender) {
        ctx.save()
        ctx.strokeStyle =
          link.kind === 'escalate'
            ? 'rgba(248, 113, 113, 0.65)'
            : link.kind === 'stall'
              ? 'rgba(251, 191, 36, 0.65)'
              : link.kind === 'done'
                ? 'rgba(74, 222, 128, 0.7)'
                : 'rgba(96, 165, 250, 0.65)'
        ctx.lineWidth = 1.5
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(sender.x, sender.y)
        ctx.lineTo(link.targetX, link.targetY)
        ctx.stroke()
        ctx.restore()
      }
    }

    // Draw bees sorted by Y for natural overlap
    const sortedActors = [...actors].sort((a, b) => a.y - b.y)
    for (const actor of sortedActors) {
      const retired = actor.killed || actor.phase === 'killed' || actor.phase === 'stopped'
      const isCoord = actor.isCoordinator || isOrchestratorOrCoordinator(actor)
      const beePalette = pickBeePalette(actor.name, isCoord ? 'coordinator' : actor.role, retired)
      const isSelected = state.roomSelectedAgent?.toLowerCase() === actor.name.toLowerCase()

      if (isSelected) {
        ctx.strokeStyle = isLight ? '#2563eb' : '#60a5fa'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(actor.x, actor.y, 17, 0, Math.PI * 2)
        ctx.stroke()
      }

      drawBeeOnCanvas(ctx, actor.x, actor.y, beePalette, {
        isCoordinator: isCoord,
        retired,
        facing: actor.facing,
        walkCycle: actor.isMoving ? actor.walkCycle : 0,
        scale: isCoord ? 2.1 : 1.9
      })

      // Name label beneath bee
      const label = truncateText(actor.name, 13)
      ctx.font = '500 9.5px system-ui, -apple-system, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillStyle = retired
        ? isLight
          ? '#64748b'
          : '#6b7280'
        : isLight
          ? '#0f172a'
          : '#e2e8f0'
      ctx.fillText(label, actor.x, actor.y + 15)
    }

    // Draw speech bubbles on top
    for (const actor of sortedActors) {
      if (!actor.bubble || !actor.bubble.text) continue
      drawSpeechBubble(ctx, actor, w, isLight)
    }

    ctx.restore()
  }

  const drawSpeechBubble = (
    ctx: CanvasRenderingContext2D,
    actor: StageActor,
    canvasW: number,
    isLight: boolean
  ): void => {
    const bubble = actor.bubble
    if (!bubble) return
    const text = bubble.text
    ctx.save()
    ctx.font = '500 10px system-ui, -apple-system, sans-serif'
    const padX = 7
    const textW = Math.min(180, ctx.measureText(text).width)
    const boxW = Math.max(44, textW + padX * 2)
    const boxH = 22
    const cx = Math.max(boxW / 2 + 6, Math.min(canvasW - boxW / 2 - 6, actor.x))
    const bx = Math.round(cx - boxW / 2)
    const by = Math.max(6, Math.round(actor.y - 38))

    const alpha = bubble.ttlMs < 500 ? Math.max(0.2, bubble.ttlMs / 500) : 1
    ctx.globalAlpha = alpha

    ctx.fillStyle = isLight ? '#ffffff' : '#1e2430'
    ctx.strokeStyle =
      bubble.kind === 'escalate'
        ? '#f87171'
        : bubble.kind === 'stall'
          ? '#fbbf24'
          : bubble.kind === 'done'
            ? '#4ade80'
            : '#60a5fa'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.roundRect(bx, by, boxW, boxH, 6)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = isLight ? '#0f172a' : '#e6edf3'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(truncateText(text, 30), bx + padX, by + boxH / 2)
    ctx.restore()
  }

  const shouldKeepRoomRunning = (swarm: SwarmDetail): boolean =>
    swarm.isActive || state.roomReplayPlaying || !roomSim.isIdle()

  const kickRoomLoop = (): void => {
    if (!isRoomActiveView()) {
      stopRoomLoop()
      return
    }
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      stopRoomLoop()
      return
    }
    drawRoomFrame()
    renderRoomFooter()

    if (!shouldKeepRoomRunning(swarm)) {
      stopRoomLoop()
      return
    }
    if (roomRafId !== null) return

    roomLastFrameMs = performance.now()
    const tick = (now: number): void => {
      roomRafId = null
      if (!isRoomActiveView()) return
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm) return

      const dt = now - roomLastFrameMs
      if (dt >= ROOM_FRAME_MS) {
        roomLastFrameMs = now
        roomSim.step(Math.min(dt, 160))
        drawRoomFrame()
      }

      if (!shouldKeepRoomRunning(currentSwarm)) {
        renderRoomFooter()
        return
      }
      roomRafId = requestAnimationFrame(tick)
    }
    roomRafId = requestAnimationFrame(tick)
  }

  const syncRoomWithSwarm = (swarm: SwarmDetail, triggerTailIfLive = true): void => {
    const isParallel = isParallelRun(swarm)
    const events = getRoomEvents(swarm)
    const switched = roomLastSyncedSwarmId !== swarm.swarmId
    const simSwarm = isParallel ? { ...swarm, messages: events } : swarm
    roomSim.syncSwarm(simSwarm)
    roomLastSyncedSwarmId = swarm.swarmId

    if (isParallel) {
      const eventKey = (ev: BoardMessage): string =>
        `${ev.kind}:${ev.agent}->${ev.mentions[0] ?? ''}`

      if (switched) {
        roomSeenParallelKeys.clear()
        for (const ev of events) {
          roomSeenParallelKeys.add(eventKey(ev))
        }
        if (swarm.isActive && events.length > 0 && state.roomReplayStepIndex === null) {
          roomSim.triggerMessage(events[events.length - 1])
        }
      } else if (triggerTailIfLive && state.roomReplayStepIndex === null) {
        const fresh: BoardMessage[] = []
        for (const ev of events) {
          const k = eventKey(ev)
          if (!roomSeenParallelKeys.has(k)) {
            roomSeenParallelKeys.add(k)
            fresh.push(ev)
          }
        }
        for (const ev of fresh.slice(-3)) {
          roomSim.triggerMessage(ev)
        }
      }
      return
    }

    const latestSeq = events.length > 0 ? events[events.length - 1].seq : 0
    if (switched) {
      roomLastLiveSeq = latestSeq
      if (swarm.isActive && events.length > 0 && state.roomReplayStepIndex === null) {
        roomSim.triggerMessage(events[events.length - 1])
      }
    } else if (triggerTailIfLive && state.roomReplayStepIndex === null && latestSeq > roomLastLiveSeq) {
      const fresh = events.filter((m) => m.seq > roomLastLiveSeq).slice(-3)
      for (const msg of fresh) {
        roomSim.triggerMessage(msg)
      }
      roomLastLiveSeq = latestSeq
    }
  }

  // ---- Replay Helpers (Graph: Hive | Mentions in Swarm mode) ----

  const resolveReplayState = (
    swarm: SwarmDetail
  ): {
    sortedMsgs: BoardMessage[]
    hasReplay: boolean
    isPinnedLive: boolean
    effectiveIdx: number
    cutoffSeq: number | undefined
    currentMsg: BoardMessage | null
    lastSeq: number | null
  } => {
    const sortedMsgs = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    const hasReplay = sortedMsgs.length >= 2
    const lastIdx = sortedMsgs.length - 1
    const isPinnedLive = !hasReplay || state.replayStepIndex === null
    const effectiveIdx = hasReplay
      ? isPinnedLive
        ? lastIdx
        : Math.max(0, Math.min(lastIdx, state.replayStepIndex ?? lastIdx))
      : Math.max(0, lastIdx)
    const cutoffSeq = hasReplay && !isPinnedLive ? sortedMsgs[effectiveIdx].seq : undefined
    const currentMsg = sortedMsgs.length > 0 ? sortedMsgs[effectiveIdx] : null
    const lastSeq = sortedMsgs.length > 0 ? sortedMsgs[lastIdx].seq : null
    return { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, cutoffSeq, currentMsg, lastSeq }
  }

  const stepReplayTo = (nextIndex: number | null): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    if (sorted.length === 0) return

    if (nextIndex === null || nextIndex >= sorted.length - 1) {
      state.replayStepIndex = null
    } else {
      state.replayStepIndex = Math.max(0, nextIndex)
    }

    renderGraph(swarm)
  }

  const restartReplayInterval = (): void => {
    if (replayTimer !== null) {
      clearInterval(replayTimer)
      replayTimer = null
    }
    if (!state.replayPlaying) return

    const intervalMs = REPLAY_INTERVAL_MS[state.replaySpeed]
    replayTimer = setInterval(() => {
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm || !isHiveActiveView()) {
        stopReplay(false)
        return
      }
      const msgs = [...currentSwarm.messages].sort((a, b) => a.seq - b.seq)
      if (msgs.length < 2) {
        stopReplay(false)
        renderGraph(currentSwarm)
        return
      }
      const nextIdx = (state.replayStepIndex ?? 0) + 1
      if (nextIdx >= msgs.length - 1) {
        state.replayStepIndex = null
        stopReplay(false)
        renderGraph(currentSwarm)
      } else {
        stepReplayTo(nextIdx)
      }
    }, intervalMs)
  }

  const toggleReplayPlay = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    if (sorted.length < 2) return

    if (state.replayPlaying) {
      stopReplay(true)
      return
    }

    const lastIdx = sorted.length - 1
    const restarting = state.replayStepIndex === null || state.replayStepIndex >= lastIdx
    state.replayPlaying = true
    if (restarting) {
      stepReplayTo(0)
    } else {
      renderGraph(swarm)
    }
    restartReplayInterval()
  }

  // ---- Replay Helpers (Room Tab: Swarm & Parallel choreography) ----

  const resolveRoomReplayState = (
    swarm: SwarmDetail
  ): {
    events: BoardMessage[]
    hasSteps: boolean
    hasReplay: boolean
    isPinnedLive: boolean
    effectiveIdx: number
    currentEvent: BoardMessage | null
    lastSeq: number | null
  } => {
    const events = getRoomEvents(swarm)
    const hasSteps = events.length > 0
    const hasReplay = events.length >= 2
    const lastIdx = events.length - 1
    const isPinnedLive = !hasSteps || state.roomReplayStepIndex === null
    const effectiveIdx = hasSteps
      ? isPinnedLive
        ? lastIdx
        : Math.max(0, Math.min(lastIdx, state.roomReplayStepIndex ?? lastIdx))
      : 0
    const currentEvent = hasSteps ? events[effectiveIdx] : null
    const lastSeq = hasSteps ? events[lastIdx].seq : null
    return { events, hasSteps, hasReplay, isPinnedLive, effectiveIdx, currentEvent, lastSeq }
  }

  const stepRoomReplayTo = (nextIndex: number | null, resetDesks = false): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const events = getRoomEvents(swarm)
    if (events.length === 0) return

    if (nextIndex === null || nextIndex >= events.length - 1) {
      state.roomReplayStepIndex = null
    } else {
      state.roomReplayStepIndex = Math.max(0, nextIndex)
    }

    syncRoomWithSwarm(swarm, false)
    if (resetDesks) {
      roomSim.resetPositionsToDesks()
    }
    const idx = state.roomReplayStepIndex === null ? events.length - 1 : state.roomReplayStepIndex
    const ev = events[idx]
    if (ev) {
      roomSim.triggerMessage(ev)
    }

    renderRoom(swarm)
  }

  const restartRoomReplayInterval = (): void => {
    if (roomReplayTimer !== null) {
      clearInterval(roomReplayTimer)
      roomReplayTimer = null
    }
    if (!state.roomReplayPlaying) return

    const intervalMs = REPLAY_INTERVAL_MS[state.roomReplaySpeed]
    roomReplayTimer = setInterval(() => {
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm || state.activeTab !== 'overview' || state.overviewViewMode !== 'room') {
        stopRoomReplay(false)
        return
      }
      const events = getRoomEvents(currentSwarm)
      if (events.length < 2) {
        stopRoomReplay(false)
        renderRoom(currentSwarm)
        return
      }
      const nextIdx = (state.roomReplayStepIndex ?? 0) + 1
      if (nextIdx >= events.length - 1) {
        state.roomReplayStepIndex = null
        stopRoomReplay(false)
        syncRoomWithSwarm(currentSwarm, false)
        roomSim.triggerMessage(events[events.length - 1])
        renderRoom(currentSwarm)
      } else {
        stepRoomReplayTo(nextIdx, false)
      }
    }, intervalMs)
  }

  const toggleRoomReplayPlay = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const events = getRoomEvents(swarm)
    if (events.length === 0) return

    if (state.roomReplayPlaying) {
      stopRoomReplay(true)
      return
    }

    if (events.length === 1) {
      syncRoomWithSwarm(swarm, false)
      roomSim.resetPositionsToDesks()
      roomSim.triggerMessage(events[0])
      renderRoom(swarm)
      return
    }

    const lastIdx = events.length - 1
    const restarting = state.roomReplayStepIndex === null || state.roomReplayStepIndex >= lastIdx
    state.roomReplayPlaying = true
    if (restarting) {
      stepRoomReplayTo(0, true)
    } else {
      const current = events[state.roomReplayStepIndex ?? 0]
      if (current) {
        syncRoomWithSwarm(swarm, false)
        roomSim.triggerMessage(current)
      }
      renderRoom(swarm)
    }
    restartRoomReplayInterval()
  }

  // ---- Static Shell Events ----

  dom.titleBtn.addEventListener('click', (event) => {
    event.stopPropagation()
    const snap = state.snapshot
    if (!snap) return
    if (state.popoverOpen) {
      closePopover()
    } else {
      state.popoverOpen = true
      state.lastPopoverSignature = ''
      renderPopover(snap)
      dom.popover.classList.remove('is-hidden')
      dom.titleBtn.setAttribute('aria-expanded', 'true')
    }
  })

  document.addEventListener('click', (event) => {
    if (!state.popoverOpen) return
    const target = event.target
    if (target instanceof Node && (dom.popover.contains(target) || dom.titleBtn.contains(target))) {
      return
    }
    closePopover()
  })

  dom.popover.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const selectBtn = target.closest('[data-popover-swarm]')
    if (selectBtn instanceof HTMLElement && selectBtn.dataset.popoverSwarm !== undefined) {
      const swarmId = selectBtn.dataset.popoverSwarm
      void requestSelectSwarm(swarmId === '__auto__' ? null : swarmId)
      return
    }

    if (target.closest('[data-popover-toggle-others]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      if (state.snapshot) {
        state.lastPopoverSignature = ''
        renderPopover(state.snapshot)
      }
    }
  })

  dom.refreshBtn.addEventListener('click', () => {
    void requestRefresh()
  })

  dom.tabOverviewBtn.addEventListener('click', () => setActiveTab('overview'))
  dom.tabBoardBtn.addEventListener('click', () => setActiveTab('board'))
  dom.tabMembersBtn.addEventListener('click', () => setActiveTab('members'))

  dom.agoraModeFlowBtn.addEventListener('click', () => setOverviewViewMode('flow'))
  dom.agoraModeRoomBtn.addEventListener('click', () => setOverviewViewMode('room'))
  dom.agoraModeHiveBtn.addEventListener('click', () => setOverviewViewMode('hive'))

  dom.tabsBar.addEventListener('keydown', (event) => {
    const visibleTabs = getVisibleTabs(state.snapshot?.activeSwarm ?? null)
    const idx = visibleTabs.indexOf(state.activeTab)
    if (idx < 0) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setActiveTab(visibleTabs[(idx + 1) % visibleTabs.length], true)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setActiveTab(visibleTabs[(idx - 1 + visibleTabs.length) % visibleTabs.length], true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveTab(visibleTabs[0], true)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveTab(visibleTabs[visibleTabs.length - 1], true)
    }
  })

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target
    const isEditable =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)

    if (event.key === 'Escape') {
      if (state.diagramModalOpen) {
        event.preventDefault()
        closeDiagramModal()
        return
      }
      if (state.lightboxScreenshot) {
        event.preventDefault()
        closeLightbox()
        return
      }
      if (state.popoverOpen) {
        event.preventDefault()
        closePopover()
        return
      }
      if (!state.snapshot?.activeSwarm && state.historySearchQuery) {
        event.preventDefault()
        state.historySearchQuery = ''
        dom.emptySearchInput.value = ''
        if (state.snapshot) renderEmpty(state.snapshot)
        return
      }
      if (state.activeTab === 'board') {
        const had = Boolean(state.searchQuery) || state.filterAgent !== 'all' || state.filterKind !== 'all'
        if (had || state.boardFilterDrawerOpen) {
          event.preventDefault()
          state.searchQuery = ''
          state.filterAgent = 'all'
          state.filterKind = 'all'
          state.boardFilterDrawerOpen = false
          dom.boardSearchInput.value = ''
          render()
        }
      } else if (state.activeTab === 'members' && state.membersSearchQuery) {
        event.preventDefault()
        state.membersSearchQuery = ''
        dom.membersSearchInput.value = ''
        renderMembers()
      }
      return
    }

    if (state.diagramModalOpen) {
      if (event.key === 'Tab') {
        const focusables = Array.from(
          dom.diagramModal.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        )
        if (focusables.length === 0) {
          event.preventDefault()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        const active = document.activeElement
        if (event.shiftKey) {
          if (active === first || !dom.diagramModal.contains(active)) {
            event.preventDefault()
            last.focus()
          }
        } else if (active === last || !dom.diagramModal.contains(active)) {
          event.preventDefault()
          first.focus()
        }
      }
      return
    }

    if (state.lightboxScreenshot) {
      return
    }

    if (isEditable || !state.snapshot?.activeSwarm) return

    const visibleTabs = getVisibleTabs(state.snapshot.activeSwarm)
    if (event.key === '1' && visibleTabs[0]) {
      event.preventDefault()
      setActiveTab(visibleTabs[0])
    } else if (event.key === '2' && visibleTabs[1]) {
      event.preventDefault()
      setActiveTab(visibleTabs[1])
    } else if (event.key === '3' && visibleTabs[2]) {
      event.preventDefault()
      setActiveTab(visibleTabs[2])
    } else if (event.key === '/') {
      event.preventDefault()
      if (isParallelRun(state.snapshot.activeSwarm) || state.activeTab === 'members') {
        if (state.activeTab !== 'members') setActiveTab('members')
        dom.membersSearchInput.focus()
        dom.membersSearchInput.select()
      } else {
        if (state.activeTab !== 'board') setActiveTab('board')
        dom.boardSearchInput.focus()
        dom.boardSearchInput.select()
      }
    }
  })

  document.addEventListener('visibilitychange', () => {
    document.documentElement.classList.toggle('is-page-hidden', document.hidden)
    if (document.hidden) {
      stopReplay(true)
      stopRoomReplay(true)
      stopRoomLoop()
    } else if (isRoomActiveView()) {
      kickRoomLoop()
    }
  })

  window.addEventListener('resize', () => {
    syncCompactOverview()
    if (isRoomActiveView()) {
      drawRoomFrame()
    }
  })

  window.addEventListener('pagehide', () => {
    mainResizeObserver?.disconnect()
    if (compactResizeRafId !== null) {
      cancelAnimationFrame(compactResizeRafId)
      compactResizeRafId = null
    }
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
  })

  window.addEventListener('beforeunload', () => {
    mainResizeObserver?.disconnect()
    if (compactResizeRafId !== null) {
      cancelAnimationFrame(compactResizeRafId)
      compactResizeRafId = null
    }
    stopReplay(false)
    stopRoomReplay(false)
    stopRoomLoop()
  })

  dom.main.addEventListener(
    'scroll',
    () => {
      if (state.activeTab === 'board' && state.unseenBoardCount > 0 && isNearBottom()) {
        state.unseenBoardCount = 0
        updateNewMsgsButton()
      }
    },
    { passive: true }
  )

  // Empty & Error events
  dom.emptySearchInput.addEventListener('input', () => {
    state.historySearchQuery = dom.emptySearchInput.value
    if (state.snapshot) renderEmpty(state.snapshot)
  })

  dom.emptyView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-open-diagram-modal]')) {
      openDiagramModal()
      return
    }
    const item = target.closest('[data-select-swarm]')
    if (item instanceof HTMLElement && item.dataset.selectSwarm) {
      void requestSelectSwarm(item.dataset.selectSwarm)
      return
    }
    if (target.closest('[data-action="toggle-other-workspaces"]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      if (state.snapshot) renderEmpty(state.snapshot)
    }
  })

  dom.errorView.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-action="retry"]')) {
      void requestRefresh()
    }
  })

  dom.bannerHost.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('[data-action="retry"]')) {
      void requestRefresh()
    }
  })

  // Lightbox events
  dom.lightbox.addEventListener('click', (event) => {
    const target = event.target
    if (target === dom.lightbox) {
      closeLightbox()
      return
    }
    if (!(target instanceof Element)) return
    if (target.closest('[data-close-lightbox]')) {
      closeLightbox()
      return
    }
    const seqEl = target.closest('.tok-seq')
    if (seqEl instanceof HTMLElement && seqEl.dataset.seq) {
      const seq = Number.parseInt(seqEl.dataset.seq, 10)
      if (Number.isSafeInteger(seq) && seq > 0) {
        closeLightbox()
        jumpToBoardSeq(seq)
      }
      return
    }
    const retryBtn = target.closest('[data-retry-screenshot]')
    if (retryBtn instanceof HTMLElement && retryBtn.dataset.retryScreenshot && state.lightboxScreenshot) {
      void fetchScreenshot(state.lightboxScreenshot.swarmId, retryBtn.dataset.retryScreenshot, true)
    }
  })

  // Diagram modal events (panoramic zoom)
  dom.diagramModal.addEventListener('click', (event) => {
    const target = event.target
    if (target === dom.diagramModal) {
      closeDiagramModal()
      return
    }
    if (!(target instanceof Element)) return
    if (target.closest('[data-close-diagram-modal]')) {
      closeDiagramModal()
      return
    }
    if (target.closest('[data-toggle-wave-done]')) {
      state.overviewShowWaveDone = !state.overviewShowWaveDone
      const swarm = state.snapshot?.activeSwarm
      if (swarm && state.activeTab === 'overview' && state.overviewViewMode === 'flow') {
        renderOverview(swarm)
      }
      renderDiagramModal()
      return
    }
    if (target.closest('[data-toggle-swarm-retired]')) {
      state.overviewShowRetiredSwarm = !state.overviewShowRetiredSwarm
      const swarm = state.snapshot?.activeSwarm
      if (swarm && state.activeTab === 'overview' && state.overviewViewMode === 'flow') {
        renderOverview(swarm)
      }
      renderDiagramModal()
      return
    }
    if (target.closest('[data-open-agents]')) {
      closeDiagramModal(false)
      setActiveTab('members')
      return
    }
    const seqHit = target.closest('[data-jump-seq]')
    if (seqHit instanceof Element) {
      const seqRaw = seqHit.getAttribute('data-jump-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        closeDiagramModal(false)
        jumpToBoardSeq(seq)
      }
      return
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        closeDiagramModal(false)
        jumpToMember(name)
      }
    }
  })

  dom.diagramModal.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT') {
      return
    }
    const seqHit = target.closest('[data-jump-seq]')
    if (seqHit instanceof Element) {
      const raw = seqHit.getAttribute('data-jump-seq')
      const seq = raw ? Number.parseInt(raw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        event.preventDefault()
        closeDiagramModal(false)
        jumpToBoardSeq(seq)
        return
      }
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        event.preventDefault()
        closeDiagramModal(false)
        jumpToMember(name)
      }
    }
  })

  const handleSvgRoleButtonKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.tagName === 'BUTTON' || target.tagName === 'A' || target.tagName === 'INPUT') {
      return
    }
    const seqHit = target.closest('[data-jump-seq]')
    if (seqHit instanceof Element) {
      const raw = seqHit.getAttribute('data-jump-seq')
      const seq = raw ? Number.parseInt(raw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        event.preventDefault()
        jumpToBoardSeq(seq)
        return
      }
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        event.preventDefault()
        jumpToMember(name)
      }
    }
  }

  dom.overviewView.addEventListener('keydown', handleSvgRoleButtonKeydown)

  // Overview events
  dom.overviewView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const alertKind = target.closest('[data-filter-kind]')
    if (alertKind instanceof HTMLElement && alertKind.dataset.filterKind) {
      filterBoardByKind(alertKind.dataset.filterKind as BoardKindFilter)
      return
    }

    if (target.closest('[data-open-diagram-modal]')) {
      openDiagramModal()
      return
    }

    const layerBtn = target.closest('[data-overview-layer]')
    if (layerBtn instanceof Element) {
      const layer = layerBtn.getAttribute('data-overview-layer')
      if (layer === 'swarm' || layer === 'parallel') {
        state.overviewDiagramLayer = layer
        const swarm = state.snapshot?.activeSwarm
        if (swarm) renderOverview(swarm)
      }
      return
    }

    if (target.closest('[data-return-live]')) {
      void requestSelectSwarm(null)
      return
    }

    if (target.closest('[data-toggle-wave-done]')) {
      state.overviewShowWaveDone = !state.overviewShowWaveDone
      const swarm = state.snapshot?.activeSwarm
      if (swarm) renderOverview(swarm)
      if (state.diagramModalOpen) renderDiagramModal()
      return
    }

    if (target.closest('[data-toggle-swarm-retired]')) {
      state.overviewShowRetiredSwarm = !state.overviewShowRetiredSwarm
      const swarm = state.snapshot?.activeSwarm
      if (swarm) renderOverview(swarm)
      if (state.diagramModalOpen) renderDiagramModal()
      return
    }

    if (target.closest('[data-toggle-overview-parallel]')) {
      state.overviewShowAllParallel = !state.overviewShowAllParallel
      const swarm = state.snapshot?.activeSwarm
      if (swarm) renderOverview(swarm)
      return
    }

    const jumpSeqHit = target.closest('[data-jump-seq]')
    if (jumpSeqHit instanceof Element) {
      const seqRaw = jumpSeqHit.getAttribute('data-jump-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        jumpToBoardSeq(seq)
      }
      return
    }

    const graphMemberHit = target.closest('[data-graph-member]')
    if (graphMemberHit instanceof Element) {
      const name = graphMemberHit.getAttribute('data-graph-member')
      if (name) jumpToMember(name)
      return
    }

    const memberBtn = target.closest('[data-jump-member]')
    if (memberBtn instanceof Element) {
      const name = memberBtn.getAttribute('data-jump-member')
      if (name) jumpToMember(name)
      return
    }

    if (target.closest('[data-open-agents]')) {
      setActiveTab('members')
      return
    }

    const boardFilterBtn = target.closest('[data-overview-board-agent]')
    if (boardFilterBtn instanceof HTMLElement && boardFilterBtn.dataset.overviewBoardAgent) {
      if (isParallelRun(state.snapshot?.activeSwarm)) {
        const agent = boardFilterBtn.dataset.overviewBoardAgent
        if (agent === 'all') setActiveTab('members')
        else jumpToMember(agent)
      } else {
        filterBoardByAgent(boardFilterBtn.dataset.overviewBoardAgent)
      }
      return
    }

    const threadToggle = target.closest('[data-toggle-thread]')
    if (threadToggle instanceof HTMLElement && threadToggle.dataset.toggleThread) {
      const id = threadToggle.dataset.toggleThread
      if (state.expandedThreadIds.has(id)) {
        state.expandedThreadIds.delete(id)
      } else {
        state.expandedThreadIds.add(id)
      }
      const swarm = state.snapshot?.activeSwarm
      if (swarm) renderOverview(swarm)
      return
    }

    const retryShot = target.closest('[data-retry-screenshot]')
    if (retryShot instanceof HTMLElement && retryShot.dataset.retryScreenshot) {
      const swarm = state.snapshot?.activeSwarm
      if (swarm) void fetchScreenshot(swarm.swarmId, retryShot.dataset.retryScreenshot, true)
      return
    }

    const openShot = target.closest('[data-open-screenshot]')
    if (openShot instanceof HTMLElement && openShot.dataset.openScreenshot) {
      const swarm = state.snapshot?.activeSwarm
      const idx = Number.parseInt(openShot.dataset.openScreenshot, 10)
      const shots = swarm?.screenshots ?? []
      if (swarm && Number.isSafeInteger(idx) && idx >= 0 && idx < shots.length) {
        state.lightboxScreenshot = { swarmId: swarm.swarmId, item: shots[idx] }
        renderLightbox()
        void fetchScreenshot(swarm.swarmId, shots[idx].path)
      }
      return
    }

    const seqEl = target.closest('.tok-seq')
    if (seqEl instanceof HTMLElement && seqEl.dataset.seq) {
      const seq = Number.parseInt(seqEl.dataset.seq, 10)
      if (Number.isSafeInteger(seq) && seq > 0) jumpToBoardSeq(seq)
    }
  })

  // Board events
  dom.boardSearchInput.addEventListener('input', () => {
    state.searchQuery = dom.boardSearchInput.value
    renderBoardMessages(false)
  })

  dom.boardFilterBtn.addEventListener('click', () => {
    state.boardFilterDrawerOpen = !state.boardFilterDrawerOpen
    renderBoardFilterControls()
  })

  dom.boardActivePills.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-clear-agent]')) {
      state.filterAgent = 'all'
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }
    if (target.closest('[data-clear-kind]')) {
      state.filterKind = 'all'
      renderBoardFilterControls()
      renderBoardMessages(false)
    }
  })

  dom.boardFilterDrawer.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const agentBtn = target.closest('[data-agent-filter]')
    if (agentBtn instanceof HTMLElement && agentBtn.dataset.agentFilter) {
      state.filterAgent = agentBtn.dataset.agentFilter
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }

    const kindBtn = target.closest('[data-kind-filter]')
    if (kindBtn instanceof HTMLElement && kindBtn.dataset.kindFilter) {
      state.filterKind = kindBtn.dataset.kindFilter as BoardKindFilter
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }

    if (target.closest('[data-action="toggle-autoscroll"]')) {
      state.autoScroll = !state.autoScroll
      renderBoardFilterControls()
      if (state.autoScroll) scrollBoardToBottom(true)
      return
    }

    if (target.closest('[data-action="copy-board"]')) {
      void copyVisibleBoard()
    }
  })

  dom.boardNewMsgBtn.addEventListener('click', () => {
    state.autoScroll = true
    renderBoardFilterControls()
    scrollBoardToBottom(true)
  })

  dom.boardList.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const expandBtn = target.closest('[data-toggle-msg-seq]')
    if (expandBtn instanceof HTMLElement && expandBtn.dataset.toggleMsgSeq) {
      const seq = Number.parseInt(expandBtn.dataset.toggleMsgSeq, 10)
      if (Number.isSafeInteger(seq)) {
        if (state.expandedMsgSeqs.has(seq)) state.expandedMsgSeqs.delete(seq)
        else state.expandedMsgSeqs.add(seq)
        renderBoardMessages(false)
      }
      return
    }

    const agentBtn = target.closest('[data-board-agent]')
    if (agentBtn instanceof HTMLElement && agentBtn.dataset.boardAgent) {
      filterBoardByAgent(agentBtn.dataset.boardAgent)
      return
    }

    const mentionBtn = target.closest('.tok-mention')
    if (mentionBtn instanceof HTMLElement && mentionBtn.dataset.mention) {
      filterBoardByAgent(mentionBtn.dataset.mention)
      return
    }

    const seqEl = target.closest('.tok-seq')
    if (seqEl instanceof HTMLElement && seqEl.dataset.seq) {
      const seq = Number.parseInt(seqEl.dataset.seq, 10)
      if (Number.isSafeInteger(seq) && seq > 0) jumpToBoardSeq(seq)
    }
  })

  // Members events
  dom.membersSearchInput.addEventListener('input', () => {
    state.membersSearchQuery = dom.membersSearchInput.value
    renderMembers()
  })

  dom.membersList.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    if (target.closest('[data-toggle-retired]')) {
      state.retiredCollapsed = !state.retiredCollapsed
      renderMembers()
      return
    }

    const boardBtn = target.closest('[data-member-board]')
    if (boardBtn instanceof HTMLElement && boardBtn.dataset.memberBoard) {
      filterBoardByAgent(boardBtn.dataset.memberBoard)
      return
    }

    const copyBtn = target.closest('[data-copy-transcript]')
    if (copyBtn instanceof HTMLElement && copyBtn.dataset.copyTranscript) {
      void copyMemberTranscript(copyBtn.dataset.copyTranscript)
      return
    }

    if (target.closest('[data-action="toggle-thinking"]')) {
      state.showTranscriptThinking = !state.showTranscriptThinking
      renderMembers()
      return
    }

    if (target.closest('[data-action="toggle-transcript-height"]')) {
      state.transcriptExpanded = !state.transcriptExpanded
      renderMembers()
      return
    }

    const refreshBtn = target.closest('[data-refresh-transcript]')
    if (refreshBtn instanceof HTMLElement && refreshBtn.dataset.refreshTranscript) {
      const swarmId = state.snapshot?.activeSwarm?.swarmId
      if (swarmId) void fetchMemberTranscript(swarmId, refreshBtn.dataset.refreshTranscript, false)
      return
    }

    const toggleBtn = target.closest('[data-toggle-member]')
    if (toggleBtn instanceof HTMLElement && toggleBtn.dataset.toggleMember) {
      toggleMemberExpand(toggleBtn.dataset.toggleMember)
    }
  })

  // Graph events (Swarm: Replay + Hive | Mentions; Parallel: Fan-out)
  dom.graphReplayStartBtn.addEventListener('click', () => {
    stopReplay(false)
    stepReplayTo(0)
  })

  dom.graphReplayPrevBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx } = resolveReplayState(swarm)
    stepReplayTo(Math.max(0, effectiveIdx - 1))
  })

  dom.graphReplayPlayBtn.addEventListener('click', () => {
    toggleReplayPlay()
  })

  dom.graphReplayNextBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx, sortedMsgs } = resolveReplayState(swarm)
    const next = effectiveIdx + 1
    stepReplayTo(next >= sortedMsgs.length - 1 ? null : next)
  })

  dom.graphReplaySlider.addEventListener('input', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const idx = Number.parseInt(dom.graphReplaySlider.value, 10)
    if (!Number.isSafeInteger(idx)) return
    stopReplay(false)
    stepReplayTo(idx)
  })

  dom.graphReplayLiveBtn.addEventListener('click', () => {
    stopReplay(false)
    stepReplayTo(null)
  })

  dom.graphSpeedSelect.addEventListener('change', () => {
    const val = Number.parseInt(dom.graphSpeedSelect.value, 10)
    state.replaySpeed = val === 2 || val === 4 ? val : 1
    if (state.replayPlaying) {
      restartReplayInterval()
    }
  })

  const setGraphMode = (mode: GraphMode): void => {
    if (state.graphMode === mode) return
    state.graphMode = mode
    state.lastGraphSvgSignature = ''
    const swarm = state.snapshot?.activeSwarm
    if (swarm) {
      renderGraph(swarm)
    }
  }

  dom.graphModeHiveBtn.addEventListener('click', () => setGraphMode('hive'))
  dom.graphModeMentionsBtn.addEventListener('click', () => setGraphMode('mentions'))

  dom.graphCaption.addEventListener('click', () => {
    const seqRaw = dom.graphCaption.dataset.seq
    const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
    if (Number.isSafeInteger(seq) && seq > 0) {
      jumpToBoardSeq(seq)
    }
  })

  dom.graphSvgHost.addEventListener('keydown', handleSvgRoleButtonKeydown)

  dom.graphSvgHost.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const memberHit = target.closest('[data-graph-member]')
    if (memberHit instanceof Element) {
      const name = memberHit.getAttribute('data-graph-member')
      if (name) jumpToMember(name)
      return
    }

    const jumpMemberHit = target.closest('[data-jump-member]')
    if (jumpMemberHit instanceof Element) {
      const name = jumpMemberHit.getAttribute('data-jump-member')
      if (name) jumpToMember(name)
      return
    }

    const edgeHit = target.closest('[data-graph-edge-agent]')
    if (edgeHit instanceof Element) {
      const agent = edgeHit.getAttribute('data-graph-edge-agent')
      const seqRaw = edgeHit.getAttribute('data-graph-edge-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (agent) filterBoardByAgent(agent, seq > 0 ? seq : undefined)
      else if (seq > 0) jumpToBoardSeq(seq)
    }
  })

  // Room tab events (top-level 2D Stage + Replay for Swarm & Parallel)
  dom.roomReplayStartBtn.addEventListener('click', () => {
    stopRoomReplay(false)
    stepRoomReplayTo(0, true)
  })

  dom.roomReplayPrevBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopRoomReplay(false)
    const { effectiveIdx } = resolveRoomReplayState(swarm)
    stepRoomReplayTo(Math.max(0, effectiveIdx - 1), false)
  })

  dom.roomReplayPlayBtn.addEventListener('click', () => {
    toggleRoomReplayPlay()
  })

  dom.roomReplayNextBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopRoomReplay(false)
    const { effectiveIdx, events } = resolveRoomReplayState(swarm)
    const next = effectiveIdx + 1
    stepRoomReplayTo(next >= events.length - 1 ? null : next, false)
  })

  dom.roomReplaySlider.addEventListener('input', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const idx = Number.parseInt(dom.roomReplaySlider.value, 10)
    if (!Number.isSafeInteger(idx)) return
    stopRoomReplay(false)
    stepRoomReplayTo(idx, false)
  })

  dom.roomReplayLiveBtn.addEventListener('click', () => {
    stopRoomReplay(false)
    stepRoomReplayTo(null, false)
  })

  dom.roomSpeedSelect.addEventListener('change', () => {
    const val = Number.parseInt(dom.roomSpeedSelect.value, 10)
    state.roomReplaySpeed = val === 2 || val === 4 ? val : 1
    if (state.roomReplayPlaying) {
      restartRoomReplayInterval()
    }
  })

  dom.roomCaption.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    if (isParallelRun(swarm)) {
      const targetMember = dom.roomCaption.dataset.member
      if (targetMember) jumpToMember(targetMember)
      return
    }
    const seqRaw = dom.roomCaption.dataset.seq
    const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
    if (Number.isSafeInteger(seq) && seq > 0) {
      jumpToBoardSeq(seq)
    }
  })

  dom.roomCanvas.addEventListener('click', (event) => {
    const rect = dom.roomCanvas.getBoundingClientRect()
    const layout = roomSim.getLayout()
    const scaleX = rect.width > 0 ? layout.width / rect.width : 1
    const scaleY = rect.height > 0 ? layout.height / rect.height : 1
    const x = (event.clientX - rect.left) * scaleX
    const y = (event.clientY - rect.top) * scaleY
    const hit = roomSim.hitTestActor(x, y, 24)
    state.roomSelectedAgent = hit ? hit.name : null
    drawRoomFrame()
    renderRoomFooter()
  })

  dom.roomFooter.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const boardBtn = target.closest('[data-room-board]')
    if (boardBtn instanceof HTMLElement && boardBtn.dataset.roomBoard) {
      filterBoardByAgent(boardBtn.dataset.roomBoard)
      return
    }
    const memberBtn = target.closest('[data-room-member]')
    if (memberBtn instanceof HTMLElement && memberBtn.dataset.roomMember) {
      jumpToMember(memberBtn.dataset.roomMember)
    }
  })

  // ---- Renderers ----

  function renderHeader(): void {
    dom.refreshBtn.disabled = state.refreshing
    dom.refreshBtn.classList.toggle('is-spinning', state.refreshing)

    const snap = state.snapshot
    const active = snap?.activeSwarm ?? null

    if (state.initialLoading && !snap) {
      dom.titleText.textContent = 'AgY Swarm'
      dom.titleChevron.classList.add('is-hidden')
      dom.titleBtn.disabled = true
      dom.runKindTag.classList.add('is-hidden')
      dom.statusIndicator.className = 'header-status'
      dom.statusText.textContent = 'Carregando'
      dom.tabsBar.classList.add('is-hidden')
      return
    }

    if (!snap) {
      dom.titleText.textContent = 'AgY Swarm'
      dom.titleChevron.classList.add('is-hidden')
      dom.titleBtn.disabled = true
      dom.runKindTag.classList.add('is-hidden')
      dom.statusIndicator.className = 'header-status'
      dom.statusText.textContent = 'Erro'
      dom.tabsBar.classList.add('is-hidden')
      return
    }

    const wsSwarms = snap.recentSwarms.filter((s) => s.matchesWorkspace)
    const otherSwarms = snap.recentSwarms.filter((s) => !s.matchesWorkspace)
    const canSwitch = active !== null || wsSwarms.length > 0 || otherSwarms.length > 0

    dom.titleBtn.disabled = !canSwitch
    dom.titleChevron.classList.toggle('is-hidden', !canSwitch)

    if (active) {
      const isParallel = isParallelRun(active)
      const title = active.title || active.swarmId
      dom.titleText.textContent = title
      dom.titleBtn.title = title
      dom.runKindTag.className = `run-kind-tag ${isParallel ? 'is-parallel' : 'is-swarm'}`
      dom.runKindTag.innerHTML = isParallel
        ? `${SVG_KIND_PARALLEL}<span>Parallel</span>`
        : `${SVG_KIND_SWARM}<span>Swarm</span>`
      dom.runKindTag.title = isParallel
        ? 'Subagentes paralelos independentes (Orquestrador)'
        : 'Enxame colaborativo (mural compartilhado)'

      const isFinished = !active.isActive && snap.isRecentlyFinished
      dom.statusIndicator.className = `header-status ${active.isActive ? 'is-live' : isFinished ? 'is-finished' : ''}`
      dom.statusText.textContent = active.isActive
        ? 'Ao vivo'
        : isFinished
          ? 'Encerrado'
          : 'Histórico'

      dom.tabsBar.classList.remove('is-hidden')
      dom.tabBoardBtn.classList.toggle('is-hidden', isParallel)

      const visibleTabs = getVisibleTabs(active)
      for (const tab of TAB_ORDER) {
        const btn = getTabButton(tab)
        const isCurrent = state.activeTab === tab && visibleTabs.includes(tab)
        btn.classList.toggle('is-active', isCurrent)
        btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false')
        btn.setAttribute('tabindex', isCurrent ? '0' : '-1')
      }

      const activeWaitingCount = active.members.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length
      const parallelAgentCount = active.members.filter((m) => !isOrchestratorOrCoordinator(m)).length
      const membersTabCount = isParallel ? parallelAgentCount : activeWaitingCount
      const tabCountsSig = `${isParallel ? 'p' : 's'}:${active.totalMessageCount}:${membersTabCount}`
      if (tabCountsSig !== state.lastTabCountsSignature) {
        state.lastTabCountsSignature = tabCountsSig
        dom.tabBoardCount.textContent = String(active.totalMessageCount)
        dom.tabMembersCount.textContent = String(membersTabCount)
      }
    } else {
      const wsName = snap.workspace.displayName
      const soloWorking = Boolean(snap.soloActivity?.isWorking)
      dom.titleText.textContent = 'AgY Swarm'
      dom.titleBtn.title = wsName ? `AgY Swarm · ${wsName}` : 'AgY Swarm'
      dom.runKindTag.className = 'run-kind-tag is-solo'
      dom.runKindTag.innerHTML = `${SVG_KIND_SOLO}<span>Solo</span>`
      dom.runKindTag.title = 'Chat solo (sem enxame nem subagentes paralelos ativos)'
      dom.statusIndicator.className = `header-status ${soloWorking ? 'is-live' : ''}`
      dom.statusText.textContent = soloWorking ? 'Trabalhando' : 'Pronto'
      dom.tabsBar.classList.add('is-hidden')
    }

    if (state.popoverOpen) {
      renderPopover(snap)
    }
  }

  function renderPopover(snap: SwarmPanelSnapshot): void {
    const showOthers = shouldShowOtherWorkspaces(snap)
    const wsSwarms = snap.recentSwarms.filter((s) => s.matchesWorkspace)
    const otherSwarms = snap.recentSwarms.filter((s) => !s.matchesWorkspace)
    const activeId = snap.activeSwarm?.swarmId ?? ''

    const sig = [
      activeId,
      snap.activeSwarm?.runKind ?? 'swarm',
      snap.selectionMode,
      snap.activeSwarmId ?? '',
      showOthers ? '1' : '0',
      ...snap.recentSwarms.map(
        (s) =>
          `${s.swarmId}:${s.runKind ?? 'swarm'}:${s.title}:${s.isActive ? 1 : 0}:${s.activeWorkerCount}:${s.totalWorkerCount}:${s.messageCount}`
      )
    ].join('|')

    if (sig === state.lastPopoverSignature) return
    state.lastPopoverSignature = sig

    const parts: string[] = []

    if (snap.selectionMode === 'manual' && snap.activeSwarmId && snap.activeSwarmId !== activeId) {
      parts.push(
        `<button type="button" class="popover-item" data-popover-swarm="__auto__"><span class="popover-dot is-live"></span><span class="popover-item-title">Automático (ativo)</span></button><div class="popover-divider"></div>`
      )
    }

    const renderRow = (item: SwarmSummaryItem): string => {
      const selected = item.swarmId === activeId
      const title = item.title || item.swarmId
      const parallel = isParallelRun(item)
      const kindPill = parallel
        ? `<span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>`
        : `<span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>`
      const meta = parallel
        ? item.isActive
          ? `${item.activeWorkerCount}/${item.totalWorkerCount} ${item.activeWorkerCount === 1 ? 'ativo' : 'ativos'}`
          : `${item.totalWorkerCount} ${item.totalWorkerCount === 1 ? 'agente' : 'agentes'}`
        : item.isActive
          ? `${item.activeWorkerCount}/${item.totalWorkerCount}`
          : `${item.messageCount}`
      return `
        <button type="button" class="popover-item ${selected ? 'is-selected' : ''}" data-popover-swarm="${escapeHtml(item.swarmId)}">
          <span class="popover-dot ${item.isActive ? 'is-live' : ''}"></span>
          <span class="popover-item-title">${escapeHtml(title)}</span>
          ${kindPill}
          <span class="popover-item-meta">${escapeHtml(meta)}${selected ? ' ✓' : ''}</span>
        </button>
      `
    }

    if (wsSwarms.length > 0) {
      const wsLabel = snap.workspace.displayName || 'Neste workspace'
      parts.push(`<div class="popover-group-label">${escapeHtml(wsLabel)}</div>`)
      for (const item of wsSwarms) parts.push(renderRow(item))
    } else {
      parts.push('<div class="muted-note" style="padding:6px 8px;">Nenhuma execução neste workspace</div>')
    }

    if (showOthers && otherSwarms.length > 0) {
      parts.push('<div class="popover-divider"></div>')
      parts.push(`<div class="popover-group-label">Outros workspaces (${otherSwarms.length})</div>`)
      for (const item of otherSwarms) parts.push(renderRow(item))
    }

    const footerActions: string[] = []
    if (snap.activeSwarm) {
      const closeLabel = isParallelRun(snap.activeSwarm) ? 'Fechar visão Parallel' : 'Fechar visão Swarm'
      footerActions.push(
        `<button type="button" class="popover-footer-btn" data-popover-swarm="">${closeLabel}</button>`
      )
    }
    if (!snap.showOtherWorkspaces && otherSwarms.length > 0) {
      footerActions.push(
        `<button type="button" class="popover-footer-btn" data-popover-toggle-others="true">${state.showOtherWorkspacesOverride ? 'Ocultar outros workspaces' : `Outros workspaces (${otherSwarms.length})`}</button>`
      )
    }
    if (footerActions.length > 0) {
      parts.push('<div class="popover-divider"></div>')
      parts.push(footerActions.join(''))
    }

    dom.popover.innerHTML = parts.join('')
  }

  function renderBanners(): void {
    const warnings = state.snapshot?.warnings ?? []
    const sig = `${state.error && state.snapshot ? state.error : ''}::${warnings.join('|')}`
    if (sig === state.lastBannerSignature) return
    state.lastBannerSignature = sig

    const parts: string[] = []
    if (state.error && state.snapshot) {
      parts.push(`
        <div class="banner is-error" role="alert">
          <div class="banner-text">${escapeHtml(state.error)}</div>
          <button type="button" class="mini-btn" data-action="retry">Tentar novamente</button>
        </div>
      `)
    }
    if (warnings.length > 0) {
      parts.push(`
        <div class="banner is-warn">
          <div class="banner-text">${warnings.map((w) => escapeHtml(w)).join(' · ')}</div>
        </div>
      `)
    }
    dom.bannerHost.innerHTML = parts.join('')
  }

  function renderErrorState(message: string): void {
    dom.errorView.innerHTML = `
      <div class="empty-hero" role="alert">
        <h2 class="empty-title">Não foi possível carregar o painel</h2>
        <p class="empty-sub">${escapeHtml(message)}</p>
        <button type="button" class="mini-btn" data-action="retry">Tentar novamente</button>
      </div>
    `
  }

  function renderEmpty(snap: SwarmPanelSnapshot): void {
    const showOthers = shouldShowOtherWorkspaces(snap)
    const wsSwarms = snap.recentSwarms.filter((item) => item.matchesWorkspace)
    const otherSwarms = snap.recentSwarms.filter((item) => !item.matchesWorkspace)
    const visiblePoolCount = showOthers ? wsSwarms.length + otherSwarms.length : wsSwarms.length
    const hasSearchQuery = state.historySearchQuery.trim().length > 0
    const showSearch = visiblePoolCount >= 5 || hasSearchQuery

    dom.emptySearchWrap.classList.toggle('is-hidden', !showSearch)
    if (
      dom.emptySearchInput.value !== state.historySearchQuery &&
      document.activeElement !== dom.emptySearchInput
    ) {
      dom.emptySearchInput.value = state.historySearchQuery
    }

    const solo = snap.soloActivity ?? null
    const sig = [
      snap.workspace.displayName ?? '',
      snap.showOtherWorkspaces ? '1' : '0',
      state.showOtherWorkspacesOverride ? '1' : '0',
      state.isCompactOverview ? '1' : '0',
      state.historySearchQuery,
      solo
        ? `${solo.conversationId}:${solo.isWorking ? 1 : 0}:${solo.model}:${solo.title}:${solo.activeSkills.join(',')}:${solo.currentActivity ?? ''}`
        : 'no-solo',
      ...snap.recentSwarms.map(
        (s) =>
          `${s.swarmId}:${s.runKind ?? 'swarm'}:${s.title}:${s.isActive ? 1 : 0}:${s.matchesWorkspace ? 1 : 0}:${s.activeWorkerCount}:${s.totalWorkerCount}:${s.messageCount}:${s.updatedAtMs}`
      )
    ].join('|')

    if (sig === state.lastEmptySignature) return
    state.lastEmptySignature = sig

    const wsName = snap.workspace.displayName?.trim() || ''
    const soloWorking = Boolean(solo?.isWorking)
    const soloHeading = soloWorking ? 'Trabalhando agora' : 'Turno com você'
    const soloSub = soloWorking
      ? solo?.title?.trim() || (wsName ? `${wsName} · Chat direto` : 'Chat direto')
      : `${wsName ? `${wsName} · ` : ''}Chat direto`

    const soloDiagramHtml = state.isCompactOverview
      ? `<div class="flow-diagram-box is-compact">${renderSoloDiagramCompactHtml({ workspaceName: wsName, soloActivity: solo })}</div>`
      : `<div class="flow-diagram-box">${renderSoloDiagramSvg({ workspaceName: wsName, idPrefix: 'empty-solo', soloActivity: solo })}</div>`

    dom.emptyHero.innerHTML = `
      <div class="surface-card solo-diagram-card">
        <div class="solo-diagram-head">
          <div class="solo-diagram-title-row">
            <span class="run-kind-tag is-solo">${SVG_KIND_SOLO}<span>Solo</span></span>
            <h2 class="empty-title">${escapeHtml(soloHeading)}</h2>
          </div>
          <span class="overview-graph-actions">
            <button type="button" class="mini-btn diagram-zoom-btn" data-open-diagram-modal="true" title="Expandir diagrama panorâmico" aria-label="Expandir diagrama panorâmico">⤢</button>
          </span>
        </div>
        <p class="empty-sub">${escapeHtml(soloSub)}</p>
        ${soloDiagramHtml}
      </div>
    `

    const filteredWs = filterSwarmHistory(wsSwarms, state.historySearchQuery)
    const filteredOther = showOthers ? filterSwarmHistory(otherSwarms, state.historySearchQuery) : []

    const renderRow = (item: SwarmSummaryItem): string => {
      const parallel = isParallelRun(item)
      const kindPill = parallel
        ? `<span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>`
        : `<span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>`
      const countText = parallel
        ? item.isActive
          ? `${item.activeWorkerCount}/${item.totalWorkerCount} ${item.activeWorkerCount === 1 ? 'ativo' : 'ativos'}`
          : `${item.totalWorkerCount} ${item.totalWorkerCount === 1 ? 'agente' : 'agentes'}`
        : `${item.messageCount} ${item.messageCount === 1 ? 'post' : 'posts'}`
      return `
        <button type="button" class="empty-swarm-row" data-select-swarm="${escapeHtml(item.swarmId)}">
          <span class="empty-swarm-top">
            <span class="popover-dot ${item.isActive ? 'is-live' : ''}"></span>
            <span class="empty-swarm-title" title="${escapeHtml(item.title || item.swarmId)}">${escapeHtml(item.title || item.swarmId)}</span>
          </span>
          <span class="empty-swarm-bottom">
            ${kindPill}
            <span class="empty-swarm-meta">${escapeHtml(countText)} · ${escapeHtml(formatRelativeTime(item.updatedAtMs))}</span>
          </span>
        </button>
      `
    }

    const parts: string[] = []
    if (filteredWs.length > 0) {
      parts.push(`
        <div>
          <div class="section-label"><span>Histórico recente</span><span>${filteredWs.length}</span></div>
          <div class="empty-swarm-list">${filteredWs.map(renderRow).join('')}</div>
        </div>
      `)
    }
    if (filteredOther.length > 0) {
      parts.push(`
        <div>
          <div class="section-label"><span>Outros workspaces (${filteredOther.length})</span></div>
          <div class="empty-swarm-list">${filteredOther.map(renderRow).join('')}</div>
        </div>
      `)
    }
    if (hasSearchQuery && filteredWs.length === 0 && filteredOther.length === 0) {
      parts.push(
        `<div class="muted-note" style="text-align:center;">Nenhuma execução encontrada para "${escapeHtml(state.historySearchQuery.trim())}".</div>`
      )
    }
    if (!snap.showOtherWorkspaces && otherSwarms.length > 0) {
      parts.push(`
        <button type="button" class="empty-footer-link" data-action="toggle-other-workspaces">
          ${state.showOtherWorkspacesOverride ? 'Ocultar outros workspaces' : `Outros workspaces (${otherSwarms.length})`}
        </button>
      `)
    }

    dom.emptyList.innerHTML = parts.join('')
  }

  // ---- Overview Tab (v0.7.0: Compact Goal + Visual Graph + Always-Visible Tasks) ----

  function buildLatestMessageByAgent(messages: readonly BoardMessage[]): Map<string, BoardMessage> {
    const map = new Map<string, BoardMessage>()
    for (const msg of messages) {
      if (msg.agent) {
        map.set(msg.agent.toLowerCase(), msg)
      }
    }
    return map
  }

  function renderOverviewAgentRow(
    swarm: SwarmDetail,
    member: SwarmMember,
    latestByAgent: ReadonlyMap<string, BoardMessage>,
    isParallelAgent: boolean
  ): string {
    const phaseCategory = classifyMemberPhase(member)
    const isDone = phaseCategory === 'done'
    const statusLabel = formatPhaseStatusLabel(phaseCategory)
    const brief = resolveMemberBrief(swarm, member, latestByAgent, 140)
    const modelLabel = formatModelLabel(member.model)
    const roleLower = member.role.trim().toLowerCase()
    const hasSpecificRole =
      Boolean(roleLower) && roleLower !== 'worker' && roleLower !== 'subagent'

    const primaryText = brief || `@${member.name}`
    const handleText = brief
      ? isParallelAgent && hasSpecificRole
        ? member.role.trim()
        : `@${member.name}`
      : hasSpecificRole && roleLower !== member.name.toLowerCase()
        ? member.role.trim()
        : ''

    return `
      <button type="button" class="agent-task-row is-${phaseCategory}" data-jump-member="${escapeHtml(member.name)}" title="Abrir transcrição ao vivo de @${escapeHtml(member.name)}">
        <span class="agent-task-avatar">
          ${renderBeeAvatarSvg(member.name, member.role, { size: 24, retired: isDone })}
          ${renderAgentStatusDot(phaseCategory)}
        </span>
        <span class="agent-task-content">
          <span class="agent-task-top">
            <span class="agent-task-title">${escapeHtml(primaryText)}</span>
            <span class="fanout-status-badge is-${phaseCategory}">${statusLabel}</span>
          </span>
          ${
            handleText || modelLabel
              ? `<span class="agent-task-meta-row">
                  ${handleText ? `<span class="agent-task-handle">${escapeHtml(handleText)}</span>` : '<span></span>'}
                  ${modelLabel ? `<span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>` : ''}
                </span>`
              : ''
          }
        </span>
      </button>
    `
  }

  function renderOverviewThreadsHtml(
    threads: ReturnType<typeof computePhaseProgress>['threads'],
    showHeading: boolean
  ): string {
    if (threads.length === 0) return ''
    const cardsHtml = threads
      .map((thread) => {
        const isDone = thread.status === 'done'
        const statusLabel = isDone
          ? 'Concluída'
          : thread.status === 'active'
            ? 'Em andamento'
            : 'Aguardando'
        const statusCls = isDone ? 'is-done' : thread.status === 'active' ? 'is-moving' : ''
        const expanded = state.expandedThreadIds.has(thread.id)
        const chipsHtml =
          expanded && thread.members.length > 0
            ? `
              <div class="thread-members-drawer">
                ${thread.members
                  .map(
                    (m) => `
                      <button type="button" class="worker-pill-btn" data-jump-member="${escapeHtml(m.name)}">
                        ${renderBeeAvatarSvg(m.name, m.role, {
                          size: 14,
                          retired: isMemberDone(m),
                          activeDot: isMemberWorking(m)
                        })}
                        <span class="worker-pill-name">${escapeHtml(m.name)}</span>
                      </button>
                    `
                  )
                  .join('')}
              </div>
            `
            : ''
        return `
          <div class="thread-card">
            <button type="button" class="thread-card-btn" data-toggle-thread="${escapeHtml(thread.id)}" aria-expanded="${expanded ? 'true' : 'false'}">
              <div class="thread-head">
                <span class="thread-title">${escapeHtml(thread.title || thread.id)}</span>
                <span class="thread-status ${statusCls}">${statusLabel}</span>
              </div>
              ${thread.goal ? `<p class="thread-goal">${escapeHtml(thread.goal)}</p>` : ''}
              <div class="thread-bar-row">
                <div class="thread-track">
                  <div class="thread-fill ${isDone ? 'is-done' : ''}" style="width:${Math.max(0, Math.min(100, thread.percent))}%"></div>
                </div>
                <span class="thread-count">${thread.doneCount}/${thread.totalCount}</span>
              </div>
            </button>
            ${chipsHtml}
          </div>
        `
      })
      .join('')

    if (!showHeading) {
      return `<div class="threads-stack">${cardsHtml}</div>`
    }
    return `
      <div class="overview-section">
        <div class="overview-section-head">
          <span class="overview-section-title">Frentes</span>
          <span class="overview-section-meta">${threads.filter((t) => t.status === 'done').length}/${threads.length} concluídas</span>
        </div>
        <div class="threads-stack">${cardsHtml}</div>
      </div>
    `
  }

  function isSwarmWorkerLiveActive(member: SwarmMember): boolean {
    return !member.killed && member.phase !== 'killed' && member.phase !== 'stopped'
  }

  function buildParallelWavePillsHtml(
    isLive: boolean,
    doneInWaveCount: number,
    olderHistoryCount: number
  ): string {
    if (!isLive) return ''
    const parts: string[] = []
    if (doneInWaveCount > 0) {
      const label = state.overviewShowWaveDone
        ? `Ocultar concluídos desta rodada (${doneInWaveCount})`
        : `✓ ${doneInWaveCount} ${doneInWaveCount === 1 ? 'concluído' : 'concluídos'} nesta rodada (ver)`
      parts.push(
        `<button type="button" class="wave-pill-btn ${state.overviewShowWaveDone ? 'is-expanded' : ''}" data-toggle-wave-done="true" aria-pressed="${state.overviewShowWaveDone ? 'true' : 'false'}">${escapeHtml(label)}</button>`
      )
    }
    if (olderHistoryCount > 0) {
      parts.push(
        `<button type="button" class="wave-history-link" data-open-agents="true">+ ${olderHistoryCount} de rodadas anteriores</button>`
      )
    }
    return parts.length > 0 ? `<div class="wave-pills-bar">${parts.join('')}</div>` : ''
  }

  function buildSwarmRetiredPillHtml(
    isLive: boolean,
    activeWorkerCount: number,
    retiredWorkerCount: number
  ): string {
    if (!isLive || activeWorkerCount <= 0 || retiredWorkerCount <= 0) return ''
    const label = state.overviewShowRetiredSwarm
      ? 'Ocultar aposentados'
      : `Mostrar aposentados (${retiredWorkerCount})`
    return `<div class="wave-pills-bar"><button type="button" class="wave-pill-btn ${state.overviewShowRetiredSwarm ? 'is-expanded' : ''}" data-toggle-swarm-retired="true" aria-pressed="${state.overviewShowRetiredSwarm ? 'true' : 'false'}">${escapeHtml(label)}</button></div>`
  }

  function resolveOverviewActiveLayer(
    isHybrid: boolean,
    swarmWorkers: readonly SwarmMember[],
    parallelSubagents: readonly SwarmMember[],
    isLive: boolean
  ): 'swarm' | 'parallel' {
    if (!isHybrid) return 'swarm'
    if (state.overviewDiagramLayer === 'swarm' || state.overviewDiagramLayer === 'parallel') {
      return state.overviewDiagramLayer
    }
    if (isLive) {
      const swarmActive = swarmWorkers.filter((m) => isSwarmWorkerLiveActive(m)).length
      const waveParallel = parallelSubagents.filter((m) => m.inCurrentTurn !== false)
      const parallelActive = waveParallel.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length
      if (parallelActive > 0 && swarmActive === 0) return 'parallel'
      if (swarmActive > 0 && parallelActive === 0) return 'swarm'
      if (parallelActive === 0 && swarmActive === 0 && waveParallel.length > 0) return 'parallel'
      return 'swarm'
    }
    return parallelSubagents.some((m) => isMemberWorking(m)) &&
      !swarmWorkers.some((m) => isMemberWorking(m))
      ? 'parallel'
      : 'swarm'
  }

  function renderOverview(swarm: SwarmDetail): void {
    const isParallel = isParallelRun(swarm)
    const isManualHistory = state.snapshot?.selectionMode === 'manual' && !swarm.isActive
    const screenshots = swarm.screenshots ?? []
    const escalateMsgs = swarm.messages.filter((m) => m.kind === 'escalate')
    const stallMsgs = swarm.messages.filter((m) => m.kind === 'stall')
    const lastMsg = swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1] : null

    const sig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      swarm.isActive ? '1' : '0',
      isManualHistory ? '1' : '0',
      swarm.orchestratorState ?? '',
      swarm.title,
      swarm.totalMessageCount,
      swarm.plan?.goalTitle ?? '',
      swarm.plan?.goalLine ?? '',
      JSON.stringify(swarm.plan?.tasks ?? {}),
      (swarm.plan?.threads ?? []).map((t) => `${t.id}:${t.title}:${t.goal}:${t.tasks.join(',')}`).join(';'),
      swarm.members
        .map(
          (m) =>
            `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.taskBrief ?? ''}:${m.memberOrigin ?? ''}:${m.inCurrentTurn === false ? 0 : 1}:${m.updatedAtMs ?? 0}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
        )
        .join(';'),
      escalateMsgs.length,
      stallMsgs.length,
      lastMsg ? `${lastMsg.seq}:${lastMsg.agent}:${lastMsg.text.slice(0, 120)}` : '0',
      screenshots.map((s) => `${s.seq}:${s.path}:${s.caption}`).join(';'),
      [...state.expandedThreadIds].sort().join(','),
      state.overviewShowAllParallel ? '1' : '0',
      state.overviewShowWaveDone ? '1' : '0',
      state.overviewShowRetiredSwarm ? '1' : '0',
      state.overviewDiagramLayer,
      state.isCompactOverview ? '1' : '0'
    ].join('|')

    if (sig === state.lastOverviewSignature) {
      if (screenshots.length > 0) ensureScreenshotsLoaded(swarm)
      return
    }
    state.lastOverviewSignature = sig

    const latestByAgent = buildLatestMessageByAgent(swarm.messages)
    const sortedMsgs = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    const coordinator =
      swarm.members.find((m) => isOrchestratorOrCoordinator(m) && m.memberOrigin !== 'parallel') ??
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
    const isCompact = state.isCompactOverview
    const zoomBtnHtml =
      '<button type="button" class="mini-btn diagram-zoom-btn" data-open-diagram-modal="true" title="Expandir diagrama panorâmico" aria-label="Expandir diagrama panorâmico">⤢</button>'

    const historyBannerHtml = isManualHistory
      ? `
        <div class="history-mode-banner" role="status">
          <span class="history-mode-text">Histórico · Rodada encerrada</span>
          <button type="button" class="mini-btn history-return-btn" data-return-live="true">← Voltar ao vivo</button>
        </div>
      `
      : ''

    const swarmProgress = computePhaseProgress(swarm.plan, swarmWorkers)
    const excludedParallelNames = new Set(parallelSubagents.map((m) => m.name))
    const swarmPlanTaskCount = swarm.plan
      ? Object.keys(swarm.plan.tasks).filter((k) => !excludedParallelNames.has(k)).length
      : 0
    const swarmTotalTasks =
      swarmProgress.threads.length > 0
        ? swarmProgress.threads.reduce((sum, t) => sum + t.totalCount, 0)
        : Math.max(swarmPlanTaskCount, swarmWorkers.length)
    const swarmDoneTasks =
      swarmProgress.threads.length > 0
        ? swarmProgress.threads.reduce((sum, t) => sum + t.doneCount, 0)
        : swarmWorkers.filter((w) => isMemberDone(w)).length

    const waveParallelSubagents = swarm.isActive
      ? parallelSubagents.filter((m) => m.inCurrentTurn !== false)
      : parallelSubagents
    const parallelScope =
      swarm.isActive && isParallel && waveParallelSubagents.length > 0
        ? waveParallelSubagents
        : parallelSubagents

    const parallelDoneCount = parallelScope.filter((m) => isMemberDone(m)).length
    const totalTasks = isParallel
      ? parallelScope.length
      : isHybrid
        ? swarmTotalTasks + parallelScope.length
        : swarmTotalTasks
    const doneTasks = isParallel
      ? parallelDoneCount
      : isHybrid
        ? swarmDoneTasks + parallelDoneCount
        : swarmDoneTasks
    const activeScopeWorkers = isParallel ? parallelScope : allWorkers
    const runningCount = activeScopeWorkers.filter((w) => isMemberWorking(w)).length
    const waitingCount = activeScopeWorkers.filter((w) => !isMemberDone(w) && w.phase === 'waiting').length
    const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0

    const alertBadgesHtml = isParallel
      ? ''
      : [
          escalateMsgs.length > 0
            ? `<button type="button" class="alert-badge-btn is-escalate" data-filter-kind="escalate">Escalonado ${escalateMsgs.length}</button>`
            : '',
          stallMsgs.length > 0
            ? `<button type="button" class="alert-badge-btn is-stall" data-filter-kind="stall">Travado ${stallMsgs.length}</button>`
            : ''
        ]
          .filter(Boolean)
          .join('')

    // 1. Compact META strip (only when plan has goal beyond header title, or alerts exist)
    const headerTitle = (swarm.title || swarm.swarmId).trim()
    const rawGoalTitle = (swarm.plan?.goalTitle ?? '').trim()
    const rawGoalLine = (swarm.plan?.goalLine ?? '').trim()
    const hasDistinctGoalTitle =
      Boolean(rawGoalTitle) && rawGoalTitle.toLowerCase() !== headerTitle.toLowerCase()
    const hasDistinctGoalLine =
      Boolean(rawGoalLine) && rawGoalLine.toLowerCase() !== headerTitle.toLowerCase()
    const hasGoalContent = hasDistinctGoalTitle || hasDistinctGoalLine
    const hasAlerts = Boolean(alertBadgesHtml)

    const counterParts: string[] = []
    if (runningCount > 0) {
      counterParts.push(`<span class="progress-working-count">${runningCount} rodando</span>`)
    } else if (waitingCount > 0) {
      counterParts.push(`${waitingCount} aguardando`)
    }
    if (swarm.isActive && isParallel && waveParallelSubagents.length > 0) {
      counterParts.push(`${doneTasks}/${totalTasks} nesta rodada`)
    } else {
      counterParts.push(`${doneTasks}/${totalTasks} concluídas`)
    }

    const goalHtml =
      hasGoalContent || hasAlerts
        ? `
          <div class="surface-card overview-goal-strip">
            <div class="overview-goal-top">
              <span class="overview-goal-label-group">
                ${hasGoalContent ? '<span class="overview-goal-label">META</span>' : ''}
                ${alertBadgesHtml ? `<span class="running-alert-group">${alertBadgesHtml}</span>` : ''}
              </span>
              <span class="overview-goal-counter">
                ${renderProgressRingSvg(pct, 13, runningCount > 0 && doneTasks === 0 ? 'var(--agy-blue)' : 'var(--agy-green)')}
                <span>${counterParts.join(' · ')}</span>
              </span>
            </div>
            ${hasDistinctGoalTitle ? `<h3 class="goal-title" title="${escapeHtml(rawGoalTitle)}">${escapeHtml(rawGoalTitle)}</h3>` : ''}
            ${hasDistinctGoalLine ? `<p class="goal-line" title="${escapeHtml(rawGoalLine)}">${escapeHtml(rawGoalLine)}</p>` : ''}
          </div>
        `
        : ''

    // 2. Main Visual Architecture Diagram + Readable Tasks Section (Parallel / Swarm / Hybrid)
    let bodySectionsHtml = ''

    const renderParallelTaskListSection = (
      subagents: readonly SwarmMember[],
      showKindPill: boolean
    ): string => {
      if (subagents.length === 0) {
        return '<div class="muted-note">Nenhum subagente paralelo registrado ainda.</div>'
      }
      const activeParallel = subagents
        .filter((m) => {
          const p = classifyMemberPhase(m)
          return p === 'working' || p === 'waiting'
        })
        .sort((a, b) => phaseOrderWeight(classifyMemberPhase(a)) - phaseOrderWeight(classifyMemberPhase(b)))
      const completedParallel = subagents.filter((m) => {
        const p = classifyMemberPhase(m)
        return p !== 'working' && p !== 'waiting'
      })
      const maxCompletedPreview = 5
      const visibleParallel = state.overviewShowAllParallel
        ? [...activeParallel, ...completedParallel]
        : [...activeParallel, ...completedParallel.slice(0, maxCompletedPreview)]
      const hasHiddenParallel = completedParallel.length > maxCompletedPreview
      const parallelRunningCount = subagents.filter((m) => isMemberWorking(m)).length
      const parallelDone = subagents.filter((m) => isMemberDone(m)).length
      const parallelMeta =
        parallelRunningCount > 0
          ? `${parallelRunningCount} rodando · ${parallelDone}/${subagents.length} concluídas`
          : `${parallelDone}/${subagents.length} concluídas`

      const parallelToggleBtn = hasHiddenParallel
        ? `<button type="button" class="overview-show-all-btn" data-toggle-overview-parallel="true">${state.overviewShowAllParallel ? 'Mostrar menos' : `Mostrar todos (${subagents.length})`}</button>`
        : ''

      return `
        <div class="overview-section">
          <div class="overview-section-head">
            <span class="overview-section-title">
              ${showKindPill ? `<span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>` : ''}
              <span>Tarefas independentes (${subagents.length})</span>
            </span>
            <span class="overview-section-meta">${escapeHtml(parallelMeta)}</span>
          </div>
          <div class="agent-task-list">
            ${visibleParallel.map((m) => renderOverviewAgentRow(swarm, m, latestByAgent, true)).join('')}
          </div>
          ${parallelToggleBtn}
        </div>
      `
    }

    if (isParallel) {
      const totalParallel = parallelSubagents.length
      const liveWaveActive = waveParallelSubagents.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length
      const headingCountText = swarm.isActive
        ? liveWaveActive > 0
          ? `${liveWaveActive} ${liveWaveActive === 1 ? 'ativo agora' : 'ativos agora'}`
          : waveParallelSubagents.length > 0
            ? 'Finalizando rodada'
            : 'Sem ativos agora'
        : `${totalParallel} ${totalParallel === 1 ? 'agente' : 'agentes'}`

      if (isCompact) {
        const compactHtml = renderParallelDiagramCompactHtml(swarm.members, swarm.plan, {
          isLive: swarm.isActive,
          showAll: state.overviewShowAllParallel,
          showCompletedInWave: state.overviewShowWaveDone,
          orchestratorState: swarm.orchestratorState
        })
        bodySectionsHtml = `
          <div class="surface-card overview-graph-card">
            <div class="overview-graph-head">
              <span class="overview-graph-title">
                <span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>
                <span>${escapeHtml(headingCountText)}</span>
              </span>
              <span class="overview-graph-actions">
                ${zoomBtnHtml}
              </span>
            </div>
            <div class="flow-diagram-box is-compact">
              ${compactHtml}
            </div>
          </div>
        `
      } else {
        const parallelDiagram = renderParallelDiagramSvg(swarm.members, swarm.plan, {
          isLive: swarm.isActive,
          idPrefix: 'ov-par',
          maxCards: 6,
          showCompletedInWave: state.overviewShowWaveDone,
          orchestratorState: swarm.orchestratorState
        })
        const wavePillsHtml = buildParallelWavePillsHtml(
          swarm.isActive,
          parallelDiagram.doneInWaveCount,
          parallelDiagram.olderHistoryCount
        )

        const diagramCardHtml = `
          <div class="surface-card overview-graph-card">
            <div class="overview-graph-head">
              <span class="overview-graph-title">
                <span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>
                <span>${escapeHtml(swarm.isActive ? `Trabalhando agora · ${headingCountText}` : `Orquestrador + ${headingCountText}`)}</span>
              </span>
              <span class="overview-graph-actions">
                ${zoomBtnHtml}
              </span>
            </div>
            <div class="flow-diagram-box">
              ${parallelDiagram.svgHtml}
            </div>
            ${wavePillsHtml}
            ${parallelDiagram.legendHtml}
          </div>
        `

        const extraSectionHtml = swarm.isActive
          ? parallelDiagram.olderHistoryCount > 0 || parallelDiagram.shownAgents < parallelDiagram.totalAgents
            ? `<button type="button" class="overview-history-link-btn" data-open-agents="true">Ver todos os agentes (${parallelDiagram.totalAgents}) na aba Agentes →</button>`
            : ''
          : parallelDiagram.shownAgents < parallelDiagram.totalAgents
            ? renderParallelTaskListSection(parallelSubagents, false)
            : ''
        bodySectionsHtml = `${diagramCardHtml}${extraSectionHtml}`
      }
    } else {
      const sortedSwarmWorkers = [...swarmWorkers].sort((a, b) => {
        const diff = phaseOrderWeight(classifyMemberPhase(a)) - phaseOrderWeight(classifyMemberPhase(b))
        return diff !== 0 ? diff : a.name.localeCompare(b.name)
      })
      const swarmActiveCount = swarmWorkers.filter((w) => isSwarmWorkerLiveActive(w)).length
      const parallelActiveWaveCount = waveParallelSubagents.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length

      const activeLayer = resolveOverviewActiveLayer(
        isHybrid,
        swarmWorkers,
        parallelSubagents,
        swarm.isActive
      )

      let diagramCardHtml = ''
      if (isHybrid) {
        const isSwarmLayer = activeLayer === 'swarm'
        const parallelLayerMembers = [...(coordinator ? [coordinator] : []), ...parallelSubagents]

        const swarmPillLabel = swarm.isActive
          ? swarmActiveCount > 0
            ? `⇄ Swarm (${swarmActiveCount} ${swarmActiveCount === 1 ? 'ativo' : 'ativos'})`
            : `⇄ Swarm (${swarmWorkers.length})`
          : `⇄ Swarm (${swarmWorkers.length})`
        const parallelPillLabel = swarm.isActive
          ? parallelActiveWaveCount > 0
            ? `⑂ Parallel (${parallelActiveWaveCount} rodando)`
            : `⑂ Parallel (${waveParallelSubagents.length})`
          : `⑂ Parallel (${parallelSubagents.length})`

        const diagramBodyHtml = isCompact
          ? `<div class="flow-diagram-box is-compact">${
              isSwarmLayer
                ? renderSwarmCycleDiagramCompactHtml(swarm.members, sortedMsgs, swarm.plan, {
                    isLive: swarm.isActive,
                    totalMessageCount: swarm.totalMessageCount,
                    showRetired: state.overviewShowRetiredSwarm
                  })
                : renderParallelDiagramCompactHtml(parallelLayerMembers, swarm.plan, {
                    isLive: swarm.isActive,
                    showAll: state.overviewShowAllParallel,
                    showCompletedInWave: state.overviewShowWaveDone,
                    orchestratorState: swarm.orchestratorState
                  })
            }</div>`
          : (() => {
              if (isSwarmLayer) {
                const swarmRes = renderSwarmCycleDiagramSvg(swarm.members, sortedMsgs, swarm.plan, {
                  isLive: swarm.isActive,
                  idPrefix: 'ov-swm',
                  maxWorkers: 6,
                  totalMessageCount: swarm.totalMessageCount,
                  showRetired: state.overviewShowRetiredSwarm
                })
                const retiredPill = buildSwarmRetiredPillHtml(
                  swarm.isActive,
                  swarmRes.activeWorkerCount,
                  swarmRes.retiredWorkerCount
                )
                return `<div class="flow-diagram-box">${swarmRes.svgHtml}</div>${retiredPill}${swarmRes.legendHtml}`
              }
              const parRes = renderParallelDiagramSvg(parallelLayerMembers, swarm.plan, {
                isLive: swarm.isActive,
                idPrefix: 'ov-par',
                maxCards: 6,
                showCompletedInWave: state.overviewShowWaveDone,
                orchestratorState: swarm.orchestratorState
              })
              const wavePills = buildParallelWavePillsHtml(
                swarm.isActive,
                parRes.doneInWaveCount,
                parRes.olderHistoryCount
              )
              return `<div class="flow-diagram-box">${parRes.svgHtml}</div>${wavePills}${parRes.legendHtml}`
            })()

        diagramCardHtml = `
          <div class="surface-card overview-graph-card">
            <div class="overview-graph-head" style="flex-wrap:wrap;">
              <div class="hybrid-layer-switch" role="group" aria-label="Alternar desenho entre Swarm e Parallel">
                <button type="button" class="hybrid-layer-pill ${isSwarmLayer ? 'is-on-swarm' : ''}" data-overview-layer="swarm" aria-pressed="${isSwarmLayer ? 'true' : 'false'}">${escapeHtml(swarmPillLabel)}</button>
                <button type="button" class="hybrid-layer-pill ${!isSwarmLayer ? 'is-on-parallel' : ''}" data-overview-layer="parallel" aria-pressed="${!isSwarmLayer ? 'true' : 'false'}">${escapeHtml(parallelPillLabel)}</button>
              </div>
              <span class="overview-graph-actions">
                ${zoomBtnHtml}
              </span>
            </div>
            ${diagramBodyHtml}
          </div>
        `
      } else {
        const displayTotalMsgs = Math.max(swarm.totalMessageCount, sortedMsgs.length)
        const postLabel = displayTotalMsgs === 1 ? 'troca' : 'trocas'

        const diagramBodyHtml = isCompact
          ? `<div class="flow-diagram-box is-compact">${renderSwarmCycleDiagramCompactHtml(
              swarm.members,
              sortedMsgs,
              swarm.plan,
              {
                isLive: swarm.isActive,
                totalMessageCount: swarm.totalMessageCount,
                showRetired: state.overviewShowRetiredSwarm
              }
            )}</div>`
          : (() => {
              const swarmDiagram = renderSwarmCycleDiagramSvg(swarm.members, sortedMsgs, swarm.plan, {
                isLive: swarm.isActive,
                idPrefix: 'ov-swm',
                maxWorkers: 6,
                totalMessageCount: swarm.totalMessageCount,
                showRetired: state.overviewShowRetiredSwarm
              })
              const retiredPill = buildSwarmRetiredPillHtml(
                swarm.isActive,
                swarmDiagram.activeWorkerCount,
                swarmDiagram.retiredWorkerCount
              )
              return `<div class="flow-diagram-box">${swarmDiagram.svgHtml}</div>${retiredPill}${swarmDiagram.legendHtml}`
            })()

        diagramCardHtml = `
          <div class="surface-card overview-graph-card">
            <div class="overview-graph-head" style="flex-wrap:wrap;">
              <span class="overview-graph-title">
                <span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>
                <span>Ciclo colaborativo</span>
                <span class="overview-graph-sub">${displayTotalMsgs} ${postLabel}</span>
              </span>
              <span class="overview-graph-actions">
                ${zoomBtnHtml}
              </span>
            </div>
            ${diagramBodyHtml}
          </div>
        `
      }

      if (isCompact || swarm.isActive) {
        const threadsHtml =
          activeLayer === 'swarm' ? renderOverviewThreadsHtml(swarmProgress.threads, true) : ''
        const membersHistoryLinkHtml =
          !isCompact && allWorkers.length > 0
            ? `<button type="button" class="overview-history-link-btn" data-open-agents="true">Ver histórico completo de agentes (${allWorkers.length}) na aba Agentes →</button>`
            : ''
        bodySectionsHtml = `${diagramCardHtml}${threadsHtml}${membersHistoryLinkHtml}`
      } else {
        const coordName = coordinator?.name || 'coordinator'
        const coordModelLabel = coordinator ? formatModelLabel(coordinator.model) : ''
        const coordMsg = latestByAgent.get(coordName.toLowerCase()) ?? latestByAgent.get('coordinator')
        const coordSnippet = coordMsg
          ? summarizeBubbleText(coordMsg.text, 96)
          : coordinator?.taskBrief?.trim() || rawGoalLine || 'Coordenando tarefas do enxame'
        const coordCardHtml = `
          <button type="button" class="coord-card-btn" data-jump-member="${escapeHtml(coordName)}" title="Abrir @${escapeHtml(coordName)}">
            ${renderBeeAvatarSvg(coordName, 'coordinator', {
              size: 32,
              activeDot: coordinator ? isMemberWorking(coordinator) : false
            })}
            <div class="coord-card-body">
              <div class="coord-card-head">
                <span class="coord-card-name">Coordenador</span>
                ${coordModelLabel ? `<span class="model-badge" title="${escapeHtml(coordModelLabel)}">${escapeHtml(coordModelLabel)}</span>` : ''}
              </div>
              <div class="coord-card-snippet">${escapeHtml(coordSnippet)}</div>
            </div>
          </button>
        `

        if (isHybrid) {
          const swarmWorkerRowsHtml = sortedSwarmWorkers
            .map((w) => renderOverviewAgentRow(swarm, w, latestByAgent, false))
            .join('')
          const swarmMeta =
            swarmActiveCount > 0
              ? `${swarmActiveCount} ${swarmActiveCount === 1 ? 'ativo' : 'ativos'} · ${swarmDoneTasks}/${swarmTotalTasks} concluídas`
              : `${swarmDoneTasks}/${swarmTotalTasks} concluídas`

          const swarmSectionHtml = `
            <div class="overview-section">
              <div class="overview-section-head">
                <span class="overview-section-title">
                  <span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>
                  <span>Frentes e agentes</span>
                </span>
                <span class="overview-section-meta">${escapeHtml(swarmMeta)}</span>
              </div>
              ${renderOverviewThreadsHtml(swarmProgress.threads, false)}
              ${swarmWorkerRowsHtml ? `<div class="agent-task-list">${swarmWorkerRowsHtml}</div>` : ''}
              ${coordCardHtml}
            </div>
          `

          const parallelSectionHtml = renderParallelTaskListSection(parallelSubagents, true)
          bodySectionsHtml = `${diagramCardHtml}${swarmSectionHtml}${parallelSectionHtml}`
        } else {
          const tasksTitle = swarmActiveCount > 0 ? `Em andamento (${swarmActiveCount})` : 'Tarefas'
          const tasksMeta = `${swarmDoneTasks}/${swarmTotalTasks} concluídas`
          const swarmRowsHtml =
            sortedSwarmWorkers.length > 0
              ? `<div class="agent-task-list">${sortedSwarmWorkers.map((w) => renderOverviewAgentRow(swarm, w, latestByAgent, false)).join('')}</div>`
              : '<div class="muted-note">Nenhum agente atribuído ainda.</div>'

          const tasksSectionHtml = `
            <div class="overview-section">
              <div class="overview-section-head">
                <span class="overview-section-title">${escapeHtml(tasksTitle)}</span>
                <span class="overview-section-meta">${escapeHtml(tasksMeta)}</span>
              </div>
              ${swarmRowsHtml}
            </div>
          `

          const threadsSectionHtml = renderOverviewThreadsHtml(swarmProgress.threads, true)

          const coordinatorSectionHtml = `
            <div class="overview-section">
              <div class="overview-section-head">
                <span class="overview-section-title">Coordenador</span>
              </div>
              ${coordCardHtml}
            </div>
          `

          bodySectionsHtml = `${diagramCardHtml}${tasksSectionHtml}${threadsSectionHtml}${coordinatorSectionHtml}`
        }
      }
    }

    // Screenshots Timeline (strictly omitted when length === 0)
    const screenshotsHtml =
      screenshots.length > 0
        ? `
          <div class="overview-section">
            <div class="overview-section-head">
              <span class="overview-section-title">Capturas</span>
              <span class="overview-section-meta">${screenshots.length}</span>
            </div>
            <div class="screenshots-grid" data-screenshots-grid="true">
              ${buildScreenshotsGridHtml(swarm)}
            </div>
          </div>
        `
        : ''

    dom.overviewView.innerHTML = `${historyBannerHtml}${goalHtml}${bodySectionsHtml}${screenshotsHtml}`

    if (screenshots.length > 0) {
      ensureScreenshotsLoaded(swarm)
    }
  }

  function buildScreenshotMediaHtml(
    swarmId: string,
    item: { seq: number; path: string; caption: string }
  ): string {
    const entry = state.screenshots.get(screenshotKey(swarmId, item.path))
    if (!entry || entry.loading) {
      return '<div class="skeleton-block" style="width:100%;height:100%;border-radius:0;"></div>'
    }
    if (entry.dataUrl && isSafeImageDataUrl(entry.dataUrl)) {
      return `<img class="screenshot-thumb" src="${escapeHtml(entry.dataUrl)}" alt="${escapeHtml(item.caption || `Captura #${item.seq}`)}" />`
    }
    return `
      <div class="screenshot-placeholder">
        <span>${escapeHtml(entry.error || 'Prévia indisponível')}</span>
        <span class="tok-seq" data-retry-screenshot="${escapeHtml(item.path)}">Tentar novamente</span>
      </div>
    `
  }

  function buildScreenshotsGridHtml(swarm: SwarmDetail): string {
    return (swarm.screenshots ?? [])
      .map((item, idx) => {
        const rel = item.time ? formatRelativeTime(item.time) : ''
        return `
          <div class="screenshot-tile">
            <button type="button" class="screenshot-thumb-btn" data-open-screenshot="${idx}" title="Inspecionar captura #${item.seq}">
              ${buildScreenshotMediaHtml(swarm.swarmId, item)}
            </button>
            <div class="screenshot-meta">
              <button type="button" class="tok-seq" data-seq="${item.seq}">#${item.seq}</button>
              <span class="screenshot-agent">${escapeHtml(item.agent)}</span>
              ${rel ? `<span style="margin-left:auto;">${escapeHtml(rel)}</span>` : ''}
            </div>
            ${item.caption ? `<div class="screenshot-caption" title="${escapeHtml(item.caption)}">${escapeHtml(item.caption)}</div>` : ''}
          </div>
        `
      })
      .join('')
  }

  function updateScreenshotsInPlace(targetPath?: string): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm || state.activeTab !== 'overview' || state.overviewViewMode !== 'flow') return
    const grid = dom.overviewView.querySelector('[data-screenshots-grid]')
    if (!(grid instanceof HTMLElement)) return
    if (targetPath) {
      const shots = swarm.screenshots ?? []
      let updated = false
      for (let i = 0; i < shots.length; i += 1) {
        if (shots[i].path !== targetPath) continue
        const btn = grid.querySelector(`[data-open-screenshot="${i}"]`)
        if (btn instanceof HTMLElement) {
          btn.innerHTML = buildScreenshotMediaHtml(swarm.swarmId, shots[i])
          updated = true
        }
      }
      if (updated) return
    }
    grid.innerHTML = buildScreenshotsGridHtml(swarm)
  }

  function renderLightbox(): void {
    const lb = state.lightboxScreenshot
    if (!lb) {
      dom.lightbox.classList.add('is-hidden')
      dom.lightbox.innerHTML = ''
      return
    }
    const entry = state.screenshots.get(screenshotKey(lb.swarmId, lb.item.path))
    let bodyHtml = ''
    if (!entry || entry.loading) {
      bodyHtml = '<div class="skeleton-block" style="width:260px;height:180px;"></div>'
    } else if (entry.dataUrl && isSafeImageDataUrl(entry.dataUrl)) {
      bodyHtml = `<img class="lightbox-img" src="${escapeHtml(entry.dataUrl)}" alt="${escapeHtml(lb.item.caption || `Captura #${lb.item.seq}`)}" />`
    } else {
      bodyHtml = `
        <div class="screenshot-placeholder">
          <span>${escapeHtml(entry.error || 'Não foi possível carregar a captura')}</span>
          <button type="button" class="mini-btn" data-retry-screenshot="${escapeHtml(lb.item.path)}">Tentar novamente</button>
        </div>
      `
    }
    const rel = lb.item.time ? formatRelativeTime(lb.item.time) : ''
    dom.lightbox.innerHTML = `
      <div class="lightbox-dialog">
        <div class="lightbox-head">
          <span>
            <button type="button" class="tok-seq" data-seq="${lb.item.seq}">#${lb.item.seq}</button>
            ${escapeHtml(lb.item.agent)}${rel ? ` · ${escapeHtml(rel)}` : ''}
          </span>
          <button type="button" class="icon-ghost-btn" data-close-lightbox="true" aria-label="Fechar">×</button>
        </div>
        <div class="lightbox-body">${bodyHtml}</div>
        ${lb.item.caption ? `<div class="lightbox-caption">${escapeHtml(lb.item.caption)}</div>` : ''}
      </div>
    `
    dom.lightbox.classList.remove('is-hidden')
  }

  function renderDiagramModal(): void {
    if (!state.diagramModalOpen) {
      state.lastDiagramModalSignature = ''
      dom.diagramModal.classList.add('is-hidden')
      dom.diagramModal.innerHTML = ''
      return
    }

    const snap = state.snapshot
    const swarm = snap?.activeSwarm ?? null
    let modalSig = ''
    let modalTitle = 'Diagrama panorâmico'
    let svgHtml = ''
    let pillsHtml = ''
    let legendHtml = ''

    if (!swarm) {
      const wsName = snap?.workspace.displayName ?? ''
      const solo = snap?.soloActivity ?? null
      modalSig = [
        'solo',
        wsName,
        solo
          ? `${solo.conversationId}:${solo.isWorking ? 1 : 0}:${solo.model}:${solo.activeSkills.join(',')}:${solo.currentActivity ?? ''}`
          : 'no-solo'
      ].join('|')
      if (modalSig === state.lastDiagramModalSignature) return
      modalTitle = solo?.isWorking ? 'Solo · Trabalhando agora' : 'Solo · Chat direto'
      svgHtml = renderSoloDiagramSvg({
        workspaceName: wsName,
        idPrefix: 'modal-solo',
        soloActivity: solo
      })
      legendHtml =
        '<div class="flow-legend-bar"><span>Sem delegação nem enxame — apenas você e o agente principal.</span></div>'
    } else if (isParallelRun(swarm)) {
      modalSig = [
        'par',
        swarm.swarmId,
        swarm.isActive ? '1' : '0',
        swarm.orchestratorState ?? '',
        state.overviewShowWaveDone ? '1' : '0',
        swarm.plan?.tasks ? JSON.stringify(swarm.plan.tasks) : '',
        swarm.members
          .map(
            (m) =>
              `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.taskBrief ?? ''}:${m.inCurrentTurn === false ? 0 : 1}:${m.updatedAtMs ?? 0}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
          )
          .join(';')
      ].join('|')
      if (modalSig === state.lastDiagramModalSignature) return
      modalTitle = 'Parallel · Fan-out panorâmico'
      const res = renderParallelDiagramSvg(swarm.members, swarm.plan, {
        isLive: swarm.isActive,
        idPrefix: 'modal-par',
        maxCards: 12,
        showCompletedInWave: state.overviewShowWaveDone,
        orchestratorState: swarm.orchestratorState
      })
      svgHtml = res.svgHtml
      pillsHtml = buildParallelWavePillsHtml(
        swarm.isActive,
        res.doneInWaveCount,
        res.olderHistoryCount
      )
      legendHtml = res.legendHtml
    } else {
      const coordinator =
        swarm.members.find((m) => isOrchestratorOrCoordinator(m) && m.memberOrigin !== 'parallel') ??
        swarm.members.find((m) => isOrchestratorOrCoordinator(m)) ??
        null
      const allWorkers = swarm.members.filter((m) => m !== coordinator)
      const parallelSubagents = allWorkers.filter((m) => m.memberOrigin === 'parallel')
      const swarmWorkers = allWorkers.filter((m) => m.memberOrigin !== 'parallel')
      const isHybrid = parallelSubagents.length > 0
      const activeLayer = resolveOverviewActiveLayer(
        isHybrid,
        swarmWorkers,
        parallelSubagents,
        swarm.isActive
      )

      if (isHybrid && activeLayer === 'parallel') {
        const parallelLayerMembers = [...(coordinator ? [coordinator] : []), ...parallelSubagents]
        modalSig = [
          'hyb-par',
          swarm.swarmId,
          swarm.isActive ? '1' : '0',
          swarm.orchestratorState ?? '',
          state.overviewShowWaveDone ? '1' : '0',
          swarm.plan?.tasks ? JSON.stringify(swarm.plan.tasks) : '',
          parallelLayerMembers
            .map(
              (m) =>
                `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.taskBrief ?? ''}:${m.inCurrentTurn === false ? 0 : 1}:${m.updatedAtMs ?? 0}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
            )
            .join(';')
        ].join('|')
        if (modalSig === state.lastDiagramModalSignature) return
        modalTitle = 'Parallel · Fan-out panorâmico'
        const res = renderParallelDiagramSvg(parallelLayerMembers, swarm.plan, {
          isLive: swarm.isActive,
          idPrefix: 'modal-par',
          maxCards: 12,
          showCompletedInWave: state.overviewShowWaveDone,
          orchestratorState: swarm.orchestratorState
        })
        svgHtml = res.svgHtml
        pillsHtml = buildParallelWavePillsHtml(
          swarm.isActive,
          res.doneInWaveCount,
          res.olderHistoryCount
        )
        legendHtml = res.legendHtml
      } else {
        const sortedMsgs = [...swarm.messages].sort((a, b) => a.seq - b.seq)
        const lastMsg = sortedMsgs[sortedMsgs.length - 1]
        modalSig = [
          'swm',
          swarm.swarmId,
          swarm.isActive ? '1' : '0',
          state.overviewShowRetiredSwarm ? '1' : '0',
          String(swarm.totalMessageCount),
          lastMsg ? `${lastMsg.seq}:${lastMsg.agent}:${lastMsg.mentions.join(',')}:${lastMsg.text.length}` : '',
          swarm.plan?.tasks ? JSON.stringify(swarm.plan.tasks) : '',
          swarm.members
            .map(
              (m) =>
                `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.memberOrigin ?? ''}:${m.model}:${m.taskBrief ?? ''}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
            )
            .join(';')
        ].join('|')
        if (modalSig === state.lastDiagramModalSignature) return
        modalTitle = 'Swarm · Ciclo colaborativo panorâmico'
        const res = renderSwarmCycleDiagramSvg(swarm.members, sortedMsgs, swarm.plan, {
          isLive: swarm.isActive,
          idPrefix: 'modal-swm',
          maxWorkers: 6,
          totalMessageCount: swarm.totalMessageCount,
          showRetired: state.overviewShowRetiredSwarm
        })
        svgHtml = res.svgHtml
        pillsHtml = buildSwarmRetiredPillHtml(
          swarm.isActive,
          res.activeWorkerCount,
          res.retiredWorkerCount
        )
        legendHtml = res.legendHtml
      }
    }

    const prevScrollEl = dom.diagramModal.querySelector<HTMLElement>('.diagram-modal-scroll')
    const savedScrollLeft = prevScrollEl?.scrollLeft ?? 0
    const savedScrollTop = prevScrollEl?.scrollTop ?? 0
    const activeEl = document.activeElement
    let focusRestoreKind: 'close' | 'member' | 'seq' | null = null
    let focusRestoreValue = ''
    if (activeEl instanceof Element && dom.diagramModal.contains(activeEl)) {
      if (activeEl.hasAttribute('data-close-diagram-modal')) {
        focusRestoreKind = 'close'
      } else if (activeEl.hasAttribute('data-jump-member')) {
        focusRestoreKind = 'member'
        focusRestoreValue = activeEl.getAttribute('data-jump-member') || ''
      } else if (activeEl.hasAttribute('data-jump-seq')) {
        focusRestoreKind = 'seq'
        focusRestoreValue = activeEl.getAttribute('data-jump-seq') || ''
      }
    }

    state.lastDiagramModalSignature = modalSig
    dom.diagramModal.innerHTML = `
      <div class="diagram-modal-dialog" tabindex="-1">
        <div class="lightbox-head">
          <strong>${escapeHtml(modalTitle)}</strong>
          <button type="button" class="icon-ghost-btn" data-close-diagram-modal="true" aria-label="Fechar diagrama">×</button>
        </div>
        <div class="diagram-modal-scroll">
          <div class="diagram-modal-canvas">${svgHtml}</div>
        </div>
        ${pillsHtml}
        ${legendHtml}
      </div>
    `
    dom.diagramModal.classList.remove('is-hidden')

    const nextScrollEl = dom.diagramModal.querySelector<HTMLElement>('.diagram-modal-scroll')
    if (nextScrollEl) {
      nextScrollEl.scrollLeft = savedScrollLeft
      nextScrollEl.scrollTop = savedScrollTop
    }

    if (focusRestoreKind === 'close') {
      dom.diagramModal.querySelector<HTMLElement>('[data-close-diagram-modal]')?.focus()
    } else if (focusRestoreKind === 'member' && focusRestoreValue) {
      const match = Array.from(dom.diagramModal.querySelectorAll<Element>('[data-jump-member]')).find(
        (el) => el.getAttribute('data-jump-member') === focusRestoreValue
      )
      if (match instanceof HTMLElement || match instanceof SVGElement) {
        ;(match as HTMLElement).focus?.()
      }
    } else if (focusRestoreKind === 'seq' && focusRestoreValue) {
      const match = Array.from(dom.diagramModal.querySelectorAll<Element>('[data-jump-seq]')).find(
        (el) => el.getAttribute('data-jump-seq') === focusRestoreValue
      )
      if (match instanceof HTMLElement || match instanceof SVGElement) {
        ;(match as HTMLElement).focus?.()
      }
    }
  }

  // ---- Board Tab (faithful to Print #2) ----

  function renderBoardFilterControls(): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return

    if (
      dom.boardSearchInput.value !== state.searchQuery &&
      document.activeElement !== dom.boardSearchInput
    ) {
      dom.boardSearchInput.value = state.searchQuery
    }

    const hasActiveFilter = state.filterAgent !== 'all' || state.filterKind !== 'all'
    dom.boardFilterBtn.classList.toggle('has-active', hasActiveFilter)
    dom.boardFilterBtn.setAttribute('aria-expanded', state.boardFilterDrawerOpen ? 'true' : 'false')
    dom.boardActivePills.classList.toggle('is-hidden', !hasActiveFilter)
    dom.boardFilterDrawer.classList.toggle('is-hidden', !state.boardFilterDrawerOpen)

    const agents: string[] = ['all']
    const seen = new Set<string>(['all'])
    for (const m of swarm.members) {
      if (!seen.has(m.name)) {
        seen.add(m.name)
        agents.push(m.name)
      }
    }
    for (const msg of swarm.messages) {
      if (msg.agent && !seen.has(msg.agent)) {
        seen.add(msg.agent)
        agents.push(msg.agent)
      }
    }
    if (state.filterAgent !== 'all' && !seen.has(state.filterAgent)) {
      state.filterAgent = 'all'
    }

    const sig = [
      state.filterAgent,
      state.filterKind,
      state.boardFilterDrawerOpen ? '1' : '0',
      state.autoScroll ? '1' : '0',
      state.copiedFeedback ? '1' : '0',
      agents.join(',')
    ].join('|')

    if (sig === state.lastBoardFiltersSignature) return
    state.lastBoardFiltersSignature = sig

    // Removable active filter pills
    const pills: string[] = []
    if (state.filterAgent !== 'all') {
      pills.push(
        `<button type="button" class="removable-pill" data-clear-agent="true">Agente: @${escapeHtml(state.filterAgent)} ×</button>`
      )
    }
    if (state.filterKind !== 'all') {
      pills.push(
        `<button type="button" class="removable-pill" data-clear-kind="true">Tipo: ${escapeHtml(formatBoardKindLabel(state.filterKind))} ×</button>`
      )
    }
    dom.boardActivePills.innerHTML = pills.join('')

    if (!state.boardFilterDrawerOpen) return

    const agentChips = agents
      .map((a) => {
        const active = state.filterAgent === a
        const label = a === 'all' ? 'Todos' : `@${a}`
        return `<button type="button" class="filter-chip ${active ? 'is-active' : ''}" data-agent-filter="${escapeHtml(a)}">${escapeHtml(label)}</button>`
      })
      .join('')

    const kindChips = BOARD_KIND_OPTIONS.map((k) => {
      const active = state.filterKind === k
      const label = formatBoardKindLabel(k)
      return `<button type="button" class="filter-chip ${active ? 'is-active' : ''}" data-kind-filter="${k}">${escapeHtml(label)}</button>`
    }).join('')

    dom.boardFilterDrawer.innerHTML = `
      <div class="filter-chips-row">${agentChips}</div>
      <div class="filter-chips-row">${kindChips}</div>
      <div class="filter-drawer-actions">
        <button type="button" class="mini-btn" data-action="toggle-autoscroll" aria-pressed="${state.autoScroll ? 'true' : 'false'}">Auto-rolagem</button>
        <button type="button" class="mini-btn" data-action="copy-board">${SVG_COPY}<span>${state.copiedFeedback ? 'Copiado' : 'Copiar'}</span></button>
      </div>
    `
  }

  function renderBoardMessages(allowAutoScroll: boolean): boolean {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.boardList.innerHTML = ''
      state.lastBoardListSignature = ''
      return false
    }

    const filtered = filterBoardMessages(swarm.messages, {
      agent: state.filterAgent,
      kind: state.filterKind,
      query: state.searchQuery
    })

    const prevTailSeq = state.lastRenderedBoardTailSeq
    const tailSeq = swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1].seq : 0
    const newVisibleCount =
      prevTailSeq > 0 ? filtered.filter((m) => m.seq > prevTailSeq).length : 0
    const hasNewMessages = tailSeq > prevTailSeq
    state.lastRenderedBoardTailSeq = tailSeq

    const memberMap = new Map<string, SwarmMember>()
    for (const m of swarm.members) {
      memberMap.set(m.name.toLowerCase(), m)
    }

    const expandedVisible = filtered
      .filter((m) => state.expandedMsgSeqs.has(m.seq))
      .map((m) => m.seq)
      .join(',')

    const sig = [
      swarm.swarmId,
      swarm.messagesTruncated ? '1' : '0',
      swarm.totalMessageCount,
      state.filterAgent,
      state.filterKind,
      state.searchQuery,
      expandedVisible,
      swarm.members.map((m) => `${m.name}:${isMemberDone(m) ? 1 : 0}`).join(','),
      filtered
        .map((m) => `${m.seq}:${m.agent}:${m.kind}:${m.mentions.join(',')}:${m.time}:${m.text}`)
        .join('\u001e')
    ].join('\u001f')

    if (sig !== state.lastBoardListSignature) {
      state.lastBoardListSignature = sig
      const truncatedNotice = swarm.messagesTruncated
        ? `<div class="muted-note">Mostrando os últimos ${swarm.messages.length} de ${swarm.totalMessageCount} posts.</div>`
        : ''

      if (filtered.length === 0) {
        const msg =
          swarm.messages.length === 0
            ? 'Nenhuma mensagem no mural ainda.'
            : 'Nenhuma mensagem corresponde ao filtro atual.'
        dom.boardList.innerHTML = `${truncatedNotice}<div class="muted-note">${msg}</div>`
      } else {
        dom.boardList.innerHTML = `${truncatedNotice}${filtered
          .map((msg) => renderBoardMessageRow(msg, memberMap))
          .join('')}`
      }
    }

    if (state.activeTab !== 'board') return false

    if (state.autoScroll && allowAutoScroll && hasNewMessages) {
      scrollBoardToBottom(false)
      return true
    }

    if (newVisibleCount > 0 && !isNearBottom()) {
      state.unseenBoardCount += newVisibleCount
      updateNewMsgsButton()
    } else if (isNearBottom()) {
      state.unseenBoardCount = 0
      updateNewMsgsButton()
    }

    return false
  }

  function renderBoardMessageRow(
    msg: BoardMessage,
    memberMap: ReadonlyMap<string, SwarmMember>
  ): string {
    const member = memberMap.get(msg.agent.toLowerCase())
    const role = member?.role ?? (msg.agent.toLowerCase() === 'coordinator' ? 'coordinator' : 'worker')
    const retired = member ? isMemberDone(member) : false
    const target = firstDirectMention(msg)

    const kindBadge =
      msg.kind === 'stall' || msg.kind === 'escalate' || msg.kind === 'done'
        ? `<span class="kind-tag is-${escapeHtml(msg.kind)}">${escapeHtml(formatBoardKindLabel(msg.kind))}</span>`
        : ''

    const isLong = isLongBoardMessage(msg.text)
    const isExpanded = state.expandedMsgSeqs.has(msg.seq)
    const collapsedCls = isLong && !isExpanded ? 'is-collapsed' : ''
    const expandBtn = isLong
      ? `<button type="button" class="msg-expand-btn" data-toggle-msg-seq="${msg.seq}" aria-expanded="${isExpanded ? 'true' : 'false'}">${isExpanded ? 'Mostrar menos' : 'Mostrar mais'}</button>`
      : ''

    return `
      <article class="board-msg" data-msg-seq="${msg.seq}">
        <div class="board-msg-avatar">
          ${renderBeeAvatarSvg(msg.agent, role, { size: 28, retired })}
        </div>
        <div class="board-msg-content">
          <div class="board-msg-head">
            <span class="board-msg-route">
              <button type="button" class="board-msg-author-btn" data-board-agent="${escapeHtml(msg.agent)}">@${escapeHtml(msg.agent)}</button>
              ${target ? `<span class="board-msg-arrow">→</span><button type="button" class="board-msg-target-btn" data-board-agent="${escapeHtml(target)}">@${escapeHtml(target)}</button>` : ''}
            </span>
            <span class="board-msg-meta">
              ${kindBadge}
              <span title="${escapeHtml(msg.time)}">#${msg.seq} · ${escapeHtml(formatRelativeTime(msg.time))}</span>
            </span>
          </div>
          <div class="msg-body ${collapsedCls}">${renderBoardMarkdownHtml(msg.text)}</div>
          ${expandBtn}
        </div>
      </article>
    `
  }

  // ---- Members Tab (faithful to Print #3) ----

  function renderMembers(): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.membersList.innerHTML = ''
      state.lastMembersListSignature = ''
      return
    }

    if (
      dom.membersSearchInput.value !== state.membersSearchQuery &&
      document.activeElement !== dom.membersSearchInput
    ) {
      dom.membersSearchInput.value = state.membersSearchQuery
    }

    const query = state.membersSearchQuery.trim().toLowerCase()
    const latestByAgent = buildLatestMessageByAgent(swarm.messages)

    const matchesQuery = (m: SwarmMember): boolean => {
      if (!query) return true
      const modelLabel = formatModelLabel(m.model).toLowerCase()
      const task = (swarm.plan?.tasks[m.name] ?? '').toLowerCase()
      const brief = (m.taskBrief ?? '').toLowerCase()
      const skillsText = (m.activeSkills ?? []).join(' ').toLowerCase()
      const activityText = (m.currentActivity ?? '').toLowerCase()
      return (
        m.name.toLowerCase().includes(query) ||
        m.role.toLowerCase().includes(query) ||
        m.model.toLowerCase().includes(query) ||
        modelLabel.includes(query) ||
        task.includes(query) ||
        brief.includes(query) ||
        skillsText.includes(query) ||
        activityText.includes(query)
      )
    }

    const filtered = swarm.members.filter(matchesQuery)
    const coordinator = filtered.find((m) => isOrchestratorOrCoordinator(m)) ?? null
    const workers = filtered.filter((m) => m !== coordinator)

    const activeWorkers = workers
      .filter((w) => isMemberWorking(w))
      .sort((a, b) => a.name.localeCompare(b.name))
    const standingByWorkers = workers
      .filter((w) => !isMemberWorking(w) && !isMemberDone(w))
      .sort((a, b) => a.name.localeCompare(b.name))
    const retiredWorkers = workers
      .filter((w) => isMemberDone(w))
      .sort((a, b) => a.name.localeCompare(b.name))

    const expandedEntry = state.expandedMember
      ? state.transcripts.get(transcriptKey(swarm.swarmId, state.expandedMember))
      : undefined
    const expandedSteps = expandedEntry?.data?.steps ?? []
    const lastStep = expandedSteps.length > 0 ? expandedSteps[expandedSteps.length - 1] : null

    const sig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      query,
      state.retiredCollapsed ? '1' : '0',
      state.expandedMember ?? '',
      state.showTranscriptThinking ? '1' : '0',
      state.transcriptExpanded ? '1' : '0',
      state.transcriptCopiedFeedback ? '1' : '0',
      swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1].seq : 0,
      expandedEntry
        ? `${expandedEntry.loading ? 1 : 0}:${expandedEntry.error ?? ''}:${expandedSteps.length}:${lastStep?.stepIndex ?? 0}:${lastStep?.summary.length ?? 0}`
        : 'none',
      filtered
        .map(
          (m) =>
            `${m.name}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.lastReadSeq}:${m.taskBrief ?? ''}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
        )
        .join(';')
    ].join('|')

    if (sig === state.lastMembersListSignature) return
    state.lastMembersListSignature = sig

    const prevScroll = dom.main.scrollTop
    const savedTranscriptScrolls = new Map<string, number>()
    dom.membersList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        savedTranscriptScrolls.set(el.dataset.transcriptScroll, el.scrollTop)
      }
    })

    if (swarm.members.length === 0) {
      dom.membersList.innerHTML = '<div class="muted-note">Nenhum agente registrado nesta execução.</div>'
      return
    }

    if (filtered.length === 0) {
      dom.membersList.innerHTML = '<div class="muted-note">Nenhum agente corresponde à busca.</div>'
      return
    }

    const sections: string[] = []

    if (coordinator) {
      sections.push(renderMemberRow(swarm, coordinator, latestByAgent, 'coordinator'))
    }

    if (activeWorkers.length > 0) {
      sections.push(`
        <div class="members-group">
          <div class="section-label"><span>Ativos ${activeWorkers.length}</span></div>
          ${activeWorkers.map((m) => renderMemberRow(swarm, m, latestByAgent, 'active')).join('')}
        </div>
      `)
    }

    if (standingByWorkers.length > 0) {
      sections.push(`
        <div class="members-group">
          <div class="section-label"><span>Aguardando ${standingByWorkers.length}</span></div>
          ${standingByWorkers.map((m) => renderMemberRow(swarm, m, latestByAgent, 'standing')).join('')}
        </div>
      `)
    }

    if (retiredWorkers.length > 0) {
      const showRetiredList = !state.retiredCollapsed || Boolean(query)
      sections.push(`
        <div class="members-group">
          <button type="button" class="members-group-toggle" data-toggle-retired="true" aria-expanded="${showRetiredList ? 'true' : 'false'}">
            <span>Encerrados ${retiredWorkers.length}</span>
            <span>${showRetiredList ? '▾' : '▸'}</span>
          </button>
          ${showRetiredList ? retiredWorkers.map((m) => renderMemberRow(swarm, m, latestByAgent, 'retired')).join('') : ''}
        </div>
      `)
    }

    dom.membersList.innerHTML = sections.join('')

    dom.membersList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        const saved = savedTranscriptScrolls.get(el.dataset.transcriptScroll)
        if (typeof saved === 'number') el.scrollTop = saved
      }
    })
    dom.main.scrollTop = prevScroll
  }

  function renderMemberRow(
    swarm: SwarmDetail,
    member: SwarmMember,
    latestByAgent: ReadonlyMap<string, BoardMessage>,
    bucket: 'coordinator' | 'active' | 'standing' | 'retired'
  ): string {
    const isParallel = isParallelRun(swarm)
    const isExpanded = state.expandedMember === member.name
    const isRetired = bucket === 'retired'
    const isWorking = bucket === 'active'
    const isWaiting = bucket === 'standing'
    const modelLabel = formatModelLabel(member.model)
    const lastMsg = latestByAgent.get(member.name.toLowerCase())
    const seqPart = isParallel
      ? ''
      : lastMsg
        ? `#${lastMsg.seq}`
        : member.lastReadSeq > 0
          ? `#${member.lastReadSeq}`
          : ''
    const rightMeta = [modelLabel, seqPart].filter(Boolean).join(' · ')

    const subLabel =
      bucket === 'coordinator'
        ? isParallel
          ? 'Orquestrador'
          : 'Coordenador'
        : bucket === 'active'
          ? 'Em andamento'
          : bucket === 'standing'
            ? 'Aguardando'
            : 'Encerrado'

    const subRoleCls = isWorking ? 'is-working' : isWaiting ? 'is-waiting' : ''
    const snippet =
      resolveMemberBrief(swarm, member, latestByAgent, 140) ||
      (bucket === 'coordinator' ? swarm.plan?.goalLine ?? '' : '')
    const showLiveMeta = !isRetired && (isWorking || isWaiting || (bucket === 'coordinator' && swarm.isActive))
    const skillsHtml = showLiveMeta ? renderMemberSkillsHtml(member.activeSkills, 3) : ''
    const activityHtml = showLiveMeta ? renderMemberActivityHtml(member.currentActivity, 72) : ''

    const drawerHtml = isExpanded ? renderTranscriptDrawer(swarm.swarmId, member.name, isParallel) : ''
    const beeRole = bucket === 'coordinator' ? 'coordinator' : member.role

    return `
      <div class="member-item" data-member-card="${escapeHtml(member.name)}">
        <button type="button" class="member-row-btn" data-toggle-member="${escapeHtml(member.name)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
          <div class="member-avatar-col">
            ${renderBeeAvatarSvg(member.name, beeRole, {
              size: bucket === 'coordinator' ? 32 : 28,
              retired: isRetired,
              activeDot: isWorking
            })}
          </div>
          <div class="member-info-col">
            <div class="member-top-line">
              <span class="member-name-wrap">
                <span class="member-handle">@${escapeHtml(member.name)}</span>
                ${subLabel ? `<span class="member-subrole ${subRoleCls}">${escapeHtml(subLabel)}</span>` : ''}
              </span>
              ${rightMeta ? `<span class="member-right-meta">${escapeHtml(rightMeta)}</span>` : ''}
            </div>
            ${snippet ? `<div class="member-snippet">${escapeHtml(snippet)}</div>` : ''}
            ${activityHtml}
            ${skillsHtml}
          </div>
        </button>
        ${drawerHtml}
      </div>
    `
  }

  function renderTranscriptDrawer(swarmId: string, memberName: string, isParallel = false): string {
    const entry = state.transcripts.get(transcriptKey(swarmId, memberName))
    const escName = escapeHtml(memberName)
    const hasSteps = Boolean(entry?.data && entry.data.steps.length > 0)

    let bodyHtml = ''
    if (!entry || entry.loading) {
      bodyHtml = `
        <div class="skeleton-stack">
          <div class="skeleton-block" style="height: 32px;"></div>
          <div class="skeleton-block" style="height: 32px;"></div>
        </div>
      `
    } else if (entry.error && !hasSteps) {
      bodyHtml = `
        <div class="banner is-error">
          <div class="banner-text">${escapeHtml(entry.error)}</div>
          <button type="button" class="mini-btn" data-refresh-transcript="${escName}">Tentar novamente</button>
        </div>
      `
    } else if (!hasSteps || !entry.data) {
      bodyHtml = '<div class="muted-note">Nenhum passo registrado na transcrição ainda.</div>'
    } else {
      bodyHtml = `
        ${entry.data.truncatedFromTail ? '<div class="muted-note">Mostrando os passos mais recentes.</div>' : ''}
        <div class="transcript-steps ${state.transcriptExpanded ? 'is-expanded' : ''}" data-transcript-scroll="${escName}">
          ${entry.data.steps.map((s) => renderTranscriptStep(s)).join('')}
        </div>
      `
    }

    const boardJumpBtn = isParallel
      ? ''
      : `<button type="button" class="mini-btn" data-member-board="${escName}" title="Filtrar mural por @${escName}">Mural</button>`

    return `
      <div class="transcript-drawer">
        <div class="transcript-head">
          <span class="transcript-title">Transcrição ao vivo</span>
          <div class="transcript-actions">
            ${boardJumpBtn}
            <button type="button" class="mini-btn" data-action="toggle-thinking" aria-pressed="${state.showTranscriptThinking ? 'true' : 'false'}">Raciocínio</button>
            <button type="button" class="mini-btn" data-action="toggle-transcript-height" aria-pressed="${state.transcriptExpanded ? 'true' : 'false'}">${state.transcriptExpanded ? 'Compactar' : 'Expandir'}</button>
            ${hasSteps ? `<button type="button" class="mini-btn" data-copy-transcript="${escName}">${SVG_COPY}<span>${state.transcriptCopiedFeedback ? 'Copiado' : 'Copiar'}</span></button>` : ''}
            <button type="button" class="icon-ghost-btn" data-refresh-transcript="${escName}" title="Atualizar transcrição" aria-label="Atualizar transcrição">${SVG_REFRESH}</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `
  }

  function renderTranscriptStep(step: TranscriptStep): string {
    const tokens = formatTokenCount(step.inputTokens, step.outputTokens)
    const model = step.model ? formatModelLabel(step.model) : ''
    const rel = step.createdAt ? formatRelativeTime(step.createdAt) : ''
    return `
      <div class="step-item">
        <div class="step-meta">
          <span>#${step.stepIndex}</span>
          <span>${escapeHtml(step.type || step.source || 'step')}</span>
          ${step.status ? `<span>· ${escapeHtml(step.status)}</span>` : ''}
          ${model ? `<span>· ${escapeHtml(model)}</span>` : ''}
          ${tokens ? `<span>· ${escapeHtml(tokens)}</span>` : ''}
          ${rel ? `<span style="margin-left:auto;">${escapeHtml(rel)}</span>` : ''}
        </div>
        ${step.summary ? `<div class="step-summary">${escapeHtml(step.summary)}</div>` : ''}
        ${state.showTranscriptThinking && step.thinkingPreview ? `<div class="step-thinking">${escapeHtml(step.thinkingPreview)}</div>` : ''}
      </div>
    `
  }

  // ---- Colmeia View (Swarm only, inside Agora: Replay + [Colmeia | Menções]) ----

  function renderGraph(swarm: SwarmDetail): void {
    if (isParallelRun(swarm)) {
      stopReplay(false)
      return
    }
    stopRoomLoop()

    dom.graphControls.classList.remove('is-hidden')
    dom.graphSvgHost.classList.remove('is-fanout')

    const { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, cutoffSeq, currentMsg, lastSeq } =
      resolveReplayState(swarm)

    // Replay controls
    dom.graphReplayStartBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.graphReplayPrevBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.graphReplayPlayBtn.disabled = !hasReplay
    dom.graphReplayPlayBtn.textContent = state.replayPlaying ? '⏸' : '▶'
    dom.graphReplayNextBtn.disabled = !hasReplay || isPinnedLive || effectiveIdx >= sortedMsgs.length - 1
    dom.graphReplaySlider.disabled = !hasReplay
    dom.graphReplaySlider.min = '0'
    dom.graphReplaySlider.max = String(Math.max(0, sortedMsgs.length - 1))
    if (document.activeElement !== dom.graphReplaySlider || state.replayPlaying || isPinnedLive) {
      dom.graphReplaySlider.value = String(effectiveIdx)
    }
    dom.graphReplayLiveBtn.setAttribute('aria-pressed', isPinnedLive ? 'true' : 'false')
    dom.graphSpeedSelect.value = String(state.replaySpeed)

    const totalPosts = sortedMsgs.length
    dom.graphPostsLabel.textContent =
      !isPinnedLive && currentMsg && lastSeq !== null
        ? `#${currentMsg.seq} / #${lastSeq} · ${totalPosts} posts`
        : `${totalPosts} ${totalPosts === 1 ? 'post' : 'posts'}`

    // Segmented mode toggle (Swarm: Colmeia | Menções)
    dom.graphModeHiveBtn.classList.toggle('is-active', state.graphMode === 'hive')
    dom.graphModeMentionsBtn.classList.toggle('is-active', state.graphMode === 'mentions')

    // Step caption (when replaying)
    if (!isPinnedLive && currentMsg) {
      const preview = summarizeBubbleText(currentMsg.text, 76)
      dom.graphCaption.textContent = `#${currentMsg.seq} @${currentMsg.agent}: ${preview}`
      dom.graphCaption.dataset.seq = String(currentMsg.seq)
      dom.graphCaption.classList.remove('is-hidden')
    } else {
      dom.graphCaption.classList.add('is-hidden')
      delete dom.graphCaption.dataset.seq
    }

    const svgSig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      state.graphMode,
      cutoffSeq ?? 'live',
      swarm.totalMessageCount,
      lastSeq ?? 0,
      swarm.plan?.goalTitle ?? '',
      swarm.plan?.tasks ? Object.keys(swarm.plan.tasks).sort().join(',') : '',
      swarm.members
        .map((m) => `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.memberOrigin ?? ''}`)
        .join(','),
      (swarm.plan?.threads ?? []).map((t) => `${t.id}:${t.title}:${t.tasks.join(',')}`).join(';')
    ].join('|')

    if (svgSig === state.lastGraphSvgSignature) return
    state.lastGraphSvgSignature = svgSig

    if (state.graphMode === 'hive') {
      const hive = buildHiveLayout(swarm.plan, swarm.members, sortedMsgs, cutoffSeq, {
        excludeParallelSubagents: true
      })
      dom.graphSvgHost.innerHTML = buildHiveSvgMarkup(hive, false, 'graph')
    } else {
      const graph = buildHandoffGraph(swarm.members, sortedMsgs, cutoffSeq)
      dom.graphSvgHost.innerHTML = buildMentionsSvgMarkup(graph)
    }
  }

  // ---- Sala View (2D Studio with Replay inside Agora for Swarm & Parallel) ----

  function renderRoom(swarm: SwarmDetail): void {
    const isParallel = isParallelRun(swarm)
    const { events, hasSteps, hasReplay, isPinnedLive, effectiveIdx, currentEvent, lastSeq } =
      resolveRoomReplayState(swarm)

    dom.roomReplayStartBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.roomReplayPrevBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.roomReplayPlayBtn.disabled = !hasSteps
    dom.roomReplayPlayBtn.textContent = state.roomReplayPlaying ? '⏸' : '▶'
    dom.roomReplayNextBtn.disabled = !hasReplay || isPinnedLive || effectiveIdx >= events.length - 1
    dom.roomReplaySlider.disabled = !hasReplay
    dom.roomReplaySlider.min = '0'
    dom.roomReplaySlider.max = String(Math.max(0, events.length - 1))
    if (document.activeElement !== dom.roomReplaySlider || state.roomReplayPlaying || isPinnedLive) {
      dom.roomReplaySlider.value = String(effectiveIdx)
    }
    dom.roomSpeedSelect.disabled = !hasReplay
    dom.roomSpeedSelect.value = String(state.roomReplaySpeed)
    dom.roomReplayLiveBtn.setAttribute('aria-pressed', isPinnedLive ? 'true' : 'false')

    dom.roomModeSubtitle.textContent = isParallel
      ? 'Estúdio paralelo · Orquestrador envia tarefas e coleta entregas (agentes isolados)'
      : 'Sala colaborativa · agentes circulam entre as mesas para debater (@menções)'

    if (!hasSteps) {
      dom.roomStepLabel.textContent = isParallel ? '0 passos' : '0 posts'
    } else if (!isPinnedLive && currentEvent && lastSeq !== null) {
      dom.roomStepLabel.textContent = `#${currentEvent.seq} / #${lastSeq}`
    } else {
      dom.roomStepLabel.textContent = isParallel
        ? `${events.length} ${events.length === 1 ? 'passo' : 'passos'}`
        : `${events.length} ${events.length === 1 ? 'post' : 'posts'}`
    }

    if (!isPinnedLive && currentEvent) {
      const preview = summarizeBubbleText(currentEvent.text, 72)
      const targetMention = currentEvent.mentions[0]
      if (isParallel) {
        const direction =
          currentEvent.kind === 'brief' && targetMention
            ? `@orchestrator → @${targetMention}`
            : `@${currentEvent.agent} → @orchestrator`
        dom.roomCaption.textContent = `#${currentEvent.seq} ${direction}: ${preview}`
        dom.roomCaption.dataset.member =
          currentEvent.kind === 'brief' && targetMention ? targetMention : currentEvent.agent
        dom.roomCaption.title = 'Clique para abrir a transcrição ao vivo do agente'
        delete dom.roomCaption.dataset.seq
      } else {
        dom.roomCaption.textContent = `#${currentEvent.seq} @${currentEvent.agent}: ${preview}`
        dom.roomCaption.dataset.seq = String(currentEvent.seq)
        dom.roomCaption.title = 'Clique para abrir este post no Mural'
        delete dom.roomCaption.dataset.member
      }
      dom.roomCaption.classList.remove('is-hidden')
    } else {
      dom.roomCaption.classList.add('is-hidden')
      delete dom.roomCaption.dataset.seq
      delete dom.roomCaption.dataset.member
    }

    syncRoomWithSwarm(swarm, true)
    kickRoomLoop()
  }

  function buildHiveCellMembersSvg(cell: HiveHexCell): string {
    const count = cell.members.length
    if (count === 0) return ''

    if (cell.isCenter) {
      const coord = cell.members[0]
      return `
        <g class="hive-member-hit" data-graph-member="${escapeHtml(coord.name)}">
          <title>${escapeHtml(coord.name)} (${escapeHtml(cell.label)})</title>
          ${renderBeeSvgGroup(coord.name, 'coordinator', cell.cx, cell.cy - 10, 26, {
            retired: coord.retired,
            activeDot: coord.phase === 'working'
          })}
        </g>
      `
    }

    // Position up to 6 worker bees cleanly in 1 or 2 rows inside the lower half of the hex
    const cols = count <= 3 ? count : 3
    const rows = Math.ceil(count / cols)
    const beeSize = count <= 2 ? 18 : 15
    const gapX = count <= 2 ? 22 : 18
    const gapY = 17
    const baseY = rows === 1 ? cell.cy + 8 : cell.cy + 1

    const items = cell.members
      .map((m, idx) => {
        const r = Math.floor(idx / cols)
        const c = idx % cols
        const itemsInRow = Math.min(cols, count - r * cols)
        const bx = cell.cx + (c - (itemsInRow - 1) / 2) * gapX
        const by = baseY + r * gapY
        const phaseLabel = m.retired
          ? 'encerrado'
          : formatPhaseStatusLabel(m.phase).toLowerCase()
        return `
          <g class="hive-member-hit" data-graph-member="${escapeHtml(m.name)}">
            <title>@${escapeHtml(m.name)} (${escapeHtml(phaseLabel)})</title>
            ${renderBeeSvgGroup(m.name, m.role, bx, by, beeSize, {
              retired: m.retired,
              activeDot: m.phase === 'working'
            })}
          </g>
        `
      })
      .join('')

    const overflowHtml =
      cell.overflowCount > 0
        ? `<text class="hive-overflow-badge" x="${cell.cx.toFixed(1)}" y="${(cell.cy + cell.radius * 0.72).toFixed(1)}">+${cell.overflowCount}</text>`
        : ''

    return `${items}${overflowHtml}`
  }

  function buildHiveSvgMarkup(hive: HiveLayout, isParallel = false, idPrefix = 'graph'): string {
    const allCells = [hive.center, ...hive.ring]
    const cellById = new Map(allCells.map((c) => [c.id, c]))
    const msgMarkerId = `${idPrefix}-hive-arrow-msg`
    const waitMarkerId = `${idPrefix}-hive-arrow-wait`

    const hexesSvg = allCells
      .map((cell) => {
        const pts = getFlatTopHexPoints(cell.cx, cell.cy, cell.radius)
        const polyClasses = ['hive-hex-poly']
        if (cell.isCenter) polyClasses.push('is-center')
        if (cell.isMessageSource || cell.isMessageTarget || (isParallel && !cell.isCenter && cell.status === 'active')) {
          polyClasses.push('is-msg')
        } else if (cell.status === 'done') {
          polyClasses.push('is-done')
        }

        const labelText = truncateText(cell.label, 16)
        const subText = cell.isCenter
          ? `${cell.doneCount} de ${cell.totalCount} concluídas`
          : `${cell.doneCount}/${cell.totalCount}`

        const textMarkup = cell.isCenter
          ? `
            <text class="hive-hex-title" x="${cell.cx.toFixed(1)}" y="${(cell.cy + 14).toFixed(1)}">${escapeHtml(labelText)}</text>
            <text class="hive-hex-sub" x="${cell.cx.toFixed(1)}" y="${(cell.cy + 25).toFixed(1)}">${escapeHtml(subText)}</text>
          `
          : `
            <text class="hive-hex-title" x="${cell.cx.toFixed(1)}" y="${(cell.cy - 22).toFixed(1)}">${escapeHtml(labelText)}</text>
            <text class="hive-hex-sub" x="${cell.cx.toFixed(1)}" y="${(cell.cy - 12).toFixed(1)}">${escapeHtml(subText)}</text>
          `

        return `
          <g>
            <polygon class="${polyClasses.join(' ')}" points="${pts}" />
            ${textMarkup}
            ${buildHiveCellMembersSvg(cell)}
          </g>
        `
      })
      .join('')

    const edgesSvg = hive.edges
      .map((edge) => {
        const from = cellById.get(edge.fromCellId)
        const to = cellById.get(edge.toCellId)
        if (!from || !to) return ''
        const dx = to.cx - from.cx
        const dy = to.cy - from.cy
        const dist = Math.hypot(dx, dy) || 1
        const ux = dx / dist
        const uy = dy / dist
        const inset = hive.hexRadius * 0.78
        const x1 = from.cx + ux * inset
        const y1 = from.cy + uy * inset
        const x2 = to.cx - ux * (inset + 3)
        const y2 = to.cy - uy * (inset + 3)
        const cls =
          edge.kind === 'message'
            ? 'hive-edge-msg'
            : edge.kind === 'working'
              ? 'hive-edge-work'
              : 'hive-edge-wait'
        const marker =
          edge.kind === 'waiting' ? `url(#${waitMarkerId})` : `url(#${msgMarkerId})`
        return `<line class="${cls}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" marker-end="${marker}" />`
      })
      .join('')

    const legendHtml = isParallel
      ? `
        <div class="graph-legend">
          <span class="legend-item"><span class="legend-line is-msg"></span>Em andamento</span>
          <span class="legend-item"><span class="legend-line is-done"></span>Concluídos</span>
        </div>
      `
      : `
        <div class="graph-legend">
          <span class="legend-item"><span class="legend-line is-done"></span>Tarefas concluídas</span>
          <span class="legend-item"><span class="legend-line is-msg"></span>Mensagem enviada</span>
          <span class="legend-item"><span class="legend-line is-wait"></span>Aguardando</span>
        </div>
      `

    return `
      <svg class="hive-svg" viewBox="0 0 ${hive.width} ${hive.height}" role="img" aria-label="${isParallel ? 'Colmeia de agentes paralelos' : 'Visão em colmeia do enxame'}">
        <defs>
          <marker id="${msgMarkerId}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-blue)" />
          </marker>
          <marker id="${waitMarkerId}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-muted)" />
          </marker>
        </defs>
        ${hexesSvg}
        ${edgesSvg}
      </svg>
      ${legendHtml}
    `
  }

  function buildMentionsSvgMarkup(graph: HandoffGraph): string {
    if (graph.nodes.length === 0) {
      return '<div class="muted-note">Nenhum agente para visualizar ainda.</div>'
    }

    const nodeById = new Map(graph.nodes.map((n) => [n.id, n]))
    const edgeKeySet = new Set(graph.edges.map((e) => `${e.from}->${e.to}`))

    const edgesSvg = graph.edges
      .map((edge) => {
        const from = nodeById.get(edge.from)
        const to = nodeById.get(edge.to)
        if (!from || !to) return ''
        const hasReverse = edgeKeySet.has(`${edge.to}->${edge.from}`)
        const geom = computeEdgeGeometry(from, to, hasReverse)
        const filterTarget = to.isCoordinator && !from.isCoordinator ? from.id : to.id
        const marker = edge.isLatest ? 'url(#mentions-arrow-latest)' : 'url(#mentions-arrow)'
        const title = `${edge.from} → ${edge.to} (${edge.count}×, #${edge.lastSeq})`
        const countPill =
          edge.count > 1 || edge.isLatest
            ? `
              <rect class="mentions-count-bg" x="${(geom.labelX - 8).toFixed(1)}" y="${(geom.labelY - 6).toFixed(1)}" width="16" height="12" rx="6" />
              <text class="mentions-count-text" x="${geom.labelX.toFixed(1)}" y="${geom.labelY.toFixed(1)}">${edge.count}</text>
            `
            : ''
        return `
          <g data-graph-edge-agent="${escapeHtml(filterTarget)}" data-graph-edge-seq="${edge.lastSeq}">
            <title>${escapeHtml(title)}</title>
            <path class="mentions-edge-hit" d="${geom.d}" />
            <path class="mentions-edge-line ${edge.isLatest ? 'is-latest' : ''}" d="${geom.d}" marker-end="${marker}" />
            ${countPill}
          </g>
        `
      })
      .join('')

    const nodesSvg = graph.nodes
      .map((node) => {
        const r = node.isCoordinator ? 16 : 13
        const beeSize = node.isCoordinator ? 22 : 18
        const labelY = node.y > graph.height - 26 ? node.y - r - 6 : node.y + r + 11
        const retired = node.phase === 'done'
        return `
          <g class="mentions-node" data-graph-member="${escapeHtml(node.id)}">
            <title>@${escapeHtml(node.label)} (${escapeHtml(formatPhaseStatusLabel(node.phase).toLowerCase())})</title>
            <circle class="mentions-node-ring is-${node.phase}" cx="${node.x}" cy="${node.y}" r="${r}" />
            ${renderBeeSvgGroup(node.label, node.role, node.x, node.y, beeSize, {
              retired,
              activeDot: node.phase === 'working'
            })}
            <text class="mentions-node-label" x="${node.x}" y="${labelY.toFixed(1)}">${escapeHtml(truncateText(node.label, 13))}</text>
          </g>
        `
      })
      .join('')

    return `
      <svg class="mentions-svg" viewBox="0 0 ${graph.width} ${graph.height}" role="img" aria-label="Grafo de menções">
        <defs>
          <marker id="mentions-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5.5" markerHeight="5.5" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-muted)" />
          </marker>
          <marker id="mentions-arrow-latest" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--agy-blue)" />
          </marker>
        </defs>
        ${edgesSvg}
        ${nodesSvg}
      </svg>
    `
  }

  function renderAgoraModeBar(isParallel: boolean): void {
    dom.agoraModeHiveBtn.classList.toggle('is-hidden', isParallel)
    const activeMode: OverviewViewMode =
      isParallel && state.overviewViewMode === 'hive' ? 'flow' : state.overviewViewMode
    const modeButtons: Array<[HTMLButtonElement, OverviewViewMode]> = [
      [dom.agoraModeFlowBtn, 'flow'],
      [dom.agoraModeRoomBtn, 'room'],
      [dom.agoraModeHiveBtn, 'hive']
    ]
    for (const [btn, mode] of modeButtons) {
      const isActive = activeMode === mode
      btn.classList.toggle('is-active', isActive)
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false')
    }
  }

  // ---- Main Render Coordinator ----

  function render(): void {
    const prevScrollTop = dom.main.scrollTop
    const wasNearBottom = isNearBottom()
    if (isParallelRun(state.snapshot?.activeSwarm)) {
      if (state.activeTab === 'board') {
        state.activeTab = 'overview'
      }
      if (state.overviewViewMode === 'hive') {
        stopReplay(false)
        state.overviewViewMode = 'flow'
      }
    }
    const switchedTab = state.lastRenderedTab !== state.activeTab
    const switchedOverviewMode =
      state.activeTab === 'overview' && state.lastRenderedOverviewMode !== state.overviewViewMode

    renderHeader()
    renderBanners()

    const showLoading = state.initialLoading && !state.snapshot
    const showErrorFull = !state.initialLoading && !state.snapshot && state.error !== null
    const showEmpty =
      !showLoading &&
      !showErrorFull &&
      state.snapshot !== null &&
      state.snapshot.activeSwarm === null
    const activeSwarm =
      !showLoading && !showErrorFull ? state.snapshot?.activeSwarm ?? null : null
    const isParallel = isParallelRun(activeSwarm)
    const showAgora = Boolean(activeSwarm && state.activeTab === 'overview')

    dom.loadingView.classList.toggle('is-hidden', !showLoading)
    dom.errorView.classList.toggle('is-hidden', !showErrorFull)
    dom.emptyView.classList.toggle('is-hidden', !showEmpty)
    dom.agoraPanel.classList.toggle('is-hidden', !showAgora)
    dom.overviewView.classList.toggle('is-hidden', !showAgora || state.overviewViewMode !== 'flow')
    dom.graphView.classList.toggle('is-hidden', !showAgora || state.overviewViewMode !== 'hive' || isParallel)
    dom.roomView.classList.toggle('is-hidden', !showAgora || state.overviewViewMode !== 'room')
    dom.boardView.classList.toggle('is-hidden', !activeSwarm || state.activeTab !== 'board')
    dom.membersView.classList.toggle('is-hidden', !activeSwarm || state.activeTab !== 'members')

    if (!showAgora || state.overviewViewMode !== 'hive' || isParallel) {
      stopReplay(false)
    }
    if (!showAgora || state.overviewViewMode !== 'room') {
      stopRoomReplay(false)
      stopRoomLoop()
    }

    if (showErrorFull && state.error) {
      renderErrorState(state.error)
      return
    }

    if (showEmpty && state.snapshot) {
      renderEmpty(state.snapshot)
      if (state.diagramModalOpen) renderDiagramModal()
      return
    }

    if (!activeSwarm) return

    const switchedSwarm = state.lastRenderedSwarmId !== activeSwarm.swarmId
    state.lastRenderedSwarmId = activeSwarm.swarmId
    state.lastRenderedTab = state.activeTab
    state.lastRenderedOverviewMode = state.activeTab === 'overview' ? state.overviewViewMode : null

    let didAutoScroll = false
    if (state.activeTab === 'overview') {
      renderAgoraModeBar(isParallel)
      if (state.overviewViewMode === 'flow') {
        renderOverview(activeSwarm)
      } else if (state.overviewViewMode === 'room') {
        renderRoom(activeSwarm)
      } else if (!isParallel) {
        renderGraph(activeSwarm)
      }
    } else if (state.activeTab === 'board') {
      renderBoardFilterControls()
      didAutoScroll = renderBoardMessages(switchedSwarm || switchedTab || wasNearBottom)
    } else {
      renderMembers()
    }

    if (switchedSwarm || switchedTab || switchedOverviewMode) {
      if (state.activeTab === 'board' && state.autoScroll) {
        scrollBoardToBottom(false)
      } else {
        dom.main.scrollTop = 0
      }
    } else if (!didAutoScroll && dom.main.scrollTop !== prevScrollTop) {
      dom.main.scrollTop = prevScrollTop
    }

    if (state.diagramModalOpen) {
      renderDiagramModal()
    }

    updateNewMsgsButton()
  }

  orca.on('theme', ({ colorScheme }) => {
    applyTheme(colorScheme)
    if (isRoomActiveView()) {
      drawRoomFrame()
    }
  })

  orca.plugin.on('swarm.updated', (snap) => {
    applySnapshot(snap)
  })

  render()
  void requestState()
}

if (typeof document !== 'undefined' && typeof orca !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPanel, { once: true })
  } else {
    initPanel()
  }
}
