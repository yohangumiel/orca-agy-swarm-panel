// Pure, deterministic 2D simulation engine for the optional Swarm Stage panel.
// Zero DOM or Canvas dependencies so every physics/layout rule is unit-testable.
import type { BoardMessage, BoardMessageKind, MemberPhase, SwarmDetail, SwarmMember } from './protocol'

export const STAGE_VISIT_DURATION_MS = 2400
export const STAGE_BUBBLE_TTL_MS = 3400
export const STAGE_WALK_SPEED_PX_PER_SEC = 140
export const STAGE_DEFAULT_HIT_RADIUS = 22
const MAX_SUBSTEP_MS = 100
const MAX_STEP_TOTAL_MS = 60_000
const ARRIVAL_EPSILON_PX = 1.5

export interface StagePalette {
  body: string
  accent: string
  dark: string
  skin: string
  label: string
}

export type StageEmote = 'typing' | 'zzz' | 'alert' | 'check' | null

export interface StageSpeechBubble {
  seq: number
  text: string
  kind: BoardMessageKind
  ttlMs: number
  maxTtlMs: number
}

export interface StageDeskSlot {
  name: string
  role: string
  isCoordinator: boolean
  homeX: number
  homeY: number
  deskX: number
  deskY: number
}

export interface StageLayout {
  width: number
  height: number
  boardX: number
  boardY: number
  boardW: number
  boardH: number
  slots: StageDeskSlot[]
}

export interface StageActor {
  name: string
  role: string
  isCoordinator: boolean
  model: string
  phase: MemberPhase
  killed: boolean
  palette: StagePalette
  homeX: number
  homeY: number
  deskX: number
  deskY: number
  x: number
  y: number
  targetX: number
  targetY: number
  facing: -1 | 1
  isMoving: boolean
  walkCycle: number
  visitTimerMs: number
  visitingTarget: string | null
  bubble: StageSpeechBubble | null
  emote: StageEmote
  emoteTimerMs: number
  lastMessage: BoardMessage | null
  lastSpokeSeq: number
}

export interface StageSpeechLink {
  from: string
  to: string | null
  targetX: number
  targetY: number
  seq: number
  kind: BoardMessageKind
  ttlMs: number
}

const COORDINATOR_PALETTE: StagePalette = {
  body: '#f59e0b',
  accent: '#fcd34d',
  dark: '#92400e',
  skin: '#fde68a',
  label: 'coordinator'
}

const GEMINI_PALETTES: readonly StagePalette[] = [
  { body: '#3b82f6', accent: '#7dd3fc', dark: '#1e3a8a', skin: '#fed7aa', label: 'gemini' },
  { body: '#06b6d4', accent: '#67e8f9', dark: '#155e75', skin: '#fde68a', label: 'gemini' },
  { body: '#2563eb', accent: '#93c5fd', dark: '#1e40af', skin: '#fbcfe8', label: 'gemini' }
]

const CLAUDE_PALETTES: readonly StagePalette[] = [
  { body: '#a855f7', accent: '#d8b4fe', dark: '#581c87', skin: '#fed7aa', label: 'claude' },
  { body: '#f43f5e', accent: '#fda4af', dark: '#881337', skin: '#fde68a', label: 'claude' },
  { body: '#ec4899', accent: '#f9a8d4', dark: '#831843', skin: '#fed7aa', label: 'claude' }
]

const OTHER_PALETTES: readonly StagePalette[] = [
  { body: '#10b981', accent: '#6ee7b7', dark: '#065f46', skin: '#fde68a', label: 'other' },
  { body: '#14b8a6', accent: '#5eead4', dark: '#115e59', skin: '#fed7aa', label: 'other' },
  { body: '#22c55e', accent: '#86efac', dark: '#166534', skin: '#fde68a', label: 'other' }
]

