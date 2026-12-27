// Thin compatibility barrel re-exporting Solo, Parallel, and Swarm flow diagram
// renderers and shared agent helpers. Keeps 100% export compatibility with callers.
export type {
  ClassifiedParallelItem,
  ParallelCompactDiagramOptions,
  ParallelDiagramOptions,
  ParallelDiagramResult,
  RectBox,
  SoloCompactDiagramOptions,
  SoloDiagramOptions,
  SwarmCompactDiagramOptions,
  SwarmCycleDiagramOptions,
  SwarmCycleDiagramResult
} from './diagrams/common'
export {
  compactModelLabel,
  evalQuadBezier,
  formatCompactPhaseLabel,
  isSwarmWorkerActive,
  rectOverlapArea,
  renderSvgSkillPills,
  renderVerticalDualArrowSvg,
  sanitizeIdPrefix,
  sortParallelItems,
  wrapTwoLines
} from './diagrams/common'
export { renderSoloDiagramCompactHtml, renderSoloDiagramSvg } from './diagrams/solo'
export { renderParallelDiagramCompactHtml, renderParallelDiagramSvg } from './diagrams/parallel'
export {
  renderSwarmCycleDiagramCompactHtml,
  renderSwarmCycleDiagramSvg
} from './diagrams/swarm-cycle'
export {
  BROADCAST_TARGETS,
  formatActivitySnippet,
  getPlanTaskSafe,
  isOrchestratorOrCoordinator,
  normalizeSkills,
  phaseOrderWeight,
  renderActivityLineHtml,
  renderSkillBadgesHtml,
  truncateLine
} from './shared/agent-utils'
