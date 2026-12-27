// Pure pixel-art bee sprite renderer shared across SVG avatars (Overview, Board,
// Members, Graph Hive/Mentions) and the 2D Canvas Room inside the Graph tab.
// Zero DOM dependencies so every helper is unit-testable.

export interface BeePalette {
  body: string
  stripe: string
  accent: string
  wing: string
  eye: string
  crown: string | null
  label: string
}

export interface BeeAvatarOptions {
  size?: number
  retired?: boolean
  activeDot?: boolean
}

export interface BeeCanvasOptions {
  isCoordinator?: boolean
  retired?: boolean
  facing?: -1 | 1
  walkCycle?: number
  scale?: number
}

const COORDINATOR_PALETTE: BeePalette = {
  body: '#f59e0b',
  stripe: '#78350f',
  accent: '#fde047',
  wing: '#e0f2fe',
  eye: '#1c1917',
  crown: '#facc15',
  label: 'coordinator'
}

const COORDINATOR_RETIRED_PALETTE: BeePalette = {
  body: '#6b7280',
  stripe: '#374151',
  accent: '#9ca3af',
  wing: '#cbd5e1',
  eye: '#1f2937',
  crown: '#9ca3af',
  label: 'retired'
}

const RETIRED_PALETTE: BeePalette = {
  body: '#6b7280',
  stripe: '#374151',
  accent: '#9ca3af',
  wing: '#94a3b8',
  eye: '#1f2937',
  crown: null,
  label: 'retired'
}

const WORKER_PALETTES: readonly BeePalette[] = [
  {
    body: '#38bdf8',
    stripe: '#0c4a6e',
    accent: '#bae6fd',
    wing: '#e0f2fe',
    eye: '#0f172a',
    crown: null,
    label: 'cyan'
  },
  {
    body: '#4ade80',
    stripe: '#14532d',
    accent: '#bbf7d0',
    wing: '#ecfdf5',
    eye: '#052e16',
    crown: null,
    label: 'lime'
  },
  {
    body: '#f472b6',
    stripe: '#831843',
    accent: '#fbcfe8',
    wing: '#fdf2f8',
    eye: '#500724',
    crown: null,
    label: 'pink'
  },
  {
    body: '#a78bfa',
    stripe: '#4c1d95',
    accent: '#ddd6fe',
    wing: '#f5f3ff',
    eye: '#2e1065',
    crown: null,
    label: 'violet'
  },
  {
    body: '#fb923c',
    stripe: '#7c2d12',
    accent: '#fed7aa',
    wing: '#fff7ed',
    eye: '#431407',
    crown: null,
    label: 'orange'
  },
  {
    body: '#2dd4bf',
    stripe: '#134e4a',
    accent: '#99f6e4',
    wing: '#f0fdfa',
    eye: '#042f2e',
    crown: null,
    label: 'teal'
  }
]

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

function escapeAttr(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch)
}

