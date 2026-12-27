// Optional ultra-lightweight 2D Canvas "Swarm Stage" panel.
// 0 CPU when closed (Orca closes panel when hidden), ~24 FPS cap, auto-paused on document.hidden.
import type {
  BoardMessage,
  BoardMessageKind,
  SwarmDetail,
  SwarmPanelSnapshot,
  SwarmSummaryItem
} from './protocol'
import {
  classifyMemberPhase,
  escapeHtml,
  formatModelLabel,
  formatRelativeTime,
  formatSourceBadge
} from './panel-format'
import { StageSimulation, type StageActor } from './stage-sim'

const FRAME_INTERVAL_MS = 42 // ~24 FPS cap
const REPLAY_BASE_INTERVAL_MS = 2600
const LIVE_QUEUE_INTERVAL_MS = 950
const MAX_LIVE_BURST_QUEUE = 4
const REPLAY_SPEEDS = [1, 2, 4] as const
type ReplaySpeed = (typeof REPLAY_SPEEDS)[number]

const SVG_REFRESH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 3.5v3.25h-3.25"/><path d="M2.5 12.5V9.25h3.25"/><path d="M3.3 6.2a5 5 0 0 1 8.5-1.7l1.7 1.7"/><path d="M12.7 9.8a5 5 0 0 1-8.5 1.7L2.5 9.8"/></svg>'

const SVG_BOT =
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="7" width="16" height="11" rx="3"/><path d="M12 3v4"/><circle cx="9.5" cy="12.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="14.5" cy="12.5" r="1.2" fill="currentColor" stroke="none"/><path d="M8 21h8"/></svg>'

const STAGE_STYLES = `
:root {
  color-scheme: dark;
  --agy-success-bg: color-mix(in srgb, #22c55e 16%, transparent);
  --agy-success-fg: #4ade80;
  --agy-success-border: color-mix(in srgb, #22c55e 34%, transparent);
  --agy-warn-bg: color-mix(in srgb, #f59e0b 16%, transparent);
  --agy-warn-fg: #fbbf24;
  --agy-warn-border: color-mix(in srgb, #f59e0b 34%, transparent);
  --agy-info-bg: color-mix(in srgb, #3b82f6 16%, transparent);
  --agy-info-fg: #60a5fa;
  --agy-info-border: color-mix(in srgb, #3b82f6 34%, transparent);
  --agy-danger-bg: color-mix(in srgb, var(--orca-destructive, #ef4444) 16%, transparent);
  --agy-danger-fg: var(--orca-destructive, #f87171);
  --agy-danger-border: color-mix(in srgb, var(--orca-destructive, #ef4444) 36%, transparent);
}

html.light,
html[data-theme="light"] {
  color-scheme: light;
  --agy-success-bg: color-mix(in srgb, #16a34a 12%, transparent);
  --agy-success-fg: #15803d;
  --agy-success-border: color-mix(in srgb, #16a34a 28%, transparent);
  --agy-warn-bg: color-mix(in srgb, #d97706 12%, transparent);
  --agy-warn-fg: #b45309;
  --agy-warn-border: color-mix(in srgb, #d97706 28%, transparent);
  --agy-info-bg: color-mix(in srgb, #2563eb 12%, transparent);
  --agy-info-fg: #1d4ed8;
  --agy-info-border: color-mix(in srgb, #2563eb 28%, transparent);
  --agy-danger-bg: color-mix(in srgb, var(--orca-destructive, #dc2626) 12%, transparent);
  --agy-danger-fg: var(--orca-destructive, #dc2626);
  --agy-danger-border: color-mix(in srgb, var(--orca-destructive, #dc2626) 28%, transparent);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--orca-background, #111318);
  color: var(--orca-foreground, #e5e7eb);
  font-family: var(--orca-font-sans, system-ui, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 12px;
  line-height: 1.4;
  -webkit-font-smoothing: antialiased;
}

button, input, select {
  font: inherit;
  color: inherit;
}

button {
  cursor: pointer;
}

button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 2px solid var(--orca-primary, #3b82f6);
  outline-offset: 1px;
}

.is-hidden {
  display: none !important;
}

.stage-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  min-width: 0;
  overflow: hidden;
}

.stage-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px 7px;
  background: var(--orca-background, #111318);
  border-bottom: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  flex-shrink: 0;
}

.header-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  flex-shrink: 0;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.14));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
}

.status-pill.is-live {
  background: var(--agy-success-bg);
  color: var(--agy-success-fg);
  border-color: var(--agy-success-border);
}

.status-pill.is-finished {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.status-pill .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.status-pill.is-live .dot {
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.header-title {
  flex: 1;
  min-width: 48px;
  font-size: 12.5px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.swarm-select {
  flex: 1;
  min-width: 0;
  height: 25px;
  padding: 0 7px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-input, var(--orca-card, rgba(128, 128, 128, 0.1)));
  color: var(--orca-foreground);
  font-size: 11px;
  text-overflow: ellipsis;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 24px;
  min-width: 24px;
  padding: 0 6px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.24));
  background: var(--orca-card, transparent);
  color: var(--orca-foreground);
  flex-shrink: 0;
  font-size: 11px;
}

.icon-btn:hover:not(:disabled) {
  background: var(--orca-accent, rgba(128, 128, 128, 0.18));
}

.icon-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.icon-btn.is-spinning svg {
  animation: spin 0.9s linear infinite;
}

.stage-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.canvas-wrap {
  position: relative;
  flex: 1;
  min-height: 180px;
  width: 100%;
  overflow: hidden;
}

.stage-canvas {
  display: block;
  width: 100%;
  height: 100%;
  cursor: pointer;
}

.replay-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px;
  background: var(--orca-card, rgba(128, 128, 128, 0.06));
  border-top: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  flex-shrink: 0;
  min-width: 0;
}

.ctrl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-secondary, rgba(128, 128, 128, 0.14));
  color: var(--orca-secondary-foreground, var(--orca-foreground));
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.ctrl-btn:hover:not(:disabled) {
  background: var(--orca-accent, rgba(128, 128, 128, 0.24));
}

.ctrl-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.ctrl-btn.is-active {
  background: var(--agy-success-bg);
  color: var(--agy-success-fg);
  border-color: var(--agy-success-border);
}

.speed-select {
  height: 24px;
  padding: 0 4px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.25));
  background: var(--orca-input, var(--orca-card, rgba(128, 128, 128, 0.1)));
  color: var(--orca-foreground);
  font-size: 11px;
  flex-shrink: 0;
}

.replay-slider {
  flex: 1;
  min-width: 48px;
  accent-color: var(--orca-primary, #3b82f6);
  cursor: pointer;
}

.replay-counter {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.inspector {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 7px 10px 8px;
  background: var(--orca-background, #111318);
  border-top: 1px solid var(--orca-border, rgba(128, 128, 128, 0.2));
  flex-shrink: 0;
  min-height: 62px;
  max-height: 116px;
  overflow-y: auto;
}

.inspector-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.inspector-name {
  font-weight: 700;
  font-size: 11.5px;
  color: var(--orca-foreground);
}

.badge {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  height: 17px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-muted, rgba(128, 128, 128, 0.14));
  color: var(--orca-muted-foreground, #9ca3af);
}

.badge.is-success {
  background: var(--agy-success-bg);
  color: var(--agy-success-fg);
  border-color: var(--agy-success-border);
}

.badge.is-warn {
  background: var(--agy-warn-bg);
  color: var(--agy-warn-fg);
  border-color: var(--agy-warn-border);
}

.badge.is-info {
  background: var(--agy-info-bg);
  color: var(--agy-info-fg);
  border-color: var(--agy-info-border);
}

.badge.is-danger {
  background: var(--agy-danger-bg);
  color: var(--agy-danger-fg);
  border-color: var(--agy-danger-border);
}

.inspector-model {
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.inspector-msg {
  font-size: 11.5px;
  color: var(--orca-foreground);
  word-break: break-word;
  overflow-wrap: anywhere;
  line-height: 1.4;
}

.inspector-muted {
  font-size: 11px;
  color: var(--orca-muted-foreground, #9ca3af);
}

/* Empty & Error Views */
.empty-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.state-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 7px;
  padding: 18px 14px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-card, rgba(128, 128, 128, 0.07));
}

.state-icon {
  color: var(--orca-muted-foreground, #9ca3af);
  opacity: 0.85;
}

.state-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

.state-desc {
  margin: 0;
  font-size: 11.5px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--orca-muted-foreground, #9ca3af);
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.recent-item {
  width: 100%;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: var(--orca-radius, 6px);
  border: 1px solid var(--orca-border, rgba(128, 128, 128, 0.22));
  background: var(--orca-card, rgba(128, 128, 128, 0.08));
}

.recent-item:hover {
  border-color: var(--orca-primary, #3b82f6);
  background: var(--orca-accent, rgba(128, 128, 128, 0.14));
}

.recent-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.recent-title {
  flex: 1;
  min-width: 0;
  font-weight: 600;
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 10.5px;
  color: var(--orca-muted-foreground, #9ca3af);
}

.banner-error {
  padding: 7px 10px;
  border-radius: var(--orca-radius, 6px);
  background: var(--agy-danger-bg);
  color: var(--agy-danger-fg);
  border: 1px solid var(--agy-danger-border);
  font-size: 11px;
  margin: 8px 10px 0;
  flex-shrink: 0;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.85); }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
`

