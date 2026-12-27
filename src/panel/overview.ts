import type { SwarmDetail, SwarmMember } from '../protocol'
import {
  classifyMemberPhase,
  computePhaseProgress,
  escapeHtml,
  formatRelativeTime,
  isMemberDone,
  isMemberWorking
} from '../panel-format'
import {
  renderParallelDiagramCompactHtml,
  renderParallelDiagramSvg,
  renderSoloDiagramSvg,
  renderSwarmCycleDiagramCompactHtml,
  renderSwarmCycleDiagramSvg
} from '../flow-diagrams'
import { SVG_KIND_PARALLEL, SVG_KIND_SWARM } from './dom'
import {
  MAX_SCREENSHOT_CACHE,
  getErrorMessage,
  isOrchestratorOrCoordinator,
  isParallelRun,
  isSafeImageDataUrl,
  isSwarmWorkerLiveActive,
  partitionSwarmMembers,
  renderProgressRingSvg,
  screenshotKey,
  sortBoardMessages
} from './state'
import type { BoardKindFilter, PanelContext } from './types'

export interface OverviewController {
  renderOverview(swarm: SwarmDetail): void
  renderLightbox(): void
  openScreenshotLightbox(idx: number): void
  retryScreenshot(path: string): void
  ensureScreenshotsLoaded(swarm: SwarmDetail): void
  closeLightbox(): void
  renderDiagramModal(): void
  openDiagramModal(): void
  closeDiagramModal(restoreFocus?: boolean): void
  handleDiagramModalTab(event: KeyboardEvent): void
  dispose(): void
}

