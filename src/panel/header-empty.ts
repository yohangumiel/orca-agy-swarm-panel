import type { SwarmPanelSnapshot, SwarmSummaryItem } from '../protocol'
import { escapeHtml } from '../panel-format'
import { renderSoloDiagramCompactHtml, renderSoloDiagramSvg } from '../flow-diagrams'
import { SVG_KIND_PARALLEL, SVG_KIND_SOLO, SVG_KIND_SWARM } from './dom'
import {
  TAB_ORDER,
  getTabButton,
  getVisibleTabs,
  isParallelRun,
  partitionSwarmMembers,
  shouldShowOtherWorkspaces
} from './state'
import type { OverviewViewMode, PanelContext } from './types'

export function renderAgoraModeBar(ctx: PanelContext, isParallel: boolean): void {
  const { dom, state } = ctx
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

export function closePopover(ctx: PanelContext): void {
  const { state, dom } = ctx
  if (!state.popoverOpen) return
  state.popoverOpen = false
  dom.popover.classList.add('is-hidden')
  dom.titleBtn.setAttribute('aria-expanded', 'false')
}

export function renderHeader(ctx: PanelContext): void {
  const { state, dom } = ctx
  const isRefreshing = state.inFlightRefreshCount > 0
  dom.refreshBtn.disabled = isRefreshing
  dom.refreshBtn.classList.toggle('is-spinning', isRefreshing)

  const snap = state.snapshot
  const active = snap?.activeSwarm ?? null

  if (state.initialLoading && !snap) {
    dom.titleText.textContent = 'AgY Swarm'
    dom.titleChevron.classList.add('is-hidden')
    dom.titleBtn.disabled = true
    dom.runKindTag.classList.add('is-hidden')
    dom.statusIndicator.className = 'header-status'
    dom.statusText.textContent = 'Loading'
    dom.historyModeBar.classList.add('is-hidden')
    dom.tabsBar.classList.add('is-hidden')
    return
  }

  if (!snap) {
    dom.titleText.textContent = 'AgY Swarm'
    dom.titleChevron.classList.add('is-hidden')
    dom.titleBtn.disabled = true
    dom.runKindTag.classList.add('is-hidden')
    dom.statusIndicator.className = 'header-status'
    dom.statusText.textContent = 'Error'
    dom.historyModeBar.classList.add('is-hidden')
    dom.tabsBar.classList.add('is-hidden')
    return
  }

  const wsSwarms = snap.recentSwarms.filter((s) => s.matchesWorkspace)
  const otherSwarms = snap.recentSwarms.filter((s) => !s.matchesWorkspace)
  const canSwitch = active !== null || wsSwarms.length > 0 || otherSwarms.length > 0

  dom.titleBtn.disabled = !canSwitch
  dom.titleChevron.classList.toggle('is-hidden', !canSwitch)

  // Persistent global history-mode bar directly below header / above tabs
  const isManual = snap.selectionMode === 'manual'
  dom.historyModeBar.classList.toggle('is-hidden', !isManual)
  if (isManual) {
    dom.historyModeText.textContent = active?.isActive
      ? 'Viewing selected run'
      : 'Viewing history'
  }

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
      ? 'Independent parallel subagents (Orchestrator)'
      : 'Collaborative swarm (shared board)'

    const isFinished = !active.isActive && snap.isRecentlyFinished
    dom.statusIndicator.className = `header-status ${active.isActive ? 'is-live' : isFinished ? 'is-finished' : ''}`
    dom.statusText.textContent = active.isActive ? 'Live' : isFinished ? 'Finished' : 'Past'
  } else {
    const wsName = snap.workspace.displayName
    const soloWorking = Boolean(snap.soloActivity?.isWorking)
    dom.titleText.textContent = 'AgY Swarm'
    dom.titleBtn.title = wsName ? `AgY Swarm · ${wsName}` : 'AgY Swarm'
    dom.runKindTag.className = 'run-kind-tag is-solo'
    dom.runKindTag.innerHTML = `${SVG_KIND_SOLO}<span>Solo</span>`
    dom.runKindTag.title = 'Solo chat (no active swarm or parallel subagents)'
    dom.statusIndicator.className = `header-status ${soloWorking ? 'is-live' : ''}`
    dom.statusText.textContent = soloWorking ? 'Working' : 'Ready'
  }

  // Always show tabs bar once snapshot is loaded (including Solo: Now | History)
  const visibleTabs = getVisibleTabs(active)
  dom.tabsBar.classList.remove('is-hidden')
  dom.tabOverviewBtn.setAttribute('aria-controls', active ? 'panel-overview' : 'panel-solo')
  dom.tabBoardBtn.classList.toggle('is-hidden', !visibleTabs.includes('board'))
  dom.tabDetailsBtn.classList.toggle('is-hidden', !visibleTabs.includes('details'))
  dom.tabHistoryBtn.classList.toggle('is-hidden', !visibleTabs.includes('history'))

  for (const tab of TAB_ORDER) {
    const btn = getTabButton(dom, tab)
    const isCurrent = state.activeTab === tab && visibleTabs.includes(tab)
    btn.classList.toggle('is-active', isCurrent)
    btn.setAttribute('aria-selected', isCurrent ? 'true' : 'false')
    btn.setAttribute('tabindex', isCurrent ? '0' : '-1')
  }

  const partitioned = active ? partitionSwarmMembers(active) : null
  const boardCount = active && !isParallelRun(active) ? active.totalMessageCount : 0
  let detailsCount = 0
  if (partitioned) {
    if (partitioned.isParallel) {
      detailsCount = partitioned.detailsParallelSubagents.length
    } else {
      const workerCount =
        partitioned.detailsSwarmWorkers.length + partitioned.detailsParallelSubagents.length
      detailsCount = workerCount > 0 ? workerCount : partitioned.coordinator ? 1 : 0
    }
  }
  const showOthers = shouldShowOtherWorkspaces(snap, state)
  const historyRunCount = showOthers ? wsSwarms.length + otherSwarms.length : wsSwarms.length
  const earlierCount = partitioned
    ? partitioned.earlierSwarmWorkers.length + partitioned.earlierParallelSubagents.length
    : 0
  const historyCount = historyRunCount > 0 ? historyRunCount : earlierCount

  const tabCountsSig = `${active ? (isParallelRun(active) ? 'p' : 's') : 'solo'}:${boardCount}:${detailsCount}:${historyCount}`
  if (tabCountsSig !== state.lastTabCountsSignature) {
    state.lastTabCountsSignature = tabCountsSig
    dom.tabBoardCount.textContent = active && !isParallelRun(active) ? String(boardCount) : ''
    dom.tabDetailsCount.textContent = active ? String(detailsCount) : ''
    dom.tabHistoryCount.textContent = historyCount > 0 ? String(historyCount) : ''
  }

  if (state.popoverOpen) {
    renderPopover(ctx, snap)
  }
}