interface CanvasTheme {
  bg: string
  floor: string
  grid: string
  wallBorder: string
  boardBg: string
  boardBorder: string
  boardTitle: string
  boardSub: string
  deskTop: string
  deskBorder: string
  monitorBezel: string
  monitorOn: string
  monitorOff: string
  shadow: string
  labelBg: string
  labelFg: string
  selectionRing: string
  bubbleBg: string
  bubbleText: string
  bubbleSeq: string
  emoteBg: string
  emoteText: string
  kindColor: Record<BoardMessageKind, string>
}

function getCanvasTheme(isLight: boolean): CanvasTheme {
  if (isLight) {
    return {
      bg: '#f4f6f9',
      floor: '#ffffff',
      grid: 'rgba(15, 23, 42, 0.055)',
      wallBorder: 'rgba(15, 23, 42, 0.14)',
      boardBg: '#1e293b',
      boardBorder: '#475569',
      boardTitle: '#f8fafc',
      boardSub: '#94a3b8',
      deskTop: '#e2e8f0',
      deskBorder: '#94a3b8',
      monitorBezel: '#334155',
      monitorOn: '#38bdf8',
      monitorOff: '#64748b',
      shadow: 'rgba(15, 23, 42, 0.18)',
      labelBg: 'rgba(255, 255, 255, 0.88)',
      labelFg: '#0f172a',
      selectionRing: '#2563eb',
      bubbleBg: 'rgba(255, 255, 255, 0.96)',
      bubbleText: '#0f172a',
      bubbleSeq: '#475569',
      emoteBg: 'rgba(255, 255, 255, 0.92)',
      emoteText: '#1e293b',
      kindColor: {
        brief: '#2563eb',
        done: '#16a34a',
        stall: '#d97706',
        escalate: '#dc2626',
        message: '#64748b'
      }
    }
  }
  return {
    bg: '#0e1117',
    floor: '#141923',
    grid: 'rgba(148, 163, 184, 0.065)',
    wallBorder: 'rgba(148, 163, 184, 0.18)',
    boardBg: '#1b2434',
    boardBorder: '#3b4b68',
    boardTitle: '#f1f5f9',
    boardSub: '#94a3b8',
    deskTop: '#263042',
    deskBorder: '#475569',
    monitorBezel: '#0f172a',
    monitorOn: '#38bdf8',
    monitorOff: '#334155',
    shadow: 'rgba(0, 0, 0, 0.42)',
    labelBg: 'rgba(15, 23, 42, 0.82)',
    labelFg: '#e2e8f0',
    selectionRing: '#60a5fa',
    bubbleBg: 'rgba(21, 28, 40, 0.95)',
    bubbleText: '#f1f5f9',
    bubbleSeq: '#94a3b8',
    emoteBg: 'rgba(15, 23, 42, 0.88)',
    emoteText: '#e2e8f0',
    kindColor: {
      brief: '#60a5fa',
      done: '#4ade80',
      stall: '#fbbf24',
      escalate: '#f87171',
      message: '#94a3b8'
    }
  }
}

interface StageDomRefs {
  statusPill: HTMLElement
  statusText: HTMLElement
  titleEl: HTMLElement
  refreshBtn: HTMLButtonElement
  selectorRow: HTMLElement
  swarmSelect: HTMLSelectElement
  errorBanner: HTMLElement
  emptyView: HTMLElement
  stageBody: HTMLElement
  canvasWrap: HTMLElement
  canvas: HTMLCanvasElement
  playPauseBtn: HTMLButtonElement
  speedSelect: HTMLSelectElement
  replaySlider: HTMLInputElement
  replayCounter: HTMLElement
  liveBtn: HTMLButtonElement
  inspector: HTMLElement
}

interface StageUiState {
  snapshot: SwarmPanelSnapshot | null
  initialLoading: boolean
  refreshing: boolean
  error: string | null
  colorScheme: 'light' | 'dark'
  mode: 'live' | 'replay'
  replayPlaying: boolean
  replaySpeed: ReplaySpeed
  replayIndex: number
  replayAccumMs: number
  selectedActorName: string | null
  lastSwarmId: string | null
  lastLiveSeq: number
  liveQueue: BoardMessage[]
  liveQueueCooldownMs: number
  lastSelectorSignature: string
  lastInspectorSignature: string
}

function applyTheme(colorScheme: 'light' | 'dark'): void {
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(colorScheme)
  root.dataset.theme = colorScheme
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return 'Request failed'
}

