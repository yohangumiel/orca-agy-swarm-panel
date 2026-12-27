// Pure, XSS-safe SVG and compact HTML renderers for Solo mode (`You ⇄ Single agent`).
import { formatModelLabel } from '../panel-format'
import { renderBeeAvatarSvg, renderBeeSvgGroup } from '../bee-sprites'
import {
  escapeHtml,
  formatActivitySnippet,
  normalizeSkills,
  renderActivityLineHtml,
  renderSkillBadgesHtml,
  truncateLine
} from '../shared/agent-utils'
import {
  compactModelLabel,
  renderSvgSkillPills,
  renderVerticalDualArrowSvg,
  sanitizeIdPrefix
} from './common'
import type { SoloCompactDiagramOptions, SoloDiagramOptions } from './common'

/**
 * Renders the clean Solo mode architecture diagram (`You ⇄ Single agent`),
 * matching the approved mockup for single-agent chat workspaces.
 */
export function renderSoloDiagramSvg(options?: SoloDiagramOptions): string {
  const p = sanitizeIdPrefix(options?.idPrefix, 'solo')
  const wsName = options?.workspaceName?.trim() || ''
  const wsLine = wsName ? truncateLine(wsName, 36) : ''
  const solo = options?.soloActivity ?? null
  const isWorking = Boolean(solo?.isWorking)
  const modelLabel = solo ? compactModelLabel(solo.model || '', 20) : ''
  const skills = solo ? normalizeSkills(solo.activeSkills, 3) : []
  // Defense in depth: only render live currentActivity while actively working
  const activityLine =
    solo && isWorking ? formatActivitySnippet(solo.currentActivity, 72) : ''

  const boxH = modelLabel ? 90 : 80
  const boxTop = 38
  const boxBottom = boxTop + boxH
  const agentFill = isWorking ? 'rgba(56,189,248,0.10)' : 'rgba(148,163,184,0.10)'
  const agentStroke = isWorking ? 'rgba(56,189,248,0.65)' : 'rgba(148,163,184,0.45)'
  const agentSubText = isWorking ? 'Working now' : 'Direct chat'
  const agentSubColor = isWorking ? '#38bdf8' : '#94a3b8'
  const workingDotHtml = isWorking
    ? `<circle cx="570" cy="${boxTop + 14}" r="4.2" fill="#38bdf8" class="anim-pulse"/>`
    : ''
  const modelTextHtml = modelLabel
    ? `<text x="456" y="${boxTop + 72}" fill="#94a3b8" font-size="9.5">${escapeHtml(modelLabel)}</text>`
    : ''

  let nextY = boxBottom + 14
  let skillsSvgHtml = ''
  if (skills.length > 0) {
    skillsSvgHtml = renderSvgSkillPills(skills, 320, nextY, 560, {
      centered: true,
      maxCharsPerPill: 28,
      fontSize: 9.5
    })
    nextY += 25
  }

  let activitySvgHtml = ''
  if (activityLine) {
    activitySvgHtml = `<text x="320" y="${nextY + 11}" text-anchor="middle" fill="#7dd3fc" font-size="11" font-weight="500">▸ ${escapeHtml(activityLine)}</text>`
    nextY += 22
  }

  let wsCaptionHtml = ''
  if (wsLine) {
    const captionY = skills.length > 0 || activityLine || modelLabel ? nextY + 12 : 158
    wsCaptionHtml = `<text x="320" y="${captionY}" text-anchor="middle" fill="#64748b" font-size="10.5">${escapeHtml(wsLine)}</text>`
    nextY = Math.max(nextY + 22, captionY + 16)
  }

  const height = Math.max(wsLine ? 174 : 158, nextY + 8)
  const lineY1 = boxTop + 31
  const lineY2 = boxTop + 51

  return [
    `<svg class="flow-stage-svg" viewBox="0 0 640 ${height}" role="img" aria-label="Solo mode: direct chat between You and Single agent">`,
    '<defs>',
    `<marker id="${p}-arr-gray" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">`,
    '<path d="M 1 2 L 9 5 L 1 8 z" fill="#94a3b8"/>',
    '</marker>',
    '</defs>',
    `<rect x="56" y="${boxTop}" width="174" height="${boxH}" rx="12" fill="rgba(148,163,184,0.08)" stroke="rgba(148,163,184,0.35)" stroke-width="1.5"/>`,
    `<text x="143" y="${boxTop + 34}" text-anchor="middle" fill="currentColor" font-size="14" font-weight="700">You</text>`,
    `<text x="143" y="${boxTop + 56}" text-anchor="middle" fill="#94a3b8" font-size="11">Direct chat</text>`,
    `<line x1="238" y1="${lineY1}" x2="394" y2="${lineY1}" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    `<line x1="394" y1="${lineY2}" x2="238" y2="${lineY2}" stroke="#94a3b8" stroke-width="2" marker-end="url(#${p}-arr-gray)"/>`,
    `<text x="316" y="${lineY1 - 9}" text-anchor="middle" fill="#94a3b8" font-size="10.5">prompt</text>`,
    `<text x="316" y="${lineY2 + 17}" text-anchor="middle" fill="#94a3b8" font-size="10.5">reply</text>`,
    `<rect x="402" y="${boxTop}" width="182" height="${boxH}" rx="12" fill="${agentFill}" stroke="${agentStroke}" stroke-width="1.5"/>`,
    workingDotHtml,
    renderBeeSvgGroup('solo-agent', 'worker', 432, boxTop + Math.round(boxH / 2), 26, {
      activeDot: isWorking
    }),
    `<text x="456" y="${boxTop + 34}" fill="currentColor" font-size="13.5" font-weight="700">Single agent</text>`,
    `<text x="456" y="${boxTop + 55}" fill="${agentSubColor}" font-size="11" font-weight="${isWorking ? '600' : '400'}">${escapeHtml(agentSubText)}</text>`,
    modelTextHtml,
    skillsSvgHtml,
    activitySvgHtml,
    wsCaptionHtml,
    '</svg>'
  ].join('')
}

/**
 * Renders a crisp, readable HTML+SVG Solo mode diagram designed for narrow
 * sidebars (`< 440px`, down to `219px`): native HTML cards + pure SVG vertical connector.
 */
export function renderSoloDiagramCompactHtml(options?: SoloCompactDiagramOptions): string {
  const wsName = options?.workspaceName?.trim() || ''
  const solo = options?.soloActivity ?? null
  const isWorking = Boolean(solo?.isWorking)
  const modelLabel = solo ? formatModelLabel(solo.model || '') : ''
  const skillsHtml = solo ? renderSkillBadgesHtml(solo.activeSkills, 3) : ''
  // Defense in depth: only render live currentActivity while actively working
  const activityHtml =
    solo && isWorking ? renderActivityLineHtml(solo.currentActivity, 72) : ''
  const agentSub = isWorking ? 'Working now' : 'Direct chat'
  const wsCaption = wsName
    ? `<div class="compact-flow-caption" title="${escapeHtml(wsName)}">${escapeHtml(truncateLine(wsName, 44))}</div>`
    : ''

  return [
    '<div class="compact-flow-root is-solo" role="region" aria-label="Solo mode: direct chat between You and Single agent">',
    '<div class="compact-flow-node is-solo-user">',
    '<div class="compact-node-top">',
    '<span class="compact-node-title">You</span>',
    '<span class="compact-node-sub">Direct chat</span>',
    '</div>',
    '</div>',
    '<div class="compact-flow-connector">',
    renderVerticalDualArrowSvg('#94a3b8', '#94a3b8'),
    '<div class="compact-connector-meta">',
    '<span class="compact-connector-pills"><span class="compact-dir-badge is-neutral">↓ prompt</span><span class="compact-dir-badge is-neutral">↑ reply</span></span>',
    '</div>',
    '</div>',
    `<div class="compact-flow-node is-solo-agent${isWorking ? ' is-working' : ''}">`,
    '<div class="compact-node-top">',
    `<span class="compact-node-avatar">${renderBeeAvatarSvg('solo-agent', 'worker', {
      size: 22,
      activeDot: isWorking
    })}</span>`,
    '<div class="compact-node-heading">',
    '<span class="compact-node-title">Single agent</span>',
    `<span class="compact-node-sub">${escapeHtml(agentSub)}</span>`,
    '</div>',
    '</div>',
    modelLabel
      ? `<div class="compact-node-meta"><span class="model-badge" title="${escapeHtml(modelLabel)}">${escapeHtml(modelLabel)}</span></div>`
      : '',
    skillsHtml,
    activityHtml,
    '</div>',
    wsCaption,
    '</div>'
  ].join('')
}
