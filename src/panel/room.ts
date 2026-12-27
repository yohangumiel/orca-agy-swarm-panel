import type { BoardMessage, SwarmDetail } from '../protocol'
import {
  buildParallelReplayEvents,
  classifyMemberPhase,
  escapeHtml,
  formatModelLabel
} from '../panel-format'
import { drawBeeOnCanvas, pickBeePalette } from '../bee-sprites'
import { StageSimulation, summarizeBubbleText } from '../stage-sim'
import type { StageActor } from '../stage-sim'
import {
  REPLAY_INTERVAL_MS,
  getPlanTaskSafe,
  isOrchestratorOrCoordinator,
  isParallelRun,
  sortBoardMessages,
  truncateText
} from './state'
import type { PanelContext } from './types'

const ROOM_FRAME_MS = 42 // ~24 FPS cap

export interface RoomController {
  renderRoom(swarm: SwarmDetail): void
  drawRoomFrame(): void
  onVisible(): void
  stopLoop(): void
  stopReplay(updateDom?: boolean): void
  resetForSwarm(): void
  dispose(): void
}

function drawSpeechBubble(
  ctx: CanvasRenderingContext2D,
  actor: StageActor,
  canvasW: number,
  isLight: boolean
): void {
  const bubble = actor.bubble
  if (!bubble) return
  const text = bubble.text
  ctx.save()
  ctx.font = '500 10px system-ui, -apple-system, sans-serif'
  const padX = 7
  const textW = Math.min(180, ctx.measureText(text).width)
  const boxW = Math.max(44, textW + padX * 2)
  const boxH = 22
  const cx = Math.max(boxW / 2 + 6, Math.min(canvasW - boxW / 2 - 6, actor.x))
  const bx = Math.round(cx - boxW / 2)
  const by = Math.max(6, Math.round(actor.y - 38))

  const alpha = bubble.ttlMs < 500 ? Math.max(0.2, bubble.ttlMs / 500) : 1
  ctx.globalAlpha = alpha

  ctx.fillStyle = isLight ? '#ffffff' : '#1e2430'
  ctx.strokeStyle =
    bubble.kind === 'escalate'
      ? '#f87171'
      : bubble.kind === 'stall'
        ? '#fbbf24'
        : bubble.kind === 'done'
          ? '#4ade80'
          : '#60a5fa'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.roundRect(bx, by, boxW, boxH, 6)
  ctx.fill()
  ctx.stroke()

  ctx.fillStyle = isLight ? '#0f172a' : '#e6edf3'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(truncateText(text, 30), bx + padX, by + boxH / 2)
  ctx.restore()
}