function truncateShort(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, Math.max(1, maxLen - 1))}…`
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function buildStageDom(): StageDomRefs {
  const styleEl = document.createElement('style')
  styleEl.textContent = STAGE_STYLES
  document.head.appendChild(styleEl)

  document.body.innerHTML = ''
  const shell = document.createElement('div')
  shell.className = 'stage-shell'
  shell.innerHTML = `
    <header class="stage-header">
      <div class="header-row">
        <span class="status-pill" data-ref="statusPill"><span class="dot"></span><span data-ref="statusText">Loading</span></span>
        <div class="header-title" data-ref="titleEl">Swarm Stage</div>
        <button type="button" class="icon-btn" data-ref="refreshBtn" title="Refresh Swarm Stage" aria-label="Refresh">${SVG_REFRESH}</button>
      </div>
      <div class="header-row is-hidden" data-ref="selectorRow">
        <select class="swarm-select" data-ref="swarmSelect" aria-label="Select Swarm"></select>
      </div>
    </header>
    <div class="banner-error is-hidden" data-ref="errorBanner"></div>
    <section class="empty-scroll is-hidden" data-ref="emptyView"></section>
    <div class="stage-body is-hidden" data-ref="stageBody">
      <div class="canvas-wrap" data-ref="canvasWrap">
        <canvas class="stage-canvas" data-ref="canvas" aria-label="Swarm Stage 2D live room"></canvas>
      </div>
      <div class="replay-bar" role="group" aria-label="Replay controls">
        <button type="button" class="ctrl-btn" data-ref="playPauseBtn" title="Play or pause discussion replay">Play</button>
        <select class="speed-select" data-ref="speedSelect" aria-label="Replay speed">
          <option value="1">1x</option>
          <option value="2">2x</option>
          <option value="4">4x</option>
        </select>
        <input type="range" class="replay-slider" data-ref="replaySlider" min="1" max="1" value="1" aria-label="Replay message step" />
        <span class="replay-counter" data-ref="replayCounter">0/0</span>
        <button type="button" class="ctrl-btn is-active" data-ref="liveBtn" title="Follow live incoming messages">Live</button>
      </div>
      <footer class="inspector" data-ref="inspector" aria-label="Selected agent inspector"></footer>
    </div>
  `
  document.body.appendChild(shell)

  const req = <T extends HTMLElement>(sel: string): T => {
    const el = shell.querySelector(sel)
    if (!el) throw new Error(`Missing stage element: ${sel}`)
    return el as T
  }

  return {
    statusPill: req('[data-ref="statusPill"]'),
    statusText: req('[data-ref="statusText"]'),
    titleEl: req('[data-ref="titleEl"]'),
    refreshBtn: req<HTMLButtonElement>('[data-ref="refreshBtn"]'),
    selectorRow: req('[data-ref="selectorRow"]'),
    swarmSelect: req<HTMLSelectElement>('[data-ref="swarmSelect"]'),
    errorBanner: req('[data-ref="errorBanner"]'),
    emptyView: req('[data-ref="emptyView"]'),
    stageBody: req('[data-ref="stageBody"]'),
    canvasWrap: req('[data-ref="canvasWrap"]'),
    canvas: req<HTMLCanvasElement>('[data-ref="canvas"]'),
    playPauseBtn: req<HTMLButtonElement>('[data-ref="playPauseBtn"]'),
    speedSelect: req<HTMLSelectElement>('[data-ref="speedSelect"]'),
    replaySlider: req<HTMLInputElement>('[data-ref="replaySlider"]'),
    replayCounter: req('[data-ref="replayCounter"]'),
    liveBtn: req<HTMLButtonElement>('[data-ref="liveBtn"]'),
    inspector: req('[data-ref="inspector"]')
  }
}

function renderStageScene(
  ctx: CanvasRenderingContext2D,
  sim: StageSimulation,
  swarm: SwarmDetail,
  state: StageUiState,
  cssW: number,
  cssH: number
): void {
  const theme = getCanvasTheme(state.colorScheme === 'light')
  const layout = sim.getLayout()
  const elapsed = sim.getElapsedMs()

  // Background
  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, cssW, cssH)

  // War-room floor card with subtle pixel grid
  const pad = 8
  const roomW = Math.max(40, cssW - pad * 2)
  const roomH = Math.max(40, cssH - pad * 2)
  drawRoundedRect(ctx, pad, pad, roomW, roomH, 8)
  ctx.fillStyle = theme.floor
  ctx.fill()
  ctx.strokeStyle = theme.wallBorder
  ctx.lineWidth = 1
  ctx.stroke()

  // Subtle floor grid clipped inside room
  ctx.save()
  drawRoundedRect(ctx, pad + 1, pad + 1, roomW - 2, roomH - 2, 7)
  ctx.clip()
  ctx.strokeStyle = theme.grid
  ctx.lineWidth = 1
  const gridStep = 24
  ctx.beginPath()
  for (let gx = pad + gridStep; gx < cssW - pad; gx += gridStep) {
    ctx.moveTo(gx + 0.5, pad)
    ctx.lineTo(gx + 0.5, cssH - pad)
  }
  for (let gy = pad + gridStep; gy < cssH - pad; gy += gridStep) {
    ctx.moveTo(pad, gy + 0.5)
    ctx.lineTo(cssW - pad, gy + 0.5)
  }
  ctx.stroke()
  ctx.restore()

  // Central SWARM BOARD at top
  const bx = Math.round(layout.boardX - layout.boardW / 2)
  const by = Math.round(layout.boardY - layout.boardH / 2)
  drawRoundedRect(ctx, bx, by, layout.boardW, layout.boardH, 5)
  ctx.fillStyle = theme.boardBg
  ctx.fill()
  ctx.strokeStyle = theme.boardBorder
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Small colored board pins
  ctx.fillStyle = '#38bdf8'
  ctx.fillRect(bx + 6, by + 5, 3, 3)
  ctx.fillStyle = '#f59e0b'
  ctx.fillRect(bx + layout.boardW - 9, by + 5, 3, 3)

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = theme.boardTitle
  ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText('SWARM BOARD', layout.boardX, by + 12)

  const msgCountLabel =
    state.mode === 'replay' && swarm.messages.length > 0
      ? `REPLAY #${Math.min(state.replayIndex + 1, swarm.messages.length)} / ${swarm.messages.length}`
      : `${swarm.totalMessageCount} msg${swarm.totalMessageCount === 1 ? '' : 's'}`
  ctx.fillStyle = theme.boardSub
  ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(msgCountLabel, layout.boardX, by + 24)

  const actors = sim.getActors()

  // Desks + glowing monitors
  for (const actor of actors) {
    const dx = Math.round(actor.deskX)
    const dy = Math.round(actor.deskY)
    const deskW = actor.isCoordinator ? 34 : 28
    const deskH = 12
    const isWorking = !actor.killed && (actor.phase === 'working' || actor.phase === 'running')

    // Desk surface
    ctx.fillStyle = theme.deskTop
    ctx.fillRect(Math.round(dx - deskW / 2), dy - 4, deskW, deskH)
    ctx.strokeStyle = theme.deskBorder
    ctx.lineWidth = 1
    ctx.strokeRect(Math.round(dx - deskW / 2) + 0.5, dy - 3.5, deskW - 1, deskH - 1)

    // Small pixel monitor on desk
    const monW = 12
    const monH = 8
    const monX = Math.round(dx - monW / 2)
    const monY = dy - 9
    ctx.fillStyle = theme.monitorBezel
    ctx.fillRect(monX, monY, monW, monH)
    ctx.fillRect(dx - 2, monY + monH, 4, 2) // stand

    if (isWorking) {
      const pulse = 0.72 + 0.28 * Math.sin(elapsed / 260 + dx * 0.05)
      ctx.save()
      ctx.globalAlpha = pulse
      ctx.fillStyle = theme.monitorOn
      ctx.fillRect(monX + 2, monY + 2, monW - 4, monH - 4)
      ctx.restore()
      // Subtle screen glow halo
      ctx.save()
      ctx.globalAlpha = 0.16 * pulse
      ctx.fillStyle = theme.monitorOn
      ctx.fillRect(monX - 2, monY - 2, monW + 4, monH + 4)
      ctx.restore()
    } else {
      ctx.fillStyle = theme.monitorOff
      ctx.fillRect(monX + 2, monY + 2, monW - 4, monH - 4)
    }
  }

  // Active speech link line (sender -> target or board)
  const link = sim.getActiveLink()
  if (link) {
    const sender = sim.getActor(link.from)
    if (sender) {
      const target = link.to ? sim.getActor(link.to) : null
      const tx = target ? target.x : layout.boardX
      const ty = target ? target.y : layout.boardY + layout.boardH / 2
      ctx.save()
      ctx.strokeStyle = theme.kindColor[link.kind] || theme.kindColor.message
      ctx.globalAlpha = 0.45
      ctx.lineWidth = 1.5
      ctx.setLineDash([4, 4])
      ctx.beginPath()
      ctx.moveTo(sender.x, sender.y - 4)
      ctx.lineTo(tx, ty)
      ctx.stroke()
      ctx.restore()
    }
  }

  // Depth-sort actors by Y so foreground characters naturally overlap background ones
  const sortedActors = [...actors].sort((a, b) => a.y - b.y)
  const inspectedName = state.selectedActorName ?? sim.getLastSpeakerName()

  for (const actor of sortedActors) {
    drawPixelActor(ctx, actor, theme, elapsed, actor.name === inspectedName)
  }

  // Draw speech bubbles on top of all actors so they stay legible
  const bubbled = sortedActors
    .filter((a) => a.bubble !== null)
    .sort((a, b) => (a.bubble?.seq ?? 0) - (b.bubble?.seq ?? 0))

  for (const actor of bubbled) {
    if (actor.bubble) {
      drawSpeechBubble(ctx, actor, theme, cssW, cssH)
    }
  }
}

