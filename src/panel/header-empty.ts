import type { SwarmPanelSnapshot, SwarmSummaryItem } from '../protocol'
import {
  classifyMemberPhase,
  escapeHtml,
  filterSwarmHistory,
  formatRelativeTime
} from '../panel-format'
import { renderSoloDiagramCompactHtml, renderSoloDiagramSvg } from '../flow-diagrams'
import { SVG_KIND_PARALLEL, SVG_KIND_SOLO, SVG_KIND_SWARM } from './dom'
import {
  TAB_ORDER,
  getTabButton,
  getVisibleTabs,
  isOrchestratorOrCoordinator,
  isParallelRun,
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
      ? 'Independent parallel subagents (Orchestrator)'
      : 'Collaborative swarm (shared board)'

    const isFinished = !active.isActive && snap.isRecentlyFinished
    dom.statusIndicator.className = `header-status ${active.isActive ? 'is-live' : isFinished ? 'is-finished' : ''}`
    dom.statusText.textContent = active.isActive ? 'Live' : isFinished ? 'Finished' : 'Past'

    dom.tabsBar.classList.remove('is-hidden')
    dom.tabBoardBtn.classList.toggle('is-hidden', isParallel)

    const visibleTabs = getVisibleTabs(active)
    for (const tab of TAB_ORDER) {
      const btn = getTabButton(dom, tab)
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
    dom.runKindTag.title = 'Solo chat (no active swarm or parallel subagents)'
    dom.statusIndicator.className = `header-status ${soloWorking ? 'is-live' : ''}`
    dom.statusText.textContent = soloWorking ? 'Working' : 'Ready'
    dom.tabsBar.classList.add('is-hidden')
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

  if (snap.selectionMode === 'manual' && snap.activeSwarmId && snap.activeSwarmId !== activeId) {
    parts.push(
      `<button type="button" class="popover-item" data-popover-swarm="__auto__"><span class="popover-dot is-live"></span><span class="popover-item-title">Auto (active)</span></button><div class="popover-divider"></div>`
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
  const showOthers = shouldShowOtherWorkspaces(snap, state)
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

  const filteredWs = filterSwarmHistory(wsSwarms, state.historySearchQuery)
  const filteredOther = showOthers ? filterSwarmHistory(otherSwarms, state.historySearchQuery) : []

  const renderRow = (item: SwarmSummaryItem): string => {
    const parallel = isParallelRun(item)
    const kindPill = parallel
      ? `<span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>`
      : `<span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>`
    const countText = parallel
      ? item.isActive
        ? `${item.activeWorkerCount}/${item.totalWorkerCount} active`
        : `${item.totalWorkerCount} ${item.totalWorkerCount === 1 ? 'agent' : 'agents'}`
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
        <div class="section-label"><span>Recent history</span><span>${filteredWs.length}</span></div>
        <div class="empty-swarm-list">${filteredWs.map(renderRow).join('')}</div>
      </div>
    `)
  }
  if (filteredOther.length > 0) {
    parts.push(`
      <div>
        <div class="section-label"><span>Other workspaces (${filteredOther.length})</span></div>
        <div class="empty-swarm-list">${filteredOther.map(renderRow).join('')}</div>
      </div>
    `)
  }
  if (hasSearchQuery && filteredWs.length === 0 && filteredOther.length === 0) {
    parts.push(
      `<div class="muted-note" style="text-align:center;">No runs found for "${escapeHtml(state.historySearchQuery.trim())}".</div>`
    )
  }
  if (!snap.showOtherWorkspaces && otherSwarms.length > 0) {
    parts.push(`
      <button type="button" class="empty-footer-link" data-action="toggle-other-workspaces">
        ${state.showOtherWorkspacesOverride ? 'Hide other workspaces' : `Other workspaces (${otherSwarms.length})`}
      </button>
    `)
  }

  dom.emptyList.innerHTML = parts.join('')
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
      void actions.requestSelectSwarm(swarmId === '__auto__' ? null : swarmId)
      return
    }

    if (target.closest('[data-popover-toggle-others]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      if (state.snapshot) {
        state.lastPopoverSignature = ''
        renderPopover(ctx, state.snapshot)
      }
    }
  }

  const onEmptySearchInput = (): void => {
    state.historySearchQuery = dom.emptySearchInput.value
    if (state.snapshot) renderEmpty(ctx, state.snapshot)
  }

  const onEmptyViewClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-open-diagram-modal]')) {
      actions.openDiagramModal()
      return
    }
    const item = target.closest('[data-select-swarm]')
    if (item instanceof HTMLElement && item.dataset.selectSwarm) {
      void actions.requestSelectSwarm(item.dataset.selectSwarm)
      return
    }
    if (target.closest('[data-action="toggle-other-workspaces"]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      if (state.snapshot) renderEmpty(ctx, state.snapshot)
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
  const onTabMembers = (): void => actions.setActiveTab('members')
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
      } else if (!state.snapshot?.activeSwarm && state.historySearchQuery) {
        event.preventDefault()
        state.historySearchQuery = ''
        dom.emptySearchInput.value = ''
        if (state.snapshot) renderEmpty(ctx, state.snapshot)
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
      } else if (state.activeTab === 'members' && state.membersSearchQuery) {
        event.preventDefault()
        state.membersSearchQuery = ''
        dom.membersSearchInput.value = ''
        actions.renderMembers()
      }
      return
    }

    if (state.diagramModalOpen) {
      if (event.key === 'Tab') actions.handleDiagramModalTab(event)
      return
    }
    if (state.lightboxScreenshot || isEditable || !state.snapshot?.activeSwarm) return

    const visibleTabs = getVisibleTabs(state.snapshot.activeSwarm)
    if (event.key === '1' && visibleTabs[0]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[0])
    } else if (event.key === '2' && visibleTabs[1]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[1])
    } else if (event.key === '3' && visibleTabs[2]) {
      event.preventDefault()
      actions.setActiveTab(visibleTabs[2])
    } else if (event.key === '/') {
      event.preventDefault()
      const useMembers = isParallelRun(state.snapshot.activeSwarm) || state.activeTab === 'members'
      if (state.activeTab !== (useMembers ? 'members' : 'board')) {
        actions.setActiveTab(useMembers ? 'members' : 'board')
      }
      const input = useMembers ? dom.membersSearchInput : dom.boardSearchInput
      input.focus()
      input.select()
    }
  }

  dom.titleBtn.addEventListener('click', onTitleClick)
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onDocumentKeydown)
  dom.popover.addEventListener('click', onPopoverClick)
  dom.refreshBtn.addEventListener('click', onRefreshClick)
  dom.tabOverviewBtn.addEventListener('click', onTabOverview)
  dom.tabBoardBtn.addEventListener('click', onTabBoard)
  dom.tabMembersBtn.addEventListener('click', onTabMembers)
  dom.agoraModeFlowBtn.addEventListener('click', onModeFlow)
  dom.agoraModeRoomBtn.addEventListener('click', onModeRoom)
  dom.agoraModeHiveBtn.addEventListener('click', onModeHive)
  dom.tabsBar.addEventListener('keydown', onTabsKeydown)
  dom.emptySearchInput.addEventListener('input', onEmptySearchInput)
  dom.emptyView.addEventListener('click', onEmptyViewClick)
  dom.errorView.addEventListener('click', onRetryClick)
  dom.bannerHost.addEventListener('click', onRetryClick)

  return () => {
    dom.titleBtn.removeEventListener('click', onTitleClick)
    document.removeEventListener('click', onDocClick)
    document.removeEventListener('keydown', onDocumentKeydown)
    dom.popover.removeEventListener('click', onPopoverClick)
    dom.refreshBtn.removeEventListener('click', onRefreshClick)
    dom.tabOverviewBtn.removeEventListener('click', onTabOverview)
    dom.tabBoardBtn.removeEventListener('click', onTabBoard)
    dom.tabMembersBtn.removeEventListener('click', onTabMembers)
    dom.agoraModeFlowBtn.removeEventListener('click', onModeFlow)
    dom.agoraModeRoomBtn.removeEventListener('click', onModeRoom)
    dom.agoraModeHiveBtn.removeEventListener('click', onModeHive)
    dom.tabsBar.removeEventListener('keydown', onTabsKeydown)
    dom.emptySearchInput.removeEventListener('input', onEmptySearchInput)
    dom.emptyView.removeEventListener('click', onEmptyViewClick)
    dom.errorView.removeEventListener('click', onRetryClick)
    dom.bannerHost.removeEventListener('click', onRetryClick)
  }
}
