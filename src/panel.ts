import type { SwarmPanelSnapshot } from './protocol'
import { applyTheme } from './panel/styles'
import { buildShellDom } from './panel/dom'
import {
  applySnapshot,
  createInitialState,
  getErrorMessage,
  getTabButton,
  getViewScrollKey,
  getVisibleTabs,
  isNearBottom,
  isParallelRun,
  measureCompactOverview,
  partitionSwarmMembers,
  transcriptKey
} from './panel/state'
import {
  bindHeaderAndEmptyEvents,
  closePopover,
  renderAgoraModeBar,
  renderBanners,
  renderEmpty,
  renderErrorState,
  renderHeader
} from './panel/header-empty'
import { createOverviewController } from './panel/overview'
import { createBoardController } from './panel/board'
import { createDetailsController } from './panel/details'
import { createHistoryController } from './panel/history'
import { createTranscriptController } from './panel/transcript-drawer'
import { createHiveController } from './panel/hive'
import { createRoomController } from './panel/room'
import type { OverviewViewMode, PanelActions, PanelContext, PanelTab } from './panel/types'

function safeDispose(disposable: unknown): void {
  if (disposable && typeof (disposable as { dispose?: unknown }).dispose === 'function') {
    ;(disposable as { dispose: () => void }).dispose()
  }
}