function drawPixelActor(
  ctx: CanvasRenderingContext2D,
  actor: StageActor,
  theme: CanvasTheme,
  elapsedMs: number,
  isSelected: boolean
): void {
  const x = Math.round(actor.x)
  const y = Math.round(actor.y)
  const bob = actor.isMoving ? Math.round(Math.abs(Math.sin(actor.walkCycle)) * -2) : 0
  const leftLegOffset = actor.isMoving ? Math.round(Math.sin(actor.walkCycle) * 2.2) : 0
  const rightLegOffset = actor.isMoving ? Math.round(-Math.sin(actor.walkCycle) * 2.2) : 0
  const dimmed = actor.killed || actor.phase === 'killed' || actor.phase === 'stopped'

  ctx.save()
  if (dimmed) {
    ctx.globalAlpha = 0.65
  }

  // Ground shadow
  ctx.fillStyle = theme.shadow
  ctx.beginPath()
  ctx.ellipse(x, y + 10, 9, 3.5, 0, 0, Math.PI * 2)
  ctx.fill()

  // Selection ring under feet
  if (isSelected) {
    ctx.strokeStyle = theme.selectionRing
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.ellipse(x, y + 10, 12, 5, 0, 0, Math.PI * 2)
    ctx.stroke()
  }

  // Legs (pixel rectangles animated when walking)
  ctx.fillStyle = actor.palette.dark
  ctx.fillRect(x - 4, y + 4 + leftLegOffset, 3, 6)
  ctx.fillRect(x + 1, y + 4 + rightLegOffset, 3, 6)

  // Body / torso
  ctx.fillStyle = actor.palette.body
  ctx.fillRect(x - 6, y - 5 + bob, 12, 10)
  // Collar/stripe highlight
  ctx.fillStyle = actor.palette.accent
  ctx.fillRect(x - 4, y - 4 + bob, 8, 2)
  // Arms
  ctx.fillStyle = actor.palette.body
  const armSwing = actor.isMoving ? Math.round(Math.sin(actor.walkCycle) * 1.5) : 0
  ctx.fillRect(x - 8, y - 4 + bob - armSwing, 2, 7)
  ctx.fillRect(x + 6, y - 4 + bob + armSwing, 2, 7)

  // Head
  ctx.fillStyle = actor.palette.skin
  ctx.fillRect(x - 5, y - 14 + bob, 10, 9)
  // Hair / helmet top cap
  ctx.fillStyle = actor.palette.dark
  ctx.fillRect(x - 5, y - 15 + bob, 10, 3)

  // Eyes looking in facing direction
  const eyeShift = actor.facing > 0 ? 1 : -1
  ctx.fillStyle = '#0f172a'
  ctx.fillRect(x - 3 + eyeShift, y - 10 + bob, 2, 2)
  ctx.fillRect(x + 1 + eyeShift, y - 10 + bob, 2, 2)

  // Golden pixel crown on coordinator
  if (actor.isCoordinator) {
    ctx.fillStyle = '#fbbf24'
    ctx.fillRect(x - 5, y - 18 + bob, 10, 3)
    ctx.fillRect(x - 5, y - 20 + bob, 2, 2)
    ctx.fillRect(x - 1, y - 21 + bob, 2, 3)
    ctx.fillRect(x + 3, y - 20 + bob, 2, 2)
  }

  // Discrete floating emote when no speech bubble is open
  if (!actor.bubble && actor.emote) {
    drawActorEmote(ctx, x, y - (actor.isCoordinator ? 24 : 20) + bob, actor.emote, theme, elapsedMs)
  }

  ctx.restore()

  // Compact name label below feet
  const shortName = truncateShort(actor.name, 14)
  ctx.font = '600 9.5px system-ui, -apple-system, sans-serif'
  const textW = ctx.measureText(shortName).width
  const pillW = Math.ceil(textW) + 8
  const pillH = 13
  const pillX = Math.round(x - pillW / 2)
  const pillY = y + 14

  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, 3)
  ctx.fillStyle = theme.labelBg
  ctx.fill()
  if (isSelected) {
    ctx.strokeStyle = theme.selectionRing
    ctx.lineWidth = 1
    ctx.stroke()
  }

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = theme.labelFg
  ctx.fillText(shortName, x, pillY + pillH / 2 + 0.5)
}