export function createRoomController(ctx: PanelContext): RoomController {
  const { dom, state, actions } = ctx
  const roomSim = new StageSimulation(360, 290)

  let roomRafId: number | null = null
  let roomResizeRafId: number | null = null
  let roomVisibleRafId: number | null = null
  let roomReplayTimer: ReturnType<typeof setInterval> | null = null
  let roomLastFrameMs = 0
  let roomLastSyncedSwarmId: string | null = null
  let roomLastLiveSeq = 0
  const roomSeenParallelKeys = new Set<string>()
  let roomCanvasCssW = 360
  let roomCanvasCssH = 290
  let dprMediaQuery: MediaQueryList | null = null
  let disposed = false

  const isRoomActiveView = (): boolean =>
    state.activeTab === 'overview' &&
    state.overviewViewMode === 'room' &&
    Boolean(state.snapshot?.activeSwarm) &&
    !document.hidden

  const getRoomEvents = (swarm: SwarmDetail): BoardMessage[] =>
    isParallelRun(swarm)
      ? buildParallelReplayEvents(swarm.members, swarm.plan)
      : sortBoardMessages(swarm.messages)

  const stopLoop = (): void => {
    if (roomRafId !== null) {
      cancelAnimationFrame(roomRafId)
      roomRafId = null
    }
  }

  const resizeRoomCanvasIfNeeded = (): boolean => {
    const rect = dom.roomCanvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return false
    }
    const cssW = Math.max(160, Math.round(rect.width))
    const cssH = Math.max(200, Math.round(rect.height))
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const targetW = Math.round(cssW * dpr)
    const targetH = Math.round(cssH * dpr)

    if (dom.roomCanvas.width !== targetW || dom.roomCanvas.height !== targetH) {
      dom.roomCanvas.width = targetW
      dom.roomCanvas.height = targetH
    }
    roomCanvasCssW = cssW
    roomCanvasCssH = cssH
    roomSim.resize(cssW, cssH)
    return true
  }

  const renderRoomFooter = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      dom.roomFooter.innerHTML = ''
      return
    }
    const isParallel = isParallelRun(swarm)
    const selected = state.roomSelectedAgent ? roomSim.getActor(state.roomSelectedAgent) : null
    const speaker =
      selected ??
      (roomSim.getLastSpeakerName() ? roomSim.getActor(roomSim.getLastSpeakerName()!) : null)

    if (!speaker) {
      dom.roomFooter.innerHTML = isParallel
        ? '<span class="room-footer-text">Click a bee to inspect or press ▶ to watch deliveries.</span>'
        : '<span class="room-footer-text">Click a bee to inspect or press ▶ to replay the debate.</span>'
      return
    }

    const memberRec = swarm.members.find((m) => m.name.toLowerCase() === speaker.name.toLowerCase())
    const modelTag = memberRec
      ? formatModelLabel(memberRec.model)
      : formatModelLabel(speaker.model)
    const phaseCategory = memberRec
      ? classifyMemberPhase(memberRec)
      : speaker.killed || speaker.phase === 'stopped' || speaker.phase === 'killed'
        ? 'done'
        : speaker.phase === 'working' || speaker.phase === 'running'
          ? 'working'
          : speaker.phase === 'waiting'
            ? 'waiting'
            : 'unknown'
    const statusLabel =
      phaseCategory === 'working'
        ? 'Running'
        : phaseCategory === 'waiting'
          ? 'Waiting'
          : phaseCategory === 'done'
            ? isParallel
              ? 'Done'
              : 'Retired'
            : ''
    const lastMsg = speaker.lastMessage
    const brief = memberRec?.taskBrief?.trim() || getPlanTaskSafe(swarm.plan, speaker.name)
    const detail = isParallel
      ? brief || (lastMsg ? summarizeBubbleText(lastMsg.text, 64) : '')
      : lastMsg
        ? `#${lastMsg.seq} · ${summarizeBubbleText(lastMsg.text, 64)}`
        : brief
    const snippet = [modelTag, statusLabel, detail].filter(Boolean).join(' · ')

    const boardBtnHtml = isParallel
      ? ''
      : `<button type="button" class="mini-btn" data-room-board="${escapeHtml(speaker.name)}">Board</button>`

    dom.roomFooter.innerHTML = `
      <span class="room-footer-text" title="@${escapeHtml(speaker.name)} ${escapeHtml(snippet)}"><strong>@${escapeHtml(speaker.name)}</strong>${snippet ? ` · ${escapeHtml(snippet)}` : ''}</span>
      <span class="room-footer-actions">
        ${boardBtnHtml}
        <button type="button" class="mini-btn" data-room-member="${escapeHtml(speaker.name)}">Transcript</button>
      </span>
    `
  }

  const drawRoomFrame = (): void => {
    const canvasCtx = dom.roomCanvas.getContext('2d')
    if (!canvasCtx) return
    if (!resizeRoomCanvasIfNeeded()) return

    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const layout = roomSim.getLayout()
    const w = layout.width
    const h = layout.height
    const scaleX = layout.width > 0 ? roomCanvasCssW / layout.width : 1
    const scaleY = layout.height > 0 ? roomCanvasCssH / layout.height : 1
    const isLight = document.documentElement.classList.contains('light')
    const swarm = state.snapshot?.activeSwarm ?? null
    const isParallel = isParallelRun(swarm)
    const pulse = 0.72 + 0.28 * Math.sin(roomSim.getElapsedMs() / 320)

    canvasCtx.save()
    canvasCtx.setTransform(dpr * scaleX, 0, 0, dpr * scaleY, 0, 0)

    canvasCtx.fillStyle = isLight ? '#f4f6fa' : '#12151c'
    canvasCtx.fillRect(0, 0, w, h)

    canvasCtx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)'
    for (let gx = 16; gx < w; gx += 24) {
      for (let gy = 56; gy < h; gy += 24) {
        canvasCtx.fillRect(gx, gy, 1.5, 1.5)
      }
    }

    const bx = layout.boardX - layout.boardW / 2
    const by = layout.boardY - layout.boardH / 2
    canvasCtx.fillStyle = isLight ? '#e2e8f0' : '#1b202b'
    canvasCtx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(148, 163, 184, 0.22)'
    canvasCtx.lineWidth = 1
    canvasCtx.beginPath()
    canvasCtx.roundRect(bx, by, layout.boardW, layout.boardH, 6)
    canvasCtx.fill()
    canvasCtx.stroke()

    canvasCtx.fillStyle = isLight ? '#334155' : '#94a3b8'
    canvasCtx.font = '600 9px system-ui, -apple-system, sans-serif'
    canvasCtx.textAlign = 'center'
    canvasCtx.textBaseline = 'middle'
    canvasCtx.fillText(isParallel ? 'ORCHESTRATOR' : 'SWARM BOARD', layout.boardX, layout.boardY)

    const actors = roomSim.getActors()
    for (const actor of actors) {
      const actorRetired = actor.killed || actor.phase === 'killed' || actor.phase === 'stopped'
      const actorWorking = !actorRetired && (actor.phase === 'working' || actor.phase === 'running')
      const actorWaiting = !actorRetired && actor.phase === 'waiting'

      canvasCtx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.06)' : 'rgba(148, 163, 184, 0.08)'
      canvasCtx.beginPath()
      canvasCtx.roundRect(actor.deskX - 18, actor.deskY - 5, 36, 10, 4)
      canvasCtx.fill()

      const mx = Math.round(actor.deskX - 7)
      const my = Math.round(actor.deskY - 12)
      if (actorWorking) {
        canvasCtx.save()
        canvasCtx.fillStyle = isLight
          ? `rgba(37, 99, 235, ${(0.22 * pulse).toFixed(2)})`
          : `rgba(56, 189, 248, ${(0.28 * pulse).toFixed(2)})`
        canvasCtx.beginPath()
        canvasCtx.roundRect(mx - 3, my - 3, 20, 14, 4)
        canvasCtx.fill()
        canvasCtx.restore()
      }

      canvasCtx.fillStyle = isLight ? '#334155' : '#0f172a'
      canvasCtx.fillRect(mx, my, 14, 9)
      canvasCtx.fillRect(mx + 5, my + 9, 4, 2)

      if (actorWorking) {
        canvasCtx.fillStyle = isLight ? '#3b82f6' : '#38bdf8'
        canvasCtx.fillRect(mx + 1.5, my + 1.5, 11, 6)
        canvasCtx.fillStyle = isLight ? '#dbeafe' : '#e0f2fe'
        canvasCtx.fillRect(mx + 2.5, my + 3, 7, 1.2)
        canvasCtx.fillRect(mx + 2.5, my + 5, 5, 1.2)
      } else if (actorWaiting) {
        canvasCtx.fillStyle = isLight ? '#d97706' : '#fbbf24'
        canvasCtx.fillRect(mx + 1.5, my + 1.5, 11, 6)
      } else {
        canvasCtx.fillStyle = isLight ? '#64748b' : '#1e293b'
        canvasCtx.fillRect(mx + 1.5, my + 1.5, 11, 6)
      }

      if (actorRetired) {
        canvasCtx.save()
        canvasCtx.fillStyle = isLight ? '#16a34a' : '#22c55e'
        canvasCtx.beginPath()
        canvasCtx.arc(actor.deskX + 13, actor.deskY - 9, 5.5, 0, Math.PI * 2)
        canvasCtx.fill()
        canvasCtx.strokeStyle = isLight ? '#ffffff' : '#052e16'
        canvasCtx.lineWidth = 1.5
        canvasCtx.lineCap = 'round'
        canvasCtx.lineJoin = 'round'
        canvasCtx.beginPath()
        canvasCtx.moveTo(actor.deskX + 10.7, actor.deskY - 9)
        canvasCtx.lineTo(actor.deskX + 12.3, actor.deskY - 7.3)
        canvasCtx.lineTo(actor.deskX + 15.4, actor.deskY - 10.8)
        canvasCtx.stroke()
        canvasCtx.restore()
      }
    }

    const link = roomSim.getActiveLink()
    if (link) {
      const sender = roomSim.getActor(link.from)
      if (sender) {
        canvasCtx.save()
        canvasCtx.strokeStyle =
          link.kind === 'escalate'
            ? 'rgba(248, 113, 113, 0.65)'
            : link.kind === 'stall'
              ? 'rgba(251, 191, 36, 0.65)'
              : link.kind === 'done'
                ? 'rgba(74, 222, 128, 0.7)'
                : 'rgba(96, 165, 250, 0.65)'
        canvasCtx.lineWidth = 1.5
        canvasCtx.setLineDash([4, 3])
        canvasCtx.beginPath()
        canvasCtx.moveTo(sender.x, sender.y)
        canvasCtx.lineTo(link.targetX, link.targetY)
        canvasCtx.stroke()
        canvasCtx.restore()
      }
    }

    const sortedActors = [...actors].sort((a, b) => a.y - b.y)
    for (const actor of sortedActors) {
      const retired = actor.killed || actor.phase === 'killed' || actor.phase === 'stopped'
      const isCoord = actor.isCoordinator || isOrchestratorOrCoordinator(actor)
      const beePalette = pickBeePalette(actor.name, isCoord ? 'coordinator' : actor.role, retired)
      const isSelected = state.roomSelectedAgent?.toLowerCase() === actor.name.toLowerCase()

      if (isSelected) {
        canvasCtx.strokeStyle = isLight ? '#2563eb' : '#60a5fa'
        canvasCtx.lineWidth = 1.5
        canvasCtx.beginPath()
        canvasCtx.arc(actor.x, actor.y, 17, 0, Math.PI * 2)
        canvasCtx.stroke()
      }

      drawBeeOnCanvas(canvasCtx, actor.x, actor.y, beePalette, {
        isCoordinator: isCoord,
        retired,
        facing: actor.facing,
        walkCycle: actor.isMoving ? actor.walkCycle : 0,
        scale: isCoord ? 2.1 : 1.9
      })

      const label = truncateText(actor.name, 13)
      canvasCtx.font = '500 9.5px system-ui, -apple-system, sans-serif'
      canvasCtx.textAlign = 'center'
      canvasCtx.textBaseline = 'top'
      canvasCtx.fillStyle = retired
        ? isLight
          ? '#64748b'
          : '#6b7280'
        : isLight
          ? '#0f172a'
          : '#e2e8f0'
      canvasCtx.fillText(label, actor.x, actor.y + 15)
    }

    for (const actor of sortedActors) {
      if (!actor.bubble || !actor.bubble.text) continue
      drawSpeechBubble(canvasCtx, actor, w, isLight)
    }

    canvasCtx.restore()
  }

  const shouldKeepRoomRunning = (swarm: SwarmDetail): boolean =>
    swarm.isActive || state.roomReplayPlaying || !roomSim.isIdle()

  const kickRoomLoop = (): void => {
    if (!isRoomActiveView()) {
      stopLoop()
      return
    }
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      stopLoop()
      return
    }
    drawRoomFrame()
    renderRoomFooter()

    if (!shouldKeepRoomRunning(swarm)) {
      stopLoop()
      return
    }
    if (roomRafId !== null) return

    roomLastFrameMs = performance.now()
    const tick = (now: number): void => {
      roomRafId = null
      if (!isRoomActiveView()) return
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm) return

      const dt = now - roomLastFrameMs
      if (dt >= ROOM_FRAME_MS) {
        roomLastFrameMs = now
        roomSim.step(Math.min(dt, 160))
        drawRoomFrame()
      }

      if (!shouldKeepRoomRunning(currentSwarm)) {
        renderRoomFooter()
        return
      }
      roomRafId = requestAnimationFrame(tick)
    }
    roomRafId = requestAnimationFrame(tick)
  }

  const syncRoomWithSwarm = (swarm: SwarmDetail, triggerTailIfLive = true): void => {
    const isParallel = isParallelRun(swarm)
    const events = getRoomEvents(swarm)
    const switched = roomLastSyncedSwarmId !== swarm.swarmId
    const simSwarm = isParallel ? { ...swarm, messages: events } : swarm
    roomSim.syncSwarm(simSwarm)
    roomLastSyncedSwarmId = swarm.swarmId

    if (isParallel) {
      const eventKey = (ev: BoardMessage): string =>
        `${ev.kind}:${ev.agent}->${ev.mentions[0] ?? ''}`

      if (switched) {
        roomSeenParallelKeys.clear()
        for (const ev of events) {
          roomSeenParallelKeys.add(eventKey(ev))
        }
        if (swarm.isActive && events.length > 0 && state.roomReplayStepIndex === null) {
          roomSim.triggerMessage(events[events.length - 1])
        }
      } else if (triggerTailIfLive && state.roomReplayStepIndex === null) {
        const fresh: BoardMessage[] = []
        for (const ev of events) {
          const k = eventKey(ev)
          if (!roomSeenParallelKeys.has(k)) {
            roomSeenParallelKeys.add(k)
            fresh.push(ev)
          }
        }
        for (const ev of fresh.slice(-3)) {
          roomSim.triggerMessage(ev)
        }
      }
      return
    }

    const latestSeq = events.length > 0 ? events[events.length - 1].seq : 0
    if (switched) {
      roomLastLiveSeq = latestSeq
      if (swarm.isActive && events.length > 0 && state.roomReplayStepIndex === null) {
        roomSim.triggerMessage(events[events.length - 1])
      }
    } else if (
      triggerTailIfLive &&
      state.roomReplayStepIndex === null &&
      latestSeq > roomLastLiveSeq
    ) {
      const fresh = events.filter((m) => m.seq > roomLastLiveSeq).slice(-3)
      for (const msg of fresh) {
        roomSim.triggerMessage(msg)
      }
      roomLastLiveSeq = latestSeq
    }
  }

  const resolveRoomReplayState = (
    swarm: SwarmDetail
  ): {
    events: BoardMessage[]
    hasSteps: boolean
    hasReplay: boolean
    isPinnedLive: boolean
    effectiveIdx: number
    currentEvent: BoardMessage | null
    lastSeq: number | null
  } => {
    const events = getRoomEvents(swarm)
    const hasSteps = events.length > 0
    const hasReplay = events.length >= 2
    const lastIdx = events.length - 1
    const isPinnedLive = !hasSteps || state.roomReplayStepIndex === null
    const effectiveIdx = hasSteps
      ? isPinnedLive
        ? lastIdx
        : Math.max(0, Math.min(lastIdx, state.roomReplayStepIndex ?? lastIdx))
      : 0
    const currentEvent = hasSteps ? events[effectiveIdx] : null
    const lastSeq = hasSteps ? events[lastIdx].seq : null
    return { events, hasSteps, hasReplay, isPinnedLive, effectiveIdx, currentEvent, lastSeq }
  }

  const stopReplay = (updateDom = false): void => {
    if (roomReplayTimer !== null) {
      clearInterval(roomReplayTimer)
      roomReplayTimer = null
    }
    const wasPlaying = state.roomReplayPlaying
    state.roomReplayPlaying = false
    if (
      updateDom &&
      wasPlaying &&
      state.snapshot?.activeSwarm &&
      state.activeTab === 'overview' &&
      state.overviewViewMode === 'room'
    ) {
      renderRoom(state.snapshot.activeSwarm)
    }
  }

  const stepRoomReplayTo = (nextIndex: number | null, resetDesks = false): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const events = getRoomEvents(swarm)
    if (events.length === 0) return

    if (nextIndex === null || nextIndex >= events.length - 1) {
      state.roomReplayStepIndex = null
    } else {
      state.roomReplayStepIndex = Math.max(0, nextIndex)
    }

    syncRoomWithSwarm(swarm, false)
    if (resetDesks) {
      roomSim.resetPositionsToDesks()
    }
    const idx = state.roomReplayStepIndex === null ? events.length - 1 : state.roomReplayStepIndex
    const ev = events[idx]
    if (ev) {
      roomSim.triggerMessage(ev)
    }

    renderRoom(swarm)
  }

  const restartRoomReplayInterval = (): void => {
    if (roomReplayTimer !== null) {
      clearInterval(roomReplayTimer)
      roomReplayTimer = null
    }
    if (!state.roomReplayPlaying) return

    const intervalMs = REPLAY_INTERVAL_MS[state.roomReplaySpeed]
    roomReplayTimer = setInterval(() => {
      const currentSwarm = state.snapshot?.activeSwarm
      if (!currentSwarm || state.activeTab !== 'overview' || state.overviewViewMode !== 'room') {
        stopReplay(false)
        return
      }
      const events = getRoomEvents(currentSwarm)
      if (events.length < 2) {
        stopReplay(false)
        renderRoom(currentSwarm)
        return
      }
      const nextIdx = (state.roomReplayStepIndex ?? 0) + 1
      if (nextIdx >= events.length - 1) {
        state.roomReplayStepIndex = null
        stopReplay(false)
        syncRoomWithSwarm(currentSwarm, false)
        roomSim.triggerMessage(events[events.length - 1])
        renderRoom(currentSwarm)
      } else {
        stepRoomReplayTo(nextIdx, false)
      }
    }, intervalMs)
  }

  const toggleRoomReplayPlay = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const events = getRoomEvents(swarm)
    if (events.length === 0) return

    if (state.roomReplayPlaying) {
      stopReplay(true)
      return
    }

    if (events.length === 1) {
      syncRoomWithSwarm(swarm, false)
      roomSim.resetPositionsToDesks()
      roomSim.triggerMessage(events[0])
      renderRoom(swarm)
      return
    }

    const lastIdx = events.length - 1
    const restarting = state.roomReplayStepIndex === null || state.roomReplayStepIndex >= lastIdx
    state.roomReplayPlaying = true
    if (restarting) {
      stepRoomReplayTo(0, true)
    } else {
      const current = events[state.roomReplayStepIndex ?? 0]
      if (current) {
        syncRoomWithSwarm(swarm, false)
        roomSim.triggerMessage(current)
      }
      renderRoom(swarm)
    }
    restartRoomReplayInterval()
  }

  const renderRoom = (swarm: SwarmDetail): void => {
    const isParallel = isParallelRun(swarm)
    const { events, hasSteps, hasReplay, isPinnedLive, effectiveIdx, currentEvent, lastSeq } =
      resolveRoomReplayState(swarm)

    dom.roomReplayStartBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.roomReplayPrevBtn.disabled = !hasReplay || effectiveIdx <= 0
    dom.roomReplayPlayBtn.disabled = !hasSteps
    dom.roomReplayPlayBtn.textContent = state.roomReplayPlaying ? '⏸' : '▶'
    dom.roomReplayNextBtn.disabled =
      !hasReplay || isPinnedLive || effectiveIdx >= events.length - 1
    dom.roomReplaySlider.disabled = !hasReplay
    dom.roomReplaySlider.min = '0'
    dom.roomReplaySlider.max = String(Math.max(0, events.length - 1))
    if (document.activeElement !== dom.roomReplaySlider || state.roomReplayPlaying || isPinnedLive) {
      dom.roomReplaySlider.value = String(effectiveIdx)
    }
    dom.roomSpeedSelect.disabled = !hasReplay
    dom.roomSpeedSelect.value = String(state.roomReplaySpeed)
    dom.roomReplayLiveBtn.setAttribute('aria-pressed', isPinnedLive ? 'true' : 'false')

    dom.roomModeSubtitle.textContent = isParallel
      ? 'Parallel studio · Orchestrator dispatches tasks and collects deliveries (isolated agents)'
      : 'Collaborative room · agents move between desks to debate (@mentions)'

    if (!hasSteps) {
      dom.roomStepLabel.textContent = isParallel ? '0 steps' : '0 posts'
    } else if (!isPinnedLive && currentEvent && lastSeq !== null) {
      dom.roomStepLabel.textContent = `#${currentEvent.seq} / #${lastSeq}`
    } else {
      dom.roomStepLabel.textContent = isParallel
        ? `${events.length} ${events.length === 1 ? 'step' : 'steps'}`
        : `${events.length} ${events.length === 1 ? 'post' : 'posts'}`
    }

    if (!isPinnedLive && currentEvent) {
      const preview = summarizeBubbleText(currentEvent.text, 72)
      const targetMention = currentEvent.mentions[0]
      if (isParallel) {
        const direction =
          currentEvent.kind === 'brief' && targetMention
            ? `@orchestrator → @${targetMention}`
            : `@${currentEvent.agent} → @orchestrator`
        dom.roomCaption.textContent = `#${currentEvent.seq} ${direction}: ${preview}`
        dom.roomCaption.dataset.member =
          currentEvent.kind === 'brief' && targetMention ? targetMention : currentEvent.agent
        dom.roomCaption.title = "Click to open agent's Live Transcript"
        delete dom.roomCaption.dataset.seq
      } else {
        dom.roomCaption.textContent = `#${currentEvent.seq} @${currentEvent.agent}: ${preview}`
        dom.roomCaption.dataset.seq = String(currentEvent.seq)
        dom.roomCaption.title = 'Click to open this post on Board'
        delete dom.roomCaption.dataset.member
      }
      dom.roomCaption.classList.remove('is-hidden')
    } else {
      dom.roomCaption.classList.add('is-hidden')
      delete dom.roomCaption.dataset.seq
      delete dom.roomCaption.dataset.member
    }

    syncRoomWithSwarm(swarm, true)
    kickRoomLoop()
  }

  const onVisible = (): void => {
    if (disposed || !isRoomActiveView()) return
    if (roomVisibleRafId !== null) {
      cancelAnimationFrame(roomVisibleRafId)
    }
    roomVisibleRafId = requestAnimationFrame(() => {
      roomVisibleRafId = null
      if (disposed || !isRoomActiveView()) return
      kickRoomLoop()
    })
  }

  const resetForSwarm = (): void => {
    roomLastSyncedSwarmId = null
    roomLastLiveSeq = 0
    roomSeenParallelKeys.clear()
  }

  // ---- Room ResizeObserver + DPI (devicePixelRatio) Watcher ----

  const scheduleRoomResizeRedraw = (): void => {
    if (disposed || !isRoomActiveView()) return
    if (roomResizeRafId !== null) {
      cancelAnimationFrame(roomResizeRafId)
    }
    roomResizeRafId = requestAnimationFrame(() => {
      roomResizeRafId = null
      if (disposed || !isRoomActiveView()) return
      drawRoomFrame()
    })
  }

  let roomResizeObserver: ResizeObserver | null = null
  if (typeof ResizeObserver === 'function') {
    roomResizeObserver = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width ?? 0
      if (w <= 0) return
      scheduleRoomResizeRedraw()
    })
    roomResizeObserver.observe(dom.roomStageWrap)
  }

  const onDprChange = (): void => {
    if (disposed) return
    watchDevicePixelRatio()
    if (isRoomActiveView()) {
      drawRoomFrame()
    }
  }

  const clearDprWatcher = (): void => {
    if (!dprMediaQuery) return
    if (typeof dprMediaQuery.removeEventListener === 'function') {
      dprMediaQuery.removeEventListener('change', onDprChange)
    } else if (typeof dprMediaQuery.removeListener === 'function') {
      dprMediaQuery.removeListener(onDprChange)
    }
    dprMediaQuery = null
  }

  const watchDevicePixelRatio = (): void => {
    clearDprWatcher()
    if (disposed || typeof window.matchMedia !== 'function') return
    const dpr = window.devicePixelRatio || 1
    dprMediaQuery = window.matchMedia(`(resolution: ${dpr}dppx)`)
    if (typeof dprMediaQuery.addEventListener === 'function') {
      dprMediaQuery.addEventListener('change', onDprChange)
    } else if (typeof dprMediaQuery.addListener === 'function') {
      dprMediaQuery.addListener(onDprChange)
    }
  }

  watchDevicePixelRatio()

  // ---- Events ----

  const onReplayStart = (): void => {
    stopReplay(false)
    stepRoomReplayTo(0, true)
  }

  const onReplayPrev = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx } = resolveRoomReplayState(swarm)
    stepRoomReplayTo(Math.max(0, effectiveIdx - 1), false)
  }

  const onReplayPlay = (): void => {
    toggleRoomReplayPlay()
  }

  const onReplayNext = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    stopReplay(false)
    const { effectiveIdx, events } = resolveRoomReplayState(swarm)
    const next = effectiveIdx + 1
    stepRoomReplayTo(next >= events.length - 1 ? null : next, false)
  }

  const onReplaySliderInput = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const idx = Number.parseInt(dom.roomReplaySlider.value, 10)
    if (!Number.isSafeInteger(idx)) return
    stopReplay(false)
    stepRoomReplayTo(idx, false)
  }

  const onReplayLive = (): void => {
    stopReplay(false)
    stepRoomReplayTo(null, false)
  }

  const onSpeedChange = (): void => {
    const val = Number.parseInt(dom.roomSpeedSelect.value, 10)
    state.roomReplaySpeed = val === 2 || val === 4 ? val : 1
    if (state.roomReplayPlaying) {
      restartRoomReplayInterval()
    }
  }

  const onCaptionClick = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    if (isParallelRun(swarm)) {
      const targetMember = dom.roomCaption.dataset.member
      if (targetMember) actions.jumpToMember(targetMember)
      return
    }
    const seqRaw = dom.roomCaption.dataset.seq
    const seq = seqRaw ? Number.parseInt(seqRaw, 10) : 0
    if (Number.isSafeInteger(seq) && seq > 0) {
      actions.jumpToBoardSeq(seq)
    }
  }

  const onCanvasClick = (event: MouseEvent): void => {
    const rect = dom.roomCanvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const layout = roomSim.getLayout()
    const scaleX = layout.width / rect.width
    const scaleY = layout.height / rect.height
    const x = (event.clientX - rect.left) * scaleX
    const y = (event.clientY - rect.top) * scaleY
    const hit = roomSim.hitTestActor(x, y, 24)
    state.roomSelectedAgent = hit ? hit.name : null
    drawRoomFrame()
    renderRoomFooter()
  }

  const onFooterClick = (event: MouseEvent): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    const boardBtn = target.closest('[data-room-board]')
    if (boardBtn instanceof HTMLElement && boardBtn.dataset.roomBoard) {
      actions.filterBoardByAgent(boardBtn.dataset.roomBoard)
      return
    }
    const memberBtn = target.closest('[data-room-member]')
    if (memberBtn instanceof HTMLElement && memberBtn.dataset.roomMember) {
      actions.jumpToMember(memberBtn.dataset.roomMember)
    }
  }

  dom.roomReplayStartBtn.addEventListener('click', onReplayStart)
  dom.roomReplayPrevBtn.addEventListener('click', onReplayPrev)
  dom.roomReplayPlayBtn.addEventListener('click', onReplayPlay)
  dom.roomReplayNextBtn.addEventListener('click', onReplayNext)
  dom.roomReplaySlider.addEventListener('input', onReplaySliderInput)
  dom.roomReplayLiveBtn.addEventListener('click', onReplayLive)
  dom.roomSpeedSelect.addEventListener('change', onSpeedChange)
  dom.roomCaption.addEventListener('click', onCaptionClick)
  dom.roomCanvas.addEventListener('click', onCanvasClick)
  dom.roomFooter.addEventListener('click', onFooterClick)

  const dispose = (): void => {
    disposed = true
    stopReplay(false)
    stopLoop()
    if (roomResizeRafId !== null) {
      cancelAnimationFrame(roomResizeRafId)
      roomResizeRafId = null
    }
    if (roomVisibleRafId !== null) {
      cancelAnimationFrame(roomVisibleRafId)
      roomVisibleRafId = null
    }
    roomResizeObserver?.disconnect()
    roomResizeObserver = null
    clearDprWatcher()
    dom.roomReplayStartBtn.removeEventListener('click', onReplayStart)
    dom.roomReplayPrevBtn.removeEventListener('click', onReplayPrev)
    dom.roomReplayPlayBtn.removeEventListener('click', onReplayPlay)
    dom.roomReplayNextBtn.removeEventListener('click', onReplayNext)
    dom.roomReplaySlider.removeEventListener('input', onReplaySliderInput)
    dom.roomReplayLiveBtn.removeEventListener('click', onReplayLive)
    dom.roomSpeedSelect.removeEventListener('change', onSpeedChange)
    dom.roomCaption.removeEventListener('click', onCaptionClick)
    dom.roomCanvas.removeEventListener('click', onCanvasClick)
    dom.roomFooter.removeEventListener('click', onFooterClick)
  }

  return {
    renderRoom,
    drawRoomFrame,
    onVisible,
    stopLoop,
    stopReplay,
    resetForSwarm,
    dispose
  }
}