export function renderPopover(ctx: PanelContext, snap: SwarmPanelSnapshot): void {
  const { state, dom } = ctx
  const showOthers = shouldShowOtherWorkspaces(snap, state)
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

  if (snap.selectionMode === 'manual') {
    parts.push(
      `<button type="button" class="popover-item is-return-live" data-popover-swarm="__auto__"><span class="popover-dot is-live"></span><span class="popover-item-title">← Back to current (Auto)</span></button><div class="popover-divider"></div>`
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
        ? `${item.activeWorkerCount}/${item.totalWorkerCount} active`
        : `${item.totalWorkerCount} ${item.totalWorkerCount === 1 ? 'agent' : 'agents'}`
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
    const wsLabel = snap.workspace.displayName || 'This workspace'
    parts.push(`<div class="popover-group-label">${escapeHtml(wsLabel)}</div>`)
    for (const item of wsSwarms) parts.push(renderRow(item))
  } else {
    parts.push('<div class="muted-note" style="padding:6px 8px;">No runs in this workspace</div>')
  }

  if (showOthers && otherSwarms.length > 0) {
    parts.push('<div class="popover-divider"></div>')
    parts.push(`<div class="popover-group-label">Other workspaces (${otherSwarms.length})</div>`)
    for (const item of otherSwarms) parts.push(renderRow(item))
  }

  const footerActions: string[] = []
  if (snap.activeSwarm) {
    const closeLabel = isParallelRun(snap.activeSwarm) ? 'Close Parallel view' : 'Close Swarm view'
    footerActions.push(
      `<button type="button" class="popover-footer-btn" data-popover-swarm="">${closeLabel}</button>`
    )
  }
  if (!snap.showOtherWorkspaces && otherSwarms.length > 0) {
    footerActions.push(
      `<button type="button" class="popover-footer-btn" data-popover-toggle-others="true">${state.showOtherWorkspacesOverride ? 'Hide other workspaces' : `Other workspaces (${otherSwarms.length})`}</button>`
    )
  }
  if (footerActions.length > 0) {
    parts.push('<div class="popover-divider"></div>')
    parts.push(footerActions.join(''))
  }

  dom.popover.innerHTML = parts.join('')
}

export function renderBanners(ctx: PanelContext): void {
  const { state, dom } = ctx
  const warnings = state.snapshot?.warnings ?? []
  const sig = `${state.error && state.snapshot ? state.error : ''}::${warnings.join('|')}`
  if (sig === state.lastBannerSignature) return
  state.lastBannerSignature = sig

  const parts: string[] = []
  if (state.error && state.snapshot) {
    parts.push(`
      <div class="banner is-error" role="alert">
        <div class="banner-text">${escapeHtml(state.error)}</div>
        <button type="button" class="mini-btn" data-action="retry">Retry</button>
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

export function renderErrorState(ctx: PanelContext, message: string): void {
  ctx.dom.errorView.innerHTML = `
    <div class="empty-hero" role="alert">
      <h2 class="empty-title">Unable to load panel</h2>
      <p class="empty-sub">${escapeHtml(message)}</p>
      <button type="button" class="mini-btn" data-action="retry">Retry</button>
    </div>
  `
}

export function renderEmpty(ctx: PanelContext, snap: SwarmPanelSnapshot): void {
  const { state, dom } = ctx
  const wsSwarms = snap.recentSwarms.filter((item) => item.matchesWorkspace)
  const otherSwarms = snap.recentSwarms.filter((item) => !item.matchesWorkspace)
  const solo = snap.soloActivity ?? null

  const sig = [
    snap.workspace.displayName ?? '',
    state.isCompactOverview ? '1' : '0',
    wsSwarms.length,
    otherSwarms.length,
    solo
      ? `${solo.conversationId}:${solo.isWorking ? 1 : 0}:${solo.model}:${solo.title}:${solo.activeSkills.join(',')}:${solo.currentActivity ?? ''}`
      : 'no-solo'
  ].join('|')

  if (sig === state.lastEmptySignature) return
  state.lastEmptySignature = sig

  const wsName = snap.workspace.displayName?.trim() || ''
  const soloWorking = Boolean(solo?.isWorking)
  const soloHeading = soloWorking ? 'Working now' : 'Your turn'
  const soloSub = soloWorking
    ? solo?.title?.trim() || (wsName ? `${wsName} · Direct chat` : 'Direct chat')
    : `${wsName ? `${wsName} · ` : ''}Direct chat`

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
          <button type="button" class="mini-btn diagram-zoom-btn" data-open-diagram-modal="true" title="Expand panoramic diagram" aria-label="Expand panoramic diagram">⤢</button>
        </span>
      </div>
      <p class="empty-sub">${escapeHtml(soloSub)}</p>
      ${soloDiagramHtml}
    </div>
  `

  if (wsSwarms.length > 0) {
    const label =
      wsSwarms.length === 1
        ? 'View 1 past run in History →'
        : `View ${wsSwarms.length} past runs in History →`
    dom.emptyFooter.innerHTML = `<button type="button" class="overview-history-link-btn" data-open-history="true">${escapeHtml(label)}</button>`
  } else if (otherSwarms.length > 0) {
    const label =
      otherSwarms.length === 1
        ? 'View 1 run from other workspaces in History →'
        : `View ${otherSwarms.length} runs from other workspaces in History →`
    dom.emptyFooter.innerHTML = `<button type="button" class="overview-history-link-btn" data-open-history="true">${escapeHtml(label)}</button>`
  } else {
    dom.emptyFooter.innerHTML = ''
  }
}

export function bindHeaderAndEmptyEvents(ctx: PanelContext): () => void {
  const { dom, state, actions } = ctx

  const onTitleClick = (event: MouseEvent): void => {
    event.stopPropagation()
    const snap = state.snapshot
    if (!snap) return
    if (state.popoverOpen) {
      closePopover(ctx)
    } else {
      state.popoverOpen = true
      state.lastPopoverSignature = ''
      renderPopover(ctx, snap)
      dom.popover.classList.remove('is-hidden')
      dom.titleBtn.setAttribute('aria-expanded', 'true')
    }
  }

  const onDocClick = (event: MouseEvent): void => {
    if (!state.popoverOpen) return
    const target = event.target
    if (target instanceof Node && (dom.popover.contains(target) || dom.titleBtn.contains(target))) {
      return
    }
    closePopover(ctx)
  }

  const onPopoverClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    const selectBtn = target.closest('[data-popover-swarm]')
    if (selectBtn instanceof HTMLElement && selectBtn.dataset.popoverSwarm !== undefined) {
      const swarmId = selectBtn.dataset.popoverSwarm
      void actions.requestSelectSwarm(swarmId === '__auto__' ? null : swarmId, {
        switchToOverview: true
      })
      return
    }

    if (target.closest('[data-popover-toggle-others]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      if (state.snapshot) {
        state.lastPopoverSignature = ''
        renderPopover(ctx, state.snapshot)
        renderHeader(ctx)
        if (state.activeTab === 'history') actions.renderHistory()
      }
    }
  }

  const onHistoryModeBarClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-return-live]')) {
      void actions.requestSelectSwarm(null, { switchToOverview: true })
    }
  }

  const onEmptyViewClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-open-diagram-modal]')) {
      actions.openDiagramModal()
      return
    }
    if (target.closest('[data-open-history]')) {
      actions.setActiveTab('history')
    }
  }

  const onRetryClick = (event: MouseEvent): void => {
    if (event.target instanceof Element && event.target.closest('[data-action="retry"]')) {
      void actions.requestRefresh()
    }
  }

  const onRefreshClick = (): void => {
    void actions.requestRefresh()
  }
  const onTabOverview = (): void => actions.setActiveTab('overview')
  const onTabBoard = (): void => actions.setActiveTab('board')
  const onTabDetails = (): void => actions.setActiveTab('details')
  const onTabHistory = (): void => actions.setActiveTab('history')
  const onModeFlow = (): void => actions.setOverviewViewMode('flow')
  const onModeRoom = (): void => actions.setOverviewViewMode('room')
  const onModeHive = (): void => actions.setOverviewViewMode('hive')

  const onTabsKeydown = (event: KeyboardEvent): void => {
    const visibleTabs = getVisibleTabs(state.snapshot?.activeSwarm ?? null)
    const idx = visibleTabs.indexOf(state.activeTab)
    if (idx < 0) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[(idx + 1) % visibleTabs.length], true)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[(idx - 1 + visibleTabs.length) % visibleTabs.length], true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[0], true)
    } else if (event.key === 'End') {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[visibleTabs.length - 1], true)
    }
  }

  const onDocumentKeydown = (event: KeyboardEvent): void => {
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
        actions.closeDiagramModal()
      } else if (state.lightboxScreenshot) {
        event.preventDefault()
        actions.closeLightbox()
      } else if (state.popoverOpen) {
        event.preventDefault()
        closePopover(ctx)
      } else if (state.activeTab === 'board') {
        const had =
          Boolean(state.searchQuery) || state.filterAgent !== 'all' || state.filterKind !== 'all'
        if (had || state.boardFilterDrawerOpen) {
          event.preventDefault()
          state.searchQuery = ''
          state.filterAgent = 'all'
          state.filterKind = 'all'
          state.boardFilterDrawerOpen = false
          dom.boardSearchInput.value = ''
          actions.render()
        }
      } else if (state.activeTab === 'details' && state.detailsSearchQuery) {
        event.preventDefault()
        state.detailsSearchQuery = ''
        dom.detailsSearchInput.value = ''
        actions.renderDetails()
      } else if (
        state.activeTab === 'history' &&
        (state.historySearchQuery || state.historyKindFilter !== 'all')
      ) {
        event.preventDefault()
        state.historySearchQuery = ''
        state.historyKindFilter = 'all'
        dom.historySearchInput.value = ''
        actions.renderHistory()
      }
      return
    }

    if (state.diagramModalOpen) {
      if (event.key === 'Tab') actions.handleDiagramModalTab(event)
      return
    }
    if (state.lightboxScreenshot || isEditable || !state.snapshot) return

    const activeSwarm = state.snapshot.activeSwarm
    const visibleTabs = getVisibleTabs(activeSwarm)
    if (event.key === '1' && visibleTabs[0]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[0])
    } else if (event.key === '2' && visibleTabs[1]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[1])
    } else if (event.key === '3' && visibleTabs[2]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[2])
    } else if (event.key === '4' && visibleTabs[3]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[3])
    } else if (event.key === '/') {
      event.preventDefault()
      let searchTab = state.activeTab
      if (searchTab === 'overview') {
        searchTab = !activeSwarm ? 'history' : isParallelRun(activeSwarm) ? 'details' : 'board'
      }
      if (!visibleTabs.includes(searchTab)) {
        searchTab = visibleTabs[visibleTabs.length - 1]
      }
      if (state.activeTab !== searchTab) {
        actions.setActiveTab(searchTab)
      }
      const input =
        searchTab === 'board'
          ? dom.boardSearchInput
          : searchTab === 'details'
            ? dom.detailsSearchInput
            : dom.historySearchInput
      input.focus()
      input.select()
    }
  }

  dom.titleBtn.addEventListener('click', onTitleClick)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocumentKeydown)
  dom.popover.addEventListener('click', onPopoverClick)
  dom.historyModeBar.addEventListener('click', onHistoryModeBarClick)
  dom.refreshBtn.addEventListener('click', onRefreshClick)
  dom.tabOverviewBtn.addEventListener('click', onTabOverview)
  dom.tabBoardBtn.addEventListener('click', onTabBoard)
  dom.tabDetailsBtn.addEventListener('click', onTabDetails)
  dom.tabHistoryBtn.addEventListener('click', onTabHistory)
  dom.agoraModeFlowBtn.addEventListener('click', onModeFlow)
  dom.agoraModeRoomBtn.addEventListener('click', onModeRoom)
  dom.agoraModeHiveBtn.addEventListener('click', onModeHive)
  dom.tabsBar.addEventListener('keydown', onTabsKeydown)
  dom.emptyView.addEventListener('click', onEmptyViewClick)
  dom.errorView.addEventListener('click', onRetryClick)
  dom.bannerHost.addEventListener('click', onRetryClick)

  return () => {
    dom.titleBtn.removeEventListener('click', onTitleClick)
    document.removeEventListener('click', onDocClick)
    document.removeEventListener('keydown', onDocumentKeydown)
    dom.popover.removeEventListener('click', onPopoverClick)
    dom.historyModeBar.removeEventListener('click', onHistoryModeBarClick)
    dom.refreshBtn.removeEventListener('click', onRefreshClick)
    dom.tabOverviewBtn.removeEventListener('click', onTabOverview)
    dom.tabBoardBtn.removeEventListener('click', onTabBoard)
    dom.tabDetailsBtn.removeEventListener('click', onTabDetails)
    dom.tabHistoryBtn.removeEventListener('click', onTabHistory)
    dom.agoraModeFlowBtn.removeEventListener('click', onModeFlow)
    dom.agoraModeRoomBtn.removeEventListener('click', onModeRoom)
    dom.agoraModeHiveBtn.removeEventListener('click', onModeHive)
    dom.tabsBar.removeEventListener('keydown', onTabsKeydown)
    dom.emptyView.removeEventListener('click', onEmptyViewClick)
    dom.errorView.removeEventListener('click', onRetryClick)
    dom.bannerHost.removeEventListener('click', onRetryClick)
  }
}
