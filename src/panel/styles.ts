export const PANEL_STYLES = `
:root {
  color-scheme: dark;
  --agy-green: #4ade80;
  --agy-green-soft: color-mix(in srgb, #22c55e 14%, transparent);
  --agy-blue: #60a5fa;
  --agy-blue-soft: color-mix(in srgb, #3b82f6 15%, transparent);
  --agy-amber: #fbbf24;
  --agy-amber-soft: color-mix(in srgb, #f59e0b 15%, transparent);
  --agy-red: var(--orca-destructive, #f87171);
  --agy-red-soft: color-mix(in srgb, var(--orca-destructive, #ef4444) 15%, transparent);
  --agy-surface: color-mix(in srgb, var(--orca-card, #181b22) 86%, var(--orca-background, #111318));
  --agy-border: var(--orca-border, rgba(148, 163, 184, 0.16));
  --agy-muted: var(--orca-muted-foreground, #8b949e);
  --agy-mono: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
}

html.light,
html[data-theme="light"] {
  color-scheme: light;
  --agy-green: #16a34a;
  --agy-green-soft: color-mix(in srgb, #16a34a 12%, transparent);
  --agy-blue: #2563eb;
  --agy-blue-soft: color-mix(in srgb, #2563eb 11%, transparent);
  --agy-amber: #b45309;
  --agy-amber-soft: color-mix(in srgb, #d97706 12%, transparent);
  --agy-red: var(--orca-destructive, #dc2626);
  --agy-red-soft: color-mix(in srgb, var(--orca-destructive, #dc2626) 11%, transparent);
  --agy-surface: var(--orca-card, #f8fafc);
  --agy-border: var(--orca-border, rgba(15, 23, 42, 0.12));
  --agy-muted: var(--orca-muted-foreground, #64748b);
}

*, *::before, *::after {
  box-sizing: border-box;
}

html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow-x: hidden;
  background: var(--orca-background, #111318);
  color: var(--orca-foreground, #e6edf3);
  font-family: var(--orca-font-sans, system-ui, -apple-system, BlinkMacSystemFont, sans-serif);
  font-size: 12px;
  line-height: 1.45;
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
select:focus-visible,
[tabindex="0"]:focus-visible {
  outline: 1.5px solid var(--agy-blue);
  outline-offset: 1px;
}

.is-hidden {
  display: none !important;
}

.panel-shell {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100vh;
  min-width: 0;
  max-width: 100%;
  overflow-x: hidden;
}

/* Header: clean single row + underline tabs */
.panel-header {
  position: relative;
  z-index: 30;
  background: var(--orca-background, #111318);
  flex-shrink: 0;
}

.header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px 6px;
  min-width: 0;
}

.header-title-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  padding: 2px 4px;
  margin-left: -4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--orca-foreground);
  font-size: 13px;
  font-weight: 600;
  text-align: left;
  transition: background 120ms ease;
}

.header-title-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.header-title-btn:disabled {
  cursor: default;
}

.header-title-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-chevron {
  font-size: 10px;
  color: var(--agy-muted);
  flex-shrink: 0;
}

.header-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.header-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  white-space: nowrap;
}

.header-status .status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.header-status.is-live {
  color: var(--agy-green);
}

.header-status.is-live .status-dot {
  animation: pulse-dot 2s ease-in-out infinite;
}

.header-status.is-finished {
  color: var(--agy-blue);
}

.run-kind-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 32%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
  flex-shrink: 0;
}

.run-kind-tag svg,
.run-kind-pill svg {
  flex-shrink: 0;
  display: block;
}

.run-kind-tag.is-swarm,
.run-kind-pill.is-swarm {
  border-color: color-mix(in srgb, var(--agy-amber) 34%, transparent);
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.run-kind-tag.is-parallel,
.run-kind-pill.is-parallel {
  border-color: color-mix(in srgb, var(--agy-blue) 32%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.run-kind-tag.is-solo {
  border-color: var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
  color: var(--agy-muted);
}

.run-kind-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 28%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.5;
  white-space: nowrap;
  flex-shrink: 0;
}

.icon-ghost-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--agy-muted);
  flex-shrink: 0;
  transition: color 120ms ease, background 120ms ease;
}

.icon-ghost-btn:hover:not(:disabled) {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.icon-ghost-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.icon-ghost-btn.is-spinning svg {
  animation: spin 0.85s linear infinite;
}

/* Swarm switcher popover */
.swarm-popover {
  position: absolute;
  top: 40px;
  left: 10px;
  right: 10px;
  max-height: 320px;
  overflow-y: auto;
  background: var(--orca-card, #161920);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.38);
  padding: 6px;
  z-index: 60;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.popover-group-label {
  font-size: 10px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--agy-muted);
  padding: 6px 8px 3px;
}

.popover-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--orca-foreground);
  text-align: left;
  font-size: 11.5px;
  transition: background 100ms ease;
}

.popover-item:hover {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.popover-item.is-selected {
  background: color-mix(in srgb, var(--orca-foreground) 10%, transparent);
  font-weight: 600;
}

.popover-item.is-return-live {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-weight: 600;
}

.popover-item.is-return-live:hover {
  background: color-mix(in srgb, var(--agy-blue) 22%, transparent);
}

/* Global persistent bar when viewing history / manually selected run */
.history-mode-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 12px;
  border-top: 1px solid color-mix(in srgb, var(--agy-blue) 26%, var(--agy-border));
  border-bottom: 1px solid color-mix(in srgb, var(--agy-blue) 26%, var(--agy-border));
  background: var(--agy-blue-soft);
  font-size: 11px;
}

.history-mode-bar .history-return-btn {
  border-color: color-mix(in srgb, var(--agy-blue) 50%, var(--agy-border));
  background: var(--orca-card, #161920);
  color: var(--agy-blue);
  font-weight: 600;
  height: 22px;
  padding: 0 8px;
  white-space: nowrap;
}

.history-mode-bar .history-return-btn:hover {
  background: color-mix(in srgb, var(--agy-blue) 18%, var(--orca-card, #161920));
  border-color: var(--agy-blue);
  color: var(--orca-foreground);
}

.popover-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--agy-muted);
  flex-shrink: 0;
}

.popover-dot.is-live {
  background: var(--agy-green);
}

.popover-item-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popover-item-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.popover-divider {
  height: 1px;
  background: var(--agy-border);
  margin: 4px 2px;
}

.popover-footer-btn {
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  text-align: left;
  transition: color 100ms ease, background 100ms ease;
}

.popover-footer-btn:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

/* Underline top-level tab bar (scrollable without cut-off down to 219px) */
.tabs-bar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 12px;
  border-bottom: 1px solid var(--agy-border);
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}

.tabs-bar::-webkit-scrollbar {
  display: none;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 7px 1px 8px;
  border: none;
  border-bottom: 2px solid transparent;
  margin-bottom: -1px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 120ms ease, border-color 120ms ease;
}

@media (max-width: 300px) {
  .tabs-bar {
    gap: 8px;
    padding: 0 8px;
  }

  .tab-btn {
    padding: 6px 1px 7px;
    gap: 3px;
    font-size: 11px;
  }

  .tab-count {
    font-size: 10px;
  }

  .history-mode-bar {
    padding: 5px 8px;
  }
}

.tab-btn:hover {
  color: var(--orca-foreground);
}

.tab-btn.is-active {
  color: var(--orca-foreground);
  font-weight: 600;
  border-bottom-color: var(--orca-foreground);
}

.tab-count {
  font-size: 11px;
  color: var(--agy-muted);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.tab-btn.is-active .tab-count {
  color: var(--agy-muted);
}

/* Mode selector bar inside Now ([ Flow | Room | Hive ]) */
.agora-mode-bar {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
}

.agora-mode-switch {
  display: flex;
  width: 100%;
}

.agora-mode-switch .seg-btn {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Main scroll container */
.panel-main {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.view-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.surface-card {
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  padding: 11px 12px;
  min-width: 0;
}

.section-label {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
  margin: 0 0 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* Banners */
.banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 11.5px;
}

.banner.is-error {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.banner.is-warn {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.banner-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

/* Overview: Compact Goal Strip */
.overview-goal-strip {
  padding: 8px 11px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.overview-goal-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

.overview-goal-label-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.overview-goal-label {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
}

.overview-goal-counter {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.goal-title {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  line-height: 1.32;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.goal-line {
  margin: 0;
  font-size: 11px;
  color: var(--agy-muted);
  line-height: 1.38;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.running-alert-group {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.alert-badge-btn {
  border: none;
  border-radius: 999px;
  padding: 1px 6px;
  font-size: 9.5px;
  font-weight: 600;
  transition: filter 120ms ease;
}

.alert-badge-btn.is-escalate {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.alert-badge-btn.is-stall {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.alert-badge-btn:hover {
  filter: brightness(1.12);
}

/* Overview: Inline Visual Graph Card */
.overview-graph-card {
  padding: 8px 10px 9px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.overview-graph-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.overview-graph-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
}

.overview-graph-sub {
  font-size: 10.5px;
  font-weight: 500;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
}

.overview-graph-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

/* Architecture Flow Diagrams (Solo / Parallel / Swarm / Hybrid) */
.flow-diagram-box {
  background: color-mix(in srgb, var(--orca-background, #0d1016) 82%, transparent);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  padding: 8px;
  overflow: hidden;
  width: 100%;
}

.flow-diagram-box.is-compact {
  padding: 7px;
  overflow: visible;
}

.diagram-zoom-btn {
  min-width: 24px;
  padding: 0 6px;
  font-size: 12px;
  line-height: 1;
}

.compact-flow-root {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.compact-flow-node {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 8px 9px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--orca-foreground);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

button.compact-flow-node:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 58%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.compact-flow-node.is-orchestrator {
  border-color: color-mix(in srgb, var(--agy-amber) 45%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-amber) 9%, var(--agy-surface));
}

button.compact-flow-node.is-orchestrator:hover {
  border-color: var(--agy-amber);
}

.compact-flow-node.is-parallel,
.compact-flow-node.is-swarm {
  border-left-width: 3px;
}

.compact-flow-node.is-working {
  border-left-color: var(--agy-blue);
}

.compact-flow-node.is-waiting {
  border-left-color: var(--agy-amber);
}

.compact-flow-node.is-done {
  border-left-color: var(--agy-green);
}

.compact-flow-node.is-unknown {
  border-left-color: var(--agy-muted);
}

.compact-node-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  width: 100%;
}

.compact-node-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.compact-node-heading {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}

.compact-node-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-node-sub {
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.compact-node-status {
  margin-left: auto;
  flex-shrink: 0;
}

.compact-node-brief {
  font-size: 11.5px;
  line-height: 1.38;
  color: var(--orca-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  overflow-wrap: anywhere;
}

.compact-node-activity {
  font-size: 10.5px;
  line-height: 1.35;
  color: #7dd3fc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  max-width: 100%;
  margin-top: 1px;
}

html.light .compact-node-activity,
html[data-theme="light"] .compact-node-activity {
  color: #0369a1;
}

.skill-badges-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  margin-top: 2px;
}

.skill-badge {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, #818cf8 38%, var(--agy-border));
  background: color-mix(in srgb, #6366f1 14%, transparent);
  color: #a5b4fc;
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

html.light .skill-badge,
html[data-theme="light"] .skill-badge {
  border-color: color-mix(in srgb, #4f46e5 32%, var(--agy-border));
  background: color-mix(in srgb, #4f46e5 10%, transparent);
  color: #4338ca;
}

.compact-flow-node.is-solo-agent.is-working {
  border-color: color-mix(in srgb, var(--agy-blue) 58%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-blue) 8%, var(--agy-surface));
}

.compact-node-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.compact-node-handle {
  font-size: 10.5px;
  color: var(--agy-muted);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.compact-node-seq {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.compact-flow-connector {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 6px;
  min-width: 0;
}

.compact-flow-connector.is-cycle {
  justify-content: center;
  gap: 6px;
  padding: 1px 4px;
}

.compact-connector-svg {
  display: block;
  flex-shrink: 0;
}

.compact-connector-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}

.compact-connector-pills {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.compact-connector-note {
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.3;
  word-break: break-word;
}

.compact-dir-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
  flex-shrink: 0;
}

.compact-dir-badge.is-brief {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  border: 1px solid color-mix(in srgb, var(--agy-blue) 35%, transparent);
}

.compact-dir-badge.is-delivery {
  background: var(--agy-green-soft);
  color: var(--agy-green);
  border: 1px solid color-mix(in srgb, var(--agy-green) 38%, transparent);
}

.compact-dir-badge.is-neutral {
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  color: var(--agy-muted);
  border: 1px solid var(--agy-border);
}

.compact-cycle-symbol {
  font-size: 12px;
  font-weight: 700;
  color: var(--agy-amber);
}

.compact-flow-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.compact-mural-bar {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-amber) 42%, transparent);
  background: color-mix(in srgb, var(--agy-amber) 9%, var(--agy-surface));
  min-width: 0;
}

.compact-mural-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
}

.compact-mural-title {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  color: var(--agy-amber);
}

.compact-mural-sub {
  font-size: 10.5px;
  color: var(--orca-foreground);
}

.compact-exchange-chips {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.compact-exchange-chip {
  display: block;
  width: 100%;
  padding: 4px 7px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 38%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-background, #111318) 70%, transparent);
  color: var(--agy-blue);
  font-size: 10.5px;
  font-weight: 600;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: border-color 120ms ease, background 120ms ease;
}

.compact-exchange-chip:hover {
  border-color: var(--agy-blue);
  background: var(--agy-blue-soft);
}

.compact-exchange-chip.is-bidir {
  color: var(--agy-amber);
  border-color: color-mix(in srgb, var(--agy-amber) 45%, var(--agy-border));
}

.compact-exchange-chip.is-bidir:hover {
  border-color: var(--agy-amber);
  background: var(--agy-amber-soft);
}

.compact-exchange-chip.is-done {
  color: var(--agy-green);
  border-color: color-mix(in srgb, var(--agy-green) 45%, var(--agy-border));
}

.compact-exchange-chip.is-done:hover {
  border-color: var(--agy-green);
  background: var(--agy-green-soft);
}

.compact-cycle-rail {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding-left: 16px;
  margin-left: 4px;
  border-left: 2px solid color-mix(in srgb, var(--agy-amber) 60%, var(--agy-blue));
  min-width: 0;
}

.compact-rail-item {
  position: relative;
  display: flex;
  align-items: stretch;
  min-width: 0;
}

.compact-rail-mark {
  position: absolute;
  left: -24px;
  top: 12px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--orca-background, #111318);
  border: 1px solid color-mix(in srgb, var(--agy-amber) 55%, var(--agy-blue));
  color: var(--agy-amber);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1;
}

.compact-flow-legend {
  padding-top: 5px;
  border-top: 1px solid color-mix(in srgb, var(--agy-border) 75%, transparent);
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.35;
}

.compact-flow-empty {
  padding: 10px 8px;
  border-radius: 7px;
  border: 1px dashed var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  text-align: center;
}

.compact-wave-summary {
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-green) 42%, var(--agy-border));
  background: var(--agy-green-soft);
  color: var(--agy-green);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.38;
  text-align: center;
}

.wave-pills-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 6px;
}

.wave-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-green) 42%, var(--agy-border));
  background: var(--agy-green-soft);
  color: var(--agy-green);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.35;
  transition: border-color 120ms ease, background 120ms ease, color 120ms ease;
}

.wave-pill-btn:hover {
  border-color: var(--agy-green);
  background: color-mix(in srgb, var(--agy-green) 22%, transparent);
}

.wave-pill-btn.is-expanded {
  border-color: var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  color: var(--agy-muted);
}

.wave-pill-btn.is-expanded:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, var(--agy-border));
}

.wave-history-link {
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 10.5px;
  font-weight: 500;
  transition: color 120ms ease, background 120ms ease;
}

.wave-history-link:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
}

.history-mode-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 32%, var(--agy-border));
  background: var(--agy-blue-soft);
  font-size: 11px;
}

.history-mode-text {
  color: var(--agy-blue);
  font-weight: 600;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-return-btn {
  flex-shrink: 0;
}

.overview-footer-links {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.overview-history-link-btn {
  width: 100%;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}

.overview-history-link-btn:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.compact-flow-caption {
  font-size: 10.5px;
  color: var(--agy-muted);
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.diagram-modal-dialog {
  width: 100%;
  max-width: 720px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--orca-card, #161920);
  min-width: 0;
}

.diagram-modal-scroll {
  overflow: auto;
  max-height: 74vh;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-background, #0d1016) 85%, transparent);
  padding: 8px;
  -webkit-overflow-scrolling: touch;
}

.diagram-modal-canvas {
  min-width: 620px;
}

.flow-stage-svg {
  display: block;
  width: 100%;
  height: auto;
}

.flow-node-hit,
.flow-edge-hit {
  cursor: pointer;
  transition: opacity 120ms ease, filter 120ms ease;
}

.flow-node-hit:hover,
.flow-edge-hit:hover {
  filter: brightness(1.12);
}

.flow-legend-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 10px;
  padding-top: 7px;
  border-top: 1px solid color-mix(in srgb, var(--agy-border) 75%, transparent);
  font-size: 10.5px;
  color: var(--agy-muted);
}

.flow-legend-items {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}

.flow-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.flow-swatch {
  width: 14px;
  height: 2px;
  border-radius: 2px;
  display: inline-block;
  flex-shrink: 0;
}

.flow-legend-latest {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hybrid-layer-switch {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  border: 1px solid var(--agy-border);
  gap: 2px;
  flex-shrink: 0;
}

.hybrid-layer-pill {
  border: none;
  background: transparent;
  color: var(--agy-muted);
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease;
}

.hybrid-layer-pill:hover {
  color: var(--orca-foreground);
}

.hybrid-layer-pill.is-on-swarm {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.hybrid-layer-pill.is-on-parallel {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.solo-diagram-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.solo-diagram-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.solo-diagram-title-row {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.anim-flow {
  stroke-dasharray: 6 6;
  animation: flow-dash-down 1.1s linear infinite;
}

.anim-pulse {
  animation: flow-pulse-ring 1.5s ease-in-out infinite;
}

html.is-page-hidden .anim-flow,
html.is-page-hidden .anim-pulse {
  animation: none !important;
}

@media (prefers-reduced-motion: reduce) {
  .anim-flow,
  .anim-pulse,
  .header-status.is-live .status-dot,
  .agent-status-dot.is-working {
    animation: none !important;
  }
}

/* Overview: Readable Agent / Task Rows */
.overview-section {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.overview-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.overview-section-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
}

.overview-section-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.agent-task-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.agent-task-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  border-left: 3px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.agent-task-row:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.agent-task-row.is-working {
  border-left-color: var(--agy-blue);
}

.agent-task-row.is-waiting {
  border-left-color: var(--agy-amber);
}

.agent-task-row.is-done {
  border-left-color: var(--agy-green);
}

.agent-task-row.is-unknown {
  border-left-color: var(--agy-muted);
}

.agent-task-avatar {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  margin-top: 1px;
}

.agent-status-dot {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 1.5px solid var(--agy-surface);
}

.agent-status-dot.is-working {
  background: var(--agy-blue);
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.agent-status-dot.is-waiting {
  background: var(--agy-amber);
}

.agent-status-dot.is-done {
  width: 12px;
  height: 12px;
  background: var(--agy-green);
  color: #052e16;
}

html.light .agent-status-dot.is-done,
html[data-theme="light"] .agent-status-dot.is-done {
  color: #ffffff;
}

.agent-status-dot.is-unknown {
  background: var(--agy-muted);
}

.agent-task-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.agent-task-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 7px;
  min-width: 0;
}

.agent-task-title {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.38;
  color: var(--orca-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.agent-task-meta-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
  flex-wrap: wrap;
}

.agent-task-handle {
  font-size: 10.5px;
  color: var(--agy-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 150px;
}

.overview-show-all-btn {
  width: 100%;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px dashed var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  text-align: center;
  transition: color 120ms ease, border-color 120ms ease, background 120ms ease;
}

.overview-show-all-btn:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.model-badge {
  display: inline-block;
  max-width: 160px;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--agy-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.progress-working-count {
  color: var(--agy-blue);
  font-weight: 600;
}

.worker-pill-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 7px 2px 5px;
  border-radius: 999px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--orca-foreground);
  font-size: 11px;
  font-weight: 500;
  max-width: 140px;
  flex-shrink: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.worker-pill-btn:hover {
  border-color: var(--agy-blue);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.worker-pill-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Overview: Threads */
.threads-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thread-card {
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  border-radius: 8px;
  overflow: hidden;
  transition: border-color 120ms ease;
}

.thread-card:hover {
  border-color: color-mix(in srgb, var(--orca-foreground) 22%, transparent);
}

.thread-card-btn {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  background: transparent;
  text-align: left;
}

.thread-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
}

.thread-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thread-status {
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
  flex-shrink: 0;
}

.thread-status.is-done {
  color: var(--agy-green);
}

.thread-status.is-moving {
  color: var(--agy-blue);
}

.thread-goal {
  margin: 0;
  font-size: 11px;
  color: var(--agy-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.thread-bar-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.thread-track {
  flex: 1;
  height: 3px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--orca-foreground) 11%, transparent);
  overflow: hidden;
}

.thread-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--agy-blue);
  transition: width 220ms ease;
}

.thread-fill.is-done {
  background: var(--agy-green);
}

.thread-count {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.thread-members-drawer {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  padding: 0 12px 10px;
}

/* Overview: Coordinator card */
.coord-card-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  transition: border-color 120ms ease;
}

.coord-card-btn:hover {
  border-color: color-mix(in srgb, var(--orca-foreground) 24%, transparent);
}

.coord-card-body {
  flex: 1;
  min-width: 0;
}

.coord-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.coord-card-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.coord-card-snippet {
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: 2px;
}

/* Screenshots Timeline (only rendered when > 0) */
.screenshots-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  gap: 8px;
}

.screenshot-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--agy-border);
  border-radius: 7px;
  padding: 5px;
  background: var(--agy-surface);
  min-width: 0;
}

.screenshot-thumb-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  aspect-ratio: 16 / 10;
  padding: 0;
  border: none;
  border-radius: 4px;
  overflow: hidden;
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

.screenshot-thumb {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.screenshot-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 6px;
  font-size: 10px;
  color: var(--agy-muted);
  text-align: center;
}

.screenshot-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10px;
  color: var(--agy-muted);
}

.screenshot-agent {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.screenshot-caption {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Search inputs */
.search-bar-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.search-box {
  flex: 1;
  min-width: 0;
  position: relative;
  display: flex;
  align-items: center;
}

.search-box-icon {
  position: absolute;
  left: 9px;
  display: inline-flex;
  color: var(--agy-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 30px;
  padding: 0 10px 0 28px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--orca-foreground);
  font-size: 12px;
}

.search-input::placeholder {
  color: var(--agy-muted);
}

.filter-icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--agy-muted);
  flex-shrink: 0;
  transition: color 120ms ease, border-color 120ms ease;
}

.filter-icon-btn:hover,
.filter-icon-btn[aria-expanded="true"] {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--orca-foreground) 26%, transparent);
}

.filter-icon-btn.has-active::after {
  content: '';
  position: absolute;
  top: 5px;
  right: 5px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--agy-blue);
}

.active-filter-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.removable-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 40%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 11px;
  font-weight: 500;
}

.filter-drawer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
}

.filter-chips-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  transition: border-color 120ms ease, color 120ms ease, background 120ms ease;
}

.filter-chip:hover {
  color: var(--orca-foreground);
  border-color: color-mix(in srgb, var(--orca-foreground) 28%, transparent);
}

.filter-chip.is-active {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, transparent);
  font-weight: 500;
}

.filter-drawer-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--agy-border);
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  border: 1px solid var(--agy-border);
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  transition: color 120ms ease, background 120ms ease, border-color 120ms ease;
}

.mini-btn:hover {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
}

.mini-btn[aria-pressed="true"] {
  color: var(--agy-blue);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, transparent);
  background: var(--agy-blue-soft);
}

/* Board Messages: clean divided feed */
.board-feed {
  display: flex;
  flex-direction: column;
}

.board-msg {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 2px;
  border-bottom: 1px solid var(--agy-border);
  min-width: 0;
  transition: background 260ms ease;
}

.board-msg:last-child {
  border-bottom: none;
}

.board-msg.is-flash {
  background: var(--agy-blue-soft);
  border-radius: 6px;
}

.board-msg-avatar {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
}

.board-msg-content {
  flex: 1;
  min-width: 0;
}

.board-msg-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
  min-width: 0;
}

.board-msg-route {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  flex-wrap: wrap;
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.board-msg-arrow {
  color: var(--agy-muted);
  font-weight: 400;
}

.board-msg-author-btn {
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  font-weight: 600;
  color: var(--orca-foreground);
}

.board-msg-author-btn:hover {
  color: var(--agy-blue);
}

.board-msg-target-btn {
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  font-weight: 500;
  color: var(--agy-muted);
}

.board-msg-target-btn:hover {
  color: var(--agy-blue);
}

.board-msg-meta {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex-shrink: 0;
}

.kind-tag {
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 9.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
}

.kind-tag.is-done {
  background: var(--agy-green-soft);
  color: var(--agy-green);
}

.kind-tag.is-stall {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.kind-tag.is-escalate {
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.msg-body {
  font-size: 12px;
  line-height: 1.5;
  color: color-mix(in srgb, var(--orca-foreground) 90%, transparent);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.msg-body.is-collapsed {
  position: relative;
  max-height: 136px;
  overflow: hidden;
  -webkit-mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 66%, transparent 100%);
}

.msg-body .md-p {
  margin: 0 0 5px;
}

.msg-body .md-p:last-child {
  margin-bottom: 0;
}

.msg-body .md-heading {
  font-weight: 600;
  margin: 5px 0 3px;
  color: var(--orca-foreground);
}

.msg-body .md-h1 { font-size: 13px; }
.msg-body .md-h2 { font-size: 12.5px; }
.msg-body .md-h3 { font-size: 12px; }

.msg-body .md-list {
  margin: 3px 0 5px;
  padding-left: 16px;
}

.msg-body .md-list li {
  margin: 2px 0;
}

.msg-body .md-code-block {
  margin: 5px 0;
  padding: 7px 9px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--orca-foreground) 6%, transparent);
  border: 1px solid var(--agy-border);
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
  overflow-x: auto;
  white-space: pre;
}

.tok-code {
  padding: 1px 4px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
  font-family: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11px;
}

.tok-mention,
.tok-seq {
  display: inline;
  padding: 0 3px;
  border: none;
  border-radius: 4px;
  background: transparent;
  font: inherit;
  font-weight: 500;
  color: var(--agy-blue);
}

.tok-mention:hover,
.tok-seq:hover {
  background: var(--agy-blue-soft);
}

.msg-expand-btn {
  margin-top: 4px;
  padding: 0;
  border: none;
  background: transparent;
  font-size: 11px;
  font-weight: 500;
  color: var(--agy-muted);
}

.msg-expand-btn:hover {
  color: var(--orca-foreground);
}

.new-msgs-btn {
  position: sticky;
  bottom: 10px;
  align-self: center;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 45%, transparent);
  background: var(--orca-card, #181c24);
  color: var(--agy-blue);
  font-size: 11px;
  font-weight: 600;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

/* Members */
.members-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.members-group-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 2px 0;
  border: none;
  background: transparent;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--agy-muted);
  text-align: left;
}

.members-group-toggle:hover {
  color: var(--orca-foreground);
}

.member-item {
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  overflow: hidden;
}

.member-row-btn {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 11px;
  border: none;
  background: transparent;
  text-align: left;
  transition: background 120ms ease;
}

.member-row-btn:hover {
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.member-avatar-col {
  flex-shrink: 0;
  margin-top: 1px;
}

.member-info-col {
  flex: 1;
  min-width: 0;
}

.member-top-line {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.member-name-wrap {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.member-handle {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.member-subrole {
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
}

.member-subrole.is-working {
  color: var(--agy-blue);
  font-weight: 500;
}

.member-subrole.is-waiting {
  color: var(--agy-amber);
  font-weight: 500;
}

.member-right-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.member-snippet {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--agy-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

/* Details tab: telemetry strip + structured IN / NOW / OUT / DISCUSSING agent cards */
.details-telemetry-strip {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  min-width: 0;
}

.telemetry-pills-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.telemetry-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 999px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--agy-muted);
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.telemetry-pill.is-primary {
  color: var(--orca-foreground);
  font-weight: 600;
}

button.telemetry-pill.is-clickable:hover {
  color: var(--agy-blue);
  border-color: color-mix(in srgb, var(--agy-blue) 45%, var(--agy-border));
  background: var(--agy-blue-soft);
}

.telemetry-chip.is-error {
  border-color: color-mix(in srgb, var(--agy-red) 42%, var(--agy-border));
  background: var(--agy-red-soft);
  color: var(--agy-red);
  font-weight: 600;
}

.telemetry-chip.is-wait {
  border-color: color-mix(in srgb, var(--agy-amber) 42%, var(--agy-border));
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
  font-weight: 600;
}

.telemetry-models-line {
  font-size: 10.5px;
  color: var(--agy-muted);
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.details-cards-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.detail-card {
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  border-left: 3px solid var(--agy-border);
  background: var(--agy-surface);
  overflow: hidden;
  min-width: 0;
}

.detail-card.is-working {
  border-left-color: var(--agy-blue);
}

.detail-card.is-waiting {
  border-left-color: var(--agy-amber);
}

.detail-card.is-done {
  border-left-color: var(--agy-green);
}

.detail-card.is-unknown {
  border-left-color: var(--agy-muted);
}

.detail-card.is-coordinator {
  border-left-color: var(--agy-amber);
  background: color-mix(in srgb, var(--agy-amber) 5%, var(--agy-surface));
}

.detail-card-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 9px 10px 7px;
  border: none;
  background: transparent;
  text-align: left;
  min-width: 0;
  transition: background 120ms ease;
}

.detail-card-head:hover {
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
}

.detail-card-avatar {
  flex-shrink: 0;
  margin-top: 1px;
}

.detail-card-head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.detail-card-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.detail-card-name {
  font-size: 12px;
  font-weight: 600;
  color: var(--orca-foreground);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-card-chevron {
  margin-left: auto;
  font-size: 10px;
  color: var(--agy-muted);
  flex-shrink: 0;
}

.detail-card-sub-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  min-width: 0;
}

.detail-usage-pill {
  display: inline-block;
  max-width: 100%;
  padding: 1px 6px;
  border-radius: 4px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 4%, transparent);
  color: var(--agy-muted);
  font-size: 10px;
  font-weight: 500;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-alert-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 0 10px 7px;
  min-width: 0;
  cursor: pointer;
}

.detail-alert-badge {
  display: inline-block;
  max-width: 100%;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid transparent;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-alert-badge.is-error {
  border-color: color-mix(in srgb, var(--agy-red) 38%, var(--agy-border));
  background: var(--agy-red-soft);
  color: var(--agy-red);
}

.detail-alert-badge.is-wait {
  border-color: color-mix(in srgb, var(--agy-amber) 38%, var(--agy-border));
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
  font-variant-numeric: tabular-nums;
}

.detail-card-skills {
  padding: 0 10px 6px 42px;
}

.detail-card-fields {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 0 10px 9px;
  cursor: pointer;
  min-width: 0;
}

.detail-field-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
  line-height: 1.4;
}

.detail-field-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.04em;
  line-height: 1.65;
  flex-shrink: 0;
  margin-top: 1px;
}

.detail-field-tag.is-in,
.detail-field-tag.is-task {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.detail-field-tag.is-now {
  background: color-mix(in srgb, #38bdf8 16%, transparent);
  color: #7dd3fc;
}

html.light .detail-field-tag.is-now,
html[data-theme="light"] .detail-field-tag.is-now {
  color: #0369a1;
}

.detail-field-tag.is-out {
  background: var(--agy-green-soft);
  color: var(--agy-green);
}

.detail-field-tag.is-discussing {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.detail-field-tag.is-files {
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
  color: var(--agy-muted);
}

.detail-files-row {
  align-items: flex-start;
}

.detail-files-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1;
  min-width: 0;
}

.detail-file-chip {
  display: inline-block;
  max-width: 100%;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--agy-border);
  background: color-mix(in srgb, var(--orca-foreground) 5%, transparent);
  color: color-mix(in srgb, var(--orca-foreground) 88%, transparent);
  font-family: var(--agy-mono);
  font-size: 10px;
  line-height: 1.45;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-field-value {
  flex: 1;
  min-width: 0;
  color: color-mix(in srgb, var(--orca-foreground) 90%, transparent);
  word-break: break-word;
  overflow-wrap: anywhere;
}

.detail-field-value.is-now {
  color: #7dd3fc;
}

html.light .detail-field-value.is-now,
html[data-theme="light"] .detail-field-value.is-now {
  color: #0369a1;
}

.detail-field-value.is-out {
  color: color-mix(in srgb, var(--orca-foreground) 94%, var(--agy-green));
}

.detail-discussing-val {
  display: block;
}

.detail-discussing-route {
  font-weight: 600;
  color: var(--orca-foreground);
  margin: 0 3px 0 2px;
}

/* History tab: filter pills + 2-line run cards */
.history-filter-pills {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}

.history-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.history-run-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.history-run-card {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 5px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease, background 120ms ease;
}

.history-run-card:hover {
  border-color: color-mix(in srgb, var(--agy-blue) 55%, var(--agy-border));
  background: color-mix(in srgb, var(--orca-foreground) 4%, var(--agy-surface));
}

.history-run-card.is-selected {
  border-color: color-mix(in srgb, var(--agy-blue) 65%, var(--agy-border));
  background: color-mix(in srgb, var(--agy-blue) 9%, var(--agy-surface));
}

.history-run-top {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  min-width: 0;
  width: 100%;
}

.history-run-top .popover-dot {
  margin-top: 5px;
}

.history-run-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.35;
  color: var(--orca-foreground);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.history-current-badge {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--agy-blue) 45%, transparent);
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.55;
  white-space: nowrap;
  flex-shrink: 0;
}

.history-run-bottom {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 7px;
  padding-left: 13px;
  min-width: 0;
}

.history-run-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Inline Live Transcript Drawer */
.transcript-drawer {
  border-top: 1px solid var(--agy-border);
  padding: 9px 11px 10px;
  background: color-mix(in srgb, var(--orca-background, #111318) 55%, var(--agy-surface));
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.transcript-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.transcript-title {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--agy-muted);
}

.transcript-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.transcript-steps {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}

.transcript-steps.is-expanded {
  max-height: 440px;
}

.step-item {
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  font-size: 11px;
}

.step-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 10px;
  color: var(--agy-muted);
  margin-bottom: 3px;
}

.step-summary {
  color: var(--orca-foreground);
  white-space: pre-wrap;
  word-break: break-word;
}

.step-thinking {
  margin-top: 4px;
  padding-left: 7px;
  border-left: 2px solid var(--agy-border);
  color: var(--agy-muted);
  font-style: italic;
  white-space: pre-wrap;
  word-break: break-word;
}

/* Graph Tab: Replay Bar + Hive / Mentions */
.graph-controls {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.replay-row {
  display: flex;
  align-items: center;
  gap: 4px;
}

.replay-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 5px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 600;
  transition: color 100ms ease, background 100ms ease;
}

.replay-btn:hover:not(:disabled) {
  color: var(--orca-foreground);
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
}

.replay-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.replay-slider {
  flex: 1;
  min-width: 60px;
  height: 4px;
  accent-color: var(--agy-blue);
  cursor: pointer;
}

.replay-live-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 7px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.replay-live-btn:hover {
  color: var(--orca-foreground);
}

.replay-live-btn[aria-pressed="true"] {
  color: var(--agy-green);
}

.replay-live-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.graph-subbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.graph-posts-label {
  font-size: 11px;
  color: var(--agy-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.graph-right-tools {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.segmented-control {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--orca-foreground) 7%, transparent);
  border: 1px solid var(--agy-border);
}

.seg-btn {
  height: 21px;
  padding: 0 8px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--agy-muted);
  font-size: 11px;
  font-weight: 500;
  transition: color 100ms ease, background 100ms ease;
}

.seg-btn:hover {
  color: var(--orca-foreground);
}

.seg-btn.is-active {
  background: var(--orca-card, #1d222b);
  color: var(--orca-foreground);
  font-weight: 600;
}

.speed-select {
  height: 25px;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  color: var(--agy-muted);
  font-size: 11px;
  cursor: pointer;
}

.graph-caption {
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--agy-surface);
  border: 1px solid var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

.graph-caption:hover {
  color: var(--orca-foreground);
}

/* Hive & Mentions SVG canvas */
.graph-svg-stage {
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  padding: 10px 8px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.hive-svg,
.mentions-svg {
  width: 100%;
  max-width: 420px;
  height: auto;
  display: block;
  overflow: visible;
}

.hive-hex-poly {
  fill: color-mix(in srgb, var(--orca-background, #111318) 65%, var(--agy-surface));
  stroke: var(--agy-border);
  stroke-width: 1.4;
  transition: stroke 160ms ease, fill 160ms ease;
}

.hive-hex-poly.is-done {
  stroke: color-mix(in srgb, var(--agy-green) 72%, transparent);
}

.hive-hex-poly.is-msg {
  stroke: var(--agy-blue);
  stroke-width: 1.9;
}

.hive-hex-poly.is-center {
  fill: color-mix(in srgb, var(--orca-foreground) 4%, var(--orca-background, #111318));
}

.hive-hex-title {
  font-size: 8.5px;
  font-weight: 600;
  fill: var(--orca-foreground);
  text-anchor: middle;
}

.hive-hex-sub {
  font-size: 7.5px;
  fill: var(--agy-muted);
  text-anchor: middle;
}

.hive-member-hit {
  cursor: pointer;
}

.hive-member-hit:hover {
  filter: brightness(1.18);
}

.hive-overflow-badge {
  font-size: 7.5px;
  font-weight: 600;
  fill: var(--agy-muted);
  text-anchor: middle;
}

.hive-edge-msg {
  fill: none;
  stroke: var(--agy-blue);
  stroke-width: 1.6;
  stroke-linecap: round;
}

.hive-edge-work {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-blue) 68%, transparent);
  stroke-width: 1.4;
  stroke-dasharray: 4 3;
  stroke-linecap: round;
}

.hive-edge-wait {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-muted) 55%, transparent);
  stroke-width: 1.2;
  stroke-dasharray: 3 3;
}

.graph-legend {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
  font-size: 10.5px;
  color: var(--agy-muted);
  padding-top: 2px;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-line {
  width: 14px;
  height: 2px;
  border-radius: 1px;
  display: inline-block;
}

.legend-line.is-done { background: var(--agy-green); }
.legend-line.is-msg { background: var(--agy-blue); }
.legend-line.is-wait {
  height: 0;
  border-top: 1.5px dashed var(--agy-muted);
}

/* Mentions SVG styles */
.mentions-edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
  cursor: pointer;
}

.mentions-edge-line {
  fill: none;
  stroke: color-mix(in srgb, var(--agy-muted) 45%, transparent);
  stroke-width: 1.3;
  cursor: pointer;
}

.mentions-edge-line.is-latest {
  stroke: var(--agy-blue);
  stroke-width: 2;
}

.mentions-count-bg {
  fill: var(--orca-background, #111318);
  stroke: var(--agy-border);
  stroke-width: 0.8;
}

.mentions-count-text {
  font-size: 8px;
  font-weight: 600;
  fill: var(--orca-foreground);
  text-anchor: middle;
  dominant-baseline: central;
}

.mentions-node {
  cursor: pointer;
}

.mentions-node-ring {
  fill: color-mix(in srgb, var(--orca-background, #111318) 80%, transparent);
  stroke: var(--agy-border);
  stroke-width: 1.2;
}

.mentions-node-ring.is-working {
  stroke: var(--agy-green);
}

.mentions-node-ring.is-waiting {
  stroke: var(--agy-amber);
}

.mentions-node-label {
  font-size: 8.5px;
  font-weight: 500;
  fill: var(--orca-foreground);
  text-anchor: middle;
}

/* Status badge shared by Flow rows and compact cards */
.fanout-status-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.fanout-status-badge.is-working {
  background: var(--agy-blue-soft);
  color: var(--agy-blue);
}

.fanout-status-badge.is-waiting {
  background: var(--agy-amber-soft);
  color: var(--agy-amber);
}

.fanout-status-badge.is-done {
  background: var(--agy-green-soft);
  color: var(--agy-green);
}

.fanout-status-badge.is-unknown {
  background: color-mix(in srgb, var(--orca-foreground) 8%, transparent);
  color: var(--agy-muted);
}

/* Room view (2D canvas + replay controls) */
.room-controls {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.room-subbar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.room-mode-subtitle {
  font-size: 10.5px;
  line-height: 1.35;
  color: var(--agy-muted);
  min-width: 0;
  word-break: break-word;
}

.room-stage-wrap {
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.room-canvas {
  width: 100%;
  height: 290px;
  display: block;
  cursor: pointer;
}

.room-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-top: 1px solid var(--agy-border);
  font-size: 11px;
  color: var(--agy-muted);
  min-height: 32px;
}

.room-footer-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.room-footer-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

/* Empty & Loading states */
.empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 6px;
  padding: 26px 14px 12px;
}

.empty-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--orca-foreground);
}

.empty-sub {
  margin: 0;
  font-size: 11.5px;
  color: var(--agy-muted);
}

.empty-swarm-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.empty-swarm-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border-radius: 7px;
  border: 1px solid var(--agy-border);
  background: var(--agy-surface);
  text-align: left;
  min-width: 0;
  transition: border-color 120ms ease;
}

.empty-swarm-row:hover {
  border-color: var(--agy-blue);
}

.empty-swarm-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
}

.empty-swarm-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.empty-swarm-bottom {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  min-width: 0;
}

.empty-swarm-meta {
  font-size: 10.5px;
  color: var(--agy-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

@media (max-width: 340px) {
  .empty-swarm-row {
    flex-direction: column;
    align-items: stretch;
    gap: 5px;
    padding: 8px 9px;
  }

  .empty-swarm-top {
    align-items: flex-start;
    width: 100%;
  }

  .empty-swarm-top .popover-dot {
    margin-top: 5px;
  }

  .empty-swarm-title {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.35;
    word-break: break-word;
  }

  .empty-swarm-bottom {
    width: 100%;
    padding-left: 13px;
    justify-content: flex-start;
    flex-wrap: wrap;
    gap: 5px 6px;
  }
}

.empty-footer-link {
  align-self: center;
  border: none;
  background: transparent;
  padding: 4px 8px;
  font-size: 11px;
  color: var(--agy-muted);
}

.empty-footer-link:hover {
  color: var(--orca-foreground);
}

.muted-note {
  font-size: 11.5px;
  color: var(--agy-muted);
  padding: 8px 2px;
}

.skeleton-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-block {
  border-radius: 8px;
  background: linear-gradient(
    90deg,
    color-mix(in srgb, var(--orca-foreground) 6%, transparent) 25%,
    color-mix(in srgb, var(--orca-foreground) 12%, transparent) 50%,
    color-mix(in srgb, var(--orca-foreground) 6%, transparent) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.4s ease-in-out infinite;
}

/* Lightbox */
.lightbox-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: rgba(0, 0, 0, 0.76);
}

.lightbox-dialog {
  width: 100%;
  max-width: 520px;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid var(--agy-border);
  background: var(--orca-card, #161920);
}

.lightbox-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--agy-muted);
}

.lightbox-body {
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: auto;
  max-height: 68vh;
}

.lightbox-img {
  max-width: 100%;
  max-height: 66vh;
  border-radius: 6px;
  display: block;
}

.lightbox-caption {
  font-size: 11px;
  color: var(--agy-muted);
  word-break: break-word;
}

.bee-avatar {
  display: block;
  flex-shrink: 0;
}

@keyframes pulse-dot {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.4; transform: scale(0.85); }
}

@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

@keyframes shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

@keyframes flow-dash-down {
  from { stroke-dashoffset: 24; }
  to { stroke-dashoffset: 0; }
}

@keyframes flow-pulse-ring {
  0%, 100% { opacity: 0.92; }
  50% { opacity: 0.35; }
}
`

export function applyTheme(colorScheme: 'light' | 'dark'): void {
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(colorScheme)
  root.dataset.theme = colorScheme
}
