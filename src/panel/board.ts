import type { BoardMessage, SwarmMember } from '../protocol'
import {
  escapeHtml,
  filterBoardMessages,
  formatBoardPlainText,
  formatRelativeTime,
  isLongBoardMessage,
  isMemberDone,
  renderBoardMarkdownHtml
} from '../panel-format'
import { renderBeeAvatarSvg } from '../bee-sprites'
import { SVG_COPY } from './dom'
import {
  BOARD_KIND_OPTIONS,
  copyTextToClipboard,
  firstDirectMention,
  formatBoardKindLabel,
  isNearBottom,
  sortBoardMessages
} from './state'
import type { BoardKindFilter, PanelContext } from './types'

export interface BoardController {
  renderBoardFilterControls(): void
  renderBoardMessages(allowAutoScroll: boolean): boolean
  updateNewMsgsButton(): void
  scrollBoardToBottom(smooth?: boolean): void
  flashBoardCard(seq: number): void
  jumpToBoardSeq(seq: number): void
  filterBoardByAgent(agentName: string, highlightSeq?: number): void
  filterBoardByKind(kind: BoardKindFilter): void
  dispose(): void
}

export function createBoardController(ctx: PanelContext): BoardController {
  const { dom, state, actions } = ctx
  let copyTimer: ReturnType<typeof setTimeout> | null = null
  let flashTimer: ReturnType<typeof setTimeout> | null = null
  let noticeTimer: ReturnType<typeof setTimeout> | null = null

  const clearBoardNotice = (): void => {
    if (noticeTimer) {
      clearTimeout(noticeTimer)
      noticeTimer = null
    }
    state.boardNotice = null
  }

  const showTransientBoardNotice = (message: string): void => {
    clearBoardNotice()
    state.boardNotice = message
    noticeTimer = setTimeout(() => {
      noticeTimer = null
      if (state.boardNotice === message) {
        state.boardNotice = null
        if (state.activeTab === 'board') {
          renderBoardMessages(false)
        }
      }
    }, 4500)
  }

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

  const renderBoardFilterControls = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return

    if (
      dom.boardSearchInput.value !== state.searchQuery &&
      document.activeElement !== dom.boardSearchInput
    ) {
      dom.boardSearchInput.value = state.searchQuery
    }

    const hasActiveFilter = state.filterAgent !== 'all' || state.filterKind !== 'all'
    dom.boardFilterBtn.classList.toggle('has-active', hasActiveFilter)
    dom.boardFilterBtn.setAttribute('aria-expanded', state.boardFilterDrawerOpen ? 'true' : 'false')
    dom.boardActivePills.classList.toggle('is-hidden', !hasActiveFilter)
    dom.boardFilterDrawer.classList.toggle('is-hidden', !state.boardFilterDrawerOpen)

    const agents: string[] = ['all']
    const seen = new Set<string>(['all'])
    for (const m of swarm.members) {
      if (!seen.has(m.name)) {
        seen.add(m.name)
        agents.push(m.name)
      }
    }
    for (const msg of swarm.messages) {
      if (msg.agent && !seen.has(msg.agent)) {
        seen.add(msg.agent)
        agents.push(msg.agent)
      }
    }
    if (state.filterAgent !== 'all' && !seen.has(state.filterAgent)) {
      state.filterAgent = 'all'
    }

    const sig = [
      state.filterAgent,
      state.filterKind,
      state.boardFilterDrawerOpen ? '1' : '0',
      state.autoScroll ? '1' : '0',
      state.copiedFeedback ? '1' : '0',
      agents.join(',')
    ].join('|')

    if (sig === state.lastBoardFiltersSignature) return
    state.lastBoardFiltersSignature = sig

    const pills: string[] = []
    if (state.filterAgent !== 'all') {
      pills.push(
        `<button type="button" class="removable-pill" data-clear-agent="true">Agent: @${escapeHtml(state.filterAgent)} ×</button>`
      )
    }
    if (state.filterKind !== 'all') {
      pills.push(
        `<button type="button" class="removable-pill" data-clear-kind="true">Type: ${escapeHtml(formatBoardKindLabel(state.filterKind))} ×</button>`
      )
    }
    dom.boardActivePills.innerHTML = pills.join('')

    if (!state.boardFilterDrawerOpen) return

    const agentChips = agents
      .map((a) => {
        const active = state.filterAgent === a
        const label = a === 'all' ? 'All' : `@${a}`
        return `<button type="button" class="filter-chip ${active ? 'is-active' : ''}" data-agent-filter="${escapeHtml(a)}">${escapeHtml(label)}</button>`
      })
      .join('')

    const kindChips = BOARD_KIND_OPTIONS.map((k) => {
      const active = state.filterKind === k
      const label = formatBoardKindLabel(k)
      return `<button type="button" class="filter-chip ${active ? 'is-active' : ''}" data-kind-filter="${k}">${escapeHtml(label)}</button>`
    }).join('')

    dom.boardFilterDrawer.innerHTML = `
      <div class="filter-chips-row">${agentChips}</div>
      <div class="filter-chips-row">${kindChips}</div>
      <div class="filter-drawer-actions">
        <button type="button" class="mini-btn" data-action="toggle-autoscroll" aria-pressed="${state.autoScroll ? 'true' : 'false'}">Auto-scroll</button>
        <button type="button" class="mini-btn" data-action="copy-board">${SVG_COPY}<span>${state.copiedFeedback ? 'Copied' : 'Copy'}</span></button>
      </div>
    `
  }

  const renderBoardMessageRow = (
    msg: BoardMessage,
    memberMap: ReadonlyMap<string, SwarmMember>
  ): string => {
    const member = memberMap.get(msg.agent.toLowerCase())
    const role =
      member?.role ?? (msg.agent.toLowerCase() === 'coordinator' ? 'coordinator' : 'worker')
    const retired = member ? isMemberDone(member) : false
    const target = firstDirectMention(msg)

    const kindBadge =
      msg.kind === 'stall' || msg.kind === 'escalate' || msg.kind === 'done'
        ? `<span class="kind-tag is-${escapeHtml(msg.kind)}">${escapeHtml(formatBoardKindLabel(msg.kind))}</span>`
        : ''

    const isLong = isLongBoardMessage(msg.text)
    const isExpanded = state.expandedMsgSeqs.has(msg.seq)
    const collapsedCls = isLong && !isExpanded ? 'is-collapsed' : ''
    const expandBtn = isLong
      ? `<button type="button" class="msg-expand-btn" data-toggle-msg-seq="${msg.seq}" aria-expanded="${isExpanded ? 'true' : 'false'}">${isExpanded ? 'Show less' : 'Show more'}</button>`
      : ''

    return `
      <article class="board-msg" data-msg-seq="${msg.seq}">
        <div class="board-msg-avatar">
          ${renderBeeAvatarSvg(msg.agent, role, { size: 28, retired })}
        </div>
        <div class="board-msg-content">
          <div class="board-msg-head">
            <span class="board-msg-route">
              <button type="button" class="board-msg-author-btn" data-board-agent="${escapeHtml(msg.agent)}">@${escapeHtml(msg.agent)}</button>
              ${target ? `<span class="board-msg-arrow">→</span><button type="button" class="board-msg-target-btn" data-board-agent="${escapeHtml(target)}">@${escapeHtml(target)}</button>` : ''}
            </span>
            <span class="board-msg-meta">
              ${kindBadge}
              <span title="${escapeHtml(msg.time)}">#${msg.seq} · ${escapeHtml(formatRelativeTime(msg.time))}</span>
            </span>
          </div>
          <div class="msg-body ${collapsedCls}">${renderBoardMarkdownHtml(msg.text)}</div>
          ${expandBtn}
        </div>
      </article>
    `
  }

  const captureVisibleAnchor = (): { seq: string; offsetTop: number } | null => {
    if (state.activeTab !== 'board' || state.autoScroll) return null
    const mainRect = dom.main.getBoundingClientRect()
    const cards = dom.boardList.querySelectorAll<HTMLElement>('[data-msg-seq]')
    for (const card of cards) {
      const rect = card.getBoundingClientRect()
      if (rect.bottom > mainRect.top + 1) {
        const seq = card.dataset.msgSeq
        if (seq) {
          return { seq, offsetTop: rect.top - mainRect.top }
        }
      }
    }
    return null
  }

  const restoreVisibleAnchor = (anchor: { seq: string; offsetTop: number } | null): boolean => {
    if (!anchor) return false
    const nextCard = dom.boardList.querySelector<HTMLElement>(`[data-msg-seq="${anchor.seq}"]`)
    if (!nextCard) return false
    const mainRect = dom.main.getBoundingClientRect()
    const nextOffsetTop = nextCard.getBoundingClientRect().top - mainRect.top
    const delta = nextOffsetTop - anchor.offsetTop
    if (Math.abs(delta) >= 1) {
      dom.main.scrollTop = Math.max(0, dom.main.scrollTop + delta)
      return true
    }
    return false
  }

  const renderBoardMessages = (allowAutoScroll: boolean): boolean => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.boardList.innerHTML = ''
      state.lastBoardListSignature = ''
      return false
    }

    const sortedMessages = sortBoardMessages(swarm.messages)
    const filtered = filterBoardMessages(sortedMessages, {
      agent: state.filterAgent,
      kind: state.filterKind,
      query: state.searchQuery
    })

    const prevTailSeq = state.lastRenderedBoardTailSeq
    const tailSeq =
      sortedMessages.length > 0 ? sortedMessages[sortedMessages.length - 1].seq : 0
    const newVisibleCount =
      prevTailSeq > 0 ? filtered.filter((m) => m.seq > prevTailSeq).length : 0
    const hasNewMessages = tailSeq > prevTailSeq
    state.lastRenderedBoardTailSeq = tailSeq

    const memberMap = new Map<string, SwarmMember>()
    for (const m of swarm.members) {
      memberMap.set(m.name.toLowerCase(), m)
    }

    const expandedVisible = filtered
      .filter((m) => state.expandedMsgSeqs.has(m.seq))
      .map((m) => m.seq)
      .join(',')

    const sig = [
      swarm.swarmId,
      swarm.messagesTruncated ? '1' : '0',
      swarm.totalMessageCount,
      state.filterAgent,
      state.filterKind,
      state.searchQuery,
      state.boardNotice ?? '',
      expandedVisible,
      swarm.members.map((m) => `${m.name}:${isMemberDone(m) ? 1 : 0}`).join(','),
      filtered
        .map((m) => `${m.seq}:${m.agent}:${m.kind}:${m.mentions.join(',')}:${m.time}:${m.text}`)
        .join('\u001e')
    ].join('\u001f')

    let didAnchorScroll = false
    if (sig !== state.lastBoardListSignature) {
      const anchor = !allowAutoScroll ? captureVisibleAnchor() : null
      state.lastBoardListSignature = sig
      const noticeHtml = state.boardNotice
        ? `<div class="banner is-warn" role="status"><div class="banner-text">${escapeHtml(state.boardNotice)}</div></div>`
        : ''
      const truncatedNotice = swarm.messagesTruncated
        ? `<div class="muted-note">Showing latest ${sortedMessages.length} of ${swarm.totalMessageCount} posts.</div>`
        : ''

      if (filtered.length === 0) {
        const msg =
          sortedMessages.length === 0
            ? 'No messages on board yet.'
            : 'No messages match the current filter.'
        dom.boardList.innerHTML = `${noticeHtml}${truncatedNotice}<div class="muted-note">${msg}</div>`
      } else {
        dom.boardList.innerHTML = `${noticeHtml}${truncatedNotice}${filtered
          .map((msg) => renderBoardMessageRow(msg, memberMap))
          .join('')}`
      }
      didAnchorScroll = restoreVisibleAnchor(anchor)
    }

    if (state.activeTab !== 'board') return false

    if (state.autoScroll && allowAutoScroll && hasNewMessages) {
      scrollBoardToBottom(false)
      return true
    }

    if (newVisibleCount > 0 && !isNearBottom(dom.main)) {
      state.unseenBoardCount += newVisibleCount
      updateNewMsgsButton()
    } else if (isNearBottom(dom.main)) {
      state.unseenBoardCount = 0
      updateNewMsgsButton()
    }

    return didAnchorScroll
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
    const sorted = sortBoardMessages(swarm.messages)
    const existsInWindow = sorted.some((m) => m.seq === seq)

    if (!existsInWindow) {
      const msg = swarm.messagesTruncated
        ? `Post #${seq} is outside the latest ${sorted.length} retained posts.`
        : `Post #${seq} was not found on the board.`
      showTransientBoardNotice(msg)
      actions.stopReplay(false)
      actions.stopRoomReplay(false)
      actions.stopRoomLoop()
      actions.setActiveTab('board')
      renderBoardMessages(false)
      dom.main.scrollTop = 0
      return
    }

    clearBoardNotice()
    const currentlyVisible = filterBoardMessages(sorted, {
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

    actions.stopReplay(false)
    actions.stopRoomReplay(false)
    actions.stopRoomLoop()
    const wasBoard = state.activeTab === 'board'
    actions.setActiveTab('board')
    if (wasBoard) {
      renderBoardFilterControls()
      renderBoardMessages(false)
    }
    flashBoardCard(seq)
  }

  const filterBoardByAgent = (agentName: string, highlightSeq?: number): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    clearBoardNotice()
    state.filterAgent = agentName
    state.filterKind = 'all'
    state.searchQuery = ''
    dom.boardSearchInput.value = ''
    actions.stopReplay(false)
    actions.stopRoomReplay(false)
    actions.stopRoomLoop()
    const wasBoard = state.activeTab === 'board'
    actions.setActiveTab('board')
    if (wasBoard) {
      renderBoardFilterControls()
      renderBoardMessages(false)
    }
    if (typeof highlightSeq === 'number' && highlightSeq > 0) {
      flashBoardCard(highlightSeq)
    }
  }

  const filterBoardByKind = (kind: BoardKindFilter): void => {
    clearBoardNotice()
    state.filterKind = kind
    state.filterAgent = 'all'
    state.searchQuery = ''
    dom.boardSearchInput.value = ''
    actions.stopReplay(false)
    actions.stopRoomReplay(false)
    actions.stopRoomLoop()
    const wasBoard = state.activeTab === 'board'
    actions.setActiveTab('board')
    if (wasBoard) {
      renderBoardFilterControls()
      renderBoardMessages(false)
    }
  }

  const copyVisibleBoard = async (): Promise<void> => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const sorted = sortBoardMessages(swarm.messages)
    const filtered = filterBoardMessages(sorted, {
      agent: state.filterAgent,
      kind: state.filterKind,
      query: state.searchQuery
    })
    const ok = await copyTextToClipboard(formatBoardPlainText(filtered))
    if (!ok) return
    state.copiedFeedback = true
    renderBoardFilterControls()
    if (copyTimer) clearTimeout(copyTimer)
    copyTimer = setTimeout(() => {
      state.copiedFeedback = false
      renderBoardFilterControls()
    }, 1500)
  }

  // ---- Events ----

  const onSearchInput = (): void => {
    state.searchQuery = dom.boardSearchInput.value
    renderBoardMessages(false)
  }

  const onFilterBtnClick = (): void => {
    state.boardFilterDrawerOpen = !state.boardFilterDrawerOpen
    renderBoardFilterControls()
  }

  const onActivePillsClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('[data-clear-agent]')) {
      state.filterAgent = 'all'
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }
    if (target.closest('[data-clear-kind]')) {
      state.filterKind = 'all'
      renderBoardFilterControls()
      renderBoardMessages(false)
    }
  }

  const onFilterDrawerClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    const agentBtn = target.closest('[data-agent-filter]')
    if (agentBtn instanceof HTMLElement && agentBtn.dataset.agentFilter) {
      state.filterAgent = agentBtn.dataset.agentFilter
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }

    const kindBtn = target.closest('[data-kind-filter]')
    if (kindBtn instanceof HTMLElement && kindBtn.dataset.kindFilter) {
      state.filterKind = kindBtn.dataset.kindFilter as BoardKindFilter
      renderBoardFilterControls()
      renderBoardMessages(false)
      return
    }

    if (target.closest('[data-action="toggle-autoscroll"]')) {
      state.autoScroll = !state.autoScroll
      renderBoardFilterControls()
      if (state.autoScroll) scrollBoardToBottom(true)
      return
    }

    if (target.closest('[data-action="copy-board"]')) {
      void copyVisibleBoard()
    }
  }

  const onNewMsgBtnClick = (): void => {
    state.autoScroll = true
    renderBoardFilterControls()
    scrollBoardToBottom(true)
  }

  const onBoardListClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return

    const expandBtn = target.closest('[data-toggle-msg-seq]')
    if (expandBtn instanceof HTMLElement && expandBtn.dataset.toggleMsgSeq) {
      const seq = Number.parseInt(expandBtn.dataset.toggleMsgSeq, 10)
      if (Number.isSafeInteger(seq)) {
        if (state.expandedMsgSeqs.has(seq)) state.expandedMsgSeqs.delete(seq)
        else state.expandedMsgSeqs.add(seq)
        renderBoardMessages(false)
      }
      return
    }

    const agentBtn = target.closest('[data-board-agent]')
    if (agentBtn instanceof HTMLElement && agentBtn.dataset.boardAgent) {
      filterBoardByAgent(agentBtn.dataset.boardAgent)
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
      if (Number.isSafeInteger(seq) && seq > 0) jumpToBoardSeq(seq)
    }
  }

  dom.boardSearchInput.addEventListener('input', onSearchInput)
  dom.boardFilterBtn.addEventListener('click', onFilterBtnClick)
  dom.boardActivePills.addEventListener('click', onActivePillsClick)
  dom.boardFilterDrawer.addEventListener('click', onFilterDrawerClick)
  dom.boardNewMsgBtn.addEventListener('click', onNewMsgBtnClick)
  dom.boardList.addEventListener('click', onBoardListClick)

  const dispose = (): void => {
    if (copyTimer) {
      clearTimeout(copyTimer)
      copyTimer = null
    }
    if (flashTimer) {
      clearTimeout(flashTimer)
      flashTimer = null
    }
    clearBoardNotice()
    dom.boardSearchInput.removeEventListener('input', onSearchInput)
    dom.boardFilterBtn.removeEventListener('click', onFilterBtnClick)
    dom.boardActivePills.removeEventListener('click', onActivePillsClick)
    dom.boardFilterDrawer.removeEventListener('click', onFilterDrawerClick)
    dom.boardNewMsgBtn.removeEventListener('click', onNewMsgBtnClick)
    dom.boardList.removeEventListener('click', onBoardListClick)
  }

  return {
    renderBoardFilterControls,
    renderBoardMessages,
    updateNewMsgsButton,
    scrollBoardToBottom,
    flashBoardCard,
    jumpToBoardSeq,
    filterBoardByAgent,
    filterBoardByKind,
    dispose
  }
}