function hashString(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function isCoordinatorBee(name: string, role?: string): boolean {
  const roleLower = (role ?? '').trim().toLowerCase()
  const nameLower = (name ?? '').trim().toLowerCase()
  return roleLower === 'coordinator' || nameLower === 'coordinator'
}

/** Deterministically selects the bee pixel-art palette for a coordinator, worker, or retired member. */
export function pickBeePalette(name: string, role?: string, retired = false): BeePalette {
  const coordinator = isCoordinatorBee(name, role)
  if (retired) {
    return coordinator ? COORDINATOR_RETIRED_PALETTE : RETIRED_PALETTE
  }
  if (coordinator) {
    return COORDINATOR_PALETTE
  }
  const key = (name ?? '').trim().toLowerCase() || 'worker'
  return WORKER_PALETTES[hashString(key) % WORKER_PALETTES.length]
}

interface PixelRect {
  x: number
  y: number
  w: number
  h: number
  fill: string
  opacity?: number
}

function buildBeePixelRects(
  palette: BeePalette,
  isCoordinator: boolean,
  wingLift = 0
): PixelRect[] {
  const rects: PixelRect[] = []
  const wy = Math.max(0, 2 + wingLift)

  // Wings (left & right upper translucent pixel puffs)
  rects.push(
    { x: 1, y: wy, w: 2, h: 3, fill: palette.wing, opacity: 0.78 },
    { x: 0, y: wy + 1, w: 1, h: 2, fill: palette.wing, opacity: 0.52 },
    { x: 9, y: wy, w: 2, h: 3, fill: palette.wing, opacity: 0.78 },
    { x: 11, y: wy + 1, w: 1, h: 2, fill: palette.wing, opacity: 0.52 }
  )

  if (isCoordinator && palette.crown) {
    // 3-prong golden queen crown
    rects.push(
      { x: 3, y: 0, w: 1, h: 2, fill: palette.crown },
      { x: 5, y: 0, w: 2, h: 2, fill: palette.crown },
      { x: 8, y: 0, w: 1, h: 2, fill: palette.crown },
      { x: 3, y: 1, w: 6, h: 1, fill: palette.crown }
    )
  } else {
    // Tiny antennae for workers
    rects.push(
      { x: 4, y: 1, w: 1, h: 1, fill: palette.stripe },
      { x: 7, y: 1, w: 1, h: 1, fill: palette.stripe },
      { x: 3, y: 0, w: 1, h: 1, fill: palette.accent },
      { x: 8, y: 0, w: 1, h: 1, fill: palette.accent }
    )
  }

  // Main rounded pixel body (12x12 grid, centered x=3..9, y=2..9)
  rects.push(
    { x: 3, y: 2, w: 6, h: 1, fill: palette.accent },
    { x: 2, y: 3, w: 8, h: 6, fill: palette.body },
    { x: 3, y: 9, w: 6, h: 1, fill: palette.body }
  )

  // Subtle top highlight
  rects.push({ x: 4, y: 3, w: 4, h: 1, fill: palette.accent, opacity: 0.65 })

  // Cute pixel eyes
  rects.push(
    { x: 4, y: 4, w: 1, h: 1, fill: palette.eye },
    { x: 7, y: 4, w: 1, h: 1, fill: palette.eye }
  )

  // Horizontal dark bee stripes
  rects.push(
    { x: 2, y: 6, w: 8, h: 1, fill: palette.stripe },
    { x: 2, y: 8, w: 8, h: 1, fill: palette.stripe }
  )

  // Tiny stinger / tail tip
  rects.push({ x: 5, y: 10, w: 2, h: 1, fill: palette.stripe })

  return rects
}

/**
 * Renders the pixel-art bee as an SVG `<g>` group centered at `(cx, cy)` with pixel width/height `size`.
 * Useful for embedding inside larger SVG canvases such as the Graph `Hive` and `Mentions` views.
 */
export function renderBeeSvgGroup(
  name: string,
  role: string,
  cx: number,
  cy: number,
  size: number,
  options: { retired?: boolean; activeDot?: boolean } = {}
): string {
  const coordinator = isCoordinatorBee(name, role)
  const retired = Boolean(options.retired)
  const palette = pickBeePalette(name, role, retired)
  const rects = buildBeePixelRects(palette, coordinator, 0)
  const scale = size / 12
  const tx = (cx - size / 2).toFixed(2)
  const ty = (cy - size / 2).toFixed(2)
  const opacityAttr = retired ? ' opacity="0.72"' : ''

  const bodyMarkup = rects
    .map((r) => {
      const op = typeof r.opacity === 'number' ? ` fill-opacity="${r.opacity}"` : ''
      return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill}"${op}/>`
    })
    .join('')

  const dotMarkup = options.activeDot
    ? '<circle cx="10.2" cy="10.2" r="2.1" fill="#111318"/><circle cx="10.2" cy="10.2" r="1.4" fill="#22c55e"/>'
    : ''

  return `<g transform="translate(${tx} ${ty}) scale(${scale.toFixed(4)})" shape-rendering="crispEdges"${opacityAttr}>${bodyMarkup}${dotMarkup}</g>`
}

/**
 * Renders a crisp inline pixel-art bee avatar `<svg>` for Overview, Board, and Members views.
 * Strictly escapes `name` so untrusted disk strings can never inject HTML/SVG markup.
 */