export function createOverviewController(
  ctx: PanelContext,
  onScreenshotUpdated?: (path?: string) => void
): OverviewController {
  const { dom, state, actions } = ctx
  const inFlightScreenshots = new Set<string>()
  let diagramModalOpener: HTMLElement | null = null

  const renderLightbox = (): void => {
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
      bodyHtml = `<img class="lightbox-img" src="${escapeHtml(entry.dataUrl)}" alt="${escapeHtml(lb.item.caption || `Screenshot #${lb.item.seq}`)}" />`
    } else {
      bodyHtml = `
        <div class="screenshot-placeholder">
          <span>${escapeHtml(entry.error || 'Unable to load screenshot')}</span>
          <button type="button" class="mini-btn" data-retry-screenshot="${escapeHtml(lb.item.path)}">Retry</button>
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
          <button type="button" class="icon-ghost-btn" data-close-lightbox="true" aria-label="Close">×</button>
        </div>
        <div class="lightbox-body">${bodyHtml}</div>
        ${lb.item.caption ? `<div class="lightbox-caption">${escapeHtml(lb.item.caption)}</div>` : ''}
      </div>
    `
    dom.lightbox.classList.remove('is-hidden')
  }

  const closeLightbox = (): void => {
    if (!state.lightboxScreenshot) return
    state.lightboxScreenshot = null
    renderLightbox()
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
    while (state.screenshots.size > MAX_SCREENSHOT_CACHE) {
      const oldest = state.screenshots.keys().next().value
      if (oldest === undefined || oldest === key) break
      state.screenshots.delete(oldest)
    }
    onScreenshotUpdated?.(imgPath)
    if (
      state.lightboxScreenshot?.swarmId === swarmId &&
      state.lightboxScreenshot.item.path === imgPath
    ) {
      renderLightbox()
    }

    try {
      const res = await orca.plugin.request('swarm.getScreenshot', { swarmId, path: imgPath })
      if (state.snapshot?.activeSwarm?.swarmId !== swarmId) return
      const safeUrl = isSafeImageDataUrl(res.dataUrl) ? res.dataUrl.trim() : null
      state.screenshots.set(key, {
        swarmId,
        path: imgPath,
        loading: false,
        dataUrl: safeUrl,
        error: res.error || (safeUrl ? null : 'Preview unavailable')
      })
    } catch (err) {
      if (state.snapshot?.activeSwarm?.swarmId !== swarmId) return
      state.screenshots.set(key, {
        swarmId,
        path: imgPath,
        loading: false,
        dataUrl: null,
        error: getErrorMessage(err)
      })
    } finally {
      inFlightScreenshots.delete(key)
      if (state.snapshot?.activeSwarm?.swarmId === swarmId) {
        onScreenshotUpdated?.(imgPath)
        if (
          state.lightboxScreenshot?.swarmId === swarmId &&
          state.lightboxScreenshot.item.path === imgPath
        ) {
          renderLightbox()
        }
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

  const openScreenshotLightbox = (idx: number): void => {
    const swarm = state.snapshot?.activeSwarm
    const shots = swarm?.screenshots ?? []
    if (!swarm || !Number.isSafeInteger(idx) || idx < 0 || idx >= shots.length) return
    state.lightboxScreenshot = { swarmId: swarm.swarmId, item: shots[idx] }
    renderLightbox()
    void fetchScreenshot(swarm.swarmId, shots[idx].path)
  }

  const retryScreenshot = (imgPath: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (swarm) void fetchScreenshot(swarm.swarmId, imgPath, true)
  }

  const buildParallelWavePillsHtml = (
    isLive: boolean,
    doneInWaveCount: number,
    olderHistoryCount: number
  ): string => {
    if (!isLive) return ''
    const parts: string[] = []
    if (doneInWaveCount > 0) {
      const label = state.overviewShowWaveDone
        ? `Hide completed this turn (${doneInWaveCount})`
        : `✓ ${doneInWaveCount} completed this turn (show)`
      parts.push(
        `<button type="button" class="wave-pill-btn ${state.overviewShowWaveDone ? 'is-expanded' : ''}" data-toggle-wave-done="true" aria-pressed="${state.overviewShowWaveDone ? 'true' : 'false'}">${escapeHtml(label)}</button>`
      )
    }
    if (olderHistoryCount > 0) {
      parts.push(
        `<button type="button" class="wave-history-link" data-open-history="true">+ ${olderHistoryCount} from earlier turns</button>`
      )
    }
    return parts.length > 0 ? `<div class="wave-pills-bar">${parts.join('')}</div>` : ''
  }

  const buildSwarmRetiredPillHtml = (
    isLive: boolean,
    activeWorkerCount: number,
    retiredWorkerCount: number
  ): string => {
    if (!isLive || activeWorkerCount <= 0 || retiredWorkerCount <= 0) return ''
    const label = state.overviewShowRetiredSwarm
      ? 'Hide retired'
      : `Show retired (${retiredWorkerCount})`
    return `<div class="wave-pills-bar"><button type="button" class="wave-pill-btn ${state.overviewShowRetiredSwarm ? 'is-expanded' : ''}" data-toggle-swarm-retired="true" aria-pressed="${state.overviewShowRetiredSwarm ? 'true' : 'false'}">${escapeHtml(label)}</button></div>`
  }

  const resolveOverviewActiveLayer = (
    isHybrid: boolean,
    swarmWorkers: readonly SwarmMember[],
    parallelSubagents: readonly SwarmMember[],
    isLive: boolean
  ): 'swarm' | 'parallel' => {
    if (!isHybrid) return 'swarm'
    if (state.overviewDiagramLayer === 'swarm' || state.overviewDiagramLayer === 'parallel') {
      return state.overviewDiagramLayer
    }

    const swarmActive = swarmWorkers.filter((m) => isSwarmWorkerLiveActive(m)).length
    const waveParallel = parallelSubagents.filter((m) => m.inCurrentTurn !== false)
    const parallelActive = waveParallel.filter((m) => {
      const p = classifyMemberPhase(m)
      return p === 'working' || p === 'waiting'
    }).length

    if (state.resolvedAutoHybridLayer !== null) {
      if (state.resolvedAutoHybridLayer === 'swarm' && swarmActive === 0 && parallelActive > 0) {
        state.resolvedAutoHybridLayer = 'parallel'
      } else if (
        state.resolvedAutoHybridLayer === 'parallel' &&
        parallelActive === 0 &&
        swarmActive > 0
      ) {
        state.resolvedAutoHybridLayer = 'swarm'
      }
      return state.resolvedAutoHybridLayer
    }

    let initial: 'swarm' | 'parallel'
    if (isLive) {
      if (parallelActive > 0 && swarmActive === 0) initial = 'parallel'
      else if (swarmActive > 0 && parallelActive === 0) initial = 'swarm'
      else if (parallelActive === 0 && swarmActive === 0 && waveParallel.length > 0) {
        initial = 'parallel'
      } else {
        initial = 'swarm'
      }
    } else {
      initial =
        parallelSubagents.some((m) => isMemberWorking(m)) &&
        !swarmWorkers.some((m) => isMemberWorking(m))
          ? 'parallel'
          : 'swarm'
    }
    state.resolvedAutoHybridLayer = initial
    return initial
  }

  const renderOverview = (swarm: SwarmDetail): void => {
    const isParallel = isParallelRun(swarm)
    const sortedMsgs = sortBoardMessages(swarm.messages)
    const escalateMsgs = sortedMsgs.filter((m) => m.kind === 'escalate')
    const stallMsgs = sortedMsgs.filter((m) => m.kind === 'stall')
    const lastMsg = sortedMsgs.length > 0 ? sortedMsgs[sortedMsgs.length - 1] : null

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
    const activeLayer = resolveOverviewActiveLayer(
      isHybrid,
      swarmWorkers,
      parallelSubagents,
      swarm.isActive
    )
    const partitioned = partitionSwarmMembers(swarm)
    const earlierCount =
      partitioned.earlierSwarmWorkers.length + partitioned.earlierParallelSubagents.length
    const totalHistoryRuns = state.snapshot?.recentSwarms.length ?? 0

    const sig = [
      swarm.swarmId,
      swarm.runKind ?? 'swarm',
      swarm.isActive ? '1' : '0',
      swarm.orchestratorState ?? '',
      swarm.title,
      swarm.totalMessageCount,
      swarm.plan?.goalTitle ?? '',
      swarm.plan?.goalLine ?? '',
      JSON.stringify(swarm.plan?.tasks ?? {}),
      (swarm.plan?.threads ?? [])
        .map((t) => `${t.id}:${t.title}:${t.goal}:${t.tasks.join(',')}`)
        .join(';'),
      swarm.members
        .map(
          (m) =>
            `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.model}:${m.taskBrief ?? ''}:${m.memberOrigin ?? ''}:${m.inCurrentTurn === false ? 0 : 1}:${m.updatedAtMs ?? 0}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
        )
        .join(';'),
      escalateMsgs.length,
      stallMsgs.length,
      earlierCount,
      totalHistoryRuns,
      lastMsg ? `${lastMsg.seq}:${lastMsg.agent}:${lastMsg.text.slice(0, 120)}` : '0',
      state.overviewShowAllParallel ? '1' : '0',
      state.overviewShowWaveDone ? '1' : '0',
      state.overviewShowRetiredSwarm ? '1' : '0',
      state.overviewDiagramLayer,
      activeLayer,
      state.isCompactOverview ? '1' : '0'
    ].join('|')

    if (sig === state.lastOverviewSignature) return
    state.lastOverviewSignature = sig

    const isCompact = state.isCompactOverview
    const zoomBtnHtml =
      '<button type="button" class="mini-btn diagram-zoom-btn" data-open-diagram-modal="true" title="Expand panoramic diagram" aria-label="Expand panoramic diagram">⤢</button>'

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
    const waitingCount = activeScopeWorkers.filter(
      (w) => !isMemberDone(w) && w.phase === 'waiting'
    ).length
    const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0

    const alertBadgesHtml = isParallel
      ? ''
      : [
          escalateMsgs.length > 0
            ? `<button type="button" class="alert-badge-btn is-escalate" data-filter-kind="escalate">Escalate ${escalateMsgs.length}</button>`
            : '',
          stallMsgs.length > 0
            ? `<button type="button" class="alert-badge-btn is-stall" data-filter-kind="stall">Stall ${stallMsgs.length}</button>`
            : ''
        ]
          .filter(Boolean)
          .join('')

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
      counterParts.push(`<span class="progress-working-count">${runningCount} running</span>`)
    } else if (waitingCount > 0) {
      counterParts.push(`${waitingCount} waiting`)
    }
    if (swarm.isActive && isParallel && waveParallelSubagents.length > 0) {
      counterParts.push(`${doneTasks}/${totalTasks} this turn`)
    } else {
      counterParts.push(`${doneTasks}/${totalTasks} done`)
    }

    const goalHtml =
      hasGoalContent || hasAlerts
        ? `
          <div class="surface-card overview-goal-strip">
            <div class="overview-goal-top">
              <span class="overview-goal-label-group">
                ${hasGoalContent ? '<span class="overview-goal-label">GOAL</span>' : ''}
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

    let diagramCardHtml = ''

    if (isParallel) {
      const totalParallel = parallelSubagents.length
      const liveWaveActive = waveParallelSubagents.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length
      const headingCountText = swarm.isActive
        ? liveWaveActive > 0
          ? `${liveWaveActive} active now`
          : waveParallelSubagents.length > 0
            ? 'Finishing turn'
            : 'None active now'
        : `${totalParallel} ${totalParallel === 1 ? 'agent' : 'agents'}`

      if (isCompact) {
        const compactHtml = renderParallelDiagramCompactHtml(swarm.members, swarm.plan, {
          isLive: swarm.isActive,
          showAll: state.overviewShowAllParallel,
          showCompletedInWave: state.overviewShowWaveDone,
          orchestratorState: swarm.orchestratorState
        })
        diagramCardHtml = `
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

        diagramCardHtml = `
          <div class="surface-card overview-graph-card">
            <div class="overview-graph-head">
              <span class="overview-graph-title">
                <span class="run-kind-pill is-parallel">${SVG_KIND_PARALLEL}<span>Parallel</span></span>
                <span>${escapeHtml(swarm.isActive ? `Working now · ${headingCountText}` : `Orchestrator + ${headingCountText}`)}</span>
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
      }
    } else if (isHybrid) {
      const swarmActiveCount = swarmWorkers.filter((w) => isSwarmWorkerLiveActive(w)).length
      const parallelActiveWaveCount = waveParallelSubagents.filter((m) => {
        const p = classifyMemberPhase(m)
        return p === 'working' || p === 'waiting'
      }).length
      const isSwarmLayer = activeLayer === 'swarm'
      const parallelLayerMembers = [...(coordinator ? [coordinator] : []), ...parallelSubagents]

      const swarmPillLabel = swarm.isActive
        ? swarmActiveCount > 0
          ? `⇄ Swarm (${swarmActiveCount} active)`
          : `⇄ Swarm (${swarmWorkers.length})`
        : `⇄ Swarm (${swarmWorkers.length})`
      const parallelPillLabel = swarm.isActive
        ? parallelActiveWaveCount > 0
          ? `⑂ Parallel (${parallelActiveWaveCount} running)`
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
              const swarmRes = renderSwarmCycleDiagramSvg(
                swarm.members,
                sortedMsgs,
                swarm.plan,
                {
                  isLive: swarm.isActive,
                  idPrefix: 'ov-swm',
                  maxWorkers: 6,
                  totalMessageCount: swarm.totalMessageCount,
                  showRetired: state.overviewShowRetiredSwarm
                }
              )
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
            <div class="hybrid-layer-switch" role="group" aria-label="Switch diagram between Swarm and Parallel">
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
      const postLabel = displayTotalMsgs === 1 ? 'exchange' : 'exchanges'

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
            const swarmDiagram = renderSwarmCycleDiagramSvg(
              swarm.members,
              sortedMsgs,
              swarm.plan,
              {
                isLive: swarm.isActive,
                idPrefix: 'ov-swm',
                maxWorkers: 6,
                totalMessageCount: swarm.totalMessageCount,
                showRetired: state.overviewShowRetiredSwarm
              }
            )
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
              <span>Collaborative cycle</span>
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

    // Discreet footer links keeping Now clean and decontaminated
    const footerLinks: string[] = []
    if (swarm.members.length > 0) {
      const detailsLinkText = isParallel
        ? 'Inspect full IN/OUT details →'
        : 'Inspect agent details & discussions →'
      footerLinks.push(
        `<button type="button" class="overview-history-link-btn" data-open-details="true">${escapeHtml(detailsLinkText)}</button>`
      )
    }
    if (earlierCount > 0 || totalHistoryRuns > 0) {
      const historyLinkText =
        earlierCount > 0
          ? `View earlier turns (${earlierCount}) & history →`
          : 'View earlier turns & history →'
      footerLinks.push(
        `<button type="button" class="overview-history-link-btn" data-open-history="true">${escapeHtml(historyLinkText)}</button>`
      )
    }
    const footerHtml =
      footerLinks.length > 0
        ? `<div class="overview-footer-links">${footerLinks.join('')}</div>`
        : ''

    dom.overviewView.innerHTML = `${goalHtml}${diagramCardHtml}${footerHtml}`
  }

  const renderDiagramModal = (): void => {
    if (!state.diagramModalOpen) {
      state.lastDiagramModalSignature = ''
      dom.diagramModal.classList.add('is-hidden')
      dom.diagramModal.innerHTML = ''
      return
    }

    const snap = state.snapshot
    const swarm = snap?.activeSwarm ?? null
    let modalSig = ''
    let modalTitle = 'Panoramic diagram'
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
      modalTitle = solo?.isWorking ? 'Solo · Working now' : 'Solo · Direct chat'
      svgHtml = renderSoloDiagramSvg({
        workspaceName: wsName,
        idPrefix: 'modal-solo',
        soloActivity: solo
      })
      legendHtml =
        '<div class="flow-legend-bar"><span>No delegation or swarm — just you and the main agent.</span></div>'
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
      modalTitle = 'Parallel · Panoramic fan-out'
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
        swarm.members.find(
          (m) => isOrchestratorOrCoordinator(m) && m.memberOrigin !== 'parallel'
        ) ??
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
        modalTitle = 'Parallel · Panoramic fan-out'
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
        const sortedMsgs = sortBoardMessages(swarm.messages)
        const lastMsg = sortedMsgs[sortedMsgs.length - 1]
        modalSig = [
          'swm',
          swarm.swarmId,
          swarm.isActive ? '1' : '0',
          state.overviewShowRetiredSwarm ? '1' : '0',
          String(swarm.totalMessageCount),
          lastMsg
            ? `${lastMsg.seq}:${lastMsg.agent}:${lastMsg.mentions.join(',')}:${lastMsg.text.length}`
            : '',
          swarm.plan?.tasks ? JSON.stringify(swarm.plan.tasks) : '',
          swarm.members
            .map(
              (m) =>
                `${m.name}:${m.role}:${m.phase}:${m.killed ? 1 : 0}:${m.memberOrigin ?? ''}:${m.model}:${m.taskBrief ?? ''}:${(m.activeSkills ?? []).join(',')}:${m.currentActivity ?? ''}`
            )
            .join(';')
        ].join('|')
        if (modalSig === state.lastDiagramModalSignature) return
        modalTitle = 'Swarm · Panoramic cycle'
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
    let focusRestoreKind:
      | 'close'
      | 'member'
      | 'seq'
      | 'toggle-wave-done'
      | 'toggle-swarm-retired'
      | null = null
    let focusRestoreValue = ''
    if (activeEl instanceof Element && dom.diagramModal.contains(activeEl)) {
      if (activeEl.hasAttribute('data-close-diagram-modal')) {
        focusRestoreKind = 'close'
      } else if (activeEl.hasAttribute('data-toggle-wave-done')) {
        focusRestoreKind = 'toggle-wave-done'
      } else if (activeEl.hasAttribute('data-toggle-swarm-retired')) {
        focusRestoreKind = 'toggle-swarm-retired'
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
          <button type="button" class="icon-ghost-btn" data-close-diagram-modal="true" aria-label="Close diagram">×</button>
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
    } else if (focusRestoreKind === 'toggle-wave-done') {
      dom.diagramModal.querySelector<HTMLElement>('[data-toggle-wave-done]')?.focus()
    } else if (focusRestoreKind === 'toggle-swarm-retired') {
      dom.diagramModal.querySelector<HTMLElement>('[data-toggle-swarm-retired]')?.focus()
    } else if (focusRestoreKind === 'member' && focusRestoreValue) {
      const match = Array.from(
        dom.diagramModal.querySelectorAll<Element>('[data-jump-member]')
      ).find((el) => el.getAttribute('data-jump-member') === focusRestoreValue)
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

  // ---- Events ----

  const onLightboxClick = (event: MouseEvent): void => {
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
        actions.jumpToBoardSeq(seq)
      }
      return
    }
    const retryBtn = target.closest('[data-retry-screenshot]')
    if (
      retryBtn instanceof HTMLElement &&
      retryBtn.dataset.retryScreenshot &&
      state.lightboxScreenshot
    ) {
      void fetchScreenshot(state.lightboxScreenshot.swarmId, retryBtn.dataset.retryScreenshot, true)
    }
  }

  const onDiagramModalClick = (event: MouseEvent): void => {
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
    if (target.closest('[data-open-history]')) {
      closeDiagramModal(false)
      actions.setActiveTab('history')
      return
    }
    if (target.closest('[data-open-details]')) {
      closeDiagramModal(false)
      actions.setActiveTab('details')
      return
    }
    const openAgentsHit = target.closest('[data-open-agents]')
    if (openAgentsHit) {
      closeDiagramModal(false)
      const isEarlierTurnsLink = openAgentsHit.classList.contains('wave-history-link')
      actions.setActiveTab(isEarlierTurnsLink ? 'history' : 'details')
      return
    }
    const seqHit = target.closest('[data-jump-seq]')
    if (seqHit instanceof Element) {
      const seqRaw = seqHit.getAttribute('data-jump-seq')
      const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
      if (Number.isSafeInteger(seq) && seq > 0) {
        closeDiagramModal(false)
        actions.jumpToBoardSeq(seq)
      }
      return
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        closeDiagramModal(false)
        actions.jumpToMember(name)
      }
    }
  }

  const handleDiagramModalTab = (event: KeyboardEvent): void => {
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

  const onDiagramModalKeydown = (event: KeyboardEvent): void => {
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
        actions.jumpToBoardSeq(seq)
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
        actions.jumpToMember(name)
      }
    }
  }

  const onOverviewKeydown = (event: KeyboardEvent): void => {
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
        actions.jumpToBoardSeq(seq)
        return
      }
    }
    const memberHit = target.closest('[data-jump-member], [data-graph-member]')
    if (memberHit instanceof Element) {
      const name =
        memberHit.getAttribute('data-jump-member') || memberHit.getAttribute('data-graph-member')
      if (name) {
        event.preventDefault()
        actions.jumpToMember(name)
      }
    }
  }

  const onOverviewClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    const alertKind = target.closest('[data-filter-kind]')
    if (alertKind instanceof HTMLElement && alertKind.dataset.filterKind) {
      actions.filterBoardByKind(alertKind.dataset.filterKind as BoardKindFilter)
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
        actions.jumpToBoardSeq(seq)
      }
      return
    }

    const graphMemberHit = target.closest('[data-graph-member]')
    if (graphMemberHit instanceof Element) {
      const name = graphMemberHit.getAttribute('data-graph-member')
      if (name) actions.jumpToMember(name)
      return
    }

    const memberBtn = target.closest('[data-jump-member]')
    if (memberBtn instanceof Element) {
      const name = memberBtn.getAttribute('data-jump-member')
      if (name) actions.jumpToMember(name)
      return
    }

    if (target.closest('[data-open-history]')) {
      actions.setActiveTab('history')
      return
    }

    if (target.closest('[data-open-details]')) {
      actions.setActiveTab('details')
      return
    }

    const openAgentsHit = target.closest('[data-open-agents]')
    if (openAgentsHit) {
      const isEarlierTurnsLink = openAgentsHit.classList.contains('wave-history-link')
      actions.setActiveTab(isEarlierTurnsLink ? 'history' : 'details')
      return
    }

    const seqEl = target.closest('.tok-seq')
    if (seqEl instanceof HTMLElement && seqEl.dataset.seq) {
      const seq = Number.parseInt(seqEl.dataset.seq, 10)
      if (Number.isSafeInteger(seq) && seq > 0) actions.jumpToBoardSeq(seq)
    }
  }

  dom.lightbox.addEventListener('click', onLightboxClick)
  dom.diagramModal.addEventListener('click', onDiagramModalClick)
  dom.diagramModal.addEventListener('keydown', onDiagramModalKeydown)
  dom.overviewView.addEventListener('keydown', onOverviewKeydown)
  dom.overviewView.addEventListener('click', onOverviewClick)

  const dispose = (): void => {
    dom.lightbox.removeEventListener('click', onLightboxClick)
    dom.diagramModal.removeEventListener('click', onDiagramModalClick)
    dom.diagramModal.removeEventListener('keydown', onDiagramModalKeydown)
    dom.overviewView.removeEventListener('keydown', onOverviewKeydown)
    dom.overviewView.removeEventListener('click', onOverviewClick)
    inFlightScreenshots.clear()
    diagramModalOpener = null
  }

  return {
    renderOverview,
    renderLightbox,
    openScreenshotLightbox,
    retryScreenshot,
    ensureScreenshotsLoaded,
    closeLightbox,
    renderDiagramModal,
    openDiagramModal,
    closeDiagramModal,
    handleDiagramModalTab,
    dispose
  }
}
