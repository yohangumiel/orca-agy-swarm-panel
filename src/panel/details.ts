import type { BoardMessage, SwarmDetail, SwarmMember } from '../protocol'
import {
  classifyMemberPhase,
  computePhaseProgress,
  escapeHtml,
  formatModelLabel,
  formatRelativeTime,
  isMemberDone,
  isMemberWorking
} from '../panel-format'
import { renderBeeAvatarSvg } from '../bee-sprites'
import { summarizeBubbleText } from '../stage-sim'
import {
  buildLatestExchangeByAgent,
  firstDirectMention,
  formatDuration,
  formatPhaseStatusLabel,
  getPlanTaskSafe,
  isOrchestratorOrCoordinator,
  isSafeImageDataUrl,
  parseCreatedAtMs,
  partitionSwarmMembers,
  phaseOrderWeight,
  renderMemberSkillsHtml,
  screenshotKey,
  sortBoardMessages
} from './state'
import {
  getTranscriptStateSignature,
  handleTranscriptContainerClick,
  renderTranscriptDrawerHtml
} from './transcript-drawer'
import type { PanelContext } from './types'

export interface DetailsController {
  renderDetails(): void
  updateScreenshotThumbInPlace(targetPath?: string): void
  dispose(): void
}

const WAIT_ALERT_THRESHOLD_MS = 180_000
const MAX_TOUCHED_FILES_DISPLAY = 5

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return ''
  const rounded = Math.round(tokens)
  if (rounded < 1000) return `${rounded} tok`
  if (rounded < 99_950) {
    const k = (rounded / 1000).toFixed(1).replace(/\.0$/, '')
    return `${k}k tok`
  }
  if (rounded < 999_500) {
    return `${Math.round(rounded / 1000)}k tok`
  }
  const m = (rounded / 1_000_000).toFixed(1).replace(/\.0$/, '')
  return `${m}M tok`
}

export function formatUsageLabel(stepCount?: number, totalTokens?: number): string {
  const steps =
    typeof stepCount === 'number' && Number.isFinite(stepCount) && stepCount > 0
      ? Math.floor(stepCount)
      : 0
  const tokensText =
    typeof totalTokens === 'number' && Number.isFinite(totalTokens) && totalTokens > 0
      ? formatCompactTokens(totalTokens)
      : ''
  const parts: string[] = []
  if (steps > 0) parts.push(`${steps} ${steps === 1 ? 'step' : 'steps'}`)
  if (tokensText) parts.push(tokensText)
  return parts.join(' · ')
}

export function getWaitingAlertMinutes(
  swarm: SwarmDetail,
  member: SwarmMember,
  referenceNowMs: number
): number {
  if (
    !swarm.isActive ||
    member.killed ||
    member.phase !== 'waiting' ||
    isOrchestratorOrCoordinator(member)
  ) {
    return 0
  }
  const updatedAtMs =
    typeof member.updatedAtMs === 'number' && Number.isFinite(member.updatedAtMs)
      ? member.updatedAtMs
      : 0
  if (updatedAtMs <= 0) return 0
  const waitMs = referenceNowMs - updatedAtMs
  if (waitMs < WAIT_ALERT_THRESHOLD_MS) return 0
  return Math.floor(waitMs / 60_000)
}

export function renderTouchedFilesRowHtml(
  touchedFiles: readonly string[] | undefined,
  maxCount = MAX_TOUCHED_FILES_DISPLAY
): string {
  if (!Array.isArray(touchedFiles) || touchedFiles.length === 0) return ''
  const seen = new Set<string>()
  const files: string[] = []
  for (const raw of touchedFiles) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (seen.has(trimmed)) continue
    seen.add(trimmed)
    files.push(trimmed)
    if (files.length >= maxCount) break
  }
  if (files.length === 0) return ''
  const chips = files
    .map((file) => `<span class="detail-file-chip" title="${escapeHtml(file)}">${escapeHtml(file)}</span>`)
    .join('')
  return `
    <div class="detail-field-row detail-files-row">
      <span class="detail-field-tag is-files">FILES</span>
      <span class="detail-files-chips">${chips}</span>
    </div>
  `
}

