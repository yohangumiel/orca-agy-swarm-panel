import type { TranscriptStep } from '../protocol'
import {
  escapeHtml,
  formatModelLabel,
  formatRelativeTime,
  formatTokenCount,
  formatTranscriptPlainText
} from '../panel-format'
import { SVG_COPY, SVG_REFRESH } from './dom'
import {
  copyTextToClipboard,
  getErrorMessage,
  setTranscriptCacheEntry,
  transcriptKey
} from './state'
import type { PanelContext, PanelUiState } from './types'

export interface TranscriptController {
  fetchMemberTranscript(swarmId: string, memberName: string, silent?: boolean): Promise<void>
  toggleMemberTranscript(memberName: string): void
  copyMemberTranscript(memberName: string): Promise<void>
  dispose(): void
}

function renderTranscriptStep(step: TranscriptStep, showThinking: boolean): string {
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
      ${showThinking && step.thinkingPreview ? `<div class="step-thinking">${escapeHtml(step.thinkingPreview)}</div>` : ''}
    </div>
  `
}

export function renderTranscriptDrawerHtml(
  state: PanelUiState,
  swarmId: string,
  memberName: string,
  showBoardButton: boolean
): string {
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
        ${entry.data.steps.map((s) => renderTranscriptStep(s, state.showTranscriptThinking)).join('')}
      </div>
    `
  }

  const boardJumpBtn = showBoardButton
    ? `<button type="button" class="mini-btn" data-member-board="${escName}" title="Filter board by @${escName}">Board</button>`
    : ''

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

export function getTranscriptStateSignature(state: PanelUiState, swarmId: string | null): string {
  if (!swarmId || !state.expandedMember) {
    return `none:${state.showTranscriptThinking ? 1 : 0}:${state.transcriptExpanded ? 1 : 0}:${state.transcriptCopiedFeedback ? 1 : 0}`
  }
  const entry = state.transcripts.get(transcriptKey(swarmId, state.expandedMember))
  const steps = entry?.data?.steps ?? []
  const lastStep = steps.length > 0 ? steps[steps.length - 1] : null
  return [
    state.expandedMember,
    state.showTranscriptThinking ? '1' : '0',
    state.transcriptExpanded ? '1' : '0',
    state.transcriptCopiedFeedback ? '1' : '0',
    entry
      ? `${entry.loading ? 1 : 0}:${entry.error ?? ''}:${steps.length}:${lastStep?.stepIndex ?? 0}:${lastStep?.status ?? ''}:${lastStep?.summary.length ?? 0}:${lastStep?.thinkingPreview?.length ?? 0}`
      : 'empty'
  ].join(':')
}

export function handleTranscriptContainerClick(ctx: PanelContext, target: Element): boolean {
  const { state, actions } = ctx

  const boardBtn = target.closest('[data-member-board]')
  if (boardBtn instanceof HTMLElement && boardBtn.dataset.memberBoard) {
    actions.filterBoardByAgent(boardBtn.dataset.memberBoard)
    return true
  }

  const copyBtn = target.closest('[data-copy-transcript]')
  if (copyBtn instanceof HTMLElement && copyBtn.dataset.copyTranscript) {
    void actions.copyMemberTranscript(copyBtn.dataset.copyTranscript)
    return true
  }

  if (target.closest('[data-action="toggle-thinking"]')) {
    state.showTranscriptThinking = !state.showTranscriptThinking
    if (state.activeTab === 'details') actions.renderDetails()
    else if (state.activeTab === 'history') actions.renderHistory()
    return true
  }

  if (target.closest('[data-action="toggle-transcript-height"]')) {
    state.transcriptExpanded = !state.transcriptExpanded
    if (state.activeTab === 'details') actions.renderDetails()
    else if (state.activeTab === 'history') actions.renderHistory()
    return true
  }

  const refreshBtn = target.closest('[data-refresh-transcript]')
  if (refreshBtn instanceof HTMLElement && refreshBtn.dataset.refreshTranscript) {
    const swarmId = state.snapshot?.activeSwarm?.swarmId
    if (swarmId) void actions.fetchMemberTranscript(swarmId, refreshBtn.dataset.refreshTranscript, false)
    return true
  }

  return false
}

export function createTranscriptController(ctx: PanelContext): TranscriptController {
  const { state, actions } = ctx
  const inFlightTranscripts = new Set<string>()
  let transcriptCopyTimer: ReturnType<typeof setTimeout> | null = null

  const rerenderActiveTranscriptTab = (): void => {
    if (state.activeTab === 'details') {
      actions.renderDetails()
    } else if (state.activeTab === 'history') {
      actions.renderHistory()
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
    setTranscriptCacheEntry(state.transcripts, key, {
      swarmId,
      memberName,
      loading: silent && prev?.data ? false : true,
      data: prev?.data ?? null,
      error: silent ? prev?.error ?? null : null,
      lastFetchedUpdatedAtMs: prev?.lastFetchedUpdatedAtMs ?? 0
    })
    if (!silent) {
      rerenderActiveTranscriptTab()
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
        state.expandedMember === memberName &&
        (state.activeTab === 'details' || state.activeTab === 'history')
      ) {
        rerenderActiveTranscriptTab()
      }
    }
  }

  const toggleMemberTranscript = (memberName: string): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    if (state.expandedMember === memberName) {
      state.expandedMember = null
      rerenderActiveTranscriptTab()
      return
    }
    state.expandedMember = memberName
    const key = transcriptKey(swarm.swarmId, memberName)
    const cached = state.transcripts.get(key)
    rerenderActiveTranscriptTab()
    if (!cached || (!cached.loading && (!cached.data || swarm.isActive))) {
      void fetchMemberTranscript(swarm.swarmId, memberName, Boolean(cached?.data))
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
    rerenderActiveTranscriptTab()
    if (transcriptCopyTimer) clearTimeout(transcriptCopyTimer)
    transcriptCopyTimer = setTimeout(() => {
      state.transcriptCopiedFeedback = false
      rerenderActiveTranscriptTab()
    }, 1500)
  }

  const dispose = (): void => {
    if (transcriptCopyTimer) {
      clearTimeout(transcriptCopyTimer)
      transcriptCopyTimer = null
    }
    inFlightTranscripts.clear()
  }

  return {
    fetchMemberTranscript,
    toggleMemberTranscript,
    copyMemberTranscript,
    dispose
  }
}
