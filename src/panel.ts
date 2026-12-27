import type {
  BoardMessage,
  BoardMessageKind,
  MemberTranscriptResponse,
  SwarmDetail,
  SwarmMember,
  SwarmPanelSnapshot,
  SwarmScreenshotRef,
  SwarmSummaryItem,
  TranscriptStep
} from './protocol'
import {
  buildHandoffGraph,
  classifyMemberPhase,
  computePhaseProgress,
  decodeWorkspaceBasename,
  escapeHtml,
  filterBoardMessages,
  filterSwarmHistory,
  formatBoardPlainText,
  formatModelLabel,
  formatRelativeTime,
  formatSourceBadge,
  formatTokenCount,
  formatTranscriptPlainText,
  formatWaitSince,
  isLongBoardMessage,
  isMemberWorking,
  memberSortWeight,
  renderBoardMarkdownHtml,
  safeDecodeUriComponent
} from './panel-format'
import type { HandoffGraph, HandoffGraphNode } from './panel-format'

type PanelTab = 'overview' | 'members' | 'board'
type MemberPhaseFilter = 'all' | 'working' | 'waiting' | 'done'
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
  filterAgent: string
  filterKind: BoardKindFilter
  searchQuery: string
  historySearchQuery: string
  showOtherWorkspacesOverride: boolean
  membersSearchQuery: string
  membersPhaseFilter: MemberPhaseFilter
  autoScroll: boolean
  unseenBoardCount: number
  expandedMember: string | null
  expandedMsgSeqs: Set<number>
  topologyCollapsed: boolean
  replayStepIndex: number | null
  replayPlaying: boolean
  lightboxScreenshot: LightboxScreenshotState | null
  showTranscriptThinking: boolean
  transcriptExpanded: boolean
  copiedFeedback: boolean
  transcriptCopiedFeedback: boolean
  lastWorkspaceKey: string
  lastRenderedSwarmId: string | null
  lastRenderedBoardTailSeq: number
  lastTabCountsSignature: string
  lastBannerSignature: string
  lastEmptySignature: string
  lastOverviewSignature: string
  lastMembersPhasePillsSignature: string
  lastMembersListSignature: string
  lastSelectorSignature: string
  lastChatPillsSignature: string
  lastChipsSignature: string
  lastKindChipsSignature: string
  lastBoardListSignature: string
  transcripts: Map<string, TranscriptCacheEntry>
  screenshots: Map<string, ScreenshotCacheEntry>
}

interface PanelDomRefs {
  root: HTMLElement
  header: HTMLElement
  statusPill: HTMLElement
  sourceBadge: HTMLElement
  scopeBadge: HTMLElement
  titleEl: HTMLElement
  stageBtn: HTMLButtonElement
  refreshBtn: HTMLButtonElement
  chatPillsRow: HTMLElement
  selectorRow: HTMLElement
  swarmSelect: HTMLSelectElement
  returnLiveBtn: HTMLButtonElement
  dismissFinishedBtn: HTMLButtonElement
  tabsBar: HTMLElement
  tabOverviewBtn: HTMLButtonElement
  tabMembersBtn: HTMLButtonElement
  tabBoardBtn: HTMLButtonElement
  tabMembersCount: HTMLElement
  tabBoardCount: HTMLElement
  main: HTMLElement
  bannerHost: HTMLElement
  loadingView: HTMLElement
  errorView: HTMLElement
  emptyView: HTMLElement
  emptyHero: HTMLElement
  emptySearchWrap: HTMLElement
  emptySearchInput: HTMLInputElement
  emptyList: HTMLElement
  overviewView: HTMLElement
  membersView: HTMLElement
  membersControls: HTMLElement
  membersSearchInput: HTMLInputElement
  membersPhasePills: HTMLElement
  membersList: HTMLElement
  boardView: HTMLElement
  boardControls: HTMLElement
  boardSearchInput: HTMLInputElement
  boardAutoScrollBtn: HTMLButtonElement
  boardCopyBtn: HTMLButtonElement
  boardCopyLabel: HTMLElement
  boardKindChips: HTMLElement
  boardChips: HTMLElement
  boardList: HTMLElement
  boardNewMsgBtn: HTMLButtonElement
  lightbox: HTMLElement
}

const TAB_ORDER: readonly PanelTab[] = ['overview', 'members', 'board']
const BOARD_KIND_OPTIONS: readonly BoardKindFilter[] = ['all', 'brief', 'done', 'stall', 'escalate']
const MEMBER_PHASE_OPTIONS: readonly { id: MemberPhaseFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'working', label: 'Working' },
  { id: 'waiting', label: 'Waiting' },
  { id: 'done', label: 'Done' }
]

const SVG_REFRESH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 3.5v3.25h-3.25"/><path d="M2.5 12.5V9.25h3.25"/><path d="M3.3 6.2a5 5 0 0 1 8.5-1.7l1.7 1.7"/><path d="M12.7 9.8a5 5 0 0 1-8.5 1.7L2.5 9.8"/></svg>'

const SVG_STAGE =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="10" height="7" rx="1.8"/><path d="M8 2v2.5"/><circle cx="6.2" cy="8" r="0.8" fill="currentColor" stroke="none"/><circle cx="9.8" cy="8" r="0.8" fill="currentColor" stroke="none"/><path d="M5.5 13.5h5"/></svg>'

const SVG_COPY =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h.5"/></svg>'

const SVG_SWARM =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="6.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><circle cx="18.5" cy="17.5" r="2.5"/><path d="M10.4 8.5 7.1 15.5"/><path d="M13.6 8.5l3.3 7"/><path d="M8 17.5h8"/></svg>'