export function renderMemberAlertsHtml(
  swarm: SwarmDetail,
  member: SwarmMember,
  referenceNowMs: number,
  includeWaitAlert = true
): string {
  const badges: string[] = []
  if (member.hasRecentError) {
    const summary = member.lastErrorSummary?.trim() || 'Recent command failed'
    badges.push(
      `<span class="detail-alert-badge is-error" title="${escapeHtml(summary)}">⚠ ${escapeHtml(summary)}</span>`
    )
  }
  if (includeWaitAlert) {
    const waitMins = getWaitingAlertMinutes(swarm, member, referenceNowMs)
    if (waitMins >= 3) {
      badges.push(
        `<span class="detail-alert-badge is-wait" title="Waiting for ${waitMins} minutes">⏱ Waiting ${waitMins}m</span>`
      )
    }
  }
  if (badges.length === 0) return ''
  return `<div class="detail-alert-row" data-toggle-member-area="${escapeHtml(member.name)}">${badges.join('')}</div>`
}

function buildModelMixLabel(members: readonly SwarmMember[]): string {
  const counts = new Map<string, number>()
  for (const m of members) {
    const label = formatModelLabel(m.model || '')
    if (!label) continue
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  if (counts.size === 0) return ''
  return [...counts.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .map(([label, count]) => `${count}× ${label}`)
    .join(' · ')
}

function buildLiveCountsLabel(members: readonly SwarmMember[]): string {
  let running = 0
  let waiting = 0
  let done = 0
  for (const m of members) {
    const phase = classifyMemberPhase(m)
    if (phase === 'working') running += 1
    else if (phase === 'waiting') waiting += 1
    else if (phase === 'done') done += 1
  }
  const parts: string[] = []
  if (running > 0) parts.push(`${running} running`)
  if (waiting > 0) parts.push(`${waiting} waiting`)
  if (done > 0) parts.push(`${done} done`)
  if (parts.length === 0) {
    return members.length > 0 ? `${members.length} idle` : '0 active'
  }
  return parts.join(' · ')
}

export function createDetailsController(ctx: PanelContext): DetailsController {
  const { dom, state, actions } = ctx

  const buildScreenshotMediaHtml = (
    swarmId: string,
    item: { seq: number; path: string; caption: string }
  ): string => {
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
        <span class="tok-seq" data-retry-screenshot="${escapeHtml(item.path)}">Retry</span>
      </div>
    `
  }

  const buildScreenshotsGridHtml = (swarm: SwarmDetail): string =>
    (swarm.screenshots ?? [])
      .map((item, idx) => {
        const rel = item.time ? formatRelativeTime(item.time) : ''
        return `
          <div class="screenshot-tile">
            <button type="button" class="screenshot-thumb-btn" data-open-screenshot="${idx}" title="Inspect screenshot #${item.seq}">
              ${buildScreenshotMediaHtml(swarm.swarmId, item)}
            </button>
            <div class="screenshot-meta">
              <button type="button" class="tok-seq" data-jump-seq="${item.seq}">#${item.seq}</button>
              <span class="screenshot-agent">${escapeHtml(item.agent)}</span>
              ${rel ? `<span style="margin-left:auto;">${escapeHtml(rel)}</span>` : ''}
            </div>
            ${item.caption ? `<div class="screenshot-caption" title="${escapeHtml(item.caption)}">${escapeHtml(item.caption)}</div>` : ''}
          </div>
        `
      })
      .join('')

  const updateScreenshotThumbInPlace = (targetPath?: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm || state.activeTab !== 'details') return
    const grid = dom.detailsList.querySelector('[data-details-screenshots-grid]')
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

  const renderThreadsSectionHtml = (
    threads: ReturnType<typeof computePhaseProgress>['threads']
  ): string => {
    if (threads.length === 0) return ''
    const cardsHtml = threads
      .map((thread) => {
        const isDone = thread.status === 'done'
        const statusLabel = isDone ? 'Done' : thread.status === 'active' ? 'Running' : 'Waiting'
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

    return `
      <div class="overview-section">
        <div class="overview-section-head">
          <span class="overview-section-title">Threads</span>
          <span class="overview-section-meta">${threads.filter((t) => t.status === 'done').length}/${threads.length} done</span>
        </div>
        <div class="threads-stack">${cardsHtml}</div>
      </div>
    `
  }

  const renderParallelAgentCard = (
    swarm: SwarmDetail,
    member: SwarmMember,
    referenceNowMs: number,
    isOrchestrator = false
  ): string => {
    const phase = classifyMemberPhase(member)
    const isDone = phase === 'done'
    const isActivePhase = phase === 'working' || phase === 'waiting'
    const isExpanded = state.expandedMember === member.name
    const statusLabel = isOrchestrator ? 'Orchestrator' : formatPhaseStatusLabel(phase)
    const modelLabel = formatModelLabel(member.model || '')
    const usageLabel = formatUsageLabel(member.stepCount, member.totalTokens)
    const brief = member.taskBrief?.trim() || getPlanTaskSafe(swarm.plan, member.name)
    const activity =
      (isActivePhase || (isOrchestrator && swarm.isActive)) && member.currentActivity?.trim()
        ? summarizeBubbleText(member.currentActivity.trim(), 110)
        : ''
    const delivery = isDone && member.deliverySummary?.trim() ? member.deliverySummary.trim() : ''
    const skillsHtml = renderMemberSkillsHtml(member.activeSkills, 3)
    const alertsHtml = renderMemberAlertsHtml(swarm, member, referenceNowMs, true)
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
    if (activity) {
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-now">NOW</span>
          <span class="detail-field-value is-now" title="${escapeHtml(activity)}">▸ ${escapeHtml(activity)}</span>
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
      ? renderTranscriptDrawerHtml(state, swarm.swarmId, member.name, false)
      : ''

    return `
      <div class="detail-card ${isOrchestrator ? 'is-coordinator' : `is-${phase}`}" data-member-card="${escapeHtml(member.name)}">
        <button type="button" class="detail-card-head" data-toggle-member="${escapeHtml(member.name)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
          <span class="detail-card-avatar">
            ${renderBeeAvatarSvg(member.name, isOrchestrator ? 'coordinator' : member.role, {
              size: isOrchestrator ? 26 : 24,
              retired: !isOrchestrator && isDone,
              activeDot: swarm.isActive && phase === 'working'
            })}
          </span>
          <span class="detail-card-head-main">
            <span class="detail-card-title-row">
              <span class="detail-card-name">${escapeHtml(isOrchestrator ? 'Orchestrator' : member.name)}</span>
              <span class="fanout-status-badge ${isOrchestrator ? 'is-waiting' : `is-${phase}`}">${escapeHtml(statusLabel)}</span>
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
        ${skillsHtml ? `<div class="detail-card-skills">${skillsHtml}</div>` : ''}
        ${
          fields.length > 0
            ? `<div class="detail-card-fields" data-toggle-member-area="${escapeHtml(member.name)}">${fields.join('')}</div>`
            : ''
        }
        ${drawerHtml}
      </div>
    `
  }

  const renderSwarmAgentCard = (
    swarm: SwarmDetail,
    member: SwarmMember,
    latestExchangeByAgent: ReadonlyMap<string, BoardMessage>,
    referenceNowMs: number,
    isCoordinator: boolean
  ): string => {
    const phase = classifyMemberPhase(member)
    const isDone = phase === 'done'
    const isActivePhase = phase === 'working' || phase === 'waiting'
    const isExpanded = state.expandedMember === member.name
    const statusLabel = isCoordinator
      ? swarm.isActive
        ? 'Coordinator'
        : 'Coordinator · Done'
      : formatPhaseStatusLabel(phase)
    const statusBadgeCls = isCoordinator
      ? swarm.isActive
        ? 'is-waiting'
        : 'is-done'
      : `is-${phase}`
    const modelLabel = formatModelLabel(member.model || '')
    const usageLabel = formatUsageLabel(member.stepCount, member.totalTokens)
    const task =
      getPlanTaskSafe(swarm.plan, member.name) ||
      member.taskBrief?.trim() ||
      (isCoordinator ? swarm.plan?.goalLine?.trim() ?? '' : '')
    const activity =
      (isActivePhase || (isCoordinator && swarm.isActive)) && member.currentActivity?.trim()
        ? summarizeBubbleText(member.currentActivity.trim(), 110)
        : ''
    const lastExchange = latestExchangeByAgent.get(member.name.toLowerCase()) ?? null
    const skillsHtml = renderMemberSkillsHtml(member.activeSkills, 3)
    const alertsHtml = renderMemberAlertsHtml(swarm, member, referenceNowMs, true)
    const filesRowHtml = renderTouchedFilesRowHtml(member.touchedFiles)

    const fields: string[] = []
    if (task) {
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-task">TASK</span>
          <span class="detail-field-value">${escapeHtml(task)}</span>
        </div>
      `)
    }
    if (activity) {
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-now">NOW</span>
          <span class="detail-field-value is-now" title="${escapeHtml(activity)}">▸ ${escapeHtml(activity)}</span>
        </div>
      `)
    }
    if (lastExchange) {
      const targetMention = firstDirectMention(lastExchange)
      const routeText = targetMention
        ? `@${lastExchange.agent} → @${targetMention}`
        : `@${lastExchange.agent}`
      const preview = summarizeBubbleText(lastExchange.text, 140)
      fields.push(`
        <div class="detail-field-row">
          <span class="detail-field-tag is-discussing">DISCUSSING</span>
          <span class="detail-field-value detail-discussing-val">
            <button type="button" class="tok-seq" data-jump-seq="${lastExchange.seq}" title="Jump to #${lastExchange.seq} on Board">#${lastExchange.seq}</button>
            <span class="detail-discussing-route">${escapeHtml(routeText)}:</span>
            <span>${escapeHtml(preview)}</span>
          </span>
        </div>
      `)
    }
    if (filesRowHtml) {
      fields.push(filesRowHtml)
    }

    const drawerHtml = isExpanded
      ? renderTranscriptDrawerHtml(state, swarm.swarmId, member.name, true)
      : ''

    return `
      <div class="detail-card ${isCoordinator ? 'is-coordinator' : `is-${phase}`}" data-member-card="${escapeHtml(member.name)}">
        <button type="button" class="detail-card-head" data-toggle-member="${escapeHtml(member.name)}" aria-expanded="${isExpanded ? 'true' : 'false'}">
          <span class="detail-card-avatar">
            ${renderBeeAvatarSvg(member.name, isCoordinator ? 'coordinator' : member.role, {
              size: isCoordinator ? 26 : 24,
              retired: !isCoordinator && isDone,
              activeDot: swarm.isActive && phase === 'working'
            })}
          </span>
          <span class="detail-card-head-main">
            <span class="detail-card-title-row">
              <span class="detail-card-name">@${escapeHtml(member.name)}</span>
              <span class="fanout-status-badge ${statusBadgeCls}">${escapeHtml(statusLabel)}</span>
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
        ${skillsHtml ? `<div class="detail-card-skills">${skillsHtml}</div>` : ''}
        ${
          fields.length > 0
            ? `<div class="detail-card-fields" data-toggle-member-area="${escapeHtml(member.name)}">${fields.join('')}</div>`
            : ''
        }
        ${drawerHtml}
      </div>
    `
  }

  let waitTickTimer: ReturnType<typeof setInterval> | null = null

  const stopWaitTickTimer = (): void => {
    if (waitTickTimer !== null) {
      clearInterval(waitTickTimer)
      waitTickTimer = null
    }
  }

  const syncWaitTickTimer = (swarm: SwarmDetail | null): void => {
    const hasWaitingWorker =
      Boolean(swarm?.isActive) &&
      state.activeTab === 'details' &&
      !document.hidden &&
      (swarm?.members ?? []).some(
        (m) =>
          !m.killed &&
          m.phase === 'waiting' &&
          !isOrchestratorOrCoordinator(m) &&
          typeof m.updatedAtMs === 'number' &&
          m.updatedAtMs > 0
      )
    if (!hasWaitingWorker) {
      stopWaitTickTimer()
      return
    }
    if (waitTickTimer === null) {
      waitTickTimer = setInterval(() => {
        const current = state.snapshot?.activeSwarm ?? null
        if (!current?.isActive || state.activeTab !== 'details' || document.hidden) {
          stopWaitTickTimer()
          return
        }
        renderDetails()
      }, 20_000)
    }
  }

  const renderDetails = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      stopWaitTickTimer()
      dom.detailsList.innerHTML = ''
      state.lastDetailsSignature = ''
      return
    }
    syncWaitTickTimer(swarm)

    if (
      dom.detailsSearchInput.value !== state.detailsSearchQuery &&
      document.activeElement !== dom.detailsSearchInput
    ) {
      dom.detailsSearchInput.value = state.detailsSearchQuery
    }

    const query = state.detailsSearchQuery.trim().toLowerCase()
    const sortedMsgs = sortBoardMessages(swarm.messages)
    const latestExchangeByAgent = buildLatestExchangeByAgent(sortedMsgs)
    const partitioned = partitionSwarmMembers(swarm)
    const {
      coordinator,
      isParallel,
      isHybrid,
      detailsSwarmWorkers,
      detailsParallelSubagents,
      earlierSwarmWorkers,
      earlierParallelSubagents
    } = partitioned

    const allSwarmWorkersForProgress = isParallel
      ? []
      : swarm.members.filter((m) => m !== coordinator && m.memberOrigin !== 'parallel')
    const swarmProgress = !isParallel
      ? computePhaseProgress(swarm.plan, allSwarmWorkersForProgress)
      : null
    const screenshots = !isParallel ? swarm.screenshots ?? [] : []

    const createdMs = parseCreatedAtMs(swarm.createdAt)
    const referenceNowMs = swarm.isActive
      ? Math.max(swarm.updatedAtMs, state.snapshot?.generatedAt ?? 0, Date.now())
      : Math.max(swarm.updatedAtMs, state.snapshot?.generatedAt ?? swarm.updatedAtMs)
    const endMs = swarm.isActive ? referenceNowMs : swarm.updatedAtMs
    const durationLabel =
      createdMs !== null && endMs >= createdMs ? formatDuration(endMs - createdMs) : ''

    const scopeMembersForStats: SwarmMember[] = isParallel
      ? detailsParallelSubagents.length > 0
        ? detailsParallelSubagents
        : coordinator
          ? [coordinator]
          : []
      : [
          ...detailsSwarmWorkers,
          ...detailsParallelSubagents,
          ...(detailsSwarmWorkers.length === 0 && detailsParallelSubagents.length === 0 && coordinator
            ? [coordinator]
            : [])
        ]

    const modelMixMembers: SwarmMember[] = [
      ...(coordinator ? [coordinator] : []),
      ...detailsSwarmWorkers,
      ...detailsParallelSubagents
    ]

    const matchesQuery = (m: SwarmMember): boolean => {
      if (!query) return true
      const modelLabel = formatModelLabel(m.model || '').toLowerCase()
      const task = getPlanTaskSafe(swarm.plan, m.name).toLowerCase()
      const brief = (m.taskBrief ?? '').toLowerCase()
      const activity = (m.currentActivity ?? '').toLowerCase()
      const delivery = (m.deliverySummary ?? '').toLowerCase()
      const skills = (m.activeSkills ?? []).join(' ').toLowerCase()
      const touchedFiles = (m.touchedFiles ?? []).join(' ').toLowerCase()
      const errorSummary = (m.lastErrorSummary ?? '').toLowerCase()
      const lastEx = latestExchangeByAgent.get(m.name.toLowerCase())
      const discussionText = lastEx
        ? `#${lastEx.seq} ${lastEx.agent} ${lastEx.mentions.join(' ')} ${lastEx.text}`.toLowerCase()
        : ''
      return (
        m.name.toLowerCase().includes(query) ||
        m.role.toLowerCase().includes(query) ||
        m.model.toLowerCase().includes(query) ||
        modelLabel.includes(query) ||
        task.includes(query) ||
        brief.includes(query) ||
        activity.includes(query) ||
        delivery.includes(query) ||
        skills.includes(query) ||
        touchedFiles.includes(query) ||
        errorSummary.includes(query) ||
        discussionText.includes(query)
      )
    }

    const sortByPhaseAndName = (list: readonly SwarmMember[]): SwarmMember[] =>
      [...list].sort((a, b) => {
        const diff = phaseOrderWeight(classifyMemberPhase(a)) - phaseOrderWeight(classifyMemberPhase(b))
        return diff !== 0 ? diff : a.name.localeCompare(b.name)
      })

    const filteredCoordinator = coordinator && matchesQuery(coordinator) ? coordinator : null
    const filteredSwarmWorkers = sortByPhaseAndName(detailsSwarmWorkers.filter(matchesQuery))
    const filteredParallelSubagents = sortByPhaseAndName(
      detailsParallelSubagents.filter(matchesQuery)
    )

    const sig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      swarm.isActive ? '1' : '0',
      swarm.totalMessageCount,
      durationLabel,
      query,
      getTranscriptStateSignature(state, swarm.swarmId),
      [...state.expandedThreadIds].sort().join(','),
      JSON.stringify(swarm.plan?.tasks ?? {}),
      (swarm.plan?.threads ?? [])
        .map((t) => `${t.id}:${t.title}:${t.goal}:${t.tasks.join(',')}`)
        .join(';'),
      screenshots
        .map((s) => {
          const entry = state.screenshots.get(screenshotKey(swarm.swarmId, s.path))
          const status = entry ? (entry.loading ? 'L' : entry.dataUrl ? 'D' : entry.error ?? 'E') : 'N'
          return `${s.seq}:${s.path}:${s.caption}:${status}`
        })
        .join(';'),
      earlierSwarmWorkers.length,
      earlierParallelSubagents.length,
      sortedMsgs.length > 0 ? sortedMsgs[sortedMsgs.length - 1].seq : 0,
      modelMixMembers
        .map((m) => {
          const waitBucket = getWaitingAlertMinutes(swarm, m, referenceNowMs)
          return `${m.name}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.taskBrief ?? ''}:${m.currentActivity ?? ''}:${m.deliverySummary ?? ''}:${(m.activeSkills ?? []).join(',')}:${(m.touchedFiles ?? []).join(',')}:${m.stepCount ?? 0}:${m.totalTokens ?? 0}:${m.hasRecentError ? 1 : 0}:${m.lastErrorSummary ?? ''}:${waitBucket}`
        })
        .join(';')
    ].join('|')

    if (sig === state.lastDetailsSignature) {
      if (screenshots.length > 0) actions.ensureScreenshotsLoaded(swarm)
      return
    }
    state.lastDetailsSignature = sig

    const prevScroll = dom.main.scrollTop
    const savedTranscriptScrolls = new Map<string, number>()
    dom.detailsList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        savedTranscriptScrolls.set(el.dataset.transcriptScroll, el.scrollTop)
      }
    })

    // 1. Telemetry / Overview Stats strip
    const liveCountsLabel = buildLiveCountsLabel(scopeMembersForStats)
    const modelMixLabel = buildModelMixLabel(modelMixMembers)
    let totalSteps = 0
    let totalTokens = 0
    let errorAlertCount = 0
    let waitAlertCount = 0
    for (const m of modelMixMembers) {
      if (typeof m.stepCount === 'number' && Number.isFinite(m.stepCount) && m.stepCount > 0) {
        totalSteps += Math.floor(m.stepCount)
      }
      if (typeof m.totalTokens === 'number' && Number.isFinite(m.totalTokens) && m.totalTokens > 0) {
        totalTokens += m.totalTokens
      }
      if (m.hasRecentError) {
        errorAlertCount += 1
      }
      if (getWaitingAlertMinutes(swarm, m, referenceNowMs) >= 3) {
        waitAlertCount += 1
      }
    }
    const totalUsageLabel = formatUsageLabel(totalSteps, totalTokens)

    const telemetryPills: string[] = [
      `<span class="telemetry-pill is-primary">${escapeHtml(liveCountsLabel)}</span>`
    ]
    if (!isParallel) {
      const postCount = Math.max(swarm.totalMessageCount, sortedMsgs.length)
      telemetryPills.push(
        `<button type="button" class="telemetry-pill is-clickable" data-open-board="true" title="Open Board tab">${postCount} ${postCount === 1 ? 'board post' : 'board posts'}</button>`
      )
      if (swarmProgress && swarmProgress.threads.length > 0) {
        const totalThreadTasks = swarmProgress.threads.reduce((sum, t) => sum + t.totalCount, 0)
        const doneThreadTasks = swarmProgress.threads.reduce((sum, t) => sum + t.doneCount, 0)
        telemetryPills.push(
          `<span class="telemetry-pill">${doneThreadTasks}/${totalThreadTasks} tasks</span>`
        )
      }
    }
    if (durationLabel) {
      telemetryPills.push(`<span class="telemetry-pill" title="Approximate run duration">⏱ ${escapeHtml(durationLabel)}</span>`)
    }
    if (totalUsageLabel) {
      telemetryPills.push(
        `<span class="telemetry-pill" title="Total steps and tokens across displayed agents">${escapeHtml(totalUsageLabel)}</span>`
      )
    }
    if (errorAlertCount > 0) {
      const errorLabel = errorAlertCount === 1 ? '⚠ 1 error' : `⚠ ${errorAlertCount} errors`
      telemetryPills.push(
        `<span class="telemetry-pill telemetry-chip is-error" title="Agents with recent command errors">${escapeHtml(errorLabel)}</span>`
      )
    }
    if (waitAlertCount > 0) {
      const waitLabel = `⏱ ${waitAlertCount} waiting >3m`
      telemetryPills.push(
        `<span class="telemetry-pill telemetry-chip is-wait" title="Active agents waiting for 3 minutes or more">${escapeHtml(waitLabel)}</span>`
      )
    }

    const telemetryHtml = `
      <div class="details-telemetry-strip">
        <div class="telemetry-pills-row">${telemetryPills.join('')}</div>
        ${modelMixLabel ? `<div class="telemetry-models-line" title="${escapeHtml(modelMixLabel)}">${escapeHtml(modelMixLabel)}</div>` : ''}
      </div>
    `

    // 2. Agent cards
    const sections: string[] = [telemetryHtml]
    const earlierTotal = earlierSwarmWorkers.length + earlierParallelSubagents.length

    if (isParallel) {
      const cards: string[] = []
      if (filteredCoordinator) {
        cards.push(renderParallelAgentCard(swarm, filteredCoordinator, referenceNowMs, true))
      }
      for (const m of filteredParallelSubagents) {
        cards.push(renderParallelAgentCard(swarm, m, referenceNowMs, false))
      }
      if (cards.length > 0) {
        sections.push(`<div class="details-cards-stack">${cards.join('')}</div>`)
      } else if (query) {
        sections.push('<div class="muted-note">No agents match your search.</div>')
      } else if (earlierParallelSubagents.length > 0) {
        sections.push(
          '<div class="muted-note">No active subagents in the current turn yet. Earlier-turn subagents are in History.</div>'
        )
      } else {
        sections.push('<div class="muted-note">No parallel subagents recorded yet.</div>')
      }
    } else {
      const swarmCards: string[] = []
      if (filteredCoordinator) {
        swarmCards.push(
          renderSwarmAgentCard(swarm, filteredCoordinator, latestExchangeByAgent, referenceNowMs, true)
        )
      }
      for (const m of filteredSwarmWorkers) {
        swarmCards.push(
          renderSwarmAgentCard(swarm, m, latestExchangeByAgent, referenceNowMs, false)
        )
      }

      if (swarmCards.length > 0) {
        sections.push(`<div class="details-cards-stack">${swarmCards.join('')}</div>`)
      }

      if (isHybrid && filteredParallelSubagents.length > 0) {
        sections.push(`
          <div class="overview-section">
            <div class="overview-section-head">
              <span class="overview-section-title">Parallel subagents</span>
              <span class="overview-section-meta">${filteredParallelSubagents.length}</span>
            </div>
            <div class="details-cards-stack">
              ${filteredParallelSubagents
                .map((m) => renderParallelAgentCard(swarm, m, referenceNowMs, false))
                .join('')}
            </div>
          </div>
        `)
      }

      if (swarmCards.length === 0 && (!isHybrid || filteredParallelSubagents.length === 0)) {
        if (query) {
          sections.push('<div class="muted-note">No agents match your search.</div>')
        } else if (earlierTotal > 0) {
          sections.push(
            '<div class="muted-note">All workers are retired. Inspect them in the History tab.</div>'
          )
        } else {
          sections.push('<div class="muted-note">No agents recorded in this run.</div>')
        }
      }

      // 3. Swarm extras footer: Threads & Screenshots
      if (!query && swarmProgress && swarmProgress.threads.length > 0) {
        sections.push(renderThreadsSectionHtml(swarmProgress.threads))
      }

      if (!query && screenshots.length > 0) {
        sections.push(`
          <div class="overview-section">
            <div class="overview-section-head">
              <span class="overview-section-title">Screenshots</span>
              <span class="overview-section-meta">${screenshots.length}</span>
            </div>
            <div class="screenshots-grid" data-details-screenshots-grid="true">
              ${buildScreenshotsGridHtml(swarm)}
            </div>
          </div>
        `)
      }
    }

    if (earlierTotal > 0) {
      const earlierLabel = isParallel
        ? `View ${earlierTotal} earlier-turn ${earlierTotal === 1 ? 'subagent' : 'subagents'} in History →`
        : `View ${earlierTotal} retired / earlier ${earlierTotal === 1 ? 'agent' : 'agents'} in History →`
      sections.push(
        `<button type="button" class="overview-history-link-btn" data-open-history="true">${escapeHtml(earlierLabel)}</button>`
      )
    }

    dom.detailsList.innerHTML = sections.join('')

    dom.detailsList.querySelectorAll('[data-transcript-scroll]').forEach((el) => {
      if (el instanceof HTMLElement && el.dataset.transcriptScroll) {
        const saved = savedTranscriptScrolls.get(el.dataset.transcriptScroll)
        if (typeof saved === 'number') el.scrollTop = saved
      }
    })
    dom.main.scrollTop = prevScroll

    if (!query && screenshots.length > 0) {
      actions.ensureScreenshotsLoaded(swarm)
    }
  }

  // ---- Events ----

  const onSearchInput = (): void => {
    state.detailsSearchQuery = dom.detailsSearchInput.value
    renderDetails()
  }

  const onListClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    if (target.closest('[data-open-board]')) {
      actions.setActiveTab('board')
      return
    }

    if (target.closest('[data-open-history]')) {
      actions.setActiveTab('history')
      return
    }

    const seqBtn = target.closest('[data-jump-seq]')
    if (seqBtn instanceof Element) {
      const seqRaw = seqBtn.getAttribute('data-jump-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        actions.jumpToBoardSeq(seq)
      }
      return
    }

    if (handleTranscriptContainerClick(ctx, target)) {
      return
    }

    const jumpMemberBtn = target.closest('[data-jump-member]')
    if (jumpMemberBtn instanceof Element) {
      const name = jumpMemberBtn.getAttribute('data-jump-member')
      if (name) actions.jumpToMember(name)
      return
    }

    const threadToggle = target.closest('[data-toggle-thread]')
    if (threadToggle instanceof HTMLElement && threadToggle.dataset.toggleThread) {
      const id = threadToggle.dataset.toggleThread
      if (state.expandedThreadIds.has(id)) state.expandedThreadIds.delete(id)
      else state.expandedThreadIds.add(id)
      renderDetails()
      return
    }

    const retryShot = target.closest('[data-retry-screenshot]')
    if (retryShot instanceof HTMLElement && retryShot.dataset.retryScreenshot) {
      actions.retryScreenshot(retryShot.dataset.retryScreenshot)
      return
    }

    const openShot = target.closest('[data-open-screenshot]')
    if (openShot instanceof HTMLElement && openShot.dataset.openScreenshot) {
      const idx = Number.parseInt(openShot.dataset.openScreenshot, 10)
      if (Number.isSafeInteger(idx) && idx >= 0) {
        actions.openScreenshotLightbox(idx)
      }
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

  const onVisibilityChange = (): void => {
    if (document.hidden) {
      stopWaitTickTimer()
    } else if (state.activeTab === 'details' && state.snapshot?.activeSwarm?.isActive) {
      renderDetails()
    }
  }

  dom.detailsSearchInput.addEventListener('input', onSearchInput)
  dom.detailsList.addEventListener('click', onListClick)
  document.addEventListener('visibilitychange', onVisibilityChange)

  const dispose = (): void => {
    stopWaitTickTimer()
    dom.detailsSearchInput.removeEventListener('input', onSearchInput)
    dom.detailsList.removeEventListener('click', onListClick)
    document.removeEventListener('visibilitychange', onVisibilityChange)
  }

  return {
    renderDetails,
    updateScreenshotThumbInPlace,
    dispose
  }
}