function drawActorEmote(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  emote: NonNullable<StageActor['emote']>,
  theme: CanvasTheme,
  elapsedMs: number
): void {
  const floatY = Math.round(Math.sin(elapsedMs / 420 + x * 0.1) * 2)
  const cy = y - 6 + floatY
  let glyph = ''
  let fg = theme.emoteText

  if (emote === 'zzz') {
    glyph = 'zZz'
    fg = '#94a3b8'
  } else if (emote === 'alert') {
    glyph = '!'
    fg = '#f59e0b'
  } else if (emote === 'check') {
    glyph = '✓'
    fg = '#22c55e'
  } else if (emote === 'typing') {
    const phase = Math.floor(elapsedMs / 360) % 3
    glyph = phase === 0 ? '·' : phase === 1 ? '··' : '···'
    fg = '#38bdf8'
  }

  if (!glyph) return

  ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace'
  const w = Math.max(15, Math.ceil(ctx.measureText(glyph).width) + 7)
  const h = 13
  const bx = Math.round(x - w / 2)
  const by = Math.round(cy - h / 2)

  drawRoundedRect(ctx, bx, by, w, h, 4)
  ctx.fillStyle = theme.emoteBg
  ctx.fill()
  ctx.strokeStyle = fg
  ctx.lineWidth = 1
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = fg
  ctx.fillText(glyph, x, by + h / 2 + 0.5)
}

function drawSpeechBubble(
  ctx: CanvasRenderingContext2D,
  actor: StageActor,
  theme: CanvasTheme,
  cssW: number,
  cssH: number
): void {
  const bubble = actor.bubble
  if (!bubble) return

  const fade = bubble.ttlMs < 450 ? Math.max(0.2, bubble.ttlMs / 450) : 1
  const borderColor = theme.kindColor[bubble.kind] || theme.kindColor.message

  const seqPrefix = `#${bubble.seq} `
  const fullText = bubble.text ? `${seqPrefix}${bubble.text}` : `#${bubble.seq}`

  ctx.save()
  ctx.globalAlpha = fade
  ctx.font = '500 10.5px system-ui, -apple-system, sans-serif'

  const maxBubbleW = Math.max(120, Math.min(250, cssW - 24))
  const padX = 8
  const padY = 5
  const lineH = 13

  // Simple 1-or-2 line wrap so longer summaries remain neat without overflowing canvas
  const innerMaxW = maxBubbleW - padX * 2
  const lines = wrapTextTwoLines(ctx, fullText, innerMaxW)
  const maxLineW = lines.reduce((acc, line) => Math.max(acc, ctx.measureText(line).width), 0)
  const bubbleW = Math.min(maxBubbleW, Math.ceil(maxLineW) + padX * 2)
  const bubbleH = lines.length * lineH + padY * 2

  const margin = 8
  const idealX = actor.x - bubbleW / 2
  const bx = Math.round(Math.max(margin, Math.min(cssW - bubbleW - margin, idealX)))

  // Place above head unless too close to top edge, then place below feet
  const headTop = actor.y - (actor.isCoordinator ? 24 : 18)
  const placeAbove = headTop - bubbleH - 9 >= margin
  const by = Math.round(
    placeAbove
      ? headTop - bubbleH - 8
      : Math.min(cssH - bubbleH - margin, actor.y + 30)
  )

  drawRoundedRect(ctx, bx, by, bubbleW, bubbleH, 6)
  ctx.fillStyle = theme.bubbleBg
  ctx.fill()
  ctx.strokeStyle = borderColor
  ctx.lineWidth = 1.5
  ctx.stroke()

  // Bubble pointer tail clamped to bubble span
  const tailX = Math.round(Math.max(bx + 10, Math.min(bx + bubbleW - 10, actor.x)))
  ctx.beginPath()
  if (placeAbove) {
    ctx.moveTo(tailX - 4, by + bubbleH - 0.5)
    ctx.lineTo(tailX, by + bubbleH + 5)
    ctx.lineTo(tailX + 4, by + bubbleH - 0.5)
  } else {
    ctx.moveTo(tailX - 4, by + 0.5)
    ctx.lineTo(tailX, by - 5)
    ctx.lineTo(tailX + 4, by + 0.5)
  }
  ctx.closePath()
  ctx.fillStyle = theme.bubbleBg
  ctx.fill()
  ctx.strokeStyle = borderColor
  ctx.lineWidth = 1.2
  ctx.stroke()

  // Text lines
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const tx = bx + padX
    const ty = by + padY + i * lineH
    if (i === 0 && line.startsWith(seqPrefix)) {
      ctx.fillStyle = borderColor
      ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, monospace'
      ctx.fillText(seqPrefix, tx, ty + 0.5)
      const seqW = ctx.measureText(seqPrefix).width
      ctx.fillStyle = theme.bubbleText
      ctx.font = '500 10.5px system-ui, -apple-system, sans-serif'
      ctx.fillText(line.slice(seqPrefix.length), tx + seqW, ty)
    } else {
      ctx.fillStyle = theme.bubbleText
      ctx.font = '500 10.5px system-ui, -apple-system, sans-serif'
      ctx.fillText(line, tx, ty)
    }
  }

  ctx.restore()
}

function wrapTextTwoLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (ctx.measureText(text).width <= maxWidth) {
    return [text]
  }
  const words = text.split(' ')
  const lines: string[] = []
  let cur = ''

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    const next = cur ? `${cur} ${word}` : word
    if (ctx.measureText(next).width <= maxWidth || !cur) {
      cur = next
    } else {
      lines.push(cur)
      const rest = words.slice(i).join(' ')
      lines.push(clampTextWidth(ctx, rest, maxWidth))
      return lines
    }
  }
  if (cur) {
    lines.push(clampTextWidth(ctx, cur, maxWidth))
  }
  return lines.slice(0, 2)
}

function clampTextWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text
  let lo = 1
  let hi = text.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  return `${text.slice(0, Math.max(1, lo))}…`
}