const PANEL_STYLES = `
:root {
  color-scheme: dark;
  --agy-success-bg: color-mix(in srgb, #22c55e 16%, transparent);
  --agy-success-fg: #4ade80;
  --agy-success-border: color-mix(in srgb, #22c55e 34%, transparent);
  --agy-warn-bg: color-mix(in srgb, #f59e0b 16%, transparent);
  --agy-warn-fg: #fbbf24;
  --agy-warn-border: color-mix(in srgb, #f59e0b 34%, transparent);
  --agy-info-bg: color-mix(in srgb, #3b82f6 16%, transparent);
  --agy-info-fg: #60a5fa;
  --agy-info-border: color-mix(in srgb, #3b82f6 34%, transparent);
  --agy-danger-bg: color-mix(in srgb, var(--orca-destructive, #ef4444) 16%, transparent);
  --agy-danger-fg: var(--orca-destructive, #f87171);
  --agy-danger-border: color-mix(in srgb, var(--orca-destructive, #ef4444) 36%, transparent);
}

html.light,
html[data-theme="light"] {
  color-scheme: light;
  --agy-success-bg: color-mix(in srgb, #16a34a 12%, transparent);
  --agy-success-fg: #15803d;
  --agy-success-border: color-mix(in srgb, #16a34a 28%, transparent);
  --agy-warn-bg: color-mix(in srgb, #d97706 12%, transparent);
  --agy-warn-fg: #b45309;
  --agy-warn-border: color-mix(in srgb, #d97706 28%, transparent);
  --agy-info-bg: color-mix(in srgb, #2563eb 12%, transparent);
  --agy-info-fg: #1d4ed8;
  --agy-info-border: color-mix(in srgb, #2563eb 28%, transparent);
  --agy-danger-bg: color-mix(in srgb, var(--orca-destructive, #dc2626) 12%, transparent);
  --agy-danger-fg: var(--orca-destructive, #dc2626);
  --agy-danger-border: color-mix(in srgb, var(--orca-destructive, #dc2626) 28%, transparent);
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
  color: var(--orca-foreground, #e5e7eb);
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
  outline: 2px solid var(--orca-primary, #3b82f6);
  outline-offset: 1px;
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

.panel-header {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px 6px;
  background: var(--orca-background, #111318);
  border-bottom: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
}

.header-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  flex-shrink: 0;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.14));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
}

.status-pill.is-live {
  background: var(--agy-success-bg);
  color: var(--agy-success-fg);
  border-color: var(--agy-success-border);
}

.status-pill.is-finished {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.status-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.status-pill.is-live .dot {
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.source-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  flex-shrink: 0;
  background: var(--orca-muted, rgba(128, 128, 128, 0.16));
  color: var(--orca-muted-foreground, #9ca3af);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
}

.scope-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  flex-shrink: 0;
  background: var(--agy-warn-bg);
  color: var(--agy-warn-fg);
  border: 1px solid var(--agy-warn-border);
}

.chat-pills-row {
  display: flex;
  align-items: center;
  gap: 5px;
  overflow-x: auto;
  padding: 1px 0 2px;
  min-width: 0;
  scrollbar-width: thin;
}

.chat-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 8px;
  max-width: 190px;
  border-radius: 999px;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
  color: var(--orca-muted-foreground, #9ca3af);
  font-size: 11px;
  font-weight: 500;
  flex-shrink: 0;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}

.chat-pill:hover {
  border-color: var(--orca-primary, #3b82f6);
  color: var(--orca-foreground);
}

.chat-pill.is-active {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
  font-weight: 600;
}

.chat-pill-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-pill-count {
  font-size: 10px;
  opacity: 0.8;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.cross-ws-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 9px 10px;
  border-radius: var(--orca-radius, 6px);
  background: var(--agy-info-bg);
  border: 1px solid var(--agy-info-border);
}

.cross-ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--agy-info-fg);
}

.header-title {
  flex: 1;
  min-width: 48px;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  min-width: 24px;
  padding: 0 6px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.24));
  background: var(--orca-card, transparent);
  color: var(--orca-foreground);
  flex-shrink: 0;
  transition: background 120ms ease, border-color 120ms ease;
}

.icon-btn:hover:not(:disabled) {
  background: var(--orca-accent, rgba(128, 128, 128, 0.18));
  color: var(--orca-accent-foreground, var(--orca-foreground));
}

.icon-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.icon-btn.is-spinning svg {
  animation: spin 0.9s linear infinite;
}

.stage-btn {
  font-size: 11px;
  font-weight: 500;
  padding: 0 7px;
}

.selector-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.swarm-select {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-input, var(--orca-card, rgba(128, 128, 128, 0.1)));
  color: var(--orca-foreground);
  font-size: 11.5px;
  text-overflow: ellipsis;
}

.pill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.15));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.pill-btn:hover {
  background: var(--orca-accent, rgba(128, 128, 128, 0.24));
  color: var(--orca-accent-foreground, var(--orca-foreground));
}

.pill-btn.is-primary {
  background: var(--orca-primary, #3b82f6);
  color: var(--orca-primary-foreground, #ffffff);
  border-color: transparent;
}

.tabs-bar {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border-radius: var(--orca-radius, 6px);
  background: var(--orca-muted, rgba(128, 128, 128, 0.14));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  padding: 0 4px;
  border: none;
  border-radius: calc(var(--orca-radius, 6px) - 2px);
  background: transparent;
  color: var(--orca-muted-foreground, #9ca3af);
  font-size: 11px;
  font-weight: 500;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tab-btn:hover {
  color: var(--orca-foreground);
}

.tab-btn.is-active {
  background: var(--orca-card, var(--orca-background));
  color: var(--orca-card-foreground, var(--orca-foreground));
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
}

.tab-count {
  font-size: 10px;
  opacity: 0.78;
  font-variant-numeric: tabular-nums;
}

.panel-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.is-hidden {
  display: none !important;
}

.card {
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
  color: var(--orca-card-foreground, var(--orca-foreground));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  border-radius: var(--orca-radius, 6px);
  padding: 9px 10px;
  min-width: 0;
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--orca-muted-foreground, #9ca3af);
  margin: 0 0 6px;
}

.banner {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--orca-radius, 6px);
  font-size: 11.5px;
  min-width: 0;
}

.banner.is-error {
  background: var(--agy-danger-bg);
  color: var(--agy-danger-fg);
  border: 1px solid var(--agy-danger-border);
}

.banner.is-warn {
  background: var(--agy-warn-bg);
  color: var(--agy-warn-fg);
  border: 1px solid var(--agy-warn-border);
}

.banner-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.alert-banner-btn {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--orca-radius, 6px);
  font-size: 11.5px;
  min-width: 0;
  transition: filter 120ms ease, border-color 120ms ease;
}

.alert-banner-btn.is-danger {
  background: var(--agy-danger-bg);
  color: var(--agy-danger-fg);
  border: 1px solid var(--agy-danger-border);
}

.alert-banner-btn.is-warn {
  background: var(--agy-warn-bg);
  color: var(--agy-warn-fg);
  border: 1px solid var(--agy-warn-border);
}

.alert-banner-btn:hover {
  filter: brightness(1.08);
}

.alert-banner-cta {
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

/* Loading Skeleton */
.skeleton-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-block {
  border-radius: var(--orca-radius, 6px);
  background: linear-gradient(
    90deg,
    var(--orca-muted, rgba(128, 128, 128, 0.14)) 25%,
    var(--orca-accent, rgba(128, 128, 128, 0.24)) 50%,
    var(--orca-muted, rgba(128, 128, 128, 0.14)) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}

.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

/* Empty & Error Full States */
.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 20px 14px;
}

.state-icon {
  color: var(--orca-muted-foreground, #9ca3af);
  opacity: 0.8;
}

.state-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.state-desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.recent-item {
  width: 100%;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
  transition: border-color 120ms ease, background 120ms ease;
}

.recent-item:hover {
  border-color: var(--orca-primary, #3b82f6);
  background: var(--orca-accent, rgba(128, 128, 128, 0.14));
}

.recent-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.recent-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.empty-search-wrap {
  display: flex;
  align-items: center;
  min-width: 0;
}

.empty-footer-toggle {
  display: flex;
  justify-content: center;
  padding-top: 2px;
}

.empty-footer-btn {
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: var(--orca-radius, 6px);
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
  transition: color 120ms ease, background 120ms ease;
}

.empty-footer-btn:hover {
  color: var(--orca-foreground);
  background: var(--orca-accent, rgba(128, 128, 128, 0.14));
}

/* Overview */
.view-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.goal-title {
  margin: 0 0 3px;
  font-size: 13px;
  font-weight: 600;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.goal-line {
  margin: 0;
  font-size: 11.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

@media (min-width: 420px) {
  .metrics-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.metric-pill {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
  min-width: 0;
}

.metric-value {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.metric-value.is-working {
  color: var(--agy-success-fg);
}

.metric-value.is-waiting {
  color: var(--agy-warn-fg);
}

.metric-label {
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Topology & Handoffs SVG Card */
.topo-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.topo-toggle-btn {
  width: 100%;
  border: none;
  background: transparent;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--orca-muted-foreground, #9ca3af);
}

.topo-toggle-btn:hover {
  color: var(--orca-foreground);
}

.topo-svg-wrap {
  width: 100%;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  background: var(--orca-background, rgba(0, 0, 0, 0.16));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
  padding: 4px;
  overflow: hidden;
}

.topo-svg {
  display: block;
  width: 100%;
  height: auto;
  max-height: 185px;
}

.topo-edge {
  cursor: pointer;
}

.topo-edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
}

.topo-edge-line {
  fill: none;
  stroke: var(--orca-muted-foreground, #9ca3af);
  stroke-opacity: 0.55;
  stroke-width: 1.4;
  transition: stroke 120ms ease, stroke-opacity 120ms ease;
}

.topo-edge:hover .topo-edge-line {
  stroke: var(--orca-primary, #3b82f6);
  stroke-opacity: 1;
  stroke-width: 2;
}

.topo-edge-line.is-latest {
  stroke: var(--orca-primary, #3b82f6);
  stroke-opacity: 0.95;
  stroke-width: 2.1;
}

.topo-edge-count-bg {
  fill: var(--orca-card, #181b22);
  stroke: var(--orca-border, rgba(128, 128, 128, 0.35));
  stroke-width: 0.8;
}

.topo-edge-count {
  fill: var(--orca-foreground, #e5e7eb);
  font-size: 8.5px;
  font-weight: 600;
  text-anchor: middle;
  dominant-baseline: central;
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

.topo-node {
  cursor: pointer;
}

.topo-node-circle {
  stroke-width: 1.8;
  transition: stroke-width 120ms ease, filter 120ms ease;
}

.topo-node:hover .topo-node-circle {
  stroke-width: 2.6;
  filter: brightness(1.12);
}

.topo-node-circle.is-working {
  fill: var(--agy-success-bg);
  stroke: var(--agy-success-fg);
}

.topo-node-circle.is-waiting {
  fill: var(--agy-warn-bg);
  stroke: var(--agy-warn-fg);
}

.topo-node-circle.is-done {
  fill: var(--orca-muted, rgba(128, 128, 128, 0.18));
  stroke: var(--orca-muted-foreground, #9ca3af);
}

.topo-node-circle.is-unknown {
  fill: var(--agy-info-bg);
  stroke: var(--agy-info-fg);
}

.topo-node-ring {
  fill: none;
  stroke: var(--orca-primary, #3b82f6);
  stroke-width: 1;
  stroke-dasharray: 2.5 2;
  opacity: 0.7;
}

.topo-node-initial {
  fill: var(--orca-foreground, #e5e7eb);
  font-size: 9px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}

.topo-node-label {
  fill: var(--orca-foreground, #e5e7eb);
  font-size: 8.8px;
  font-weight: 500;
  text-anchor: middle;
  pointer-events: none;
}

.topo-handoffs-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.topo-handoff-btn {
  width: 100%;
  text-align: left;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 4px 7px;
  border-radius: calc(var(--orca-radius, 6px) - 2px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
  background: var(--orca-background, rgba(128, 128, 128, 0.06));
  font-size: 11px;
  color: var(--orca-foreground);
  min-width: 0;
}

.topo-handoff-btn:hover {
  border-color: var(--orca-primary, #3b82f6);
  background: var(--orca-accent, rgba(128, 128, 128, 0.14));
}

.topo-handoff-route {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.topo-handoff-seq {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
  flex-shrink: 0;
}

.topo-replay-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 5px 7px;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  background: var(--orca-background, rgba(0, 0, 0, 0.14));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
}

.topo-replay-slider {
  flex: 1;
  min-width: 44px;
  height: 16px;
  margin: 0;
  accent-color: var(--orca-primary, #3b82f6);
  cursor: pointer;
}

.topo-replay-label {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.topo-replay-caption {
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  padding: 4px 7px;
  border-radius: calc(var(--orca-radius, 6px) - 2px);
  background: var(--orca-background, rgba(128, 128, 128, 0.08));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.16));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Screenshots Timeline & Lightbox */
.screenshots-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.screenshots-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
}

@media (max-width: 260px) {
  .screenshots-grid {
    grid-template-columns: 1fr;
  }
}

.screenshot-tile {
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  background: var(--orca-background, rgba(0, 0, 0, 0.14));
  overflow: hidden;
  min-width: 0;
}

.screenshot-thumb-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 92px;
  padding: 0;
  border: none;
  border-bottom: 1px solid var(--orca-border, rgba(128, 128, 128, 0.16));
  background: var(--orca-muted, rgba(128, 128, 128, 0.12));
  overflow: hidden;
}

.screenshot-thumb-btn:hover {
  filter: brightness(1.06);
}

.screenshot-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.screenshot-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px;
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
  text-align: center;
}

.screenshot-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  padding: 0 6px;
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
  min-width: 0;
}

.screenshot-agent {
  font-weight: 600;
  color: var(--orca-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.screenshot-caption {
  padding: 0 6px 6px;
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  word-break: break-word;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.78);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
}

.lightbox-dialog {
  width: 100%;
  max-width: 720px;
  max-height: 92vh;
  display: flex;
  flex-direction: column;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.35));
  background: var(--orca-background, #111318);
  color: var(--orca-foreground, #e5e7eb);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.48);
  overflow: hidden;
}

.lightbox-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  border-bottom: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  min-width: 0;
}

.lightbox-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.lightbox-body {
  flex: 1;
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  background: rgba(0, 0, 0, 0.28);
  overflow: auto;
}

.lightbox-img {
  max-width: 100%;
  max-height: 68vh;
  object-fit: contain;
  border-radius: calc(var(--orca-radius, 6px) - 2px);
  display: block;
}

.lightbox-caption {
  padding: 8px 10px;
  border-top: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  font-size: 11.5px;
  color: var(--orca-foreground);
  word-break: break-word;
  overflow-wrap: anywhere;
}

@media (max-width: 259px) {
  .topo-svg-wrap {
    display: none;
  }
}

.thread-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.thread-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.thread-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.thread-title {
  font-weight: 600;
  font-size: 12px;
  min-width: 0;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.progress-track {
  height: 4px;
  border-radius: 999px;
  background: var(--orca-muted, rgba(128, 128, 128, 0.2));
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--orca-primary, #3b82f6);
  transition: width 200ms ease;
}

.progress-fill.is-done {
  background: var(--agy-success-fg);
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.member-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.24));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.14));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
  max-width: 100%;
}

.member-chip:hover {
  border-color: var(--orca-primary, #3b82f6);
}

.phase-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--orca-muted-foreground, #9ca3af);
}

.phase-dot.is-working {
  background: var(--agy-success-fg);
  box-shadow: 0 0 0 2px var(--agy-success-bg);
}

.phase-dot.is-waiting {
  background: var(--agy-warn-fg);
}

.phase-dot.is-done {
  background: var(--orca-muted-foreground, #9ca3af);
  opacity: 0.7;
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-muted, rgba(128, 128, 128, 0.15));
  color: var(--orca-muted-foreground, #9ca3af);
  flex-shrink: 0;
  white-space: nowrap;
}

.badge.is-success {
  background: var(--agy-success-bg);
  color: var(--agy-success-fg);
  border-color: var(--agy-success-border);
}

.badge.is-warn {
  background: var(--agy-warn-bg);
  color: var(--agy-warn-fg);
  border-color: var(--agy-warn-border);
}

.badge.is-info {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.badge.is-danger {
  background: var(--agy-danger-bg);
  color: var(--agy-danger-fg);
  border-color: var(--agy-danger-border);
}

.link-btn {
  border: none;
  background: none;
  padding: 0;
  color: var(--orca-primary, #60a5fa);
  font-size: 11px;
  font-weight: 500;
}

.link-btn:hover {
  text-decoration: underline;
}

/* Members */
.member-card {
  padding: 0;
  overflow: hidden;
}

.member-header {
  display: flex;
  align-items: flex-start;
  min-width: 0;
}

.member-toggle {
  flex: 1;
  min-width: 0;
  text-align: left;
  border: none;
  background: transparent;
  padding: 9px 8px 9px 10px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.member-toggle:hover {
  background: var(--orca-accent, rgba(128, 128, 128, 0.08));
}

.member-board-btn {
  margin: 8px 8px 0 0;
  height: 22px;
  padding: 0 7px;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.24));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.12));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.member-board-btn:hover {
  border-color: var(--orca-primary, #3b82f6);
  color: var(--orca-primary, #60a5fa);
}

.member-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  width: 100%;
  flex-wrap: wrap;
}

.member-name {
  font-weight: 600;
  font-size: 12px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-chevron {
  margin-left: auto;
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
  flex-shrink: 0;
}

.member-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  min-width: 0;
}

.mono-tag {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--orca-muted, rgba(128, 128, 128, 0.14));
  color: var(--orca-foreground);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transcript-drawer {
  border-top: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  background: var(--orca-background, #0d0f13);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.transcript-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px;
}

.transcript-title {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--orca-muted-foreground, #9ca3af);
}

.transcript-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  height: 22px;
  padding: 0 6px;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.24));
  background: transparent;
  color: var(--orca-muted-foreground, #9ca3af);
  font-size: 10px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.mini-btn:hover {
  color: var(--orca-foreground);
  background: var(--orca-accent, rgba(128, 128, 128, 0.16));
}

.mini-btn[aria-pressed="true"] {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.transcript-steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 2px;
  transition: max-height 160ms ease;
}

.transcript-steps.is-expanded {
  max-height: 520px;
}

.step-item {
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
  background: var(--orca-card, rgba(128, 128, 128, 0.06));
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.step-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.step-summary {
  font-size: 11.5px;
  word-break: break-word;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.step-thinking {
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  border-left: 2px solid var(--orca-border, rgba(128, 128, 128, 0.3));
  padding-left: 6px;
  word-break: break-word;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

/* Board & Controls */
.board-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
}

.board-search-row {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.board-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

@media (max-width: 319px) {
  .board-search-row {
    flex-direction: column;
    align-items: stretch;
  }
  .board-actions {
    width: 100%;
  }
  .board-actions .toggle-btn,
  .board-actions .icon-btn {
    flex: 1;
    justify-content: center;
  }
}

.search-input {
  flex: 1;
  min-width: 0;
  width: 100%;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-input, var(--orca-background));
  color: var(--orca-foreground);
  font-size: 11.5px;
}

.toggle-btn {
  height: 26px;
  padding: 0 7px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: transparent;
  color: var(--orca-muted-foreground, #9ca3af);
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}

.toggle-btn[aria-pressed="true"] {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.filter-chips {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  padding: 1px 0 2px;
  min-width: 0;
  scrollbar-width: thin;
}

.filter-chip {
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: transparent;
  color: var(--orca-muted-foreground, #9ca3af);
  font-size: 10.5px;
  flex-shrink: 0;
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-chip:hover {
  color: var(--orca-foreground);
  border-color: var(--orca-primary, #3b82f6);
}

.filter-chip.is-active {
  background: var(--orca-primary, #3b82f6);
  color: var(--orca-primary-foreground, #ffffff);
  border-color: transparent;
  font-weight: 600;
}

.board-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.msg-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 200ms ease, box-shadow 200ms ease;
}

.msg-card.kind-brief {
  border-left: 3px solid var(--agy-info-fg);
}

.msg-card.kind-done {
  border-left: 3px solid var(--agy-success-fg);
}

.msg-card.kind-stall {
  border-left: 3px solid var(--agy-warn-fg);
}

.msg-card.kind-escalate {
  border-left: 3px solid var(--agy-danger-fg);
}

.msg-card.is-flash {
  border-color: var(--orca-primary, #3b82f6);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--orca-primary, #3b82f6) 28%, transparent);
}

.msg-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.msg-seq {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  font-weight: 600;
  color: var(--orca-muted-foreground, #9ca3af);
}

.msg-agent {
  font-weight: 600;
  font-size: 11.5px;
  color: var(--orca-foreground);
  word-break: break-word;
}

.msg-time {
  margin-left: auto;
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  white-space: nowrap;
}

.msg-body {
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
  overflow-wrap: anywhere;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.msg-body.is-collapsed {
  max-height: 156px;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
  mask-image: linear-gradient(to bottom, #000 72%, transparent 100%);
}

.msg-expand-btn {
  align-self: flex-start;
  border: none;
  background: none;
  padding: 2px 0;
  color: var(--orca-primary, #60a5fa);
  font-size: 11px;
  font-weight: 600;
}

.msg-expand-btn:hover {
  text-decoration: underline;
}

/* Compact Board Markdown */
.md-p {
  margin: 0;
}

.md-heading {
  font-weight: 700;
  line-height: 1.3;
  color: var(--orca-foreground);
}

.md-h1 {
  font-size: 13px;
}

.md-h2 {
  font-size: 12.5px;
}

.md-h3 {
  font-size: 12px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.md-list {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.md-code-block {
  margin: 0;
  padding: 6px 8px;
  border-radius: calc(var(--orca-radius, 6px) - 1px);
  background: var(--orca-background, rgba(0, 0, 0, 0.22));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: 1.4;
  overflow-x: auto;
  max-width: 100%;
  white-space: pre;
}

.tok-mention {
  display: inline;
  border: none;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  font-weight: 600;
  line-height: inherit;
  vertical-align: baseline;
  cursor: pointer;
}

.tok-mention:hover {
  text-decoration: underline;
}

.tok-seq {
  display: inline;
  border: none;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--orca-muted, rgba(128, 128, 128, 0.18));
  color: var(--orca-foreground);
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  line-height: inherit;
  vertical-align: baseline;
  cursor: pointer;
}

.tok-seq:hover {
  text-decoration: underline;
}

.tok-code {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--orca-muted, rgba(128, 128, 128, 0.18));
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.18));
}

.new-msgs-btn {
  position: sticky;
  bottom: 8px;
  align-self: center;
  z-index: 15;
  height: 26px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: var(--orca-primary, #3b82f6);
  color: var(--orca-primary-foreground, #ffffff);
  font-size: 11px;
  font-weight: 600;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
}

.new-msgs-btn:hover {
  filter: brightness(1.08);
}

.muted-note {
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
}

@media (max-width: 300px) {
  .panel-header {
    padding: 7px 8px 5px;
    gap: 5px;
  }
  .header-top {
    gap: 4px;
  }
  .status-pill {
    padding: 1px 5px;
    gap: 4px;
    font-size: 9.5px;
  }
  .source-badge,
  .scope-badge {
    padding: 1px 4px;
    font-size: 9px;
  }
  .header-title {
    font-size: 12px;
  }
  .tab-btn {
    font-size: 10.5px;
    gap: 2px;
  }
  .panel-main {
    padding: 8px;
    gap: 8px;
  }
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.85); }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
`

function applyTheme(colorScheme: 'light' | 'dark'): void {
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(colorScheme)
  root.dataset.theme = colorScheme
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message
  }
  if (typeof err === 'string' && err) {
    return err
  }
  return 'Request failed'
}

function transcriptKey(swarmId: string, memberName: string): string {
  return `${swarmId}::${memberName}`
}

function screenshotKey(swarmId: string, imgPath: string): string {
  return `${swarmId}::${imgPath}`
}

function isSafeImageDataUrl(url: string | null | undefined): url is string {
  if (typeof url !== 'string') return false
  const trimmed = url.trim()
  return /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)
}

function kindBadgeClass(kind: BoardMessage['kind']): string {
  switch (kind) {
    case 'done':
      return 'is-success'
    case 'brief':
      return 'is-info'
    case 'stall':
      return 'is-warn'
    case 'escalate':
      return 'is-danger'
    default:
      return ''
  }
}

