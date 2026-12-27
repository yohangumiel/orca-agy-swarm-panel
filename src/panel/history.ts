import type { SwarmDetail, SwarmMember, SwarmSummaryItem } from '../protocol'
import {
  escapeHtml,
  filterSwarmHistory,
  formatModelLabel,
  formatRelativeTime
} from '../panel-format'
import { renderBeeAvatarSvg } from '../bee-sprites'
import {
  formatUsageLabel,
  renderMemberAlertsHtml,
  renderTouchedFilesRowHtml
} from './details'
import { SVG_KIND_PARALLEL, SVG_KIND_SWARM } from './dom'
import {
  getPlanTaskSafe,
  isParallelRun,
  partitionSwarmMembers,
  shouldShowOtherWorkspaces
} from './state'
import {
  getTranscriptStateSignature,
  handleTranscriptContainerClick,
  renderTranscriptDrawerHtml
} from './transcript-drawer'
import type { HistoryKindFilter, PanelContext } from './types'

export interface HistoryController {
  renderHistory(): void
  dispose(): void
}

const HISTORY_KIND_OPTIONS: ReadonlyArray<{ value: HistoryKindFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'swarm', label: 'Swarm' },
  { value: 'parallel', label: 'Parallel' }
]

export function createHistoryController(ctx: PanelContext): HistoryController {
  const { dom, state, actions } = ctx

  const renderEarlierMemberCard = (
    swarm: SwarmDetail,
    member: SwarmMember,
    origin: 'swarm' | 'parallel'
  ): string => {
    const isExpanded = state.expandedMember === member.name
    const statusLabel = origin === 'parallel' ? 'Done' : 'Retired'
    const modelLabel = formatModelLabel(member.model || '')
    const usageLabel = formatUsageLabel(member.stepCount, member.totalTokens)
    const brief = member.taskBrief?.trim() || getPlanTaskSafe(swarm.plan, member.name)
    const delivery = member.deliverySummary?.trim() || ''
    const alertsHtml = renderMemberAlertsHtml(swarm, member, 0, false)
    const filesRowHtml = renderTouchedFilesRowHtml(member.touchedFiles)

    const fields: string[] = []
    if (brief) {
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-in">IN</span>
          <span class="detail-field-value">${escapeHtml(brief)}</span>
        </div>
      `)
    }
    if (delivery) {
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-out">OUT</span>
          <span class="detail-field-value is-out">${escapeHtml(delivery)}</span>
        </div>
      `)
    }
    if (filesRowHtml) {
      fields.push(filesRowHtml)
    }

    const drawerHtml = isExpanded
      ? renderTranscriptDrawerHtml(state, swarm.swarmId, member.name, origin === 'swarm')
      : ''

    return `
      <div class="detail-card is-done" data-member-card="${escapeHtml(member.name)}">
        <button type="button" class="detail-card-head" data-toggle-member="${escapeHtml(member.name)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
          <span class="detail-card-avatar">
            ${renderBeeAvatarSvg(member.name, member.role, {
              size: 24,
              retired: true,
              activeDot: false
            })}
          </span>
          <span class="detail-card-head-main">
            <span class="detail-card-title-row">
              <span class="detail-card-name">@${escapeHtml(member.name)}</span>
              <span class="fanout-status-badge is-done">${escapeHtml(statusLabel)}</span>
              <span class="detail-card-chevron" aria-hidden="true">${isExpanded ? '▾' : '▸'}</span>
            </span>
            ${
              modelLabel || usageLabel
                ? `<span class="detail-card-sub-row">
                    ${modelLabel ? `<span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span>` : ''}
                    ${usageLabel ? `<span class="detail-usage-pill" title="Recorded steps and tokens">${escapeHtml(usageLabel)}</span>` : ''}
                  </span>`
                : ''
            }
          </span>
        </button>
        ${alertsHtml}
        ${
          fields.length > 0
            ? `<div class="detail-card-fields" data-toggle-member-area="${escapeHtml(member.name)}">${fields.join('')}</div>`
            : ''
        }
        ${drawerHtml}
      </div>
    `
  }

  const renderRunCard = (
    item: SwarmSummaryItem,
    activeId: string,
    isManualSelection: boolean
  ): string => {
    const selected = Boolean(activeId && item.swarmId === activeId)
    const parallel = isParallelRun(item)
    const kindPill = parallel
      ? `<span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>`
      : `<span class="run-kind-pill is-swarm">${SVG_KIND_SWARM}<span>Swarm</span></span>`
    const countText = parallel
      ? item.isActive
        ? `${item.activeWorkerCount}/${item.totalWorkerCount} active`
        : `${item.totalWorkerCount} ${item.totalWorkerCount === 1 ? 'agent' : 'agents'}`
      : item.isActive
        ? `${item.activeWorkerCount}/${item.totalWorkerCount} active · ${item.messageCount} ${item.messageCount === 1 ? 'post' : 'posts'}`
        : `${item.messageCount} ${item.messageCount === 1 ? 'post' : 'posts'}`
    const title = item.title || item.swarmId
    const selectedBadge = selected
      ? `<span class="history-current-badge">${isManualSelection ? 'Viewing' : 'Current'}</span>`
      : ''

    return `
      <button type="button" class="history-run-card ${selected ? 'is-selected' : ''}" data-select-swarm="${escapeHtml(item.swarmId)}">
        <span class="history-run-top">
          <span class="popover-dot ${item.isActive ? 'is-live' : ''}"></span>
          <span class="history-run-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
          ${selectedBadge}
        </span>
        <span class="history-run-bottom">
          ${kindPill}
          <span class="history-run-meta">${escapeHtml(countText)} · ${escapeHtml(formatRelativeTime(item.updatedAtMs))}</span>
        </span>
      </button>
    `
  }

  const matchesKindFilter = (kind: 'swarm' | 'parallel'): boolean =>
    state.historyKindFilter === 'all' || state.historyKindFilter === kind

  const renderHistory = (): void => {
    const snap = state.snapshot
    if (!snap) {
      dom.historyFilterPills.innerHTML = ''
      dom.historyList.innerHTML = ''
      state.lastHistorySignature = ''
      return
    }

    if (
      dom.historySearchInput.value !== state.historySearchQuery &&
      document.activeElement !== dom.historySearchInput
    ) {
      dom.historySearchInput.value = state.historySearchQuery
    }

    const activeSwarm = snap.activeSwarm
    const activeId = activeSwarm?.swarmId ?? ''
    const isManual = snap.selectionMode === 'manual'
    const showOthers = shouldShowOtherWorkspaces(snap, state)
    const query = state.historySearchQuery.trim()
    const queryLower = query.toLowerCase()

    const partitioned = activeSwarm ? partitionSwarmMembers(activeSwarm) : null
    const earlierItems: Array<{ member: SwarmMember; origin: 'swarm' | 'parallel' }> = partitioned
      ? [
          ...partitioned.earlierParallelSubagents.map((member) => ({
            member,
            origin: 'parallel' as const
          })),
          ...partitioned.earlierSwarmWorkers.map((member) => ({
            member,
            origin: 'swarm' as const
          }))
        ]
      : []

    const wsSwarms = snap.recentSwarms.filter((item) => item.matchesWorkspace)
    const otherSwarms = snap.recentSwarms.filter((item) => !item.matchesWorkspace)

    const sig = [
      activeId,
      isManual ? '1' : '0',
      snap.showOtherWorkspaces ? '1' : '0',
      state.showOtherWorkspacesOverride ? '1' : '0',
      state.historyKindFilter,
      query,
      getTranscriptStateSignature(state, activeId || null),
      earlierItems
        .map(
          ({ member, origin }) =>
            `${origin}:${member.name}:${member.model}:${member.taskBrief ?? ''}:${member.deliverySummary ?? ''}:${member.updatedAtMs ?? 0}:${(member.touchedFiles ?? []).join(',')}:${member.stepCount ?? 0}:${member.totalTokens ?? 0}:${member.hasRecentError ? 1 : 0}:${member.lastErrorSummary ?? ''}`
        )
        .join(';'),
      ...snap.recentSwarms.map(
        (s) =>
          `${s.swarmId}:${s.runKind ?? 'swarm'}:${s.title}:${s.isActive ? 1 : 0}:${s.matchesWorkspace ? 1 : 0}:${s.activeWorkerCount}:${s.totalWorkerCount}:${s.messageCount}:${s.updatedAtMs}`
      )
    ].join('|')

    if (sig === state.lastHistorySignature) return
    state.lastHistorySignature = sig

    const prevScroll = dom.main.scrollTop
    const savedTranscriptScrolls = new Map<string, number>()
    dom.historyList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        savedTranscriptScrolls.set(el.dataset.transcriptScroll, el.scrollTop)
      }
    })

    // Filter pills: All | Swarm | Parallel
    dom.historyFilterPills.innerHTML = HISTORY_KIND_OPTIONS.map((opt) => {
      const isActive = state.historyKindFilter === opt.value
      return `<button type="button" class="filter-chip ${isActive ? 'is-active' : ''}" data-history-kind="${opt.value}" aria-pressed="${isActive ? 'true' : 'false'}">${opt.label}</button>`
    }).join('')

    const sections: string[] = []

    // Section 1: Earlier in this chat (only when activeSwarm has retired Swarm workers or earlier-turn Parallel subagents)
    if (activeSwarm && earlierItems.length > 0) {
      const filteredEarlier = earlierItems
        .filter(({ member, origin }) => {
          if (!matchesKindFilter(origin)) return false
          if (!queryLower) return true
          const modelLabel = formatModelLabel(member.model || '').toLowerCase()
          const brief = (
            member.taskBrief?.trim() || getPlanTaskSafe(activeSwarm.plan, member.name)
          ).toLowerCase()
          const delivery = (member.deliverySummary ?? '').toLowerCase()
          const touchedFiles = (member.touchedFiles ?? []).join(' ').toLowerCase()
          const errorSummary = (member.lastErrorSummary ?? '').toLowerCase()
          return (
            member.name.toLowerCase().includes(queryLower) ||
            member.role.toLowerCase().includes(queryLower) ||
            member.model.toLowerCase().includes(queryLower) ||
            modelLabel.includes(queryLower) ||
            brief.includes(queryLower) ||
            delivery.includes(queryLower) ||
            touchedFiles.includes(queryLower) ||
            errorSummary.includes(queryLower)
          )
        })
        .sort((a, b) => (b.member.updatedAtMs ?? 0) - (a.member.updatedAtMs ?? 0))

      if (filteredEarlier.length > 0) {
        sections.push(`
          <div class="history-section">
            <div class="section-label"><span>Earlier in this chat</span><span>${filteredEarlier.length}</span></div>
            <div class="details-cards-stack">
              ${filteredEarlier.map(({ member, origin }) => renderEarlierMemberCard(activeSwarm, member, origin)).join('')}
            </div>
          </div>
        `)
      }
    }

    // Section 2: Workspace history
    const kindFilteredWs = wsSwarms.filter((item) =>
      matchesKindFilter(isParallelRun(item) ? 'parallel' : 'swarm')
    )
    const filteredWs = filterSwarmHistory(kindFilteredWs, query)

    const kindFilteredOther = otherSwarms.filter((item) =>
      matchesKindFilter(isParallelRun(item) ? 'parallel' : 'swarm')
    )
    const filteredOther = showOthers ? filterSwarmHistory(kindFilteredOther, query) : []

    if (filteredWs.length > 0) {
      sections.push(`
        <div class="history-section">
          <div class="section-label"><span>Workspace history</span><span>${filteredWs.length}</span></div>
          <div class="history-run-list">
            ${filteredWs.map((item) => renderRunCard(item, activeId, isManual)).join('')}
          </div>
        </div>
      `)
    } else if (wsSwarms.length === 0 && earlierItems.length === 0 && filteredOther.length === 0) {
      sections.push('<div class="muted-note">No past runs in this workspace yet.</div>')
    } else if (
      (query || state.historyKindFilter !== 'all') &&
      filteredWs.length === 0 &&
      filteredOther.length === 0 &&
      sections.length === 0
    ) {
      const desc = query
        ? `No history matches "${query}".`
        : `No ${state.historyKindFilter} runs in this workspace.`
      sections.push(`<div class="muted-note" style="text-align:center;">${escapeHtml(desc)}</div>`)
    }

    if (showOthers && filteredOther.length > 0) {
      sections.push(`
        <div class="history-section">
          <div class="section-label"><span>Other workspaces</span><span>${filteredOther.length}</span></div>
          <div class="history-run-list">
            ${filteredOther.map((item) => renderRunCard(item, activeId, isManual)).join('')}
          </div>
        </div>
      `)
    }

    if (!snap.showOtherWorkspaces && otherSwarms.length > 0) {
      sections.push(`
        <button type="button" class="empty-footer-link" data-action="toggle-other-workspaces">
          ${state.showOtherWorkspacesOverride ? 'Hide other workspaces' : `Other workspaces (${otherSwarms.length})`}
        </button>
      `)
    }

    dom.historyList.innerHTML = sections.join('')

    dom.historyList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        const saved = savedTranscriptScrolls.get(el.dataset.transcriptScroll)
        if (typeof saved === 'number') el.scrollTop = saved
      }
    })
    dom.main.scrollTop = prevScroll
  }

  // ---- Events ----

  const onSearchInput = (): void => {
    state.historySearchQuery = dom.historySearchInput.value
    renderHistory()
  }

  const onFilterPillsClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-history-kind]')
    if (btn instanceof HTMLElement && btn.dataset.historyKind) {
      const next = btn.dataset.historyKind as HistoryKindFilter
      if (next === 'all' || next === 'swarm' || next === 'parallel') {
        state.historyKindFilter = next
        renderHistory()
      }
    }
  }

  const onListClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    if (handleTranscriptContainerClick(ctx, target)) {
      return
    }

    const selectBtn = target.closest('[data-select-swarm]')
    if (selectBtn instanceof HTMLElement && selectBtn.dataset.selectSwarm) {
      void actions.requestSelectSwarm(selectBtn.dataset.selectSwarm, { switchToOverview: true })
      return
    }

    if (target.closest('[data-action="toggle-other-workspaces"]')) {
      state.showOtherWorkspacesOverride = !state.showOtherWorkspacesOverride
      actions.renderHeader()
      renderHistory()
      return
    }

    const toggleBtn = target.closest('[data-toggle-member]')
    if (toggleBtn instanceof HTMLElement && toggleBtn.dataset.toggleMember) {
      actions.toggleMemberTranscript(toggleBtn.dataset.toggleMember)
      return
    }

    const toggleArea = target.closest('[data-toggle-member-area]')
    if (toggleArea instanceof HTMLElement && toggleArea.dataset.toggleMemberArea) {
      const selection = window.getSelection?.()?.toString() ?? ''
      if (!selection) {
        actions.toggleMemberTranscript(toggleArea.dataset.toggleMemberArea)
      }
    }
  }

  dom.historySearchInput.addEventListener('input', onSearchInput)
  dom.historyFilterPills.addEventListener('click', onFilterPillsClick)
  dom.historyList.addEventListener('click', onListClick)

  const dispose = (): void => {
    dom.historySearchInput.removeEventListener('input', onSearchInput)
    dom.historyFilterPills.removeEventListener('click', onFilterPillsClick)
    dom.historyList.removeEventListener('click', onListClick)
  }

  return {
    renderHistory,
    dispose
  }
}