function initStagePanel(): void {
  const dom = buildStageDom()
  const sim = new StageSimulation(640, 360)

  const state: StageUiState = {
    snapshot: null,
    initialLoading: true,
    refreshing: false,
    error: null,
    colorScheme: 'dark',
    mode: 'live',
    replayPlaying: false,
    replaySpeed: 1,
    replayIndex: 0,
    replayAccumMs: 0,
    selectedActorName: null,
    lastSwarmId: null,
    lastLiveSeq: 0,
    liveQueue: [],
    liveQueueCooldownMs: 0,
    lastSelectorSignature: '',
    lastInspectorSignature: ''
  }

  let cssWidth = 640
  let cssHeight = 360
  let rafId: number | null = null
  let lastFrameAt = 0
  let resizeObserver: ResizeObserver | null = null

  // Boot theme detection
  const rootEl = document.documentElement
  const explicitDark = rootEl.classList.contains('dark') || rootEl.dataset.theme === 'dark'
  const isLightBoot =
    rootEl.classList.contains('light') ||
    rootEl.dataset.theme === 'light' ||
    (!explicitDark && Boolean(window.matchMedia?.('(prefers-color-scheme: light)').matches))
  state.colorScheme = isLightBoot ? 'light' : 'dark'
  applyTheme(state.colorScheme)

  const resizeCanvas = (): void => {
    const rect = dom.canvasWrap.getBoundingClientRect()
    const w = Math.max(240, Math.floor(rect.width))
    const h = Math.max(220, Math.floor(rect.height))
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    cssWidth = w
    cssHeight = h
    const targetW = Math.floor(w * dpr)
    const targetH = Math.floor(h * dpr)
    if (dom.canvas.width !== targetW || dom.canvas.height !== targetH) {
      dom.canvas.width = targetW
      dom.canvas.height = targetH
    }
    const ctx = dom.canvas.getContext('2d')
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    sim.resize(w, h)
    drawNow()
  }

  const drawNow = (): void => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const ctx = dom.canvas.getContext('2d')
    if (!ctx) return
    renderStageScene(ctx, sim, swarm, state, cssWidth, cssHeight)
  }

  const stopLoop = (): void => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    lastFrameAt = 0
  }

  const shouldRunLoop = (): boolean => {
    const swarm = state.snapshot?.activeSwarm
    if (document.hidden || !swarm) return false
    if (swarm.isActive) return true
    if (state.mode === 'replay' && state.replayPlaying) return true
    if (state.liveQueue.length > 0) return true
    return !sim.isIdle()
  }

  const syncLoop = (): void => {
    if (shouldRunLoop()) {
      if (rafId === null) {
        lastFrameAt = 0
        rafId = requestAnimationFrame(tickFrame)
      }
    } else {
      stopLoop()
    }
  }

  const advanceReplayStep = (swarm: SwarmDetail): void => {
    const msgs = swarm.messages
    if (msgs.length === 0) {
      state.replayPlaying = false
      renderReplayControls(swarm)
      return
    }
    const nextIdx = state.replayIndex + 1
    if (nextIdx >= msgs.length) {
      state.replayPlaying = false
      renderReplayControls(swarm)
      return
    }
    state.replayIndex = nextIdx
    sim.triggerMessage(msgs[nextIdx])
    renderReplayControls(swarm)
    renderInspector(swarm)
  }

  const tickFrame = (now: number): void => {
    if (!shouldRunLoop()) {
      stopLoop()
      return
    }
    rafId = requestAnimationFrame(tickFrame)

    if (lastFrameAt === 0) {
      lastFrameAt = now
      drawNow()
      return
    }

    const elapsed = now - lastFrameAt
    if (elapsed < FRAME_INTERVAL_MS) {
      return
    }
    lastFrameAt = now
    const dtMs = Math.min(elapsed, 200)
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) {
      stopLoop()
      return
    }

    // Drain live incoming messages smoothly one by one so burst updates stay readable
    if (state.mode === 'live' && state.liveQueue.length > 0) {
      state.liveQueueCooldownMs -= dtMs
      if (state.liveQueueCooldownMs <= 0) {
        const nextMsg = state.liveQueue.shift()
        if (nextMsg) {
          sim.triggerMessage(nextMsg)
          state.liveQueueCooldownMs = LIVE_QUEUE_INTERVAL_MS
          renderInspector(swarm)
        }
      }
    }

    // Advance discussion replay movie when playing
    if (state.mode === 'replay' && state.replayPlaying) {
      state.replayAccumMs += dtMs
      const interval = REPLAY_BASE_INTERVAL_MS / state.replaySpeed
      if (state.replayAccumMs >= interval) {
        state.replayAccumMs = 0
        advanceReplayStep(swarm)
      }
    }

    sim.step(dtMs)
    drawNow()

    if (!shouldRunLoop()) {
      stopLoop()
    }
  }

  const getVisibleRecentSwarms = (snap: SwarmPanelSnapshot): SwarmSummaryItem[] => {
    if (snap.showOtherWorkspaces) {
      return snap.recentSwarms
    }
    return snap.recentSwarms.filter((item) => item.matchesWorkspace)
  }

  const renderHeader = (): void => {
    const snap = state.snapshot
    const swarm = snap?.activeSwarm ?? null

    dom.refreshBtn.disabled = state.refreshing
    dom.refreshBtn.classList.toggle('is-spinning', state.refreshing)

    dom.statusPill.classList.remove('is-live', 'is-finished')
    if (state.initialLoading && !snap) {
      dom.statusText.textContent = 'Loading'
      dom.titleEl.textContent = 'Swarm Stage'
    } else if (!swarm) {
      dom.statusText.textContent = 'Idle'
      dom.titleEl.textContent = snap?.workspace.displayName
        ? `Swarm Stage · ${snap.workspace.displayName}`
        : 'Swarm Stage'
    } else if (swarm.isActive) {
      dom.statusPill.classList.add('is-live')
      dom.statusText.textContent = 'Live'
      dom.titleEl.textContent = swarm.title || swarm.swarmId
    } else if (snap?.isRecentlyFinished) {
      dom.statusPill.classList.add('is-finished')
      dom.statusText.textContent = 'Finished'
      dom.titleEl.textContent = swarm.title || swarm.swarmId
    } else {
      dom.statusText.textContent = 'Historical'
      dom.titleEl.textContent = swarm.title || swarm.swarmId
    }

    if (!snap) {
      dom.selectorRow.classList.add('is-hidden')
      return
    }

    const visible = getVisibleRecentSwarms(snap)
    const options: SwarmSummaryItem[] = [...visible]
    if (swarm && !options.some((item) => item.swarmId === swarm.swarmId)) {
      options.unshift({
        swarmId: swarm.swarmId,
        title: swarm.title,
        source: swarm.source,
        brainRoot: swarm.brainRoot,
        createdAt: swarm.createdAt,
        updatedAtMs: swarm.updatedAtMs,
        isActive: swarm.isActive,
        matchesWorkspace: swarm.matchesWorkspace,
        activeWorkerCount: swarm.members.filter(
          (m) => m.role !== 'coordinator' && !m.killed && m.phase === 'working'
        ).length,
        totalWorkerCount: swarm.members.filter((m) => m.role !== 'coordinator').length,
        messageCount: swarm.totalMessageCount
      })
    }

    const showSelector = options.length > 0 && Boolean(swarm)
    dom.selectorRow.classList.toggle('is-hidden', !showSelector)
    if (!showSelector) {
      return
    }

    const selectedId = swarm?.swarmId ?? ''
    const sig = `${selectedId}::${options.map((o) => `${o.swarmId}:${o.title}:${o.isActive ? 1 : 0}:${o.messageCount}`).join('|')}`
    if (sig !== state.lastSelectorSignature) {
      state.lastSelectorSignature = sig
      dom.swarmSelect.innerHTML = options
        .map((item) => {
          const prefix = item.isActive ? '● ' : ''
          const suffix = ` (${item.messageCount} msgs)`
          const label = `${prefix}${item.title || item.swarmId}${suffix}`
          const sel = item.swarmId === selectedId ? ' selected' : ''
          return `<option value="${escapeHtml(item.swarmId)}"${sel}>${escapeHtml(label)}</option>`
        })
        .join('')
    }
  }

  const renderReplayControls = (swarm: SwarmDetail): void => {
    const count = swarm.messages.length
    const hasMsgs = count > 0

    dom.playPauseBtn.disabled = !hasMsgs
    dom.playPauseBtn.textContent = state.mode === 'replay' && state.replayPlaying ? 'Pause' : 'Play'
    dom.speedSelect.value = String(state.replaySpeed)
    dom.replaySlider.disabled = !hasMsgs
    dom.replaySlider.min = '1'
    dom.replaySlider.max = String(Math.max(1, count))

    const displayIndex = !hasMsgs
      ? 0
      : state.mode === 'live'
        ? count
        : Math.max(1, Math.min(count, state.replayIndex + 1))

    dom.replaySlider.value = String(Math.max(1, displayIndex))
    dom.replayCounter.textContent = hasMsgs ? `#${displayIndex}/${count}` : '0/0'
    dom.liveBtn.classList.toggle('is-active', state.mode === 'live')
    dom.liveBtn.setAttribute('aria-pressed', state.mode === 'live' ? 'true' : 'false')
  }

  const renderInspector = (swarm: SwarmDetail): void => {
    const actors = sim.getActors()
    const targetName =
      state.selectedActorName ?? sim.getLastSpeakerName() ?? actors[0]?.name ?? null
    const actor = targetName ? sim.getActor(targetName) ?? actors[0] ?? null : null

    if (!actor) {
      const emptySig = 'empty'
      if (state.lastInspectorSignature !== emptySig) {
        state.lastInspectorSignature = emptySig
        dom.inspector.innerHTML =
          '<div class="inspector-muted">No agents registered in this Swarm yet.</div>'
      }
      return
    }

    const member = swarm.members.find((m) => m.name === actor.name)
    const phaseCat = member
      ? classifyMemberPhase(member)
      : actor.killed
        ? 'done'
        : actor.phase === 'working' || actor.phase === 'running'
          ? 'working'
          : actor.phase === 'waiting'
            ? 'waiting'
            : 'unknown'
    const phaseLabel = actor.killed ? 'killed' : actor.phase || 'unknown'
    const phaseCls =
      phaseCat === 'working' ? 'is-success' : phaseCat === 'waiting' ? 'is-warn' : ''
    const modelLabel = formatModelLabel(actor.model)
    const lastMsg = actor.lastMessage
    const pinnedNote = state.selectedActorName === actor.name ? 'pinned' : 'latest speaker'

    const sig = `${actor.name}:${actor.role}:${phaseLabel}:${modelLabel}:${pinnedNote}:${lastMsg?.seq ?? 0}:${lastMsg?.kind ?? ''}:${lastMsg?.text ?? ''}`
    if (sig === state.lastInspectorSignature) {
      return
    }
    state.lastInspectorSignature = sig

    const kindCls =
      lastMsg?.kind === 'done'
        ? 'is-success'
        : lastMsg?.kind === 'brief'
          ? 'is-info'
          : lastMsg?.kind === 'stall'
            ? 'is-warn'
            : lastMsg?.kind === 'escalate'
              ? 'is-danger'
              : ''

    const msgHtml = lastMsg
      ? `<div class="inspector-msg"><span class="badge ${kindCls}">#${lastMsg.seq}${lastMsg.kind !== 'message' ? ` ${escapeHtml(lastMsg.kind)}` : ''}</span> ${escapeHtml(truncateShort(lastMsg.text.replace(/\s+/g, ' ').trim(), 220))}</div>`
      : '<div class="inspector-muted">Click any agent in the room to inspect their status and latest message.</div>'

    dom.inspector.innerHTML = `
      <div class="inspector-head">
        <span class="inspector-name">${escapeHtml(actor.name)}</span>
        <span class="badge">${escapeHtml(actor.role || 'worker')}</span>
        <span class="badge ${phaseCls}">${escapeHtml(phaseLabel)}</span>
        ${modelLabel ? `<span class="inspector-model">${escapeHtml(modelLabel)}</span>` : ''}
        <span class="inspector-muted" style="margin-left:auto;">${escapeHtml(pinnedNote)}</span>
      </div>
      ${msgHtml}
    `
  }

  const renderEmptyView = (snap: SwarmPanelSnapshot): void => {
    const visible = getVisibleRecentSwarms(snap)
    const wsLabel = snap.workspace.displayName || 'this workspace'
    const listHtml =
      visible.length > 0
        ? `
          <div class="section-heading">
            <span>${snap.showOtherWorkspaces ? 'Recent Swarms' : 'Swarms in this workspace'}</span>
            <span>${visible.length}</span>
          </div>
          <div class="recent-list">
            ${visible
              .map((item) => {
                const statusBadge = item.isActive
                  ? '<span class="badge is-success">Live</span>'
                  : '<span class="badge">Historical</span>'
                return `
                  <button type="button" class="recent-item" data-select-swarm="${escapeHtml(item.swarmId)}">
                    <div class="recent-row">
                      <span class="recent-title">${escapeHtml(item.title || item.swarmId)}</span>
                      ${statusBadge}
                      <span class="badge">${escapeHtml(formatSourceBadge(item.source))}</span>
                    </div>
                    <div class="recent-meta">
                      <span>${item.totalWorkerCount} worker${item.totalWorkerCount === 1 ? '' : 's'}</span>
                      <span>· ${item.messageCount} msg${item.messageCount === 1 ? '' : 's'}</span>
                      <span>· ${escapeHtml(formatRelativeTime(item.updatedAtMs))}</span>
                    </div>
                  </button>
                `
              })
              .join('')}
          </div>
        `
        : '<div class="inspector-muted" style="text-align:center;">Start an AgY Swarm in this workspace to watch agents collaborate live here.</div>'

    dom.emptyView.innerHTML = `
      <div class="state-card">
        <div class="state-icon">${SVG_BOT}</div>
        <h2 class="state-title">No active Swarm in ${escapeHtml(wsLabel)}</h2>
        <p class="state-desc">Swarm Stage pauses automatically when idle or closed.</p>
      </div>
      ${listHtml}
    `
  }

  const applySnapshot = (next: SwarmPanelSnapshot, clearError = true): void => {
    const prevSwarmId = state.lastSwarmId
    const nextSwarm = next.activeSwarm
    const nextSwarmId = nextSwarm?.swarmId ?? null

    state.snapshot = next
    state.initialLoading = false
    if (clearError) {
      state.error = null
    }

    const switchedSwarm = prevSwarmId !== nextSwarmId
    state.lastSwarmId = nextSwarmId

    if (!nextSwarm) {
      sim.syncSwarm(null)
      state.selectedActorName = null
      state.liveQueue = []
      state.lastLiveSeq = 0
      state.mode = 'live'
      state.replayPlaying = false
      renderAll()
      return
    }

    sim.syncSwarm(nextSwarm)

    if (switchedSwarm) {
      state.selectedActorName = null
      state.mode = 'live'
      state.replayPlaying = false
      state.replayAccumMs = 0
      state.liveQueue = []
      state.liveQueueCooldownMs = 0
      state.replayIndex = Math.max(0, nextSwarm.messages.length - 1)
      const tail =
        nextSwarm.messages.length > 0
          ? nextSwarm.messages[nextSwarm.messages.length - 1]
          : null
      state.lastLiveSeq = tail?.seq ?? 0
      if (tail) {
        sim.triggerMessage(tail)
      }
    } else if (state.mode === 'live') {
      const incoming = nextSwarm.messages.filter((m) => m.seq > state.lastLiveSeq)
      if (incoming.length > 0) {
        const tail = incoming[incoming.length - 1]
        state.lastLiveSeq = tail.seq
        const trimmed =
          incoming.length > MAX_LIVE_BURST_QUEUE
            ? incoming.slice(incoming.length - MAX_LIVE_BURST_QUEUE)
            : incoming
        if (state.liveQueue.length === 0 && state.liveQueueCooldownMs <= 0) {
          const first = trimmed[0]
          sim.triggerMessage(first)
          state.liveQueueCooldownMs = LIVE_QUEUE_INTERVAL_MS
          state.liveQueue.push(...trimmed.slice(1))
        } else {
          state.liveQueue.push(...trimmed)
          if (state.liveQueue.length > MAX_LIVE_BURST_QUEUE) {
            state.liveQueue = state.liveQueue.slice(
              state.liveQueue.length - MAX_LIVE_BURST_QUEUE
            )
          }
        }
      }
      state.replayIndex = Math.max(0, nextSwarm.messages.length - 1)
    }

    if (state.selectedActorName && !sim.getActor(state.selectedActorName)) {
      state.selectedActorName = null
    }

    renderAll()
  }

  const renderAll = (): void => {
    renderHeader()

    dom.errorBanner.classList.toggle('is-hidden', !state.error)
    if (state.error) {
      dom.errorBanner.textContent = state.error
    }

    const snap = state.snapshot
    const swarm = snap?.activeSwarm ?? null

    if (!snap) {
      dom.emptyView.classList.add('is-hidden')
      dom.stageBody.classList.add('is-hidden')
      stopLoop()
      return
    }

    if (!swarm) {
      dom.stageBody.classList.add('is-hidden')
      dom.emptyView.classList.remove('is-hidden')
      renderEmptyView(snap)
      stopLoop()
      return
    }

    dom.emptyView.classList.add('is-hidden')
    dom.stageBody.classList.remove('is-hidden')
    renderReplayControls(swarm)
    renderInspector(swarm)
    resizeCanvas()
    syncLoop()
  }

  const requestState = async (): Promise<void> => {
    state.refreshing = true
    renderHeader()
    try {
      const snap = await orca.plugin.request('swarm.getState')
      applySnapshot(snap)
    } catch (err) {
      state.initialLoading = false
      state.error = getErrorMessage(err)
      renderAll()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  const requestRefresh = async (): Promise<void> => {
    state.refreshing = true
    renderHeader()
    try {
      const snap = state.snapshot
        ? await orca.plugin.request('swarm.refresh')
        : await orca.plugin.request('swarm.getState')
      applySnapshot(snap)
    } catch (err) {
      state.error = getErrorMessage(err)
      renderAll()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  const requestSelectSwarm = async (swarmId: string | null): Promise<void> => {
    state.refreshing = true
    renderHeader()
    try {
      const snap = await orca.plugin.request('swarm.select', { swarmId })
      applySnapshot(snap)
    } catch (err) {
      state.error = getErrorMessage(err)
      renderAll()
    } finally {
      state.refreshing = false
      renderHeader()
    }
  }

  // Event listeners
  dom.refreshBtn.addEventListener('click', () => {
    void requestRefresh()
  })

  dom.swarmSelect.addEventListener('change', () => {
    const val = dom.swarmSelect.value
    void requestSelectSwarm(val ? val : null)
  })

  dom.emptyView.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const btn = target.closest('[data-select-swarm]')
    if (btn instanceof HTMLElement && btn.dataset.selectSwarm) {
      void requestSelectSwarm(btn.dataset.selectSwarm)
    }
  })

  dom.canvas.addEventListener('click', (event) => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    const rect = dom.canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const hit = sim.hitTestActor(x, y)
    state.selectedActorName = hit ? hit.name : null
    state.lastInspectorSignature = ''
    renderInspector(swarm)
    drawNow()
  })

  dom.playPauseBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm || swarm.messages.length === 0) return

    if (state.mode === 'replay' && state.replayPlaying) {
      state.replayPlaying = false
      renderReplayControls(swarm)
      return
    }

    const startingFresh =
      state.mode === 'live' || state.replayIndex >= swarm.messages.length - 1
    state.mode = 'replay'
    state.replayPlaying = true
    state.replayAccumMs = 0
    state.liveQueue = []

    if (startingFresh) {
      sim.resetPositionsToDesks()
      state.replayIndex = 0
      sim.triggerMessage(swarm.messages[0])
    }
    renderReplayControls(swarm)
    renderInspector(swarm)
    drawNow()
    syncLoop()
  })

  dom.speedSelect.addEventListener('change', () => {
    const parsed = Number.parseInt(dom.speedSelect.value, 10)
    if (parsed === 1 || parsed === 2 || parsed === 4) {
      state.replaySpeed = parsed
    }
  })

  dom.replaySlider.addEventListener('input', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm || swarm.messages.length === 0) return
    const oneBased = Number.parseInt(dom.replaySlider.value, 10)
    if (!Number.isFinite(oneBased)) return
    const idx = Math.max(0, Math.min(swarm.messages.length - 1, oneBased - 1))
    state.mode = 'replay'
    state.replayPlaying = false
    state.replayAccumMs = 0
    state.liveQueue = []
    state.replayIndex = idx
    sim.triggerMessage(swarm.messages[idx])
    renderReplayControls(swarm)
    renderInspector(swarm)
    drawNow()
    syncLoop()
  })

  dom.liveBtn.addEventListener('click', () => {
    const swarm = state.snapshot?.activeSwarm
    if (!swarm) return
    state.mode = 'live'
    state.replayPlaying = false
    state.replayAccumMs = 0
    state.liveQueue = []
    state.replayIndex = Math.max(0, swarm.messages.length - 1)
    const tail =
      swarm.messages.length > 0 ? swarm.messages[swarm.messages.length - 1] : null
    state.lastLiveSeq = tail?.seq ?? 0
    if (tail) {
      sim.triggerMessage(tail)
    }
    renderReplayControls(swarm)
    renderInspector(swarm)
    drawNow()
    syncLoop()
  })

  document.addEventListener('visibilitychange', () => {
    syncLoop()
  })

  const cleanup = (): void => {
    stopLoop()
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
    }
  }
  window.addEventListener('pagehide', cleanup)
  window.addEventListener('beforeunload', cleanup)

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (state.snapshot?.activeSwarm) {
        resizeCanvas()
      }
    })
    resizeObserver.observe(dom.canvasWrap)
  } else {
    window.addEventListener('resize', () => {
      if (state.snapshot?.activeSwarm) {
        resizeCanvas()
      }
    })
  }

  orca.on('theme', ({ colorScheme }) => {
    state.colorScheme = colorScheme
    applyTheme(colorScheme)
    drawNow()
  })

  orca.plugin.on('swarm.updated', (snap) => {
    applySnapshot(snap)
  })

  renderAll()
  void requestState()
}

if (typeof document !== 'undefined' && typeof orca !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStagePanel, { once: true })
  } else {
    initStagePanel()
  }
}