export function renderBeeAvatarSvg(
  name: string,
  role = 'worker',
  options: BeeAvatarOptions = {}
): string {
  const size = Math.max(12, Math.round(options.size ?? 24))
  const coordinator = isCoordinatorBee(name, role)
  const retired = Boolean(options.retired)
  const palette = pickBeePalette(name, role, retired)
  const rects = buildBeePixelRects(palette, coordinator, 0)
  const safeLabel = escapeAttr(name || (coordinator ? 'Coordinator' : 'Worker'))
  const opacityAttr = retired ? ' opacity="0.72"' : ''

  const bodyMarkup = rects
    .map((r) => {
      const op = typeof r.opacity === 'number' ? ` fill-opacity="${r.opacity}"` : ''
      return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="${r.fill}"${op}/>`
    })
    .join('')

  const dotMarkup = options.activeDot
    ? '<circle cx="10.2" cy="10.2" r="2.1" fill="var(--orca-background, #111318)"/><circle cx="10.2" cy="10.2" r="1.4" fill="#22c55e"/>'
    : ''

  return `<svg class="bee-avatar" viewBox="0 0 12 12" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="${safeLabel}"${opacityAttr}>${bodyMarkup}${dotMarkup}</svg>`
}

/**
 * Draws the exact same pixel-art bee sprite onto a 2D canvas context for the Graph -> Room mode,
 * animating wings, bobbing flight, and tiny pixel feet when `walkCycle` advances.
 */
export function drawBeeOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  palette: BeePalette,
  opts: BeeCanvasOptions = {}
): void {
  const isCoordinator = Boolean(opts.isCoordinator)
  const retired = Boolean(opts.retired)
  const facing = opts.facing === -1 ? -1 : 1
  const walkCycle = Number.isFinite(opts.walkCycle) ? (opts.walkCycle as number) : 0
  const scale = Math.max(1, opts.scale ?? 2)

  const activePalette = retired
    ? isCoordinator
      ? COORDINATOR_RETIRED_PALETTE
      : RETIRED_PALETTE
    : palette

  const isAnimating = walkCycle > 0
  const wingLift = isAnimating ? (Math.sin(walkCycle * 2.6) > 0 ? -1 : 0) : 0
  const bobPx = isAnimating ? Math.round(Math.sin(walkCycle * 1.3) * 1.4) : 0

  ctx.save()

  // Ground shadow directly beneath the bee
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
  ctx.beginPath()
  ctx.ellipse(x, y + 7 * scale, 5.5 * scale, 2 * scale, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.translate(Math.round(x), Math.round(y + bobPx))
  if (facing === -1) {
    ctx.scale(-1, 1)
  }
  if (retired) {
    ctx.globalAlpha = 0.72
  }

  const originX = -6 * scale
  const originY = -6 * scale
  const rects = buildBeePixelRects(activePalette, isCoordinator, wingLift)

  for (const r of rects) {
    const prevAlpha = ctx.globalAlpha
    if (typeof r.opacity === 'number') {
      ctx.globalAlpha = prevAlpha * r.opacity
    }
    ctx.fillStyle = r.fill
    ctx.fillRect(
      Math.round(originX + r.x * scale),
      Math.round(originY + r.y * scale),
      Math.ceil(r.w * scale),
      Math.ceil(r.h * scale)
    )
    ctx.globalAlpha = prevAlpha
  }

  // Animated tiny legs underneath while moving
  const legPhase = isAnimating ? (Math.sin(walkCycle * 1.8) >= 0 ? 1 : -1) : 0
  ctx.fillStyle = activePalette.stripe
  ctx.fillRect(
    Math.round(originX + (3.5 + legPhase * 0.4) * scale),
    Math.round(originY + 10 * scale),
    Math.ceil(scale),
    Math.ceil(1.2 * scale)
  )
  ctx.fillRect(
    Math.round(originX + (7.5 - legPhase * 0.4) * scale),
    Math.round(originY + 10 * scale),
    Math.ceil(scale),
    Math.ceil(1.2 * scale)
  )

  ctx.restore()
}