function threadStatusBadge(status: 'active' | 'waiting' | 'done' | 'pending'): {
  label: string
  cls: string
} {
  switch (status) {
    case 'active':
      return { label: 'Active', cls: 'is-success' }
    case 'done':
      return { label: 'Done', cls: 'is-info' }
    case 'waiting':
      return { label: 'Waiting', cls: 'is-warn' }
    case 'pending':
      return { label: 'Pending', cls: '' }
  }
}

function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`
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
  const rFrom = from.isCoordinator ? 14 : 11
  const rTo = to.isCoordinator ? 14 : 11

  const sx = from.x + ux * (rFrom + 2)
  const sy = from.y + uy * (rFrom + 2)
  const ex = to.x - ux * (rTo + 6)
  const ey = to.y - uy * (rTo + 6)

  const px = -uy
  const py = ux
  const bend = hasReverse ? 17 : 5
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
      <div class="header-top">
        <span class="status-pill" data-ref="statusPill"><span class="dot"></span><span data-ref="statusText">Loading</span></span>
        <span class="source-badge is-hidden" data-ref="sourceBadge"></span>
        <span class="scope-badge is-hidden" data-ref="scopeBadge" title="This Swarm belongs to another workspace">Other WS</span>
        <div class="header-title" data-ref="titleEl">AgY Swarm</div>
        <button type="button" class="icon-btn stage-btn" data-ref="stageBtn" title="Open Swarm Stage (live agents room)" aria-label="Open Swarm Stage">${SVG_STAGE}<span>Stage</span></button>
        <button type="button" class="icon-btn" data-ref="refreshBtn" title="Refresh Swarm state" aria-label="Refresh">${SVG_REFRESH}</button>
      </div>
      <div class="chat-pills-row is-hidden" data-ref="chatPillsRow" role="group" aria-label="Workspace chat Swarms"></div>
      <div class="selector-row is-hidden" data-ref="selectorRow">
        <select class="swarm-select" data-ref="swarmSelect" aria-label="Select Swarm"></select>
        <button type="button" class="pill-btn is-hidden" data-ref="returnLiveBtn" title="Return to active workspace Swarm">Auto</button>
        <button type="button" class="pill-btn is-hidden" data-ref="dismissFinishedBtn" title="Dismiss finished Swarm and return to history">History</button>
      </div>
      <nav class="tabs-bar is-hidden" data-ref="tabsBar" role="tablist" aria-label="Swarm views">
        <button type="button" class="tab-btn is-active" id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" tabindex="0" data-tab="overview">Overview</button>
        <button type="button" class="tab-btn" id="tab-members" role="tab" aria-selected="false" aria-controls="panel-members" tabindex="-1" data-tab="members">Members <span class="tab-count" data-ref="tabMembersCount"></span></button>
        <button type="button" class="tab-btn" id="tab-board" role="tab" aria-selected="false" aria-controls="panel-board" tabindex="-1" data-tab="board">Board <span class="tab-count" data-ref="tabBoardCount"></span></button>
      </nav>
    </header>
    <main class="panel-main" data-ref="main">
      <div data-ref="bannerHost"></div>
      <section class="skeleton-stack" data-ref="loadingView" aria-label="Loading Swarm">
        <div class="skeleton-block" style="height: 58px;"></div>
        <div class="skeleton-grid">
          <div class="skeleton-block" style="height: 48px;"></div>
          <div class="skeleton-block" style="height: 48px;"></div>
          <div class="skeleton-block" style="height: 48px;"></div>
          <div class="skeleton-block" style="height: 48px;"></div>
        </div>
        <div class="skeleton-block" style="height: 92px;"></div>
        <div class="skeleton-block" style="height: 92px;"></div>
      </section>
      <section class="is-hidden" data-ref="errorView"></section>
      <section class="is-hidden view-stack" data-ref="emptyView">
        <div data-ref="emptyHero"></div>
        <div class="empty-search-wrap is-hidden" data-ref="emptySearchWrap">
          <input type="search" class="search-input" data-ref="emptySearchInput" placeholder="Filter Swarms by title, source, or ID..." aria-label="Filter historical Swarms" />
        </div>
        <div class="view-stack" data-ref="emptyList"></div>
      </section>
      <section class="is-hidden view-stack" id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" data-ref="overviewView"></section>
      <section class="is-hidden view-stack" id="panel-members" role="tabpanel" aria-labelledby="tab-members" data-ref="membersView">
        <div class="board-controls" data-ref="membersControls">
          <input type="search" class="search-input" data-ref="membersSearchInput" placeholder="Filter members by name, role, model..." aria-label="Filter members" />
          <div class="filter-chips" data-ref="membersPhasePills" role="group" aria-label="Filter members by phase"></div>
        </div>
        <div class="view-stack" data-ref="membersList"></div>
      </section>
      <section class="is-hidden view-stack" id="panel-board" role="tabpanel" aria-labelledby="tab-board" data-ref="boardView">
        <div class="board-controls" data-ref="boardControls">
          <div class="board-search-row">
            <input type="search" class="search-input" data-ref="boardSearchInput" placeholder="Search board messages or #seq..." aria-label="Search board messages" />
            <div class="board-actions">
              <button type="button" class="toggle-btn" data-ref="boardAutoScrollBtn" aria-pressed="true" title="Auto-scroll on new messages">Auto-scroll</button>
              <button type="button" class="icon-btn" data-ref="boardCopyBtn" title="Copy visible board messages" aria-label="Copy board messages">${SVG_COPY}<span data-ref="boardCopyLabel">Copy</span></button>
            </div>
          </div>
          <div class="filter-chips" data-ref="boardKindChips" role="group" aria-label="Filter board messages by kind"></div>
          <div class="filter-chips" data-ref="boardChips" role="group" aria-label="Filter board messages by agent"></div>
        </div>
        <div class="board-list" data-ref="boardList"></div>
        <button type="button" class="new-msgs-btn is-hidden" data-ref="boardNewMsgBtn"></button>
      </section>
    </main>
    <div class="lightbox-backdrop is-hidden" data-ref="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot preview"></div>
  `

  document.body.appendChild(root)

  const requireEl = (selector: string): HTMLElement => {
    const el = root.querySelector(selector)
    if (!(el instanceof HTMLElement)) {
      throw new Error(`Missing panel element: ${selector}`)
    }
    return el
  }

  const requireBtn = (selector: string): HTMLButtonElement => {
    const el = root.querySelector(selector)
    if (!(el instanceof HTMLButtonElement)) {
      throw new Error(`Missing panel button: ${selector}`)
    }
    return el
  }

  const requireSelect = (selector: string): HTMLSelectElement => {
    const el = root.querySelector(selector)
    if (!(el instanceof HTMLSelectElement)) {
      throw new Error(`Missing panel select: ${selector}`)
    }
    return el
  }

  const requireInput = (selector: string): HTMLInputElement => {
    const el = root.querySelector(selector)
    if (!(el instanceof HTMLInputElement)) {
      throw new Error(`Missing panel input: ${selector}`)
    }
    return el
  }

  return {
    root,
    header: requireEl('.panel-header'),
    statusPill: requireEl('[data-ref="statusPill"]'),
    sourceBadge: requireEl('[data-ref="sourceBadge"]'),
    scopeBadge: requireEl('[data-ref="scopeBadge"]'),
    titleEl: requireEl('[data-ref="titleEl"]'),
    stageBtn: requireBtn('[data-ref="stageBtn"]'),
    refreshBtn: requireBtn('[data-ref="refreshBtn"]'),
    chatPillsRow: requireEl('[data-ref="chatPillsRow"]'),
    selectorRow: requireEl('[data-ref="selectorRow"]'),
    swarmSelect: requireSelect('[data-ref="swarmSelect"]'),
    returnLiveBtn: requireBtn('[data-ref="returnLiveBtn"]'),
    dismissFinishedBtn: requireBtn('[data-ref="dismissFinishedBtn"]'),
    tabsBar: requireEl('[data-ref="tabsBar"]'),
    tabOverviewBtn: requireBtn('[data-tab="overview"]'),
    tabMembersBtn: requireBtn('[data-tab="members"]'),
    tabBoardBtn: requireBtn('[data-tab="board"]'),
    tabMembersCount: requireEl('[data-ref="tabMembersCount"]'),
    tabBoardCount: requireEl('[data-ref="tabBoardCount"]'),
    main: requireEl('[data-ref="main"]'),
    bannerHost: requireEl('[data-ref="bannerHost"]'),
    loadingView: requireEl('[data-ref="loadingView"]'),
    errorView: requireEl('[data-ref="errorView"]'),
    emptyView: requireEl('[data-ref="emptyView"]'),
    emptyHero: requireEl('[data-ref="emptyHero"]'),
    emptySearchWrap: requireEl('[data-ref="emptySearchWrap"]'),
    emptySearchInput: requireInput('[data-ref="emptySearchInput"]'),
    emptyList: requireEl('[data-ref="emptyList"]'),
    overviewView: requireEl('[data-ref="overviewView"]'),
    membersView: requireEl('[data-ref="membersView"]'),
    membersControls: requireEl('[data-ref="membersControls"]'),
    membersSearchInput: requireInput('[data-ref="membersSearchInput"]'),
    membersPhasePills: requireEl('[data-ref="membersPhasePills"]'),
    membersList: requireEl('[data-ref="membersList"]'),
    boardView: requireEl('[data-ref="boardView"]'),
    boardControls: requireEl('[data-ref="boardControls"]'),
    boardSearchInput: requireInput('[data-ref="boardSearchInput"]'),
    boardAutoScrollBtn: requireBtn('[data-ref="boardAutoScrollBtn"]'),
    boardCopyBtn: requireBtn('[data-ref="boardCopyBtn"]'),
    boardCopyLabel: requireEl('[data-ref="boardCopyLabel"]'),
    boardKindChips: requireEl('[data-ref="boardKindChips"]'),
    boardChips: requireEl('[data-ref="boardChips"]'),
    boardList: requireEl('[data-ref="boardList"]'),
    boardNewMsgBtn: requireBtn('[data-ref="boardNewMsgBtn"]'),
    lightbox: requireEl('[data-ref="lightbox"]')
  }
}