function hashName(name: string): number {
  let h = 2166136261
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function isCoordinatorRole(member: { role: string; name: string }): boolean {
  const roleLower = member.role.toLowerCase()
  const nameLower = member.name.toLowerCase()
  return (
    roleLower === 'coordinator' ||
    roleLower === 'orchestrator' ||
    nameLower === 'coordinator' ||
    nameLower === 'orchestrator'
  )
}

/** Picks a distinct pixel-art color palette by role and model family. */
export function pickActorPalette(member: {
  role: string
  model: string
  name: string
}): StagePalette {
  if (isCoordinatorRole(member)) {
    return COORDINATOR_PALETTE
  }
  const modelLower = (member.model || '').toLowerCase()
  const idx = hashName(member.name || 'worker')
  if (modelLower.includes('gemini')) {
    return GEMINI_PALETTES[idx % GEMINI_PALETTES.length]
  }
  if (
    modelLower.includes('claude') ||
    modelLower.includes('sonnet') ||
    modelLower.includes('opus') ||
    modelLower.includes('haiku')
  ) {
    return CLAUDE_PALETTES[idx % CLAUDE_PALETTES.length]
  }
  return OTHER_PALETTES[idx % OTHER_PALETTES.length]
}

/**
 * Strips noisy markdown and line breaks from a board message so it reads cleanly
 * inside a compact pixel-art speech bubble (`<= maxChars`).
 */
export function summarizeBubbleText(text: string, maxChars = 58): string {
  const safeMax = Math.max(8, Math.floor(maxChars))
  if (!text) {
    return ''
  }

  let cleaned = text.replace(/\r\n?/g, '\n')
  // Collapse fenced code blocks to a compact marker.
  cleaned = cleaned.replace(/```[\s\S]*?```/g, ' [code] ')
  // Convert markdown links [label](url) -> label.
  cleaned = cleaned.replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
  // Strip inline code backticks while keeping content.
  cleaned = cleaned.replace(/`([^`\n]+)`/g, '$1')
  // Strip leading markdown headings and bullet prefixes on each line.
  cleaned = cleaned.replace(/^[ \t]*(?:#{1,6}[ \t]+|[-*+][ \t]+|\d+\.[ \t]+|>[ \t]*)/gm, '')
  // Strip bold/italic/strikethrough emphasis markers.
  cleaned = cleaned.replace(/\*\*([^*\n]+)\*\*/g, '$1')
  cleaned = cleaned.replace(/__([^_\n]+)__/g, '$1')
  cleaned = cleaned.replace(/~~([^~\n]+)~~/g, '$1')
  cleaned = cleaned.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
  // Collapse whitespace & newlines.
  cleaned = cleaned.replace(/\s+/g, ' ').trim()

  if (cleaned.length <= safeMax) {
    return cleaned
  }

  // Avoid splitting surrogate pairs.
  let cut = safeMax - 1
  if (cut > 0) {
    const code = cleaned.charCodeAt(cut - 1)
    if (code >= 0xd800 && code <= 0xdbff) {
      cut -= 1
    }
  }
  const head = cleaned.slice(0, Math.max(1, cut)).trimEnd()
  return `${head}…`
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return (min + max) / 2
  return Math.max(min, Math.min(max, value))
}

/**
 * Pure responsive layout for the Swarm Stage room:
 * - Places the central SWARM BOARD along the top edge;
 * - Places coordinator(s) directly beneath the board;
 * - Arranges 1..20+ workers in a non-overlapping arc (<=5) or balanced centered grid (>5).
 */
export function computeStageLayout(
  members: readonly Pick<SwarmMember, 'name' | 'role'>[],
  width: number,
  height: number
): StageLayout {
  const w = Math.max(240, Math.round(Number.isFinite(width) ? width : 640))
  const h = Math.max(220, Math.round(Number.isFinite(height) ? height : 420))

  const boardW = Math.round(Math.min(188, Math.max(118, w * 0.36)))
  const boardH = 34
  const boardX = Math.round(w / 2)
  const boardY = Math.round(Math.max(28, Math.min(44, h * 0.1)))

  const coordinators: Pick<SwarmMember, 'name' | 'role'>[] = []
  const workers: Pick<SwarmMember, 'name' | 'role'>[] = []

  for (const m of members) {
    if (isCoordinatorRole(m)) {
      coordinators.push(m)
    } else {
      workers.push(m)
    }
  }

  const slots: StageDeskSlot[] = []
  const coordY = Math.round(boardY + boardH / 2 + 34)

  if (coordinators.length === 1) {
    const c = coordinators[0]
    slots.push({
      name: c.name,
      role: c.role,
      isCoordinator: true,
      homeX: boardX,
      homeY: coordY,
      deskX: boardX,
      deskY: coordY - 12
    })
  } else if (coordinators.length > 1) {
    const span = Math.min(w - 96, (coordinators.length - 1) * 76)
    const startX = boardX - span / 2
    const stepX = coordinators.length > 1 ? span / (coordinators.length - 1) : 0
    for (let i = 0; i < coordinators.length; i += 1) {
      const c = coordinators[i]
      const hx = Math.round(startX + i * stepX)
      slots.push({
        name: c.name,
        role: c.role,
        isCoordinator: true,
        homeX: hx,
        homeY: coordY,
        deskX: hx,
        deskY: coordY - 12
      })
    }
  }

  const workerCount = workers.length
  if (workerCount > 0) {
    const padX = Math.round(clamp(w * 0.1, 34, 58))
    const leftX = padX
    const rightX = w - padX
    const availW = Math.max(80, rightX - leftX)

    const topY = coordinators.length > 0 ? coordY + 56 : Math.round(boardY + boardH / 2 + 52)
    const bottomY = Math.max(topY + 24, h - 38)
    const availH = Math.max(24, bottomY - topY)

    if (workerCount === 1) {
      const hx = Math.round(w / 2)
      const hy = Math.round(topY + availH * 0.45)
      slots.push({
        name: workers[0].name,
        role: workers[0].role,
        isCoordinator: false,
        homeX: hx,
        homeY: hy,
        deskX: hx,
        deskY: hy - 12
      })
    } else if (workerCount <= 5) {
      const arcDepth = Math.min(48, availH * 0.42)
      const baseY = topY + Math.min(26, availH * 0.25)
      for (let i = 0; i < workerCount; i += 1) {
        const t = i / (workerCount - 1)
        const hx = Math.round(leftX + t * availW)
        const curve = Math.sin(t * Math.PI)
        const hy = Math.round(clamp(baseY + curve * arcDepth, topY, bottomY))
        slots.push({
          name: workers[i].name,
          role: workers[i].role,
          isCoordinator: false,
          homeX: hx,
          homeY: hy,
          deskX: hx,
          deskY: hy - 12
        })
      }
    } else {
      // Choose column count that maximizes minimum inter-desk spacing across 6..20+ workers.
      const maxCols = Math.min(workerCount, 7)
      let bestCols = Math.min(workerCount, 4)
      let bestScore = -1

      for (let cols = 2; cols <= maxCols; cols += 1) {
        const rows = Math.ceil(workerCount / cols)
        const dx = cols > 1 ? availW / (cols - 1) : availW
        const dy = rows > 1 ? availH / (rows - 1) : availH
        const minDist = Math.min(dx, dy)
        // Slight preference for wider rows when distances tie.
        const score = minDist + (cols >= rows ? 0.5 : 0)
        if (score > bestScore) {
          bestScore = score
          bestCols = cols
        }
      }

      const rows = Math.ceil(workerCount / bestCols)
      const stepX = bestCols > 1 ? availW / (bestCols - 1) : 0
      const stepY = rows > 1 ? availH / (rows - 1) : 0

      for (let idx = 0; idx < workerCount; idx += 1) {
        const r = Math.floor(idx / bestCols)
        const c = idx % bestCols
        const itemsInRow = Math.min(bestCols, workerCount - r * bestCols)
        const rowSpan = (itemsInRow - 1) * stepX
        const rowStartX = w / 2 - rowSpan / 2
        const hx = Math.round(clamp(rowStartX + c * stepX, leftX, rightX))
        const hy = Math.round(rows > 1 ? topY + r * stepY : topY + availH * 0.5)
        slots.push({
          name: workers[idx].name,
          role: workers[idx].role,
          isCoordinator: false,
          homeX: hx,
          homeY: hy,
          deskX: hx,
          deskY: hy - 12
        })
      }
    }
  }

  return {
    width: w,
    height: h,
    boardX,
    boardY,
    boardW,
    boardH,
    slots
  }
}

export function computeDefaultEmote(member: { phase: MemberPhase; killed: boolean }): StageEmote {
  if (member.killed || member.phase === 'killed' || member.phase === 'stopped') {
    return 'check'
  }
  if (member.phase === 'working' || member.phase === 'running') {
    return 'typing'
  }
  if (member.phase === 'waiting') {
    return 'zzz'
  }
  return null
}

/**
 * Stateful deterministic simulation for Swarm Stage agents, walking paths,
 * speech bubbles, emotes, and hit-testing.
 */
export class StageSimulation {
  private width: number
  private height: number
  private swarmId: string | null = null
  private layout: StageLayout
  private actors = new Map<string, StageActor>()
  private actorOrder: string[] = []
  private lastSpeakerName: string | null = null
  private activeLink: StageSpeechLink | null = null
  private elapsedMs = 0

  constructor(width = 640, height = 420) {
    this.width = Math.max(240, Math.round(width))
    this.height = Math.max(220, Math.round(height))
    this.layout = computeStageLayout([], this.width, this.height)
  }

  getLayout(): StageLayout {
    return this.layout
  }

  getElapsedMs(): number {
    return this.elapsedMs
  }

  getLastSpeakerName(): string | null {
    return this.lastSpeakerName
  }

  getActiveLink(): StageSpeechLink | null {
    return this.activeLink
  }

  getActors(): StageActor[] {
    const out: StageActor[] = []
    for (const name of this.actorOrder) {
      const actor = this.actors.get(name)
      if (actor) {
        out.push(actor)
      }
    }
    return out
  }

  getActor(name: string): StageActor | undefined {
    const exact = this.actors.get(name)
    if (exact) return exact
    const lower = name.toLowerCase()
    for (const actor of this.actors.values()) {
      if (actor.name.toLowerCase() === lower) {
        return actor
      }
    }
    return undefined
  }

  resize(width: number, height: number): void {
    const nextW = Math.max(240, Math.round(Number.isFinite(width) ? width : this.width))
    const nextH = Math.max(220, Math.round(Number.isFinite(height) ? height : this.height))
    if (nextW === this.width && nextH === this.height) {
      return
    }
    this.width = nextW
    this.height = nextH
    this.recomputeLayoutPreservingPositions()
  }

  /**
   * Synchronizes the simulation with the current SwarmDetail.
   * Preserves in-flight positions/bubbles for existing actors on the same swarm.
   */
  syncSwarm(swarm: SwarmDetail | null): void {
    if (!swarm) {
      this.swarmId = null
      this.actors.clear()
      this.actorOrder = []
      this.lastSpeakerName = null
      this.activeLink = null
      this.layout = computeStageLayout([], this.width, this.height)
      return
    }

    const switchedSwarm = this.swarmId !== swarm.swarmId
    if (switchedSwarm) {
      this.swarmId = swarm.swarmId
      this.actors.clear()
      this.actorOrder = []
      this.lastSpeakerName = null
      this.activeLink = null
    }

    // Index latest message per agent so Inspector has context immediately.
    const latestMsgByAgent = new Map<string, BoardMessage>()
    for (const msg of swarm.messages) {
      if (msg.agent) {
        latestMsgByAgent.set(msg.agent.toLowerCase(), msg)
      }
    }

    // Build unified member list (all members + any speaker from messages not yet in members).
    const memberList: SwarmMember[] = [...swarm.members]
    const knownLower = new Set(memberList.map((m) => m.name.toLowerCase()))
    for (const msg of swarm.messages) {
      const lower = msg.agent.toLowerCase()
      if (msg.agent && !knownLower.has(lower)) {
        knownLower.add(lower)
        memberList.push({
          name: msg.agent,
          conversationId: '',
          role: lower === 'coordinator' || lower === 'orchestrator' ? 'coordinator' : 'worker',
          phase: 'unknown',
          wakeMode: '',
          model: '',
          workspaceMode: 'inherit',
          workspacePath: null,
          waitSince: 0,
          lastReadSeq: msg.seq,
          killed: false
        })
      }
    }

    const layout = computeStageLayout(memberList, this.width, this.height)
    this.layout = layout

    const memberByName = new Map<string, SwarmMember>()
    for (const m of memberList) {
      memberByName.set(m.name, m)
    }

    const nextActors = new Map<string, StageActor>()
    const nextOrder: string[] = []

    for (const slot of layout.slots) {
      const member = memberByName.get(slot.name)
      if (!member) continue
      const existing = switchedSwarm ? undefined : this.actors.get(slot.name)
      const palette = pickActorPalette(member)
      const latestMsg = latestMsgByAgent.get(slot.name.toLowerCase()) ?? null

      if (existing) {
        const wasAtOldHome =
          !existing.isMoving &&
          existing.visitingTarget === null &&
          Math.hypot(existing.x - existing.homeX, existing.y - existing.homeY) <= 3

        existing.role = member.role
        existing.isCoordinator = slot.isCoordinator
        existing.model = member.model
        existing.phase = member.phase
        existing.killed = member.killed
        existing.palette = palette
        existing.homeX = slot.homeX
        existing.homeY = slot.homeY
        existing.deskX = slot.deskX
        existing.deskY = slot.deskY

        if (wasAtOldHome) {
          existing.x = slot.homeX
          existing.y = slot.homeY
          existing.targetX = slot.homeX
          existing.targetY = slot.homeY
        } else if (existing.visitingTarget === null) {
          // Returning home: update destination to new home coordinates.
          existing.targetX = slot.homeX
          existing.targetY = slot.homeY
        }

        if (existing.emoteTimerMs <= 0) {
          existing.emote = computeDefaultEmote(member)
        }
        if (latestMsg && (!existing.lastMessage || latestMsg.seq >= existing.lastMessage.seq)) {
          existing.lastMessage = latestMsg
          existing.lastSpokeSeq = Math.max(existing.lastSpokeSeq, latestMsg.seq)
        }
        nextActors.set(slot.name, existing)
      } else {
        nextActors.set(slot.name, {
          name: member.name,
          role: member.role,
          isCoordinator: slot.isCoordinator,
          model: member.model,
          phase: member.phase,
          killed: member.killed,
          palette,
          homeX: slot.homeX,
          homeY: slot.homeY,
          deskX: slot.deskX,
          deskY: slot.deskY,
          x: slot.homeX,
          y: slot.homeY,
          targetX: slot.homeX,
          targetY: slot.homeY,
          facing: 1,
          isMoving: false,
          walkCycle: 0,
          visitTimerMs: 0,
          visitingTarget: null,
          bubble: null,
          emote: computeDefaultEmote(member),
          emoteTimerMs: 0,
          lastMessage: latestMsg,
          lastSpokeSeq: latestMsg?.seq ?? 0
        })
      }
      nextOrder.push(slot.name)
    }

    this.actors = nextActors
    this.actorOrder = nextOrder

    if (switchedSwarm && swarm.messages.length > 0) {
      const tail = swarm.messages[swarm.messages.length - 1]
      if (tail?.agent && this.getActor(tail.agent)) {
        this.lastSpeakerName = this.getActor(tail.agent)?.name ?? null
      }
    }
  }

  /** Resets all actors to their desk positions and clears active bubbles (used when restarting Replay). */
  resetPositionsToDesks(): void {
    for (const actor of this.actors.values()) {
      actor.x = actor.homeX
      actor.y = actor.homeY
      actor.targetX = actor.homeX
      actor.targetY = actor.homeY
      actor.isMoving = false
      actor.walkCycle = 0
      actor.visitTimerMs = 0
      actor.visitingTarget = null
      actor.bubble = null
      actor.emoteTimerMs = 0
      actor.emote = computeDefaultEmote(actor)
    }
    this.activeLink = null
  }

  /**
   * Triggers a speech & movement event for a board message:
   * - Sender walks smoothly toward the first valid `@mention` target (or the central board if `@all`/none);
   * - Opens a condensed speech bubble preserving `seq` and `kind`;
   * - Stays near the target for ~2.4s before walking back to its desk.
   */
  triggerMessage(msg: BoardMessage): void {
    if (!msg.agent) {
      return
    }

    let sender = this.getActor(msg.agent)
    if (!sender) {
      // Dynamically add unknown speaker so no board event is ever dropped.
      const lowerAgent = msg.agent.toLowerCase()
      const synthetic: SwarmMember = {
        name: msg.agent,
        conversationId: '',
        role: lowerAgent === 'coordinator' || lowerAgent === 'orchestrator' ? 'coordinator' : 'worker',
        phase: 'working',
        wakeMode: '',
        model: '',
        workspaceMode: 'inherit',
        workspacePath: null,
        waitSince: 0,
        lastReadSeq: msg.seq,
        killed: false
      }
      const nextMembers = [
        ...this.getActors().map((a) => ({ name: a.name, role: a.role })),
        { name: synthetic.name, role: synthetic.role }
      ]
      this.layout = computeStageLayout(nextMembers, this.width, this.height)
      const slot = this.layout.slots.find((s) => s.name === synthetic.name)
      const hx = slot?.homeX ?? Math.round(this.width / 2)
      const hy = slot?.homeY ?? Math.round(this.height / 2)
      sender = {
        name: synthetic.name,
        role: synthetic.role,
        isCoordinator: isCoordinatorRole(synthetic),
        model: '',
        phase: 'working',
        killed: false,
        palette: pickActorPalette(synthetic),
        homeX: hx,
        homeY: hy,
        deskX: slot?.deskX ?? hx,
        deskY: slot?.deskY ?? hy - 12,
        x: hx,
        y: hy,
        targetX: hx,
        targetY: hy,
        facing: 1,
        isMoving: false,
        walkCycle: 0,
        visitTimerMs: 0,
        visitingTarget: null,
        bubble: null,
        emote: 'typing',
        emoteTimerMs: 0,
        lastMessage: null,
        lastSpokeSeq: 0
      }
      this.actors.set(sender.name, sender)
      this.actorOrder.push(sender.name)
    }

    sender.lastMessage = msg
    sender.lastSpokeSeq = Math.max(sender.lastSpokeSeq, msg.seq)
    this.lastSpeakerName = sender.name

    // Resolve first valid @mention that refers to another actor in the room.
    let targetActor: StageActor | null = null
    for (const rawMention of msg.mentions) {
      const mention = rawMention.trim()
      if (!mention) continue
      const lower = mention.toLowerCase()
      if (lower === 'all' || lower === 'everyone' || lower === 'here') {
        continue
      }
      const candidate = this.getActor(mention)
      if (candidate && candidate.name !== sender.name) {
        targetActor = candidate
        break
      }
    }

    const minX = 28
    const maxX = Math.max(minX, this.width - 28)
    const minY = Math.round(this.layout.boardY + this.layout.boardH / 2 + 20)
    const maxY = Math.max(minY, this.height - 28)

    let destX: number
    let destY: number

    if (targetActor) {
      const dx = sender.x - targetActor.x
      const dy = sender.y - targetActor.y
      const dist = Math.hypot(dx, dy)
      const standOff = 32
      if (dist > 1) {
        destX = targetActor.x + (dx / dist) * standOff
        destY = targetActor.y + (dy / dist) * standOff
      } else {
        destX = targetActor.x + (targetActor.x > this.width / 2 ? -standOff : standOff)
        destY = targetActor.y
      }
      destX = Math.round(clamp(destX, minX, maxX))
      destY = Math.round(clamp(destY, minY, maxY))
      sender.visitingTarget = targetActor.name
      if (Math.abs(targetActor.x - destX) > 0.5) {
        sender.facing = targetActor.x >= destX ? 1 : -1
      }
    } else {
      // Walk to the central board when addressing @all or posting a general update.
      const jitter = ((hashName(`${sender.name}:${msg.seq}`) % 5) - 2) * 10
      destX = Math.round(clamp(this.layout.boardX + jitter, minX, maxX))
      destY = Math.round(clamp(this.layout.boardY + this.layout.boardH / 2 + 24, minY, maxY))
      sender.visitingTarget = 'board'
    }

    sender.targetX = destX
    sender.targetY = destY
    sender.visitTimerMs = STAGE_VISIT_DURATION_MS
    sender.isMoving = Math.hypot(destX - sender.x, destY - sender.y) > ARRIVAL_EPSILON_PX

    sender.bubble = {
      seq: msg.seq,
      text: summarizeBubbleText(msg.text, 58),
      kind: msg.kind,
      ttlMs: STAGE_BUBBLE_TTL_MS,
      maxTtlMs: STAGE_BUBBLE_TTL_MS
    }

    if (msg.kind === 'stall' || msg.kind === 'escalate') {
      sender.emote = 'alert'
      sender.emoteTimerMs = 4500
    } else if (msg.kind === 'done') {
      sender.emote = 'check'
      sender.emoteTimerMs = 3500
    }

    this.activeLink = {
      from: sender.name,
      to: targetActor ? targetActor.name : null,
      targetX: targetActor ? targetActor.x : this.layout.boardX,
      targetY: targetActor ? targetActor.y : this.layout.boardY,
      seq: msg.seq,
      kind: msg.kind,
      ttlMs: STAGE_BUBBLE_TTL_MS
    }
  }

  /** Deterministic physics tick. Subdivides large dtMs cleanly for exact timing in tests. */
  step(dtMs: number): void {
    if (!Number.isFinite(dtMs) || dtMs <= 0) {
      return
    }
    let remaining = Math.min(dtMs, MAX_STEP_TOTAL_MS)
    while (remaining > 0) {
      const slice = Math.min(remaining, MAX_SUBSTEP_MS)
      this.stepSlice(slice)
      remaining -= slice
    }
  }

  private stepSlice(dtMs: number): void {
    const dtSec = dtMs / 1000
    this.elapsedMs += dtMs

    for (const actor of this.actors.values()) {
      const dx = actor.targetX - actor.x
      const dy = actor.targetY - actor.y
      const dist = Math.hypot(dx, dy)

      if (dist > ARRIVAL_EPSILON_PX) {
        const moveDist = STAGE_WALK_SPEED_PX_PER_SEC * dtSec
        if (Math.abs(dx) > 0.5) {
          actor.facing = dx >= 0 ? 1 : -1
        }
        if (moveDist >= dist) {
          actor.x = actor.targetX
          actor.y = actor.targetY
          actor.isMoving = false
        } else {
          actor.x += (dx / dist) * moveDist
          actor.y += (dy / dist) * moveDist
          actor.isMoving = true
          actor.walkCycle += dtSec * 10
        }
      } else {
        actor.x = actor.targetX
        actor.y = actor.targetY
        actor.isMoving = false

        if (actor.visitingTarget !== null) {
          actor.visitTimerMs -= dtMs
          if (actor.visitTimerMs <= 0) {
            actor.visitTimerMs = 0
            actor.visitingTarget = null
            actor.targetX = actor.homeX
            actor.targetY = actor.homeY
            if (Math.hypot(actor.homeX - actor.x, actor.homeY - actor.y) > ARRIVAL_EPSILON_PX) {
              actor.isMoving = true
            }
          }
        }
      }

      if (actor.bubble) {
        actor.bubble.ttlMs -= dtMs
        if (actor.bubble.ttlMs <= 0) {
          actor.bubble = null
        }
      }

      if (actor.emoteTimerMs > 0) {
        actor.emoteTimerMs -= dtMs
        if (actor.emoteTimerMs <= 0) {
          actor.emoteTimerMs = 0
          actor.emote = computeDefaultEmote(actor)
        }
      } else {
        actor.emote = computeDefaultEmote(actor)
      }
    }

    if (this.activeLink) {
      this.activeLink.ttlMs -= dtMs
      if (this.activeLink.ttlMs <= 0) {
        this.activeLink = null
      }
    }
  }

  /** Returns true when no actor is moving, visiting, speaking, or running a transient emote. */
  isIdle(): boolean {
    if (this.activeLink !== null) {
      return false
    }
    for (const actor of this.actors.values()) {
      if (
        actor.isMoving ||
        actor.visitingTarget !== null ||
        actor.bubble !== null ||
        actor.emoteTimerMs > 0
      ) {
        return false
      }
    }
    return true
  }

  /** Returns the closest actor whose center is within `radius` px of (x, y), or null. */
  hitTestActor(x: number, y: number, radius = STAGE_DEFAULT_HIT_RADIUS): StageActor | null {
    const r = Math.max(4, radius)
    let best: StageActor | null = null
    let bestDist = r

    for (const actor of this.actors.values()) {
      const d = Math.hypot(actor.x - x, actor.y - y)
      if (d <= bestDist) {
        bestDist = d
        best = actor
      }
    }
    return best
  }

  private recomputeLayoutPreservingPositions(): void {
    const members = this.getActors().map((a) => ({ name: a.name, role: a.role }))
    const prevW = this.layout.width || this.width
    const prevH = this.layout.height || this.height
    const nextLayout = computeStageLayout(members, this.width, this.height)
    this.layout = nextLayout

    const slotByName = new Map<string, StageDeskSlot>()
    for (const slot of nextLayout.slots) {
      slotByName.set(slot.name, slot)
    }

    const scaleX = this.width / prevW
    const scaleY = this.height / prevH

    for (const actor of this.actors.values()) {
      const slot = slotByName.get(actor.name)
      if (!slot) continue
      const wasAtHome =
        !actor.isMoving &&
        actor.visitingTarget === null &&
        Math.hypot(actor.x - actor.homeX, actor.y - actor.homeY) <= 3

      actor.homeX = slot.homeX
      actor.homeY = slot.homeY
      actor.deskX = slot.deskX
      actor.deskY = slot.deskY

      if (wasAtHome) {
        actor.x = slot.homeX
        actor.y = slot.homeY
        actor.targetX = slot.homeX
        actor.targetY = slot.homeY
      } else {
        actor.x = clamp(actor.x * scaleX, 24, this.width - 24)
        actor.y = clamp(actor.y * scaleY, 48, this.height - 24)
        if (actor.visitingTarget === null) {
          actor.targetX = slot.homeX
          actor.targetY = slot.homeY
        } else {
          actor.targetX = clamp(actor.targetX * scaleX, 24, this.width - 24)
          actor.targetY = clamp(actor.targetY * scaleY, 48, this.height - 24)
        }
      }
    }
  }
}
