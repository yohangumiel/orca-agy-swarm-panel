import type {
  BoardMessageKind,
  MemberTranscriptResponse,
  SwarmDetail,
  SwarmPanelSnapshot,
  SwarmScreenshotRef
} from '../protocol'

export type PanelTab = 'overview' | 'board' | 'members'
export type OverviewViewMode = 'flow' | 'room' | 'hive'
export type OverviewDiagramLayer = 'auto' | 'swarm' | 'parallel'
export type BoardKindFilter = BoardMessageKind | 'all'
export type GraphMode = 'hive' | 'mentions'
export type ReplaySpeed = 1 | 2 | 4

export interface TranscriptCacheEntry {
  swarmId: string
  memberName: string
  loading: boolean
  data: MemberTranscriptResponse | null
  error: string | null
  lastFetchedUpdatedAtMs: number
}

export interface ScreenshotCacheEntry {
  swarmId: string
  path: string
  loading: boolean
  dataUrl: string | null
  error: string | null
}

export interface LightboxScreenshotState {
  swarmId: string
  item: SwarmScreenshotRef
}

export interface PanelUiState {
  snapshot: SwarmPanelSnapshot | null
  initialLoading: boolean
  inFlightRefreshCount: number
  requestSeq: number
  pendingSelectSeq: number | null
  error: string | null
  activeTab: PanelTab
  lastRenderedTab: PanelTab | null
  overviewViewMode: OverviewViewMode
  lastRenderedOverviewMode: OverviewViewMode | null
  scrollTopByView: Record<string, number>
  popoverOpen: boolean
  showOtherWorkspacesOverride: boolean
  historySearchQuery: string
  // Overview state
  expandedThreadIds: Set<string>
  overviewShowAllParallel: boolean
  overviewShowWaveDone: boolean
  overviewShowRetiredSwarm: boolean
  overviewDiagramLayer: OverviewDiagramLayer
  resolvedAutoHybridLayer: 'swarm' | 'parallel' | null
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
  boardNotice: string | null
  // Members state
  membersSearchQuery: string
  retiredCollapsed: boolean
  expandedMember: string | null
  showTranscriptThinking: boolean
  transcriptExpanded: boolean
  transcriptCopiedFeedback: boolean
  // Hive state (Swarm: Hive | Mentions inside Now)
  graphMode: GraphMode
  replayStepIndex: number | null
  replayPlaying: boolean
  replaySpeed: ReplaySpeed
  // Room state (interactive 2D stage inside Now for Swarm & Parallel)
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

export interface PanelDomRefs {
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
  roomStageWrap: HTMLElement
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

export interface PanelActions {
  render(): void
  renderHeader(): void
  renderEmpty(snap: SwarmPanelSnapshot): void
  renderOverview(swarm: SwarmDetail): void
  renderDiagramModal(): void
  openDiagramModal(): void
  closeDiagramModal(restoreFocus?: boolean): void
  handleDiagramModalTab(event: KeyboardEvent): void
  closeLightbox(): void
  closePopover(): void
  renderBoardFilterControls(): void
  renderBoardMessages(allowAutoScroll: boolean): boolean
  renderMembers(): void
  renderGraph(swarm: SwarmDetail): void
  renderRoom(swarm: SwarmDetail): void
  setActiveTab(tab: PanelTab, focusTabBtn?: boolean): void
  setOverviewViewMode(mode: OverviewViewMode): void
  requestRefresh(): Promise<void>
  requestSelectSwarm(swarmId: string | null): Promise<void>
  fetchMemberTranscript(swarmId: string, memberName: string, silent?: boolean): Promise<void>
  jumpToMember(memberName: string): void
  jumpToBoardSeq(seq: number): void
  filterBoardByAgent(agentName: string, highlightSeq?: number): void
  filterBoardByKind(kind: BoardKindFilter): void
  updateNewMsgsButton(): void
  scrollBoardToBottom(smooth?: boolean): void
  stopReplay(updateDom?: boolean): void
  stopRoomReplay(updateDom?: boolean): void
  stopRoomLoop(): void
  resetRoomForSwarm(): void
}

export interface PanelContext {
  dom: PanelDomRefs
  state: PanelUiState
  actions: PanelActions
}