function initPanel(): void {
  const dom = buildShellDom()
  const state: PanelUiState = {
    snapshot: null,
    initialLoading: true,
    refreshing: false,
    error: null,
    activeTab: 'overview',
    lastRenderedTab: null,
    filterAgent: 'all',
    filterKind: 'all',
    searchQuery: '',
    historySearchQuery: '',
    showOtherWorkspacesOverride: false,
    membersSearchQuery: '',
    membersPhaseFilter: 'all',
    autoScroll: true,
    unseenBoardCount: 0,
    expandedMember: null,
    expandedMsgSeqs: new Set(),
    topologyCollapsed: false,
    replayStepIndex: null,
    replayPlaying: false,
    lightboxScreenshot: null,
    showTranscriptThinking: true,
    transcriptExpanded: false,
    copiedFeedback: false,
    transcriptCopiedFeedback: false,
    lastWorkspaceKey: '',
    lastRenderedSwarmId: null,
    lastRenderedBoardTailSeq: 0,
    lastTabCountsSignature: '',
    lastBannerSignature: '',
    lastEmptySignature: '',
    lastOverviewSignature: '',
    lastMembersPhasePillsSignature: '',
    lastMembersListSignature: '',
    lastSelectorSignature: '',
    lastChatPillsSignature: '',
    lastChipsSignature: '',
    lastKindChipsSignature: '',
    lastBoardListSignature: '',
    transcripts: new Map(),
    screenshots: new Map()
  }

  const inFlightTranscripts = new Set<string>()
  const inFlightScreenshots = new Set<string>()
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  let transcriptCopyTimer: ReturnType<typeof setTimeout> | null = null
  let flashTimer: ReturnType<typeof setTimeout> | null = null
  let replayTimer: ReturnType<typeof setInterval> | null = null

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

  const updateNewMsgsButton = (): void => {
    const show = state.activeTab === 'board' && state.unseenBoardCount > 0
    dom.boardNewMsgBtn.classList.toggle('is-hidden', !show)
    if (show) {
      dom.boardNewMsgBtn.textContent = `↓ ${state.unseenBoardCount} new`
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

  const getTabButton = (tab: PanelTab): HTMLButtonElement => {
    if (tab === 'overview') return dom.tabOverviewBtn
    if (tab === 'members') return dom.tabMembersBtn
    return dom.tabBoardBtn
  }

  const stopReplay = (updateDom = false): void => {
    if (replayTimer !== null) {
      clearInterval(replayTimer)
      replayTimer = null
    }
    const wasPlaying = state.replayPlaying
    state.replayPlaying = false
    if (updateDom && wasPlaying && state.snapshot?.activeSwarm) {
      updateTopologyReplayInPlace(state.snapshot.activeSwarm)
    }
  }

  const closeLightbox = (): void => {
    if (!state.lightboxScreenshot) return
    state.lightboxScreenshot = null
    renderLightbox()
  }

  const setActiveTab = (tab: PanelTab, focusTabBtn = false): void => {
    const changed = state.activeTab !== tab
    if (changed && tab !== 'overview') {
      stopReplay(false)
    }
    state.activeTab = tab
    if (changed) {
      render()
    }
    if (focusTabBtn) {
      getTabButton(tab).focus()
    }
  }

  const resetSwarmScopedUi = (): void => {
    stopReplay(false)
    state.replayStepIndex = null
    closeLightbox()
    state.screenshots.clear()
    state.expandedMember = null
    state.expandedMsgSeqs.clear()
    state.filterAgent = 'all'
    state.filterKind = 'all'
    state.searchQuery = ''
    state.membersSearchQuery = ''
    state.membersPhaseFilter = 'all'
    state.unseenBoardCount = 0
    state.lastRenderedBoardTailSeq = 0
    state.lastOverviewSignature = ''
    state.lastMembersPhasePillsSignature = ''
    state.lastMembersListSignature = ''
    state.lastChipsSignature = ''
    state.lastKindChipsSignature = ''
    state.lastBoardListSignature = ''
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

    render()
  }

  const requestState = async (): Promise<void> => {
    state.refreshing = true
    renderHeaderControls()
    try {
      const snap = await orca.plugin.request('swarm.getState')
      applySnapshot(snap)
    } catch (err) {
      state.initialLoading = false
      state.error = getErrorMessage(err)
      render()
    } finally {
      state.refreshing = false
      renderHeaderControls()
    }
  }

  const requestRefresh = async (): Promise<void> => {
    state.refreshing = true
    renderHeaderControls()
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
      renderHeaderControls()
    }
  }

  const requestSelectSwarm = async (swarmId: string | null): Promise<void> => {
    state.refreshing = true
    renderHeaderControls()
    try {
      const snap = await orca.plugin.request('swarm.select', { swarmId })
      applySnapshot(snap)
    } catch (err) {
      state.error = getErrorMessage(err)
      render()
    } finally {
      state.refreshing = false
      renderHeaderControls()
    }
  }

  const fetchMemberTranscript = async (
    swarmId: string,
    memberName: string,
    silent = false
  ): Promise<void> => {
    const key = transcriptKey(swarmId, memberName)
    if (inFlightTranscripts.has(key)) {
      return
    }
    inFlightTranscripts.add(key)

    const prev = state.transcripts.get(key)
    const entry: TranscriptCacheEntry = {
      swarmId,
      memberName,
      loading: silent && prev?.data ? false : true,
      data: prev?.data ?? null,
      error: silent ? prev?.error ?? null : null,
      lastFetchedUpdatedAtMs: prev?.lastFetchedUpdatedAtMs ?? 0
    }
    state.transcripts.set(key, entry)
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
    const exists = swarm.members.some((m) => m.name === memberName)
    if (!exists) {
      filterBoardByAgent(memberName)
      return
    }
    state.membersSearchQuery = ''
    state.membersPhaseFilter = 'all'
    dom.membersSearchInput.value = ''
    state.activeTab = 'members'
    state.expandedMember = memberName
    render()
    const key = transcriptKey(swarm.swarmId, memberName)
    const cached = state.transcripts.get(key)
    if (!cached || (!cached.loading && !cached.data)) {
      void fetchMemberTranscript(swarm.swarmId, memberName, false)
    }
    const memberCard = dom.membersList.querySelector(
      `[data-member-card="${CSS.escape ? CSS.escape(memberName) : memberName.replace(/"/g, '\\"')}"]`
    )
    if (memberCard instanceof HTMLElement) {
      memberCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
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
    const text = formatBoardPlainText(filtered)
    const ok = await copyTextToClipboard(text)
    if (!ok) return

    state.copiedFeedback = true
    renderBoardControls()
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      state.copiedFeedback = false
      renderBoardControls()
    }, 1500)
  }

  const copyMemberTranscript = async (memberName: string): Promise<void> => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const entry = state.transcripts.get(transcriptKey(swarm.swarmId, memberName))
    const steps = entry?.data?.steps ?? []
    const text = formatTranscriptPlainText(steps, state.showTranscriptThinking)
    const ok = await copyTextToClipboard(text)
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
    if (inFlightScreenshots.has(key)) {
      return
    }
    if (!force && state.screenshots.has(key)) {
      return
    }
    inFlightScreenshots.add(key)

    state.screenshots.set(key, {
      swarmId,
      path: imgPath,
      loading: true,
      dataUrl: null,
      error: null
    })
    while (state.screenshots.size > 20) {
      const oldestKey = state.screenshots.keys().next().value
      if (oldestKey === undefined || oldestKey === key) break
      state.screenshots.delete(oldestKey)
    }
    updateScreenshotsInPlace(imgPath)
    if (state.lightboxScreenshot?.swarmId === swarmId && state.lightboxScreenshot.item.path === imgPath) {
      renderLightbox()
    }

    try {
      const res = await orca.plugin.request('swarm.getScreenshot', {
        swarmId,
        path: imgPath
      })
      const safeUrl = isSafeImageDataUrl(res.dataUrl) ? res.dataUrl.trim() : null
      state.screenshots.set(key, {
        swarmId,
        path: imgPath,
        loading: false,
        dataUrl: safeUrl,
        error: res.error || (safeUrl ? null : 'Preview unavailable')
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
    const screenshots = swarm.screenshots ?? []
    for (const item of screenshots) {
      const key = screenshotKey(swarm.swarmId, item.path)
      if (!state.screenshots.has(key) && !inFlightScreenshots.has(key)) {
        void fetchScreenshot(swarm.swarmId, item.path)
      }
    }
  }

  const shouldShowOtherWorkspaces = (snap: SwarmPanelSnapshot): boolean =>
    Boolean(snap.showOtherWorkspaces || state.showOtherWorkspacesOverride)

  // Wire static shell events once
  dom.stageBtn.addEventListener('click', () => {
    void (async () => {
      dom.stageBtn.disabled = true
      try {
        const res = await orca.plugin.request('swarm.openStage')
        if (!res.opened && res.error) {
          state.error = res.error
          render()
        }
      } catch (err) {
        state.error = getErrorMessage(err)
        render()
      } finally {
        dom.stageBtn.disabled = false
      }
    })()
  })

  dom.refreshBtn.addEventListener('click', () => {
    void requestRefresh()
  })

  dom.swarmSelect.addEventListener('change', () => {
    const val = dom.swarmSelect.value
    void requestSelectSwarm(val ? val : null)
  })

  dom.returnLiveBtn.addEventListener('click', () => {
    void requestSelectSwarm(null)
  })

  dom.dismissFinishedBtn.addEventListener('click', () => {
    void requestSelectSwarm('')
  })

  dom.emptySearchInput.addEventListener('input', () => {
    state.historySearchQuery = dom.emptySearchInput.value
    if (state.snapshot) {
      renderEmpty(state.snapshot)
    }
  })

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

  window.addEventListener('pagehide', () => {
    stopReplay(false)
  })
  window.addEventListener('beforeunload', () => {
    stopReplay(false)
  })

  dom.chatPillsRow.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-chat-pill]')
    if (!(btn instanceof HTMLElement) || !btn.dataset.chatPill) return
    const swarmId = btn.dataset.chatPill
    const snap = state.snapshot
    if (snap && snap.selectionMode === 'manual' && snap.activeSwarmId === swarmId) {
      void requestSelectSwarm(null)
    } else {
      void requestSelectSwarm(swarmId)
    }
  })

  dom.tabOverviewBtn.addEventListener('click', () => setActiveTab('overview'))
  dom.tabMembersBtn.addEventListener('click', () => setActiveTab('members'))
  dom.tabBoardBtn.addEventListener('click', () => setActiveTab('board'))

  dom.tabsBar.addEventListener('keydown', (event) => {
    const idx = TAB_ORDER.indexOf(state.activeTab)
    if (idx < 0) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      setActiveTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length], true)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      setActiveTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length], true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveTab(TAB_ORDER[0], true)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveTab(TAB_ORDER[TAB_ORDER.length - 1], true)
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
      if (state.lightboxScreenshot) {
        event.preventDefault()
        closeLightbox()
        return
      }
      if (!state.snapshot?.activeSwarm && state.historySearchQuery) {
        event.preventDefault()
        state.historySearchQuery = ''
        dom.emptySearchInput.value = ''
        if (state.snapshot) {
          renderEmpty(state.snapshot)
        }
        return
      }
      if (state.activeTab === 'board') {
        const hadFilters =
          Boolean(state.searchQuery) ||
          state.filterAgent !== 'all' ||
          state.filterKind !== 'all'
        if (hadFilters) {
          event.preventDefault()
          state.searchQuery = ''
          state.filterAgent = 'all'
          state.filterKind = 'all'
          dom.boardSearchInput.value = ''
          render()
        }
      } else if (state.activeTab === 'members') {
        const hadFilters =
          Boolean(state.membersSearchQuery) || state.membersPhaseFilter !== 'all'
        if (hadFilters) {
          event.preventDefault()
          state.membersSearchQuery = ''
          state.membersPhaseFilter = 'all'
          dom.membersSearchInput.value = ''
          render()
        }
      }
      return
    }

    if (isEditable || !state.snapshot?.activeSwarm) return

    if (event.key === '1') {
      event.preventDefault()
      setActiveTab('overview')
    } else if (event.key === '2') {
      event.preventDefault()
      setActiveTab('members')
    } else if (event.key === '3') {
      event.preventDefault()
      setActiveTab('board')
    } else if (event.key === '/') {
      event.preventDefault()
      if (state.activeTab === 'members') {
        dom.membersSearchInput.focus()
        dom.membersSearchInput.select()
      } else {
        if (state.activeTab !== 'board') {
          setActiveTab('board')
        }
        dom.boardSearchInput.focus()
        dom.boardSearchInput.select()
      }
    }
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

  dom.boardSearchInput.addEventListener('input', () => {
    state.searchQuery = dom.boardSearchInput.value
    renderBoardMessages(false)
  })

  dom.boardAutoScrollBtn.addEventListener('click', () => {
    state.autoScroll = !state.autoScroll
    renderBoardControls()
    if (state.autoScroll) {
      scrollBoardToBottom(true)
    }
  })

  dom.boardCopyBtn.addEventListener('click', () => {
    void copyVisibleBoard()
  })

  dom.boardNewMsgBtn.addEventListener('click', () => {
    state.autoScroll = true
    renderBoardControls()
    scrollBoardToBottom(true)
  })

  dom.boardKindChips.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-kind-filter]')
    if (!(btn instanceof HTMLElement)) return
    const kind = btn.dataset.kindFilter as BoardKindFilter | undefined
    if (!kind) return
    state.filterKind = kind
    renderBoardKindChips()
    renderBoardMessages(false)
  })

  dom.boardChips.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-agent-filter]')
    if (!(btn instanceof HTMLElement)) return
    const agent = btn.dataset.agentFilter
    if (!agent) return
    state.filterAgent = agent
    renderBoardChips()
    renderBoardMessages(false)
  })

  dom.boardList.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

    const expandBtn = target.closest('[data-toggle-msg-seq]')
    if (expandBtn instanceof HTMLElement && expandBtn.dataset.toggleMsgSeq) {
      const seq = Number.parseInt(expandBtn.dataset.toggleMsgSeq, 10)
      if (Number.isSafeInteger(seq)) {
        if (state.expandedMsgSeqs.has(seq)) {
          state.expandedMsgSeqs.delete(seq)
        } else {
          state.expandedMsgSeqs.add(seq)
        }
        renderBoardMessages(false)
      }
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
      if (Number.isSafeInteger(seq) && seq > 0) {
        jumpToBoardSeq(seq)
      }
    }
  })

  dom.membersSearchInput.addEventListener('input', () => {
    state.membersSearchQuery = dom.membersSearchInput.value
    renderMembers()
  })

  dom.membersPhasePills.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-phase-filter]')
    if (!(btn instanceof HTMLElement)) return
    const phase = btn.dataset.phaseFilter as MemberPhaseFilter | undefined
    if (!phase) return
    state.membersPhaseFilter = phase
    renderMembers()
  })

  dom.membersList.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return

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
      if (swarmId) {
        void fetchMemberTranscript(swarmId, refreshBtn.dataset.refreshTranscript, false)
      }
      return
    }

    const toggleBtn = target.closest('[data-toggle-member]')
    if (toggleBtn instanceof HTMLElement && toggleBtn.dataset.toggleMember) {
      toggleMemberExpand(toggleBtn.dataset.toggleMember)
    }
  })

  dom.emptyView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const item = target.closest('[data-select-swarm]')
    if (item instanceof HTMLElement && item.dataset.selectSwarm) {
      void requestSelectSwarm(item.dataset.selectSwarm)
      return
    }
    if (target.closest('[data-action="toggle-other-workspaces"]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      render()
      return
    }
    const retry = target.closest('[data-action="refresh"]')
    if (retry instanceof HTMLElement) {
      void requestRefresh()
    }
  })

  dom.errorView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-action="retry"]')) {
      void requestRefresh()
    }
  })

  dom.bannerHost.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-action="retry"]')) {
      void requestRefresh()
    }
  })

  const startOrToggleReplay = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    if (sorted.length < 2) return

    if (state.replayPlaying) {
      stopReplay(true)
      return
    }

    const lastIdx = sorted.length - 1
    if (state.replayStepIndex === null || state.replayStepIndex >= lastIdx) {
      state.replayStepIndex = 0
    }
    state.replayPlaying = true
    updateTopologyReplayInPlace(swarm)

    replayTimer = setInterval(() => {
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm || state.activeTab !== 'overview' || state.topologyCollapsed) {
        stopReplay(false)
        return
      }
      const msgs = [...currentSwarm.messages].sort((a, b) => a.seq - b.seq)
      if (msgs.length < 2) {
        stopReplay(false)
        return
      }
      const nextIdx = (state.replayStepIndex ?? 0) + 1
      if (nextIdx >= msgs.length - 1) {
        state.replayStepIndex = null
        stopReplay(false)
        updateTopologyReplayInPlace(currentSwarm)
      } else {
        state.replayStepIndex = nextIdx
        updateTopologyReplayInPlace(currentSwarm)
      }
    }, 700)
  }

  const handleOverviewActivation = (target: Element): void => {
    if (target.closest('[data-toggle-topology]')) {
      state.topologyCollapsed = !state.topologyCollapsed
      if (state.topologyCollapsed) {
        stopReplay(false)
      }
      const swarm = state.snapshot?.activeSwarm
      if (swarm) renderOverview(swarm)
      return
    }

    if (target.closest('[data-topo-play]')) {
      startOrToggleReplay()
      return
    }

    if (target.closest('[data-topo-live]')) {
      stopReplay(false)
      state.replayStepIndex = null
      const swarm = state.snapshot?.activeSwarm
      if (swarm) updateTopologyReplayInPlace(swarm)
      return
    }

    const retryShot = target.closest('[data-retry-screenshot]')
    if (retryShot instanceof HTMLElement && retryShot.dataset.retryScreenshot) {
      const swarm = state.snapshot?.activeSwarm
      if (swarm) {
        void fetchScreenshot(swarm.swarmId, retryShot.dataset.retryScreenshot, true)
      }
      return
    }

    const openShot = target.closest('[data-open-screenshot]')
    if (openShot instanceof HTMLElement && openShot.dataset.openScreenshot) {
      const swarm = state.snapshot?.activeSwarm
      const idx = Number.parseInt(openShot.dataset.openScreenshot, 10)
      const screenshots = swarm?.screenshots ?? []
      if (swarm && Number.isSafeInteger(idx) && idx >= 0 && idx < screenshots.length) {
        const item = screenshots[idx]
        state.lightboxScreenshot = { swarmId: swarm.swarmId, item }
        renderLightbox()
        void fetchScreenshot(swarm.swarmId, item.path)
      }
      return
    }

    const alertBtn = target.closest('[data-filter-kind]')
    if (alertBtn instanceof HTMLElement && alertBtn.dataset.filterKind) {
      filterBoardByKind(alertBtn.dataset.filterKind as BoardKindFilter)
      return
    }

    const topoNode = target.closest('[data-topo-node]')
    if (topoNode instanceof Element) {
      const nodeId = topoNode.getAttribute('data-topo-node')
      if (nodeId) {
        jumpToMember(nodeId)
      }
      return
    }

    const topoEdge = target.closest('[data-topo-filter]')
    if (topoEdge instanceof Element) {
      const filterAgent = topoEdge.getAttribute('data-topo-filter')
      const seqRaw = topoEdge.getAttribute('data-topo-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (filterAgent) {
        filterBoardByAgent(filterAgent, seq > 0 ? seq : undefined)
      } else if (seq > 0) {
        jumpToBoardSeq(seq)
      }
      return
    }

    const expandBtn = target.closest('[data-toggle-msg-seq]')
    if (expandBtn instanceof HTMLElement && expandBtn.dataset.toggleMsgSeq) {
      const seq = Number.parseInt(expandBtn.dataset.toggleMsgSeq, 10)
      if (Number.isSafeInteger(seq)) {
        if (state.expandedMsgSeqs.has(seq)) {
          state.expandedMsgSeqs.delete(seq)
        } else {
          state.expandedMsgSeqs.add(seq)
        }
        const swarm = state.snapshot?.activeSwarm
        if (swarm) renderOverview(swarm)
      }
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
      if (Number.isSafeInteger(seq) && seq > 0) {
        jumpToBoardSeq(seq)
      }
      return
    }

    const memberBtn = target.closest('[data-jump-member]')
    if (memberBtn instanceof HTMLElement && memberBtn.dataset.jumpMember) {
      jumpToMember(memberBtn.dataset.jumpMember)
      return
    }

    if (target.closest('[data-action="goto-board"]')) {
      setActiveTab('board')
    }
  }

  dom.overviewView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    handleOverviewActivation(target)
  })

  dom.overviewView.addEventListener('input', (event) => {
    const target = event.target
    if (!(target instanceof HTMLInputElement) || !target.matches('[data-topo-slider]')) return
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = [...swarm.messages].sort((a, b) => a.seq - b.seq)
    if (sorted.length < 2) return
    const idx = Number.parseInt(target.value, 10)
    if (!Number.isSafeInteger(idx)) return
    stopReplay(false)
    const clamped = Math.max(0, Math.min(sorted.length - 1, idx))
    state.replayStepIndex = clamped >= sorted.length - 1 ? null : clamped
    updateTopologyReplayInPlace(swarm)
  })

  dom.overviewView.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.matches('[data-topo-node], [data-topo-filter]')) {
      event.preventDefault()
      handleOverviewActivation(target)
    }
  })

  function getSelectorSwarms(snap: SwarmPanelSnapshot): SwarmSummaryItem[] {
    const showOthers = shouldShowOtherWorkspaces(snap)
    const items: SwarmSummaryItem[] = showOthers
      ? [...snap.recentSwarms]
      : snap.recentSwarms.filter((item) => item.matchesWorkspace)

    if (snap.activeSwarm && !items.some((item) => item.swarmId === snap.activeSwarm?.swarmId)) {
      const active = snap.activeSwarm
      items.unshift({
        swarmId: active.swarmId,
        title: active.title,
        source: active.source,
        brainRoot: active.brainRoot,
        createdAt: active.createdAt,
        updatedAtMs: active.updatedAtMs,
        isActive: active.isActive,
        matchesWorkspace: active.matchesWorkspace,
        activeWorkerCount: active.members.filter((m) => isMemberWorking(m)).length,
        totalWorkerCount: active.members.length,
        messageCount: active.totalMessageCount
      })
    }
    return items
  }

  function renderHeaderControls(): void {
    dom.refreshBtn.disabled = state.refreshing
    dom.refreshBtn.classList.toggle('is-spinning', state.refreshing)

    const snap = state.snapshot
    const active = snap?.activeSwarm ?? null
    const statusTextEl = dom.statusPill.querySelector('[data-ref="statusText"]')

    if (state.initialLoading && !snap) {
      dom.statusPill.classList.remove('is-live', 'is-finished')
      if (statusTextEl) statusTextEl.textContent = 'Loading'
      dom.sourceBadge.classList.add('is-hidden')
      dom.scopeBadge.classList.add('is-hidden')
      dom.titleEl.textContent = 'AgY Swarm'
      dom.chatPillsRow.classList.add('is-hidden')
      dom.selectorRow.classList.add('is-hidden')
      dom.returnLiveBtn.classList.add('is-hidden')
      dom.dismissFinishedBtn.classList.add('is-hidden')
      dom.tabsBar.classList.add('is-hidden')
      return
    }

    if (!snap) {
      dom.statusPill.classList.remove('is-live', 'is-finished')
      if (statusTextEl) statusTextEl.textContent = 'Error'
      dom.sourceBadge.classList.add('is-hidden')
      dom.scopeBadge.classList.add('is-hidden')
      dom.titleEl.textContent = 'AgY Swarm'
      dom.chatPillsRow.classList.add('is-hidden')
      dom.selectorRow.classList.add('is-hidden')
      dom.returnLiveBtn.classList.add('is-hidden')
      dom.dismissFinishedBtn.classList.add('is-hidden')
      dom.tabsBar.classList.add('is-hidden')
      return
    }

    const selectorItems = getSelectorSwarms(snap)
    const isFinished = Boolean(active && !active.isActive && snap.isRecentlyFinished)
    const showReturnLive = Boolean(
      active &&
        snap.selectionMode === 'manual' &&
        snap.activeSwarmId &&
        snap.activeSwarmId !== active.swarmId
    )
    const showDismissFinished = isFinished
    const showSelector =
      selectorItems.length >= 2 ||
      showReturnLive ||
      showDismissFinished ||
      (active !== null && snap.selectionMode === 'manual')

    dom.selectorRow.classList.toggle('is-hidden', !showSelector)

    if (active) {
      dom.statusPill.classList.toggle('is-live', active.isActive)
      dom.statusPill.classList.toggle('is-finished', isFinished)
      if (statusTextEl) {
        statusTextEl.textContent = active.isActive
          ? 'Live'
          : isFinished
            ? 'Finished'
            : 'Historical'
      }
      dom.sourceBadge.textContent = formatSourceBadge(active.source)
      dom.sourceBadge.classList.remove('is-hidden')
      dom.scopeBadge.classList.toggle('is-hidden', active.matchesWorkspace)
      dom.titleEl.textContent = active.title || active.swarmId
      dom.titleEl.title = active.title || active.swarmId

      dom.returnLiveBtn.classList.toggle('is-hidden', !showReturnLive)
      dom.dismissFinishedBtn.classList.toggle('is-hidden', !showDismissFinished)

      dom.tabsBar.classList.remove('is-hidden')
      for (const tab of TAB_ORDER) {
        const btn = getTabButton(tab)
        const isActive = state.activeTab === tab
        btn.classList.toggle('is-active', isActive)
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false')
        btn.setAttribute('tabindex', isActive ? '0' : '-1')
      }

      const tabCountsSig = `${active.members.length}:${active.totalMessageCount}`
      if (tabCountsSig !== state.lastTabCountsSignature) {
        state.lastTabCountsSignature = tabCountsSig
        dom.tabMembersCount.textContent = `(${active.members.length})`
        dom.tabBoardCount.textContent = `(${active.totalMessageCount})`
      }
    } else {
      dom.statusPill.classList.remove('is-live', 'is-finished')
      if (statusTextEl) statusTextEl.textContent = 'Idle'
      dom.sourceBadge.classList.add('is-hidden')
      dom.scopeBadge.classList.add('is-hidden')
      dom.titleEl.textContent = snap.workspace.displayName
        ? `AgY Swarm · ${snap.workspace.displayName}`
        : 'AgY Swarm'
      dom.titleEl.title = dom.titleEl.textContent
      dom.returnLiveBtn.classList.add('is-hidden')
      dom.dismissFinishedBtn.classList.add('is-hidden')
      dom.tabsBar.classList.add('is-hidden')
    }

    renderChatPills(snap)

    if (showSelector) {
      syncSwarmSelector(snap, selectorItems)
    }
  }

  function renderChatPills(snap: SwarmPanelSnapshot): void {
    const workspaceSwarms: SwarmSummaryItem[] = snap.recentSwarms.filter(
      (item) => item.matchesWorkspace
    )
    const active = snap.activeSwarm
    if (
      active &&
      active.matchesWorkspace &&
      !workspaceSwarms.some((item) => item.swarmId === active.swarmId)
    ) {
      workspaceSwarms.unshift({
        swarmId: active.swarmId,
        title: active.title,
        source: active.source,
        brainRoot: active.brainRoot,
        createdAt: active.createdAt,
        updatedAtMs: active.updatedAtMs,
        isActive: active.isActive,
        matchesWorkspace: active.matchesWorkspace,
        activeWorkerCount: active.members.filter((m) => isMemberWorking(m)).length,
        totalWorkerCount: active.members.length,
        messageCount: active.totalMessageCount
      })
    }

    const showPills =
      workspaceSwarms.length >= 2 ||
      (workspaceSwarms.length >= 1 && active !== null && !active.matchesWorkspace)

    dom.chatPillsRow.classList.toggle('is-hidden', !showPills)
    if (!showPills) {
      state.lastChatPillsSignature = ''
      dom.chatPillsRow.innerHTML = ''
      return
    }

    const selectedId = active?.swarmId ?? snap.selectedSwarmId ?? ''
    const signature = [
      selectedId,
      ...workspaceSwarms.map(
        (item) =>
          `${item.swarmId}:${item.title}:${item.isActive ? 1 : 0}:${item.activeWorkerCount}/${item.totalWorkerCount}:${item.messageCount}`
      )
    ].join('|')

    if (signature === state.lastChatPillsSignature) {
      return
    }
    state.lastChatPillsSignature = signature

    dom.chatPillsRow.innerHTML = workspaceSwarms
      .map((item) => {
        const isSelected = item.swarmId === selectedId
        const dotCls = item.isActive ? 'is-working' : 'is-done'
        const title = item.title || item.swarmId
        const count = item.isActive
          ? `${item.activeWorkerCount}/${item.totalWorkerCount}`
          : `${item.messageCount}`
        return `
          <button
            type="button"
            class="chat-pill ${isSelected ? 'is-active' : ''}"
            data-chat-pill="${escapeHtml(item.swarmId)}"
            title="${escapeHtml(title)} (${item.isActive ? 'Live' : 'Past'})"
          >
            <span class="phase-dot ${dotCls}"></span>
            <span class="chat-pill-title">${escapeHtml(title)}</span>
            <span class="chat-pill-count">${escapeHtml(count)}</span>
          </button>
        `
      })
      .join('')
  }

  function syncSwarmSelector(snap: SwarmPanelSnapshot, items: readonly SwarmSummaryItem[]): void {
    const selectedValue = snap.selectionMode === 'manual' ? snap.selectedSwarmId ?? '' : ''
    const showOthers = shouldShowOtherWorkspaces(snap)

    const signature = [
      selectedValue,
      snap.selectionMode,
      snap.activeSwarmId ?? '',
      snap.isRecentlyFinished ? '1' : '0',
      showOthers ? '1' : '0',
      ...items.map(
        (item) =>
          `${item.swarmId}:${item.title}:${item.isActive ? 1 : 0}:${item.matchesWorkspace ? 1 : 0}:${item.activeWorkerCount}/${item.totalWorkerCount}`
      )
    ].join('|')

    if (signature === state.lastSelectorSignature) {
      return
    }
    if (document.activeElement === dom.swarmSelect) {
      return
    }
    state.lastSelectorSignature = signature

    dom.swarmSelect.innerHTML = ''
    const autoOpt = document.createElement('option')
    autoOpt.value = ''
    autoOpt.textContent = snap.activeSwarmId
      ? 'Auto (Active Workspace Swarm)'
      : snap.isRecentlyFinished
        ? 'Auto (Recently Finished Swarm)'
        : 'Auto (No Active Swarm)'
    dom.swarmSelect.appendChild(autoOpt)

    const buildOption = (item: SwarmSummaryItem): HTMLOptionElement => {
      const opt = document.createElement('option')
      opt.value = item.swarmId
      const prefix = formatSourceBadge(item.source)
      const stateTag = item.isActive ? 'Live' : 'Past'
      const title = item.title || item.swarmId
      opt.textContent = `[${prefix} · ${stateTag}] ${title} (${item.activeWorkerCount}/${item.totalWorkerCount})`
      return opt
    }

    const wsItems = items.filter((item) => item.matchesWorkspace)
    const otherItems = items.filter((item) => !item.matchesWorkspace)

    if (wsItems.length > 0 && otherItems.length > 0) {
      const wsGroup = document.createElement('optgroup')
      wsGroup.label = 'This Workspace'
      for (const item of wsItems) wsGroup.appendChild(buildOption(item))
      dom.swarmSelect.appendChild(wsGroup)

      const otherGroup = document.createElement('optgroup')
      otherGroup.label = 'Other Workspaces'
      for (const item of otherItems) otherGroup.appendChild(buildOption(item))
      dom.swarmSelect.appendChild(otherGroup)
    } else {
      for (const item of items) {
        dom.swarmSelect.appendChild(buildOption(item))
      }
    }

    dom.swarmSelect.value = selectedValue
  }

  function renderBanners(): void {
    const warnings = state.snapshot?.warnings ?? []
    const sig = `${state.error && state.snapshot ? state.error : ''}::${warnings.join('|')}`
    if (sig === state.lastBannerSignature) {
      return
    }
    state.lastBannerSignature = sig

    const parts: string[] = []
    if (state.error && state.snapshot) {
      parts.push(`
        <div class="banner is-error" role="alert">
          <div class="banner-text">${escapeHtml(state.error)}</div>
          <button type="button" class="pill-btn" data-action="retry">Retry</button>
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

  function renderRecentSwarmCard(item: SwarmSummaryItem): string {
    const title = item.title || item.swarmId
    const statusBadge = item.isActive
      ? '<span class="badge is-success">Live</span>'
      : '<span class="badge">Past</span>'
    const wsBadge = item.matchesWorkspace ? '<span class="badge is-info">Workspace</span>' : ''
    return `
      <button type="button" class="recent-item" data-select-swarm="${escapeHtml(item.swarmId)}">
        <div class="recent-row">
          <span class="source-badge">${escapeHtml(formatSourceBadge(item.source))}</span>
          <span class="recent-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
          ${statusBadge}
        </div>
        <div class="recent-meta">
          <span>${item.activeWorkerCount}/${item.totalWorkerCount} active</span>
          <span>·</span>
          <span>${item.messageCount} msgs</span>
          <span>·</span>
          <span>${escapeHtml(formatRelativeTime(item.updatedAtMs))}</span>
          ${wsBadge}
        </div>
      </button>
    `
  }

  function renderEmpty(snap: SwarmPanelSnapshot): void {
    const showOthers = shouldShowOtherWorkspaces(snap)
    const wsSwarms = snap.recentSwarms.filter((item) => item.matchesWorkspace)
    const otherSwarms = snap.recentSwarms.filter((item) => !item.matchesWorkspace)
    const visiblePoolCount = showOthers ? wsSwarms.length + otherSwarms.length : wsSwarms.length
    const hasSearchQuery = state.historySearchQuery.trim().length > 0
    const showSearch = visiblePoolCount >= 4 || hasSearchQuery

    dom.emptySearchWrap.classList.toggle('is-hidden', !showSearch)
    if (
      dom.emptySearchInput.value !== state.historySearchQuery &&
      document.activeElement !== dom.emptySearchInput
    ) {
      dom.emptySearchInput.value = state.historySearchQuery
    }

    const sig = [
      snap.workspace.displayName ?? '',
      snap.showOtherWorkspaces ? '1' : '0',
      state.showOtherWorkspacesOverride ? '1' : '0',
      state.historySearchQuery,
      ...snap.recentSwarms.map(
        (item) =>
          `${item.swarmId}:${item.title}:${item.isActive ? 1 : 0}:${item.matchesWorkspace ? 1 : 0}:${item.activeWorkerCount}/${item.totalWorkerCount}:${item.messageCount}:${item.updatedAtMs}`
      )
    ].join('|')

    if (sig === state.lastEmptySignature) {
      return
    }
    state.lastEmptySignature = sig

    const wsName = snap.workspace.displayName ? ` in “${escapeHtml(snap.workspace.displayName)}”` : ''
    const hasVisibleSwarms = visiblePoolCount > 0

    const heroTitle = hasVisibleSwarms ? 'No Active AgY Swarm' : 'No AgY Swarm'
    const heroDesc = hasVisibleSwarms
      ? `No running AgY Swarm matched${wsName}. Start one with <code>/swarm</code> or pick a Swarm below.`
      : `No AgY Swarm found${wsName || ' in this workspace'}. Start one with <code>/swarm</code>.`

    dom.emptyHero.innerHTML = `
      <div class="card state-card">
        <div class="state-icon">${SVG_SWARM}</div>
        <h2 class="state-title">${heroTitle}</h2>
        <p class="state-desc">${heroDesc}</p>
        <button type="button" class="pill-btn" data-action="refresh">Refresh</button>
      </div>
    `

    const filteredWs = filterSwarmHistory(wsSwarms, state.historySearchQuery)
    const filteredOther = showOthers ? filterSwarmHistory(otherSwarms, state.historySearchQuery) : []
    const otherLive = filteredOther.filter((item) => item.isActive)
    const otherPast = filteredOther.filter((item) => !item.isActive)

    const crossWsHtml =
      otherLive.length > 0
        ? `
          <div class="cross-ws-card">
            <div class="cross-ws-head">
              <span>${otherLive.length === 1 ? '1 live Swarm in another workspace' : `${otherLive.length} live Swarms in other workspaces`}</span>
              <span class="badge is-success">Live</span>
            </div>
            <div class="recent-list">
              ${otherLive.map((item) => renderRecentSwarmCard(item)).join('')}
            </div>
          </div>
        `
        : ''

    const wsListHtml =
      filteredWs.length > 0
        ? `
          <div>
            <div class="section-heading"><span>This Workspace (${filteredWs.length})</span></div>
            <div class="recent-list">
              ${filteredWs.map((item) => renderRecentSwarmCard(item)).join('')}
            </div>
          </div>
        `
        : ''

    const otherPastHtml =
      otherPast.length > 0
        ? `
          <div>
            <div class="section-heading"><span>Other Workspaces (${otherPast.length})</span></div>
            <div class="recent-list">
              ${otherPast.map((item) => renderRecentSwarmCard(item)).join('')}
            </div>
          </div>
        `
        : ''

    const noMatchesHtml =
      hasSearchQuery && filteredWs.length === 0 && filteredOther.length === 0
        ? `<div class="muted-note" style="text-align:center;">No Swarms match “${escapeHtml(state.historySearchQuery.trim())}”.</div>`
        : ''

    const otherToggleHtml =
      !snap.showOtherWorkspaces && otherSwarms.length > 0
        ? `
          <div class="empty-footer-toggle">
            <button type="button" class="empty-footer-btn" data-action="toggle-other-workspaces">
              ${state.showOtherWorkspacesOverride ? 'Hide other workspaces' : `Show other workspaces (${otherSwarms.length})`}
            </button>
          </div>
        `
        : ''

    dom.emptyList.innerHTML = `${crossWsHtml}${wsListHtml}${otherPastHtml}${noMatchesHtml}${otherToggleHtml}`
  }

  function renderErrorState(message: string): void {
    dom.errorView.innerHTML = `
      <div class="card state-card" role="alert">
        <h2 class="state-title">Unable to Load Swarm</h2>
        <p class="state-desc">${escapeHtml(message)}</p>
        <button type="button" class="pill-btn is-primary" data-action="retry">Retry</button>
      </div>
    `
  }

  function resolveReplayGraphState(swarm: SwarmDetail): {
    sortedMsgs: BoardMessage[]
    hasReplay: boolean
    isPinnedLive: boolean
    effectiveIdx: number
    currentSeq: number | null
    lastSeq: number | null
    graph: HandoffGraph
  } {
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
    const graph = buildHandoffGraph(swarm.members, sortedMsgs, cutoffSeq)
    const currentSeq = sortedMsgs.length > 0 ? sortedMsgs[effectiveIdx].seq : null
    const lastSeq = sortedMsgs.length > 0 ? sortedMsgs[lastIdx].seq : null
    return {
      sortedMsgs,
      hasReplay,
      isPinnedLive,
      effectiveIdx,
      currentSeq,
      lastSeq,
      graph
    }
  }

  function buildTopologySvgHtml(graph: HandoffGraph): string {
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
        const marker = edge.isLatest ? 'url(#agy-arrow-latest)' : 'url(#agy-arrow)'
        const title = `${edge.from} → ${edge.to} (${edge.count}×, latest #${edge.lastSeq})`
        const countPill =
          edge.count > 1 || edge.isLatest
            ? `
              <rect class="topo-edge-count-bg" x="${(geom.labelX - 9).toFixed(1)}" y="${(geom.labelY - 6).toFixed(1)}" width="18" height="12" rx="6" />
              <text class="topo-edge-count" x="${geom.labelX.toFixed(1)}" y="${geom.labelY.toFixed(1)}">${edge.count}</text>
            `
            : ''
        return `
          <g class="topo-edge" role="button" tabindex="0" data-topo-filter="${escapeHtml(filterTarget)}" data-topo-seq="${edge.lastSeq}" aria-label="${escapeHtml(title)}">
            <title>${escapeHtml(title)}</title>
            <path class="topo-edge-hit" d="${geom.d}" />
            <path class="topo-edge-line ${edge.isLatest ? 'is-latest' : ''}" d="${geom.d}" marker-end="${marker}" />
            ${countPill}
          </g>
        `
      })
      .join('')

    const nodesSvg = graph.nodes
      .map((node) => {
        const r = node.isCoordinator ? 14 : 11
        const labelY = node.y > graph.height - 28 ? node.y - r - 5 : node.y + r + 11
        const initial = (node.label.trim().charAt(0) || '?').toUpperCase()
        const shortLabel = truncateLabel(node.label, 14)
        const title = `${node.label} (${node.role} · ${node.phase})`
        const coordRing = node.isCoordinator
          ? `<circle class="topo-node-ring" cx="${node.x}" cy="${node.y}" r="${r + 3.5}" />`
          : ''
        return `
          <g class="topo-node" role="button" tabindex="0" data-topo-node="${escapeHtml(node.id)}" aria-label="${escapeHtml(title)}">
            <title>${escapeHtml(title)}</title>
            ${coordRing}
            <circle class="topo-node-circle is-${node.phase}" cx="${node.x}" cy="${node.y}" r="${r}" />
            <text class="topo-node-initial" x="${node.x}" y="${node.y}">${escapeHtml(initial)}</text>
            <text class="topo-node-label" x="${node.x}" y="${labelY.toFixed(1)}">${escapeHtml(shortLabel)}</text>
          </g>
        `
      })
      .join('')

    return `
      <svg class="topo-svg" viewBox="0 0 ${graph.width} ${graph.height}" role="img" aria-label="Swarm topology and mention handoffs">
        <defs>
          <marker id="agy-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--orca-muted-foreground, #9ca3af)" />
          </marker>
          <marker id="agy-arrow-latest" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
            <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--orca-primary, #3b82f6)" />
          </marker>
        </defs>
        ${edgesSvg}
        ${nodesSvg}
      </svg>
    `
  }

  function buildTopologyHandoffsHtml(graph: HandoffGraph): string {
    if (graph.recentHandoffs.length === 0) {
      return '<div class="muted-note">No @mention handoffs recorded up to this step.</div>'
    }
    return `
      <div class="topo-handoffs-list">
        ${graph.recentHandoffs
          .map((h) => {
            const filterTarget = h.to === 'coordinator' && h.from !== 'coordinator' ? h.from : h.to
            return `
              <button
                type="button"
                class="topo-handoff-btn"
                data-topo-filter="${escapeHtml(filterTarget)}"
                data-topo-seq="${h.seq}"
                title="Inspect ${escapeHtml(h.from)} → ${escapeHtml(h.to)} (#${h.seq}) on Board"
              >
                <span class="topo-handoff-route">${escapeHtml(h.from)} → ${escapeHtml(h.to)}</span>
                <span class="topo-handoff-seq">#${h.seq}</span>
              </button>
            `
          })
          .join('')}
      </div>
    `
  }

  function buildTopologyCaptionHtml(graph: HandoffGraph, isPinnedLive: boolean): string {
    if (isPinnedLive || !graph.latestMessage) {
      return ''
    }
    const msg = graph.latestMessage
    const firstLine = msg.text.replace(/\s+/g, ' ').trim()
    const preview = truncateLabel(firstLine, 72)
    return `#${msg.seq} · ${escapeHtml(msg.agent)}${msg.kind !== 'message' ? ` (${escapeHtml(msg.kind)})` : ''}${preview ? `: ${escapeHtml(preview)}` : ''}`
  }

  function updateTopologyReplayInPlace(swarm: SwarmDetail): void {
    const card = dom.overviewView.querySelector('[data-topo-card]')
    if (!(card instanceof HTMLElement)) {
      return
    }
    const { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, currentSeq, lastSeq, graph } =
      resolveReplayGraphState(swarm)
    const edgeCount = graph.edges.reduce((sum, e) => sum + e.count, 0)
    const summaryLabel = `${graph.nodes.length} nodes · ${edgeCount} handoff${edgeCount === 1 ? '' : 's'}`

    const summaryEl = card.querySelector('[data-topo-summary]')
    if (summaryEl) {
      summaryEl.textContent = `${summaryLabel} ▾`
    }

    const svgHost = card.querySelector('[data-topo-svg-host]')
    if (svgHost) {
      svgHost.innerHTML = buildTopologySvgHtml(graph)
    }

    const handoffsHost = card.querySelector('[data-topo-handoffs-host]')
    if (handoffsHost) {
      handoffsHost.innerHTML = buildTopologyHandoffsHtml(graph)
    }

    const captionEl = card.querySelector('[data-topo-caption]')
    if (captionEl instanceof HTMLElement) {
      const captionHtml = buildTopologyCaptionHtml(graph, isPinnedLive)
      captionEl.innerHTML = captionHtml
      captionEl.classList.toggle('is-hidden', !captionHtml)
    }

    if (hasReplay) {
      const playBtn = card.querySelector('[data-topo-play]')
      if (playBtn instanceof HTMLButtonElement) {
        playBtn.textContent = state.replayPlaying ? 'Pause' : 'Play'
        playBtn.setAttribute('aria-pressed', state.replayPlaying ? 'true' : 'false')
      }

      const slider = card.querySelector('[data-topo-slider]')
      if (slider instanceof HTMLInputElement) {
        slider.max = String(sortedMsgs.length - 1)
        if (document.activeElement !== slider || state.replayPlaying || isPinnedLive) {
          slider.value = String(effectiveIdx)
        }
      }

      const stepLabel = card.querySelector('[data-topo-step-label]')
      if (stepLabel && currentSeq !== null && lastSeq !== null) {
        stepLabel.textContent = `#${currentSeq} / #${lastSeq}`
      }

      const liveBtn = card.querySelector('[data-topo-live]')
      if (liveBtn instanceof HTMLButtonElement) {
        liveBtn.setAttribute('aria-pressed', isPinnedLive ? 'true' : 'false')
      }
    }
  }

  function renderTopologyCard(swarm: SwarmDetail): string {
    const { sortedMsgs, hasReplay, isPinnedLive, effectiveIdx, currentSeq, lastSeq, graph } =
      resolveReplayGraphState(swarm)
    if (graph.nodes.length === 0) {
      return ''
    }

    const collapsed = state.topologyCollapsed
    const edgeCount = graph.edges.reduce((sum, e) => sum + e.count, 0)
    const summaryLabel = `${graph.nodes.length} nodes · ${edgeCount} handoff${edgeCount === 1 ? '' : 's'}`

    if (collapsed) {
      return `
        <div class="card topo-card" data-topo-card="true">
          <button type="button" class="topo-toggle-btn" data-toggle-topology="true" aria-expanded="false">
            <span>Topology &amp; Handoffs</span>
            <span data-topo-summary>${escapeHtml(summaryLabel)} ▸</span>
          </button>
        </div>
      `
    }

    const replayBarHtml =
      hasReplay && currentSeq !== null && lastSeq !== null
        ? `
          <div class="topo-replay-bar">
            <button type="button" class="mini-btn" data-topo-play="true" aria-pressed="${state.replayPlaying ? 'true' : 'false'}" title="Play or pause handoff replay">${state.replayPlaying ? 'Pause' : 'Play'}</button>
            <input
              type="range"
              class="topo-replay-slider"
              data-topo-slider="true"
              min="0"
              max="${sortedMsgs.length - 1}"
              step="1"
              value="${effectiveIdx}"
              aria-label="Replay Swarm handoffs"
            />
            <span class="topo-replay-label" data-topo-step-label="true">#${currentSeq} / #${lastSeq}</span>
            <button type="button" class="mini-btn" data-topo-live="true" aria-pressed="${isPinnedLive ? 'true' : 'false'}" title="Jump to latest handoff">Live</button>
          </div>
        `
        : ''

    const captionHtml = buildTopologyCaptionHtml(graph, isPinnedLive)

    return `
      <div class="card topo-card" data-topo-card="true">
        <button type="button" class="topo-toggle-btn" data-toggle-topology="true" aria-expanded="true">
          <span>Topology &amp; Handoffs</span>
          <span data-topo-summary>${escapeHtml(summaryLabel)} ▾</span>
        </button>
        ${replayBarHtml}
        <div class="topo-replay-caption ${captionHtml ? '' : 'is-hidden'}" data-topo-caption="true">${captionHtml}</div>
        <div class="topo-svg-wrap" data-topo-svg-host="true">
          ${buildTopologySvgHtml(graph)}
        </div>
        <div data-topo-handoffs-host="true">
          ${buildTopologyHandoffsHtml(graph)}
        </div>
      </div>
    `
  }

  function buildScreenshotMediaHtml(swarmId: string, item: { seq: number; path: string; caption: string }): string {
    const entry = state.screenshots.get(screenshotKey(swarmId, item.path))
    if (!entry || entry.loading) {
      return '<div class="skeleton-block" style="width:100%;height:100%;border-radius:0;"></div>'
    }
    if (entry.dataUrl && isSafeImageDataUrl(entry.dataUrl)) {
      return `<img class="screenshot-thumb" src="${escapeHtml(entry.dataUrl)}" alt="${escapeHtml(item.caption || `Screenshot #${item.seq}`)}" />`
    }
    return `
      <div class="screenshot-placeholder">
        <span>${escapeHtml(entry.error || 'Preview unavailable')}</span>
        <span class="link-btn" data-retry-screenshot="${escapeHtml(item.path)}">Retry</span>
      </div>
    `
  }

  function buildScreenshotsGridHtml(swarm: SwarmDetail): string {
    const screenshots = swarm.screenshots ?? []
    return screenshots
      .map((item, idx) => {
        const mediaHtml = buildScreenshotMediaHtml(swarm.swarmId, item)

        const relTime = item.time ? formatRelativeTime(item.time) : ''
        const captionHtml = item.caption
          ? `<div class="screenshot-caption" title="${escapeHtml(item.caption)}">${escapeHtml(item.caption)}</div>`
          : ''

        return `
          <div class="screenshot-tile">
            <button type="button" class="screenshot-thumb-btn" data-open-screenshot="${idx}" title="Inspect screenshot #${item.seq}">
              ${mediaHtml}
            </button>
            <div class="screenshot-meta">
              <button type="button" class="tok-seq" data-seq="${item.seq}" title="Jump to #${item.seq} on Board">#${item.seq}</button>
              <span class="screenshot-agent" title="${escapeHtml(item.agent)}">${escapeHtml(item.agent)}</span>
              ${relTime ? `<span style="margin-left:auto;">${escapeHtml(relTime)}</span>` : ''}
            </div>
            ${captionHtml}
          </div>
        `
      })
      .join('')
  }

  function renderScreenshotsCard(swarm: SwarmDetail): string {
    const screenshots = swarm.screenshots ?? []
    if (screenshots.length === 0) {
      return ''
    }
    return `
      <div class="card screenshots-card" data-screenshots-card="true">
        <div class="section-heading" style="margin-bottom:0;">
          <span>Screenshots Timeline</span>
          <span>${screenshots.length}</span>
        </div>
        <div class="screenshots-grid" data-screenshots-grid="true">
          ${buildScreenshotsGridHtml(swarm)}
        </div>
      </div>
    `
  }

  function updateScreenshotsInPlace(targetPath?: string): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm || state.activeTab !== 'overview') return
    const grid = dom.overviewView.querySelector('[data-screenshots-grid]')
    if (!(grid instanceof HTMLElement)) return
    if (targetPath) {
      const screenshots = swarm.screenshots ?? []
      let updatedAny = false
      for (let idx = 0; idx < screenshots.length; idx += 1) {
        const item = screenshots[idx]
        if (item.path !== targetPath) continue
        const btn = grid.querySelector(`[data-open-screenshot="${idx}"]`)
        if (btn instanceof HTMLElement) {
          btn.innerHTML = buildScreenshotMediaHtml(swarm.swarmId, item)
          updatedAny = true
        }
      }
      if (updatedAny) return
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
    const { swarmId, item } = lb
    const entry = state.screenshots.get(screenshotKey(swarmId, item.path))
    let bodyHtml = ''
    if (!entry || entry.loading) {
      bodyHtml = '<div class="skeleton-block" style="width:260px;height:180px;"></div>'
    } else if (entry.dataUrl && isSafeImageDataUrl(entry.dataUrl)) {
      bodyHtml = `<img class="lightbox-img" src="${escapeHtml(entry.dataUrl)}" alt="${escapeHtml(item.caption || `Screenshot #${item.seq}`)}" />`
    } else {
      bodyHtml = `
        <div class="screenshot-placeholder">
          <span>${escapeHtml(entry.error || 'Unable to load screenshot')}</span>
          <button type="button" class="pill-btn" data-retry-screenshot="${escapeHtml(item.path)}">Retry</button>
        </div>
      `
    }

    const relTime = item.time ? formatRelativeTime(item.time) : ''
    dom.lightbox.innerHTML = `
      <div class="lightbox-dialog">
        <div class="lightbox-head">
          <div class="lightbox-meta">
            <button type="button" class="tok-seq" data-seq="${item.seq}" title="Jump to #${item.seq} on Board">#${item.seq}</button>
            <span class="screenshot-agent">${escapeHtml(item.agent)}</span>
            ${relTime ? `<span>· ${escapeHtml(relTime)}</span>` : ''}
          </div>
          <button type="button" class="icon-btn" data-close-lightbox="true" aria-label="Close screenshot preview" title="Close (Esc)">×</button>
        </div>
        <div class="lightbox-body">${bodyHtml}</div>
        ${item.caption ? `<div class="lightbox-caption">${escapeHtml(item.caption)}</div>` : ''}
      </div>
    `
    dom.lightbox.classList.remove('is-hidden')
  }

  function renderOverview(swarm: SwarmDetail): void {
    const highlights = swarm.messages.slice(-3).reverse()
    const escalateMsgs = swarm.messages.filter((m) => m.kind === 'escalate')
    const stallMsgs = swarm.messages.filter((m) => m.kind === 'stall')
    const screenshots = swarm.screenshots ?? []

    const expandedHighlights = highlights
      .filter((m) => state.expandedMsgSeqs.has(m.seq))
      .map((m) => m.seq)
      .join(',')

    const sig = [
      swarm.swarmId,
      swarm.title,
      swarm.updatedAtMs,
      swarm.totalMessageCount,
      swarm.plan?.goalTitle ?? '',
      swarm.plan?.goalLine ?? '',
      (swarm.plan?.threads ?? []).map((t) => `${t.id}:${t.title}:${t.tasks.join(',')}`).join(';'),
      swarm.members.map((m) => `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}`).join(';'),
      swarm.narrator?.updatedAt ?? '',
      swarm.narrator?.headline ?? '',
      swarm.narrator?.summary ?? '',
      escalateMsgs.map((m) => m.seq).join(','),
      stallMsgs.map((m) => m.seq).join(','),
      swarm.messages.map((m) => `${m.seq}:${m.agent}:${m.mentions.join(',')}`).join(';'),
      screenshots.map((s) => `${s.seq}:${s.agent}:${s.path}:${s.caption}:${s.time}`).join(';'),
      highlights.map((m) => `${m.seq}:${m.kind}:${m.text.length}:${m.time}`).join(';'),
      expandedHighlights,
      state.topologyCollapsed ? '1' : '0'
    ].join('|')

    if (sig === state.lastOverviewSignature) {
      if (screenshots.length > 0) {
        ensureScreenshotsLoaded(swarm)
      }
      return
    }
    state.lastOverviewSignature = sig

    const progress = computePhaseProgress(swarm.plan, swarm.members)
    const goalTitle = swarm.plan?.goalTitle || swarm.title || swarm.swarmId
    const goalLine = swarm.plan?.goalLine || ''

    const alertParts: string[] = []
    if (escalateMsgs.length > 0) {
      const latest = escalateMsgs[escalateMsgs.length - 1]
      alertParts.push(`
        <button type="button" class="alert-banner-btn is-danger" data-filter-kind="escalate">
          <span class="banner-text"><strong>${escalateMsgs.length} escalate</strong> · latest by ${escapeHtml(latest.agent)} (#${latest.seq})</span>
          <span class="alert-banner-cta">Inspect →</span>
        </button>
      `)
    }
    if (stallMsgs.length > 0) {
      const latest = stallMsgs[stallMsgs.length - 1]
      alertParts.push(`
        <button type="button" class="alert-banner-btn is-warn" data-filter-kind="stall">
          <span class="banner-text"><strong>${stallMsgs.length} stall</strong> · latest by ${escapeHtml(latest.agent)} (#${latest.seq})</span>
          <span class="alert-banner-cta">Inspect →</span>
        </button>
      `)
    }
    const alertsHtml = alertParts.join('')

    const goalHtml = `
      <div class="card">
        <div class="section-heading">
          <span>Goal</span>
          <span>${escapeHtml(formatRelativeTime(swarm.updatedAtMs))}</span>
        </div>
        <h3 class="goal-title">${escapeHtml(goalTitle)}</h3>
        ${goalLine ? `<p class="goal-line">${escapeHtml(goalLine)}</p>` : ''}
      </div>
    `

    const metricsHtml = `
      <div class="metrics-grid">
        <div class="metric-pill">
          <div class="metric-value is-working">${progress.workingMembers}</div>
          <div class="metric-label">Working</div>
        </div>
        <div class="metric-pill">
          <div class="metric-value is-waiting">${progress.waitingMembers}</div>
          <div class="metric-label">Waiting</div>
        </div>
        <div class="metric-pill">
          <div class="metric-value">${progress.doneMembers}</div>
          <div class="metric-label">Done / Killed</div>
        </div>
        <div class="metric-pill">
          <div class="metric-value">${swarm.totalMessageCount}</div>
          <div class="metric-label">Messages</div>
        </div>
      </div>
    `

    const topologyHtml = renderTopologyCard(swarm)

    const threadsHtml =
      progress.threads.length > 0
        ? `
          <div>
            <div class="section-heading">
              <span>Phases &amp; Threads</span>
              <span>${progress.completedThreads}/${progress.totalThreads} done</span>
            </div>
            <div class="thread-list">
              ${progress.threads
                .map((thread) => {
                  const status = threadStatusBadge(thread.status)
                  const chips = thread.members
                    .map((member) => {
                      const phaseCls = `is-${classifyMemberPhase(member)}`
                      return `
                        <button type="button" class="member-chip" data-jump-member="${escapeHtml(member.name)}" title="Open ${escapeHtml(member.name)} transcript">
                          <span class="phase-dot ${phaseCls}"></span>
                          <span>${escapeHtml(member.name)}</span>
                        </button>
                      `
                    })
                    .join('')
                  return `
                    <div class="card thread-card">
                      <div class="thread-head">
                        <span class="thread-title">${escapeHtml(thread.title || thread.id)}</span>
                        <span class="badge ${status.cls}">${escapeHtml(status.label)} · ${thread.doneCount}/${thread.totalCount}</span>
                      </div>
                      ${thread.goal ? `<p class="goal-line">${escapeHtml(thread.goal)}</p>` : ''}
                      <div class="progress-track">
                        <div class="progress-fill ${thread.status === 'done' ? 'is-done' : ''}" style="width: ${Math.max(0, Math.min(100, thread.percent))}%"></div>
                      </div>
                      ${chips ? `<div class="chip-row">${chips}</div>` : ''}
                    </div>
                  `
                })
                .join('')}
            </div>
          </div>
        `
        : ''

    const narratorHeadline = swarm.narrator?.headline?.trim() ?? ''
    const narratorSummary = swarm.narrator?.summary?.trim() ?? ''
    const narratorUpdated = swarm.narrator?.updatedAt
      ? formatRelativeTime(swarm.narrator.updatedAt)
      : ''
    const narratorHtml =
      narratorHeadline || narratorSummary
        ? `
          <div class="card">
            <div class="section-heading">
              <span>Narrator</span>
              ${narratorUpdated ? `<span>${escapeHtml(narratorUpdated)}</span>` : ''}
            </div>
            ${narratorHeadline ? `<div class="goal-title">${escapeHtml(narratorHeadline)}</div>` : ''}
            ${narratorSummary ? `<p class="goal-line">${escapeHtml(narratorSummary)}</p>` : ''}
          </div>
        `
        : ''

    const screenshotsHtml = renderScreenshotsCard(swarm)

    const highlightsHtml = `
      <div>
        <div class="section-heading">
          <span>Latest Board Highlights</span>
          <button type="button" class="link-btn" data-action="goto-board">View all →</button>
        </div>
        ${
          highlights.length > 0
            ? `<div class="board-list">${highlights.map((msg) => renderBoardMessageCard(msg)).join('')}</div>`
            : '<div class="card muted-note">No board messages yet.</div>'
        }
      </div>
    `

    dom.overviewView.innerHTML = `${alertsHtml}${goalHtml}${metricsHtml}${topologyHtml}${threadsHtml}${narratorHtml}${screenshotsHtml}${highlightsHtml}`

    if (screenshots.length > 0) {
      ensureScreenshotsLoaded(swarm)
    }
  }

  function renderMembersPhasePills(members: readonly SwarmMember[]): void {
    const counts: Record<MemberPhaseFilter, number> = {
      all: members.length,
      working: 0,
      waiting: 0,
      done: 0
    }
    for (const member of members) {
      const cat = classifyMemberPhase(member)
      if (cat === 'working') counts.working += 1
      else if (cat === 'waiting') counts.waiting += 1
      else if (cat === 'done') counts.done += 1
    }

    const sig = `${state.membersPhaseFilter}:${counts.all}:${counts.working}:${counts.waiting}:${counts.done}`
    if (sig === state.lastMembersPhasePillsSignature) {
      return
    }
    state.lastMembersPhasePillsSignature = sig

    dom.membersPhasePills.innerHTML = MEMBER_PHASE_OPTIONS.map((opt) => {
      const activeCls = state.membersPhaseFilter === opt.id ? 'is-active' : ''
      const count = counts[opt.id]
      return `<button type="button" class="filter-chip ${activeCls}" data-phase-filter="${opt.id}" aria-pressed="${state.membersPhaseFilter === opt.id ? 'true' : 'false'}">${opt.label} (${count})</button>`
    }).join('')
  }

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

    renderMembersPhasePills(swarm.members)

    const tailSeq =
      swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1].seq : 0

    const query = state.membersSearchQuery.trim().toLowerCase()
    const filtered = swarm.members.filter((member) => {
      if (state.membersPhaseFilter !== 'all') {
        const cat = classifyMemberPhase(member)
        if (cat !== state.membersPhaseFilter) return false
      }
      if (!query) return true
      const modelLabel = formatModelLabel(member.model).toLowerCase()
      const wsBase = decodeWorkspaceBasename(member.workspacePath).toLowerCase()
      return (
        member.name.toLowerCase().includes(query) ||
        member.role.toLowerCase().includes(query) ||
        member.model.toLowerCase().includes(query) ||
        modelLabel.includes(query) ||
        member.wakeMode.toLowerCase().includes(query) ||
        member.workspaceMode.toLowerCase().includes(query) ||
        wsBase.includes(query)
      )
    })

    const sorted = [...filtered].sort((a, b) => {
      const diff =
        memberSortWeight(a.phase, a.killed, a.role) -
        memberSortWeight(b.phase, b.killed, b.role)
      return diff !== 0 ? diff : a.name.localeCompare(b.name)
    })

    const expandedEntry = state.expandedMember
      ? state.transcripts.get(transcriptKey(swarm.swarmId, state.expandedMember))
      : undefined
    const expandedSteps = expandedEntry?.data?.steps ?? []
    const lastStep = expandedSteps.length > 0 ? expandedSteps[expandedSteps.length - 1] : null

    const sig = [
      swarm.swarmId,
      tailSeq,
      state.expandedMember ?? '',
      state.showTranscriptThinking ? '1' : '0',
      state.transcriptExpanded ? '1' : '0',
      state.transcriptCopiedFeedback ? '1' : '0',
      expandedEntry
        ? `${expandedEntry.loading ? 1 : 0}:${expandedEntry.error ?? ''}:${expandedSteps.length}:${expandedEntry.data?.truncatedFromTail ? 1 : 0}:${lastStep?.stepIndex ?? 0}:${lastStep?.status ?? ''}:${lastStep?.summary.length ?? 0}`
        : 'none',
      sorted
        .map(
          (m) =>
            `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.wakeMode}:${m.workspaceMode}:${m.workspacePath ?? ''}:${m.waitSince}:${m.lastReadSeq}`
        )
        .join(';')
    ].join('|')

    if (sig === state.lastMembersListSignature) {
      return
    }
    state.lastMembersListSignature = sig

    if (swarm.members.length === 0) {
      dom.membersList.innerHTML =
        '<div class="card muted-note">No members registered in this Swarm.</div>'
      return
    }

    if (sorted.length === 0) {
      dom.membersList.innerHTML =
        '<div class="card muted-note">No members match the current filter.</div>'
      return
    }

    const prevMainScroll = dom.main.scrollTop
    const existingTranscriptScrolls = new Map<string, number>()
    dom.membersList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        existingTranscriptScrolls.set(el.dataset.transcriptScroll, el.scrollTop)
      }
    })

    dom.membersList.innerHTML = sorted
      .map((member) => renderMemberCard(swarm.swarmId, member, tailSeq))
      .join('')

    dom.membersList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        const saved = existingTranscriptScrolls.get(el.dataset.transcriptScroll)
        if (typeof saved === 'number') {
          el.scrollTop = saved
        }
      }
    })
    dom.main.scrollTop = prevMainScroll
  }

  function renderMemberCard(swarmId: string, member: SwarmMember, tailSeq: number): string {
    const phaseCat = classifyMemberPhase(member)
    const phaseLabel = member.killed ? 'killed' : member.phase
    const phaseBadgeCls =
      phaseCat === 'working' ? 'is-success' : phaseCat === 'waiting' ? 'is-warn' : ''

    const modelLabel = formatModelLabel(member.model)
    const wsBase = decodeWorkspaceBasename(member.workspacePath)
    const wsDecodedFull = member.workspacePath ? safeDecodeUriComponent(member.workspacePath) : ''
    const isExpanded = state.expandedMember === member.name
    const unread = tailSeq > member.lastReadSeq ? tailSeq - member.lastReadSeq : 0
    const waitLabel = member.waitSince > 0 ? formatWaitSince(member.waitSince) : ''

    const drawerHtml = isExpanded ? renderTranscriptDrawer(swarmId, member.name) : ''

    return `
      <div class="card member-card" data-member-card="${escapeHtml(member.name)}">
        <div class="member-header">
          <button type="button" class="member-toggle" data-toggle-member="${escapeHtml(member.name)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
            <div class="member-row">
              <span class="phase-dot is-${phaseCat}"></span>
              <span class="member-name" title="${escapeHtml(member.name)}">${escapeHtml(member.name)}</span>
              <span class="badge">${escapeHtml(member.role || 'worker')}</span>
              <span class="badge ${phaseBadgeCls}">${escapeHtml(phaseLabel)}</span>
              ${unread > 0 ? `<span class="badge is-warn" title="Unread board messages">+${unread} unread</span>` : ''}
              <span class="member-chevron">${isExpanded ? '▾' : '▸'}</span>
            </div>
            <div class="member-meta">
              ${modelLabel ? `<span class="mono-tag" title="${escapeHtml(member.model)}">${escapeHtml(modelLabel)}</span>` : ''}
              <span class="badge">${escapeHtml(member.workspaceMode || 'inherit')}</span>
              ${member.wakeMode ? `<span class="badge">wake: ${escapeHtml(member.wakeMode)}</span>` : ''}
              ${member.workspacePath ? `<span class="mono-tag" title="${escapeHtml(wsDecodedFull)}">${escapeHtml(wsBase)}</span>` : ''}
              <span>read #${member.lastReadSeq}</span>
              ${waitLabel ? `<span>· ${escapeHtml(waitLabel)}</span>` : ''}
            </div>
          </button>
          <button type="button" class="member-board-btn" data-member-board="${escapeHtml(member.name)}" title="Filter Board by ${escapeHtml(member.name)}">Board</button>
        </div>
        ${drawerHtml}
      </div>
    `
  }

  function renderTranscriptDrawer(swarmId: string, memberName: string): string {
    const key = transcriptKey(swarmId, memberName)
    const entry = state.transcripts.get(key)
    const escapedName = escapeHtml(memberName)
    const hasSteps = Boolean(entry?.data && entry.data.steps.length > 0)

    let bodyHtml = ''
    if (!entry || entry.loading) {
      bodyHtml = `
        <div class="skeleton-stack">
          <div class="skeleton-block" style="height: 36px;"></div>
          <div class="skeleton-block" style="height: 36px;"></div>
        </div>
      `
    } else if (entry.error && (!entry.data || entry.data.steps.length === 0)) {
      bodyHtml = `
        <div class="banner is-error">
          <div class="banner-text">${escapeHtml(entry.error)}</div>
          <button type="button" class="pill-btn" data-refresh-transcript="${escapedName}">Retry</button>
        </div>
      `
    } else if (!entry.data || entry.data.steps.length === 0) {
      bodyHtml = '<div class="muted-note">No transcript steps recorded yet.</div>'
    } else {
      const steps = entry.data.steps
      bodyHtml = `
        ${entry.data.truncatedFromTail ? '<div class="muted-note">Showing tail window (latest steps from last 64 KiB).</div>' : ''}
        <div class="transcript-steps ${state.transcriptExpanded ? 'is-expanded' : ''}" data-transcript-scroll="${escapedName}">
          ${steps.map((step) => renderTranscriptStep(step)).join('')}
        </div>
      `
    }

    return `
      <div class="transcript-drawer">
        <div class="transcript-head">
          <span class="transcript-title">Live Transcript</span>
          <div class="transcript-actions">
            <button type="button" class="mini-btn" data-action="toggle-thinking" aria-pressed="${state.showTranscriptThinking ? 'true' : 'false'}" title="Toggle thinking preview">Thinking</button>
            <button type="button" class="mini-btn" data-action="toggle-transcript-height" aria-pressed="${state.transcriptExpanded ? 'true' : 'false'}" title="Toggle transcript drawer height">${state.transcriptExpanded ? 'Compact' : 'Expand'}</button>
            ${hasSteps ? `<button type="button" class="mini-btn" data-copy-transcript="${escapedName}" title="Copy transcript">${SVG_COPY}<span>${state.transcriptCopiedFeedback ? 'Copied' : 'Copy'}</span></button>` : ''}
            <button type="button" class="icon-btn" data-refresh-transcript="${escapedName}" title="Refresh transcript" aria-label="Refresh transcript">${SVG_REFRESH}</button>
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
    const statusCls =
      step.status === 'error' || step.status === 'failed'
        ? 'is-danger'
        : step.status === 'running'
          ? 'is-success'
          : ''

    return `
      <div class="step-item">
        <div class="step-meta">
          <span class="msg-seq">#${step.stepIndex}</span>
          <span class="badge">${escapeHtml(step.type || step.source || 'step')}</span>
          ${step.status ? `<span class="badge ${statusCls}">${escapeHtml(step.status)}</span>` : ''}
          ${model ? `<span>${escapeHtml(model)}</span>` : ''}
          ${tokens ? `<span>${escapeHtml(tokens)}</span>` : ''}
          ${rel ? `<span style="margin-left:auto;">${escapeHtml(rel)}</span>` : ''}
        </div>
        ${step.summary ? `<div class="step-summary">${escapeHtml(step.summary)}</div>` : ''}
        ${state.showTranscriptThinking && step.thinkingPreview ? `<div class="step-thinking">${escapeHtml(step.thinkingPreview)}</div>` : ''}
      </div>
    `
  }

  function renderBoardControls(): void {
    if (
      dom.boardSearchInput.value !== state.searchQuery &&
      document.activeElement !== dom.boardSearchInput
    ) {
      dom.boardSearchInput.value = state.searchQuery
    }
    dom.boardAutoScrollBtn.setAttribute('aria-pressed', state.autoScroll ? 'true' : 'false')
    const nextCopyText = state.copiedFeedback ? 'Copied' : 'Copy'
    if (dom.boardCopyLabel.textContent !== nextCopyText) {
      dom.boardCopyLabel.textContent = nextCopyText
    }
  }

  function renderBoardKindChips(): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.boardKindChips.innerHTML = ''
      state.lastKindChipsSignature = ''
      return
    }

    const counts: Record<BoardKindFilter, number> = {
      all: swarm.messages.length,
      brief: 0,
      done: 0,
      stall: 0,
      escalate: 0,
      message: 0
    }
    for (const msg of swarm.messages) {
      counts[msg.kind] = (counts[msg.kind] ?? 0) + 1
    }

    const sig = `${state.filterKind}:${counts.all}:${counts.brief}:${counts.done}:${counts.stall}:${counts.escalate}`
    if (sig === state.lastKindChipsSignature) {
      return
    }
    state.lastKindChipsSignature = sig

    dom.boardKindChips.innerHTML = BOARD_KIND_OPTIONS.map((kind) => {
      const isActive = state.filterKind === kind
      const count = counts[kind]
      const label = kind === 'all' ? 'All' : count > 0 ? `${kind} (${count})` : kind
      return `<button type="button" class="filter-chip ${isActive ? 'is-active' : ''}" data-kind-filter="${kind}" aria-pressed="${isActive ? 'true' : 'false'}">${escapeHtml(label)}</button>`
    }).join('')
  }

  function renderBoardChips(): void {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.boardChips.innerHTML = ''
      state.lastChipsSignature = ''
      return
    }

    const agents: string[] = ['all']
    const seen = new Set<string>(['all'])
    for (const member of swarm.members) {
      if (!seen.has(member.name)) {
        seen.add(member.name)
        agents.push(member.name)
      }
    }
    for (const msg of swarm.messages) {
      if (msg.agent && !seen.has(msg.agent)) {
        seen.add(msg.agent)
        agents.push(msg.agent)
      }
      for (const mention of msg.mentions) {
        if (mention && !seen.has(mention) && mention.toLowerCase() !== 'all') {
          seen.add(mention)
          agents.push(mention)
        }
      }
    }

    if (state.filterAgent !== 'all' && !seen.has(state.filterAgent)) {
      state.filterAgent = 'all'
    }

    const sig = `${state.filterAgent}::${agents.join(',')}`
    if (sig === state.lastChipsSignature) {
      return
    }
    state.lastChipsSignature = sig

    dom.boardChips.innerHTML = agents
      .map((agent) => {
        const activeCls = state.filterAgent === agent ? 'is-active' : ''
        const label = agent === 'all' ? 'All agents' : agent
        return `<button type="button" class="filter-chip ${activeCls}" data-agent-filter="${escapeHtml(agent)}" aria-pressed="${state.filterAgent === agent ? 'true' : 'false'}">${escapeHtml(label)}</button>`
      })
      .join('')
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
    const tailSeq =
      swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1].seq : 0
    const newVisibleCount =
      prevTailSeq > 0 ? filtered.filter((msg) => msg.seq > prevTailSeq).length : 0
    const hasNewMessages = tailSeq > prevTailSeq
    state.lastRenderedBoardTailSeq = tailSeq

    const expandedVisible = filtered
      .filter((msg) => state.expandedMsgSeqs.has(msg.seq))
      .map((msg) => msg.seq)
      .join(',')

    const sig = [
      swarm.swarmId,
      swarm.messagesTruncated ? '1' : '0',
      swarm.totalMessageCount,
      state.filterAgent,
      state.filterKind,
      state.searchQuery,
      expandedVisible,
      filtered
        .map((m) => `${m.seq}:${m.agent}:${m.kind}:${m.truncated ? 1 : 0}:${m.time}:${m.text}`)
        .join('\u001e')
    ].join('\u001f')

    if (sig !== state.lastBoardListSignature) {
      state.lastBoardListSignature = sig

      const truncatedNotice = swarm.messagesTruncated
        ? `<div class="muted-note">Showing latest ${swarm.messages.length} of ${swarm.totalMessageCount} messages.</div>`
        : ''

      if (filtered.length === 0) {
        const emptyMsg =
          swarm.messages.length === 0
            ? 'No board messages yet.'
            : 'No board messages match the current filter.'
        dom.boardList.innerHTML = `${truncatedNotice}<div class="card muted-note">${emptyMsg}</div>`
      } else {
        dom.boardList.innerHTML = `${truncatedNotice}${filtered.map((msg) => renderBoardMessageCard(msg)).join('')}`
      }
    }

    if (state.activeTab !== 'board') {
      return false
    }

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

  function renderBoardMessageCard(msg: BoardMessage): string {
    const kindCls = kindBadgeClass(msg.kind)
    const kindHtml =
      msg.kind !== 'message' ? `<span class="badge ${kindCls}">${escapeHtml(msg.kind)}</span>` : ''
    const truncHtml = msg.truncated ? '<span class="badge is-warn">truncated</span>' : ''
    const isLong = isLongBoardMessage(msg.text)
    const isExpanded = state.expandedMsgSeqs.has(msg.seq)
    const collapsedCls = isLong && !isExpanded ? 'is-collapsed' : ''
    const expandBtnHtml = isLong
      ? `<button type="button" class="msg-expand-btn" data-toggle-msg-seq="${msg.seq}" aria-expanded="${isExpanded ? 'true' : 'false'}">${isExpanded ? 'Show less' : 'Show more'}</button>`
      : ''

    return `
      <article class="card msg-card kind-${escapeHtml(msg.kind)}" data-msg-seq="${msg.seq}">
        <div class="msg-head">
          <span class="msg-seq">#${msg.seq}</span>
          <span class="msg-agent">${escapeHtml(msg.agent)}</span>
          ${kindHtml}
          ${truncHtml}
          <span class="msg-time" title="${escapeHtml(msg.time)}">${escapeHtml(formatRelativeTime(msg.time))}</span>
        </div>
        <div class="msg-body ${collapsedCls}">${renderBoardMarkdownHtml(msg.text)}</div>
        ${expandBtnHtml}
      </article>
    `
  }

  function render(): void {
    const prevScrollTop = dom.main.scrollTop
    const wasNearBottom = isNearBottom()
    const switchedTab = state.lastRenderedTab !== state.activeTab

    renderHeaderControls()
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

    dom.loadingView.classList.toggle('is-hidden', !showLoading)
    dom.errorView.classList.toggle('is-hidden', !showErrorFull)
    dom.emptyView.classList.toggle('is-hidden', !showEmpty)
    dom.overviewView.classList.toggle('is-hidden', !activeSwarm || state.activeTab !== 'overview')
    dom.membersView.classList.toggle('is-hidden', !activeSwarm || state.activeTab !== 'members')
    dom.boardView.classList.toggle('is-hidden', !activeSwarm || state.activeTab !== 'board')

    if (showErrorFull && state.error) {
      renderErrorState(state.error)
      return
    }

    if (showEmpty && state.snapshot) {
      renderEmpty(state.snapshot)
      return
    }

    if (!activeSwarm) {
      return
    }

    const switchedSwarm = state.lastRenderedSwarmId !== activeSwarm.swarmId
    state.lastRenderedSwarmId = activeSwarm.swarmId
    state.lastRenderedTab = state.activeTab

    let didAutoScroll = false
    if (state.activeTab === 'overview') {
      renderOverview(activeSwarm)
    } else if (state.activeTab === 'members') {
      renderMembers()
    } else {
      renderBoardControls()
      renderBoardKindChips()
      renderBoardChips()
      didAutoScroll = renderBoardMessages(switchedSwarm || switchedTab || wasNearBottom)
    }

    if (switchedSwarm || switchedTab) {
      if (state.activeTab === 'board' && state.autoScroll) {
        scrollBoardToBottom(false)
      } else {
        dom.main.scrollTop = 0
      }
    } else if (!didAutoScroll && dom.main.scrollTop !== prevScrollTop) {
      dom.main.scrollTop = prevScrollTop
    }

    updateNewMsgsButton()
  }

  orca.on('theme', ({ colorScheme }) => {
    applyTheme(colorScheme)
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
