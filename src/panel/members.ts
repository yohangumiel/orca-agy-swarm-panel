import type { BoardMessage, SwarmDetail, SwarmMember, TranscriptStep } from '../protocol'
import {
  escapeHtml,
  formatModelLabel,
  formatRelativeTime,
  formatTokenCount,
  formatTranscriptPlainText,
  isMemberDone,
  isMemberWorking
} from '../panel-format'
import { renderBeeAvatarSvg } from '../bee-sprites'
import { SVG_COPY, SVG_REFRESH } from './dom'
import {
  buildLatestMessageByAgent,
  copyTextToClipboard,
  getErrorMessage,
  isOrchestratorOrCoordinator,
  isParallelRun,
  renderMemberActivityHtml,
  renderMemberSkillsHtml,
  resolveMemberBrief,
  setTranscriptCacheEntry,
  sortBoardMessages,
  transcriptKey
} from './state'
import type { PanelContext } from './types'

export interface MembersController {
  renderMembers(): void
  fetchMemberTranscript(swarmId: string, memberName: string, silent?: boolean): Promise<void>
  jumpToMember(memberName: string): void
  dispose(): void
}

export function createMembersController(ctx: PanelContext): MembersController {
  const { dom, state, actions } = ctx
  const inFlightTranscripts = new Set<string>()
  let transcriptCopyTimer: ReturnType<typeof setTimeout> | null = null

  const renderTranscriptStep = (step: TranscriptStep): string => {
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

  const renderTranscriptDrawer = (
    swarmId: string,
    memberName: string,
    isParallel = false
  ): string => {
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
          <button type="button" class="mini-btn" data-refresh-transcript="${escName}">Retry</button>
        </div>
      `
    } else if (!hasSteps || !entry.data) {
      bodyHtml = '<div class="muted-note">No transcript steps recorded yet.</div>'
    } else {
      bodyHtml = `
        ${entry.data.truncatedFromTail ? '<div class="muted-note">Showing most recent steps.</div>' : ''}
        <div class="transcript-steps ${state.transcriptExpanded ? 'is-expanded' : ''}" data-transcript-scroll="${escName}">
          ${entry.data.steps.map((s) => renderTranscriptStep(s)).join('')}
        </div>
      `
    }

    const boardJumpBtn = isParallel
      ? ''
      : `<button type="button" class="mini-btn" data-member-board="${escName}" title="Filter board by @${escName}">Board</button>`

    return `
      <div class="transcript-drawer">
        <div class="transcript-head">
          <span class="transcript-title">Live Transcript</span>
          <div class="transcript-actions">
            ${boardJumpBtn}
            <button type="button" class="mini-btn" data-action="toggle-thinking" aria-pressed="${state.showTranscriptThinking ? 'true' : 'false'}">Thinking</button>
            <button type="button" class="mini-btn" data-action="toggle-transcript-height" aria-pressed="${state.transcriptExpanded ? 'true' : 'false'}">${state.transcriptExpanded ? 'Collapse' : 'Expand'}</button>
            ${hasSteps ? `<button type="button" class="mini-btn" data-copy-transcript="${escName}">${SVG_COPY}<span>${state.transcriptCopiedFeedback ? 'Copied' : 'Copy'}</span></button>` : ''}
            <button type="button" class="icon-ghost-btn" data-refresh-transcript="${escName}" title="Refresh transcript" aria-label="Refresh transcript">${SVG_REFRESH}</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `
  }

  const renderMemberRow = (
    swarm: SwarmDetail,
    member: SwarmMember,
    latestByAgent: ReadonlyMap<string, BoardMessage>,
    bucket: 'coordinator' | 'active' | 'standing' | 'retired'
  ): string => {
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
          ? 'Orchestrator'
          : 'Coordinator'
        : bucket === 'active'
          ? 'Running'
          : bucket === 'standing'
            ? 'Waiting'
            : 'Done'

    const subRoleCls = isWorking ? 'is-working' : isWaiting ? 'is-waiting' : ''
    const snippet =
      resolveMemberBrief(swarm, member, latestByAgent, 140) ||
      (bucket === 'coordinator' ? swarm.plan?.goalLine ?? '' : '')
    const showLiveMeta =
      !isRetired && (isWorking || isWaiting || (bucket === 'coordinator' && swarm.isActive))
    const skillsHtml = showLiveMeta ? renderMemberSkillsHtml(member.activeSkills, 3) : ''
    const activityHtml = showLiveMeta ? renderMemberActivityHtml(member.currentActivity, 72) : ''

    const drawerHtml = isExpanded
      ? renderTranscriptDrawer(swarm.swarmId, member.name, isParallel)
      : ''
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

  const renderMembers = (): void => {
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
    const sortedMsgs = sortBoardMessages(swarm.messages)
    const latestByAgent = buildLatestMessageByAgent(sortedMsgs)

    const matchesQuery = (m: SwarmMember): boolean => {
      if (!query) return true
      const modelLabel = formatModelLabel(m.model).toLowerCase()
      const task = getPlanTaskSafe(swarm.plan, m.name).toLowerCase()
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
      swarm.isActive ? '1' : '0',
      JSON.stringify(swarm.plan?.tasks ?? {}),
      query,
      state.retiredCollapsed ? '1' : '0',
      state.expandedMember ?? '',
      state.showTranscriptThinking ? '1' : '0',
      state.transcriptExpanded ? '1' : '0',
      state.transcriptCopiedFeedback ? '1' : '0',
      sortedMsgs.length > 0 ? sortedMsgs[sortedMsgs.length - 1].seq : 0,
      expandedEntry
        ? `${expandedEntry.loading ? 1 : 0}:${expandedEntry.error ?? ''}:${expandedSteps.length}:${lastStep?.stepIndex ?? 0}:${lastStep?.status ?? ''}:${lastStep?.summary.length ?? 0}:${lastStep?.thinkingPreview?.length ?? 0}`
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
      dom.membersList.innerHTML = '<div class="muted-note">No agents recorded in this run.</div>'
      return
    }

    if (filtered.length === 0) {
      dom.membersList.innerHTML = '<div class="muted-note">No agents match the search.</div>'
      return
    }

    const sections: string[] = []

    if (coordinator) {
      sections.push(renderMemberRow(swarm, coordinator, latestByAgent, 'coordinator'))
    }

    if (activeWorkers.length > 0) {
      sections.push(`
        <div class="members-group">
          <div class="section-label"><span>Active ${activeWorkers.length}</span></div>
          ${activeWorkers.map((m) => renderMemberRow(swarm, m, latestByAgent, 'active')).join('')}
        </div>
      `)
    }

    if (standingByWorkers.length > 0) {
      sections.push(`
        <div class="members-group">
          <div class="section-label"><span>Waiting ${standingByWorkers.length}</span></div>
          ${standingByWorkers.map((m) => renderMemberRow(swarm, m, latestByAgent, 'standing')).join('')}
        </div>
      `)
    }

    if (retiredWorkers.length > 0) {
      const showRetiredList = !state.retiredCollapsed || Boolean(query)
      sections.push(`
        <div class="members-group">
          <button type="button" class="members-group-toggle" data-toggle-retired="true" aria-expanded="${showRetiredList ? 'true' : 'false'}">
            <span>Retired ${retiredWorkers.length}</span>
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

  const fetchMemberTranscript = async (
    swarmId: string,
    memberName: string,
    silent = false
  ): Promise<void> => {
    const key = transcriptKey(swarmId, memberName)
    if (inFlightTranscripts.has(key)) return
    inFlightTranscripts.add(key)

    const prev = state.transcripts.get(key)
    setTranscriptCacheEntry(state.transcripts, key, {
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
      if (state.snapshot?.activeSwarm?.swarmId !== swarmId) return
      const activeUpdatedAt = state.snapshot.activeSwarm.updatedAtMs
      setTranscriptCacheEntry(state.transcripts, key, {
        swarmId,
        memberName,
        loading: false,
        data: res,
        error: res.error,
        lastFetchedUpdatedAtMs: activeUpdatedAt
      })
    } catch (err) {
      if (state.snapshot?.activeSwarm?.swarmId !== swarmId) return
      setTranscriptCacheEntry(state.transcripts, key, {
        swarmId,
        memberName,
        loading: false,
        data: prev?.data ?? null,
        error: getErrorMessage(err),
        lastFetchedUpdatedAtMs: prev?.lastFetchedUpdatedAtMs ?? 0
      })
    } finally {
      inFlightTranscripts.delete(key)
      if (
        state.snapshot?.activeSwarm?.swarmId === swarmId &&
        state.activeTab === 'members' &&
        state.expandedMember === memberName
      ) {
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
        actions.setActiveTab('members')
      } else {
        actions.filterBoardByAgent(memberName)
      }
      return
    }
    if (isMemberDone(target)) {
      state.retiredCollapsed = false
    }
    state.membersSearchQuery = ''
    dom.membersSearchInput.value = ''
    actions.stopReplay(false)
    actions.stopRoomReplay(false)
    actions.stopRoomLoop()
    state.expandedMember = target.name
    const wasMembers = state.activeTab === 'members'
    actions.setActiveTab('members')
    if (wasMembers) {
      renderMembers()
    }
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

  const copyMemberTranscript = async (memberName: string): Promise<void> => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const entry = state.transcripts.get(transcriptKey(swarm.swarmId, memberName))
    const steps = entry?.data?.steps ?? []
    const ok = await copyTextToClipboard(
      formatTranscriptPlainText(steps, state.showTranscriptThinking)
    )
    if (!ok) return
    state.transcriptCopiedFeedback = true
    renderMembers()
    if (transcriptCopyTimer) clearTimeout(transcriptCopyTimer)
    transcriptCopyTimer = setTimeout(() => {
      state.transcriptCopiedFeedback = false
      renderMembers()
    }, 1500)
  }

  // ---- Events ----

  const onSearchInput = (): void => {
    state.membersSearchQuery = dom.membersSearchInput.value
    renderMembers()
  }

  const onListClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    if (target.closest('[data-toggle-retired]')) {
      state.retiredCollapsed = !state.retiredCollapsed
      renderMembers()
      return
    }

    const boardBtn = target.closest('[data-member-board]')
    if (boardBtn instanceof HTMLElement && boardBtn.dataset.memberBoard) {
      actions.filterBoardByAgent(boardBtn.dataset.memberBoard)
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
  }

  dom.membersSearchInput.addEventListener('input', onSearchInput)
  dom.membersList.addEventListener('click', onListClick)

  const dispose = (): void => {
    if (transcriptCopyTimer) {
      clearTimeout(transcriptCopyTimer)
      transcriptCopyTimer = null
    }
    inFlightTranscripts.clear()
    dom.membersSearchInput.removeEventListener('input', onSearchInput)
    dom.membersList.removeEventListener('click', onListClick)
  }

  return {
    renderMembers,
    fetchMemberTranscript,
    jumpToMember,
    dispose
  }
}