function initPanel(): void {
  const dom = buildShellDom()
  const state = createInitialState(dom.main)

  // Boot theme detection
  const rootEl = document.documentElement
  const explicitDark = rootEl.classList.contains('dark') || rootEl.dataset.theme === 'dark'
  const isLightBoot =
    rootEl.classList.contains('light') ||
    rootEl.dataset.theme === 'light' ||
    (!explicitDark && Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches))
  applyTheme(isLightBoot ? 'light' : 'dark')

  let compactResizeRafId: number | null = null
  let disposed = false

  const actions = {} as PanelActions
  const ctx: PanelContext = { dom, state, actions }

  const details = createDetailsController(ctx)
  const overview = createOverviewController(ctx, (imgPath) => {
    details.updateScreenshotThumbInPlace(imgPath)
  })
  const board = createBoardController(ctx)
  const history = createHistoryController(ctx)
  const transcript = createTranscriptController(ctx)
  const hive = createHiveController(ctx)
  const room = createRoomController(ctx)

  const saveCurrentViewScroll = (): void => {
    if (state.lastRenderedSwarmId === null || state.lastRenderedTab === null) return
    const prevKey = getViewScrollKey(
      state.lastRenderedTab,
      state.lastRenderedOverviewMode ?? 'flow'
    )
    state.scrollTopByView[prevKey] = dom.main.scrollTop
  }

  const syncCompactOverview = (widthOverride?: number): void => {
    const nextCompact = measureCompactOverview(dom.main, widthOverride, state.isCompactOverview)
    if (nextCompact === state.isCompactOverview) return
    state.isCompactOverview = nextCompact
    const snap = state.snapshot
    if (!snap) return
    if (snap.activeSwarm) {
      if (state.activeTab === 'overview' && state.overviewViewMode === 'flow') {
        overview.renderOverview(snap.activeSwarm)
      }
    } else if (state.activeTab === 'overview') {
      renderEmpty(ctx, snap)
    }
  }

  const scheduleCompactOverviewSync = (widthOverride?: number): void => {
    if (disposed) return
    if (compactResizeRafId !== null) {
      cancelAnimationFrame(compactResizeRafId)
    }
    compactResizeRafId = requestAnimationFrame(() => {
      compactResizeRafId = null
      if (disposed) return
      syncCompactOverview(widthOverride)
    })
  }

  const setOverviewViewMode = (mode: OverviewViewMode): void => {
    const resolvedMode: OverviewViewMode =
      mode === 'hive' && isParallelRun(state.snapshot?.activeSwarm) ? 'flow' : mode
    if (state.overviewViewMode === resolvedMode) return
    saveCurrentViewScroll()
    if (resolvedMode !== 'hive') hive.stopReplay(false)
    if (resolvedMode !== 'room') {
      room.stopReplay(false)
      room.stopLoop()
    }
    state.overviewViewMode = resolvedMode
    if (state.activeTab === 'overview') render()
  }

  const setActiveTab = (tab: PanelTab, focusTabBtn = false): void => {
    const visibleTabs = getVisibleTabs(state.snapshot?.activeSwarm ?? null)
    const resolvedTab: PanelTab = visibleTabs.includes(tab) ? tab : 'overview'
    if (state.activeTab !== resolvedTab) {
      saveCurrentViewScroll()
      if (resolvedTab !== 'overview') {
        hive.stopReplay(false)
        room.stopReplay(false)
        room.stopLoop()
      }
      state.activeTab = resolvedTab
      render()
    }
    const activeBtn = getTabButton(dom, resolvedTab)
    if (typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    if (focusTabBtn) activeBtn.focus()
  }

  const jumpToMember = (memberName: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const target = swarm.members.find((m) => m.name.toLowerCase() === memberName.toLowerCase())
    if (!target) {
      if (isParallelRun(swarm)) {
        setActiveTab('details')
      } else {
        board.filterBoardByAgent(memberName)
      }
      return
    }

    const partitioned = partitionSwarmMembers(swarm)
    const isInEarlier =
      partitioned.earlierSwarmWorkers.some((m) => m.name === target.name) ||
      partitioned.earlierParallelSubagents.some((m) => m.name === target.name)

    hive.stopReplay(false)
    room.stopReplay(false)
    room.stopLoop()
    state.expandedMember = target.name

    const targetTab: PanelTab = isInEarlier ? 'history' : 'details'
    if (targetTab === 'history') {
      state.historySearchQuery = ''
      state.historyKindFilter = 'all'
      dom.historySearchInput.value = ''
    } else {
      state.detailsSearchQuery = ''
      dom.detailsSearchInput.value = ''
    }

    const wasAlreadyOnTab = state.activeTab === targetTab
    setActiveTab(targetTab)
    if (wasAlreadyOnTab) {
      if (targetTab === 'history') history.renderHistory()
      else details.renderDetails()
    }

    const key = transcriptKey(swarm.swarmId, target.name)
    const cached = state.transcripts.get(key)
    if (!cached || (!cached.loading && (!cached.data || swarm.isActive))) {
      void transcript.fetchMemberTranscript(swarm.swarmId, target.name, Boolean(cached?.data))
    }

    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(target.name)
        : target.name.replace(/"/g, '\\"')
    const container = targetTab === 'history' ? dom.historyList : dom.detailsList
    const card = container.querySelector(`[data-member-card="${escaped}"]`)
    if (card instanceof HTMLElement) {
      card.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }

  const runSnapshotRequest = async (
    loader: () => Promise<SwarmPanelSnapshot>,
    options: {
      isSelect?: boolean
      switchToOverview?: boolean
      clearInitialLoadingOnError?: boolean
    } = {}
  ): Promise<void> => {
    const seq = ++state.requestSeq
    if (options.isSelect) state.pendingSelectSeq = seq
    state.inFlightRefreshCount += 1
    renderHeader(ctx)
    try {
      const snap = await loader()
      if (disposed || seq !== state.requestSeq) return
      if (options.isSelect) state.pendingSelectSeq = null
      if (options.switchToOverview) {
        state.activeTab = 'overview'
      }
      applySnapshot(ctx, snap)
    } catch (err) {
      if (disposed || seq !== state.requestSeq) return
      if (options.isSelect) state.pendingSelectSeq = null
      if (options.clearInitialLoadingOnError) state.initialLoading = false
      state.error = getErrorMessage(err)
      render()
    } finally {
      if (options.isSelect && state.pendingSelectSeq === seq) {
        state.pendingSelectSeq = null
      }
      state.inFlightRefreshCount = Math.max(0, state.inFlightRefreshCount - 1)
      if (!disposed) renderHeader(ctx)
    }
  }

  const requestState = (): Promise<void> =>
    runSnapshotRequest(() => orca.plugin.request('swarm.getState'), {
      clearInitialLoadingOnError: true
    })

  const requestRefresh = (): Promise<void> =>
    runSnapshotRequest(
      () =>
        state.snapshot
          ? orca.plugin.request('swarm.refresh')
          : orca.plugin.request('swarm.getState'),
      { clearInitialLoadingOnError: true }
    )

  const requestSelectSwarm = (
    swarmId: string | null,
    options?: { switchToOverview?: boolean }
  ): Promise<void> => {
    closePopover(ctx)
    const switchToOverview = options?.switchToOverview ?? true
    return runSnapshotRequest(() => orca.plugin.request('swarm.select', { swarmId }), {
      isSelect: true,
      switchToOverview
    })
  }

  function render(): void {
    const prevScrollTop = dom.main.scrollTop
    const wasNearBottom = isNearBottom(dom.main)

    const showLoading = state.initialLoading && !state.snapshot
    const showErrorFull = !state.initialLoading && !state.snapshot && state.error !== null
    const hasSnap = !showLoading && !showErrorFull && state.snapshot !== null
    const activeSwarm = hasSnap ? state.snapshot!.activeSwarm : null

    if (hasSnap) {
      const visibleTabs = getVisibleTabs(activeSwarm)
      if (!visibleTabs.includes(state.activeTab)) {
        state.activeTab = 'overview'
      }
    }

    if (isParallelRun(activeSwarm)) {
      if (state.overviewViewMode === 'hive') {
        hive.stopReplay(false)
        state.overviewViewMode = 'flow'
      }
    }

    const switchedTab = state.lastRenderedTab !== state.activeTab
    const switchedOverviewMode =
      state.activeTab === 'overview' && state.lastRenderedOverviewMode !== state.overviewViewMode

    renderHeader(ctx)
    renderBanners(ctx)

    const isParallel = isParallelRun(activeSwarm)
    const showEmpty = hasSnap && activeSwarm === null && state.activeTab === 'overview'
    const showAgora = hasSnap && activeSwarm !== null && state.activeTab === 'overview'
    const showBoard = hasSnap && activeSwarm !== null && state.activeTab === 'board'
    const showDetails = hasSnap && activeSwarm !== null && state.activeTab === 'details'
    const showHistory = hasSnap && state.activeTab === 'history'

    dom.loadingView.classList.toggle('is-hidden', !showLoading)
    dom.errorView.classList.toggle('is-hidden', !showErrorFull)
    dom.emptyView.classList.toggle('is-hidden', !showEmpty)
    dom.agoraPanel.classList.toggle('is-hidden', !showAgora)
    dom.overviewView.classList.toggle('is-hidden', !showAgora || state.overviewViewMode !== 'flow')
    dom.graphView.classList.toggle(
      'is-hidden',
      !showAgora || state.overviewViewMode !== 'hive' || isParallel
    )
    dom.roomView.classList.toggle('is-hidden', !showAgora || state.overviewViewMode !== 'room')
    dom.boardView.classList.toggle('is-hidden', !showBoard)
    dom.detailsView.classList.toggle('is-hidden', !showDetails)
    dom.historyView.classList.toggle('is-hidden', !showHistory)

    if (!showAgora || state.overviewViewMode !== 'hive' || isParallel) hive.stopReplay(false)
    if (!showAgora || state.overviewViewMode !== 'room') {
      room.stopReplay(false)
      room.stopLoop()
    }

    if (showErrorFull && state.error) {
      renderErrorState(ctx, state.error)
      return
    }

    if (!hasSnap || !state.snapshot) return

    const currentScopeId = activeSwarm?.swarmId ?? '__solo__'
    const switchedSwarm = state.lastRenderedSwarmId !== currentScopeId
    state.lastRenderedSwarmId = currentScopeId
    state.lastRenderedTab = state.activeTab
    state.lastRenderedOverviewMode =
      state.activeTab === 'overview' && activeSwarm ? state.overviewViewMode : null

    let didBoardAdjustScroll = false
    if (showEmpty) {
      renderEmpty(ctx, state.snapshot)
    } else if (showHistory) {
      history.renderHistory()
    } else if (activeSwarm) {
      if (state.activeTab === 'overview') {
        renderAgoraModeBar(ctx, isParallel)
        if (state.overviewViewMode === 'flow') {
          overview.renderOverview(activeSwarm)
        } else if (state.overviewViewMode === 'room') {
          room.renderRoom(activeSwarm)
          if (switchedSwarm || switchedTab || switchedOverviewMode) room.onVisible()
        } else if (!isParallel) {
          hive.renderGraph(activeSwarm)
        }
      } else if (state.activeTab === 'board') {
        board.renderBoardFilterControls()
        didBoardAdjustScroll = board.renderBoardMessages(
          switchedSwarm || switchedTab || wasNearBottom
        )
      } else if (state.activeTab === 'details') {
        details.renderDetails()
      }
    }

    if (switchedSwarm) {
      if (state.activeTab === 'board' && state.autoScroll) {
        board.scrollBoardToBottom(false)
      } else {
        dom.main.scrollTop = 0
      }
    } else if (switchedTab || switchedOverviewMode) {
      if (state.activeTab === 'board' && state.autoScroll) {
        board.scrollBoardToBottom(false)
      } else {
        const nextKey = getViewScrollKey(state.activeTab, state.overviewViewMode)
        dom.main.scrollTop = state.scrollTopByView[nextKey] ?? 0
      }
    } else if (!didBoardAdjustScroll && dom.main.scrollTop !== prevScrollTop) {
      dom.main.scrollTop = prevScrollTop
    }

    if (state.diagramModalOpen) overview.renderDiagramModal()
    board.updateNewMsgsButton()
  }

  Object.assign(actions, {
    render,
    renderHeader: () => renderHeader(ctx),
    renderEmpty: (snap) => renderEmpty(ctx, snap),
    renderOverview: (swarm) => overview.renderOverview(swarm),
    renderDiagramModal: () => overview.renderDiagramModal(),
    openDiagramModal: () => overview.openDiagramModal(),
    closeDiagramModal: (restoreFocus) => overview.closeDiagramModal(restoreFocus),
    handleDiagramModalTab: (event) => overview.handleDiagramModalTab(event),
    openScreenshotLightbox: (idx) => overview.openScreenshotLightbox(idx),
    retryScreenshot: (path) => overview.retryScreenshot(path),
    ensureScreenshotsLoaded: (swarm) => overview.ensureScreenshotsLoaded(swarm),
    closeLightbox: () => overview.closeLightbox(),
    closePopover: () => closePopover(ctx),
    renderBoardFilterControls: () => board.renderBoardFilterControls(),
    renderBoardMessages: (allowAutoScroll) => board.renderBoardMessages(allowAutoScroll),
    renderDetails: () => details.renderDetails(),
    renderHistory: () => history.renderHistory(),
    renderGraph: (swarm) => hive.renderGraph(swarm),
    renderRoom: (swarm) => room.renderRoom(swarm),
    setActiveTab,
    setOverviewViewMode,
    requestRefresh,
    requestSelectSwarm,
    fetchMemberTranscript: (swarmId, memberName, silent) =>
      transcript.fetchMemberTranscript(swarmId, memberName, silent),
    toggleMemberTranscript: (memberName) => transcript.toggleMemberTranscript(memberName),
    copyMemberTranscript: (memberName) => transcript.copyMemberTranscript(memberName),
    jumpToMember,
    jumpToBoardSeq: (seq) => board.jumpToBoardSeq(seq),
    filterBoardByAgent: (agentName, highlightSeq) =>
      board.filterBoardByAgent(agentName, highlightSeq),
    filterBoardByKind: (kind) => board.filterBoardByKind(kind),
    updateNewMsgsButton: () => board.updateNewMsgsButton(),
    scrollBoardToBottom: (smooth) => board.scrollBoardToBottom(smooth),
    stopReplay: (updateDom) => hive.stopReplay(updateDom),
    stopRoomReplay: (updateDom) => room.stopReplay(updateDom),
    stopRoomLoop: () => room.stopLoop(),
    resetRoomForSwarm: () => room.resetForSwarm()
  } satisfies PanelActions)

  const unbindHeaderEmpty = bindHeaderAndEmptyEvents(ctx)

  let mainResizeObserver: ResizeObserver | null = null
  if (typeof ResizeObserver === 'function') {
    mainResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect?.width
      if (typeof width === 'number' && width <= 0) return
      scheduleCompactOverviewSync(width)
    })
    mainResizeObserver.observe(dom.main)
  }

  const onVisibilityChange = (): void => {
    document.documentElement.classList.toggle('is-page-hidden', document.hidden)
    if (document.hidden) {
      hive.stopReplay(true)
      room.stopReplay(true)
      room.stopLoop()
    } else {
      scheduleCompactOverviewSync()
      room.onVisible()
    }
  }

  const onWindowResize = (): void => {
    scheduleCompactOverviewSync()
    room.onVisible()
  }

  const onMainScroll = (): void => {
    if (state.activeTab === 'board' && state.unseenBoardCount > 0 && isNearBottom(dom.main)) {
      state.unseenBoardCount = 0
      board.updateNewMsgsButton()
    }
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('resize', onWindowResize)
  dom.main.addEventListener('scroll', onMainScroll, { passive: true })

  const themeDisposable = orca.on('theme', ({ colorScheme }) => {
    applyTheme(colorScheme)
    room.drawRoomFrame()
  })

  const swarmUpdatedDisposable = orca.plugin.on('swarm.updated', (snap) => {
    if (disposed || state.pendingSelectSeq !== null) return
    state.requestSeq += 1
    applySnapshot(ctx, snap)
  })

  const disposeAll = (): void => {
    if (disposed) return
    disposed = true
    mainResizeObserver?.disconnect()
    mainResizeObserver = null
    if (compactResizeRafId !== null) {
      cancelAnimationFrame(compactResizeRafId)
      compactResizeRafId = null
    }
    unbindHeaderEmpty()
    overview.dispose()
    board.dispose()
    details.dispose()
    history.dispose()
    transcript.dispose()
    hive.dispose()
    room.dispose()
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('resize', onWindowResize)
    dom.main.removeEventListener('scroll', onMainScroll)
    window.removeEventListener('pagehide', disposeAll)
    window.removeEventListener('beforeunload', disposeAll)
    safeDispose(themeDisposable)
    safeDispose(swarmUpdatedDisposable)
  }

  window.addEventListener('pagehide', disposeAll)
  window.addEventListener('beforeunload', disposeAll)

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
