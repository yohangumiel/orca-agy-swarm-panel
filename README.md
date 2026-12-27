# AgY Swarm Panel (`v0.15.0`)

Live Google Antigravity (**AgY**) monitor for **`Swarm`** discussions (`/swarm`), independent **`Parallel`** subagents (`invoke_subagent`), and **`Solo`** chat state inside [Orca](https://www.onorca.dev)'s right sidebar — unified in a single clean, minimalist panel modeled on the native Antigravity Swarm Board.

> **Fork Attribution**: Maintained in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel) as a fork of [`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel), under the original [MIT License](#license).

## Features

- **Clean `Details` Telemetry Extras (`FILES`, `steps · tok`, `⚠` / `⏱ Waiting >3m`) (`v0.15.0`)**: Enriches the `Details` inspector (and `Earlier in this chat` cards in `History`) with actionable execution telemetry while keeping `Now` 100% clean:
  - **`FILES` Chips**: Lists up to 5 touched files per agent as compact, searchable monospace chips (`FILES`) that wrap cleanly in `240px` sidebars and ellipsis-truncate long paths.
  - **Steps & Token Usage (`steps · tok`)**: Displays per-agent step counts and compact token totals (`850 tok`, `78.5k tok`, `156k tok`, `1.2M tok`) on each card alongside consolidated totals across displayed agents in the `Details` telemetry strip.
  - **Error & Stall Alerts (`⚠` / `⏱ Waiting >3m`)**: Highlights agents with a recent non-zero command failure (`⚠ <summary>`) and live agents waiting `>= 3 min` (`⏱ Waiting Nm`), with matching summary chips (`⚠ N error(s)`, `⏱ N waiting >3m`) in the `Details` telemetry strip and searchable error summaries.
- **Persistent `← Back to current` Return, Rich `Details` Tab & Dedicated `History` Tab (`v0.14.0`)**: Makes inspecting past runs, current agent `IN`/`NOW`/`OUT`/`DISCUSSING` details, and full chat/workspace history effortless while keeping `Now` 100% decontaminated:
  - **Always-Visible Top Tabs (`Now | Board | Details | History`)**: Available across every mode and tailored to what matters — **`Now` · `History N`** in `Solo`, **`Now` · `Details N` · `History N`** in `Parallel`, and **`Now` · `Board N` · `Details N` · `History N`** in `Swarm` (cleanly fitting `240px` sidebars), with keyboard shortcuts `1`–`4`, `ArrowLeft`/`ArrowRight`/`Home`/`End`, and `/` to search the active tab.
  - **Global Persistent `← Back to current` Bar + Popover Return**: Whenever viewing a manually selected or historical run (`selectionMode === 'manual'`), a persistent bar (`Viewing history` / `Viewing selected run` + **`← Back to current`**) stays anchored directly below the header across **every** tab (`Now`, `Board`, `Details`, `History`, `Room`, `Hive`), paired with **`← Back to current (Auto)`** at the top of the title switcher popover (including when returning to `Solo`).
  - **Rich `Details` Tab (`IN` / `NOW` / `OUT` / `DISCUSSING` + Telemetry Extras)**: Focused strictly on the active run/current turn (or the selected historical run when inspecting past runs):
    - **Overview Telemetry Strip**: Live status counts (`X running · Y waiting · Z done`), **model mix** (`2× Gemini 4 Neon · 1× Claude Opus 5.5`), clickable Swarm board post count, `Threads` task progress, and approximate run duration (`⏱ 4m 12s`).
    - **Structured Agent Cards + Inline `Live Transcript`**: In **`Parallel`**, shows **`IN`** (task brief), **`NOW`** (`▸ currentActivity`), **`OUT`** (`deliverySummary`), and `⚡ activeSkills`; in **`Swarm`**, shows **`TASK`**, **`NOW`**, and **`DISCUSSING`** (`#seq @from → @to` preview with clickable `#seq` jump to `Board`). Clicking any agent expands its real-time **`Live Transcript`** drawer. In `Swarm`, the footer also hosts expandable **Threads** progress bars and the clickable **Screenshots** gallery.
  - **Dedicated `History` Tab & Decontaminated `Now`**: Moves all historical noise out of `Now` (so `Solo` shows only the clean `Your turn` / `Working now` diagram + a 1-line link to `History`, and active `Parallel`/`Swarm` `Now` shows only the live diagram + discreet links to `Details` and `History`). Inside **`History`**, two clean sections separate **`Earlier in this chat`** (retired Swarm workers and earlier-turn Parallel subagents with `IN`/`OUT` and inline `Live Transcript`) from **`Workspace history`** (searchable 2-line run cards with **`All` | `Swarm` | `Parallel`** filter pills and an expandable **`Other workspaces (N)`** section).
- **100% English Unified Interface (`v0.13.0`)**: Standardizes every panel label, tab, diagram, legend, status badge, filter, modal, placeholder, and ARIA label into concise, consistent English.
- **Active Skill Badges (`⚡ <skill>`) & Live Current Step (`▸ ...`) Across Solo, Parallel, Swarm & Agents (`v0.12.0`)**: Makes it immediately obvious *which skill is active* and *what step each agent is executing right now*:
  - **Live Solo Activity**: Detects when the main single-agent chat is working, updating the header status (`Working`), Solo card heading (`Working now`), active bee indicator, formatted model, up to 3 `⚡ <skill>` pills, and a live `▸ <current step>` line in both compact HTML and panoramic SVG/modal views.
  - **Skills & Current Step in `Parallel`, `Swarm`, and `Agents`**: Displays `⚡ <skill>` badges and `▸ <currentActivity>` lines on active Orchestrator, `@coordinator`, parallel subagents, and Swarm workers in both compact HTML and panoramic SVG diagrams, plus inside active cards in the `Agents` tab (all strictly XSS-escaped).
  - **Readable 2-Line Recent History in Narrow Sidebars (`< 340px`)**: Stacks `RECENT HISTORY` rows cleanly onto 2 lines in narrow sidebars (e.g. `240px`) so titles wrap legibly up to 2 lines instead of being squeezed next to the mode badge and metadata.
- **Simplified Navigation & Low-Noise Layout (`v0.11.0`)**: Cuts top-level tab clutter so the sidebar stays clean, intuitive, and fits without scrolling even at `220px`, rendering the compact `GOAL` card only when a plan adds goal context beyond the header title or when alerts exist.
- **"Working Now" Active-First Diagrams & Clean Turn Reset (`v0.10.0`)**: Keeps `Now` (`Flow`) and `Solo` laser-focused on agents actively working in the current turn while preserving full history one click away:
  - **Active-Only Parallel Wave + Expandable Pill**: While live, renders only currently `working`/`waiting` subagents of the current turn (`inCurrentTurn !== false`) — when 5 finish and 1 is still running, you see 1 crisp card plus a clickable **`✓ 5 completed this turn (show)`** pill (and `+ N from earlier turns` linking to `Agents`). Once all wave subagents deliver and the Orchestrator is synthesizing the final answer, shows a clean **`✓ N deliveries received · Orchestrator composing reply`** status block. Multi-row panoramic SVGs route row-2+ arrows through dedicated inter-column gutters without overlapping text or pills.
  - **Active-Only Swarm Ring & Uncluttered Single-Arc Cycle**: While live, hides retired/killed workers by default behind a **`Show retired (N)`** toggle. Bidirectional exchanges between any pair `{A, B}` merge into a **single outward-curved double-headed arc (`⇄`)** (max 6 most recent pairs) with collision-free labels that stay clear of the central `BOARD · N POSTS` box and agent cards.
  - **Clean Solo Ready State & Explicit History Mode**: When the turn returns to you (`activeSwarm === null`), the header shows **`AgY Swarm · Solo · Ready`** with **`Your turn`** and a **`RECENT HISTORY`** section below. Opening a past run displays an explicit **`History · Finished run`** banner with **`← Back to live`**.
  - **Smart Live Hybrid Switcher**: In hybrid sessions, `[ ⇄ Swarm | ⑂ Parallel ]` reports active counts (`Swarm (2 active)`, `Parallel (1 running)`) and automatically focuses whichever layer is actually working now, keeping wide `Now` clean without dumping historical agent lists beneath the live diagram.
- **Responsive Architecture Diagrams + Panoramic Zoom Modal (`v0.9.0`)**: Opening the panel (`Alt+S`) adapts seamlessly from narrow `219px` right sidebars up to wide panels, making the active orchestration mode unmistakably legible at any width:
  - **Crisp HTML+SVG Compact Diagrams (`< 440px`)**: In narrow sidebars (e.g. `219px`), switches automatically via `ResizeObserver` to native HTML agent cards (sharp `11–12px` Orca typography) connected by pure SVG directional arrows — eliminating microscopic scaled SVG text and removing duplicated agent lists below `Now`.
  - **Full Panoramic SVG Diagrams (`>= 440px`) & Expandable Zoom Modal (`⤢`)**: Preserves the full `640px` panoramic SVG architecture diagrams at wider widths and adds a discreet **`⤢`** button (`Expand panoramic diagram`) in the diagram header (`Now` and `Solo`) to inspect the full panoramic SVG inside a horizontally scrollable modal with clickable nodes and `#seq` pills (`Esc` or backdrop closes).
  - **Scrollable Cut-Free Tabs & Cleaner Task Briefs**: The top tab bar scrolls smoothly without ugly scrollbars (`overflow-x: auto`) and automatically scrolls the active tab into view on click or keyboard navigation (`ArrowLeft`/`ArrowRight`), keeping every tab reachable even at `219px`, paired with cleaner task briefs stripped of noisy preambles.
  - **`Solo`** *(empty workspace state)*: Renders **`You ⇄ Single agent`** (`↓ prompt` / `↑ reply`) in compact HTML+SVG (`< 440px`) or panoramic SVG (`>= 440px`), followed by recent workspace runs and the discreet `Other workspaces (N)` toggle.
  - **`Parallel`** *(independent subagents via `invoke_subagent`)*: Renders **`Orchestrator` → fan-out** on `Now` (`Flow`) — golden Orchestrator on top, vertical-only arrows (`↓ brief` in blue while working/waiting, `↑ delivery` in green when done), clear visual isolation with **zero** horizontal peer lines between subagents, and clickable cards showing bee sprites, formatted model labels, and readable 2-line task briefs.
  - **`Swarm`** *(collaborative discussion over `board.jsonl`)*: Renders the **Collaborative Cycle (`⇄`)** directly on `Now` (`Flow`) — `@coordinator` on top, central **`BOARD · N POSTS · ⇄ cycle debate`** bar with clickable `#seq` exchange chips (or curved Bezier `A → B` / `B → A` arcs in panoramic mode), and a left cycle rail (compact) or ring (panoramic) of clickable Swarm workers.
  - **`Hybrid`** *(Swarm + Parallel running in the same session)*: Renders an instant pill switcher **`[ ⇄ Swarm (N) | ⑂ Parallel (M) ]`** right in the diagram header (auto-focusing `Parallel` if only parallel subagents are actively running, otherwise `Swarm`) so you can flip between the Swarm cycle and the Parallel fan-out in one click without duplicating agent lists in compact mode.
  - **0% Idle CPU**: Flow animations (`.anim-flow`, `.anim-pulse`) run only while active and visible, stopping automatically when finished, hidden, or under `prefers-reduced-motion: reduce`.
- **Clear 3-Mode Identity (`Swarm` vs `Parallel` vs `Solo`)**: Automatically distinguishes how agents are working with dedicated badges, icons, and tab layouts while always highlighting **how many agents are working**, **which model each one runs**, and a **short task brief** for every agent:
  - **`Swarm`** *(amber honeycomb badge, `runKind: 'swarm'`)*: Collaborative multi-agent discussion over a shared message board — 4 top-level tabs: **`Now` · `Board N` · `Details N` · `History N`** (with `[ Flow | Room | Hive ]` inside `Now`).
  - **`Parallel`** *(blue `1→N` fan-out badge, `runKind: 'parallel'`, via `invoke_subagent`)*: Independent subagents delegated by an Orchestrator with no peer discussion — hides the unused `Board` tab and shows 3 focused tabs: **`Now` · `Details N` · `History N`** (with `[ Flow | Room ]` inside `Now`).
  - **`Solo`** *(neutral dot badge)*: Single-agent chat when no Swarm or parallel subagents are active in the workspace — 2 clean tabs: **`Now` · `History N`**.
- **Clean Adaptive Tabs**:
  - **Now (`[ Flow | Room | Hive ]`)**:
    - **Flow**: Compact `GOAL` strip (only shown when the plan defines a goal beyond the header title or when alerts exist), immediate full-width architecture diagram (`Swarm` cycle, `Parallel` fan-out, `Hybrid` `[ ⇄ Swarm | ⑂ Parallel ]` switcher, or `Solo` card) with `⤢` panoramic zoom, and discreet footer links to `Details` and `History`.
    - **Room** *(both `Swarm` and `Parallel`)*: Interactive 2D pixel-art studio with full replay controls (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N` slider, `1x`/`2x`/`4x`, `• Live`) and clickable bees — debaters walking between desks in `Swarm` or Orchestrator dispatch-and-collect choreography in `Parallel`, using **0% CPU** when outside `Room`, hidden, or idle.
    - **Hive (`Hive | Mentions`)** *(`Swarm` only)*: Hexagonal honeycomb with the crowned golden **Coordinator** bee at the center plus directed `@mention` handoff graph driven by the replay bar (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N`, `• Live`, `1x`/`2x`/`4x`).
  - **Board** *(`Swarm` mode)*: Clean search bar (`Search board`) with a collapsible filter drawer (`Filters`: agent chips with `All`, kind chips, `Auto-scroll`, and `Copy`), active removable filter pills, divided post feed with pixel-art bee avatars, `@sender → @target` routing headers, XSS-safe Markdown rendering, smooth `Show more` collapse for long posts, clickable `@mention` / `#seq`, and a floating `↓ N new` indicator.
  - **Details** *(`Swarm` & `Parallel`)*: Searchable inspector (`Search details`) with an overview telemetry strip (live counts, model mix, board posts, threads progress, duration, consolidated `steps · tok`, and `⚠` / `⏱ Waiting >3m` alert chips), structured agent cards (`IN` / `NOW` / `OUT` in Parallel; `TASK` / `NOW` / `DISCUSSING` with clickable `#seq` in Swarm; plus `FILES` chips, `steps · tok` usage, and `⚠` / `⏱ Waiting Nm` alerts), expandable **Threads** and **Screenshots** gallery with lightbox modal, and inline **Live Transcript** drawers backed by real `transcript.jsonl` files.
  - **History** *(`Solo`, `Parallel`, `Swarm`, and History Mode)*: Searchable (`Search history`) and filterable (`All` | `Swarm` | `Parallel`) archive separating **`Earlier in this chat`** (retired Swarm workers and earlier-turn Parallel subagents with `FILES`, `steps · tok`, `⚠` error badges, and inline `Live Transcript`) from **`Workspace history`** (2-line run cards + expandable `Other workspaces (N)`).
- **Workspace-Focused Discovery (including Windows `agy-sessions`)**: Automatically discovers both `/swarm` and parallel subagent runs across Orca's per-session directories on Windows (`%APPDATA%/orca/agy-sessions`) and macOS/Linux, Orca ACP (`antigravity-acp/brain`), AgY CLI (`~/.gemini/antigravity-cli/brain`), Antigravity App (`~/.gemini/antigravity/brain`), and extra configured directories. Stays focused strictly on the active workspace (`showOtherWorkspaces: false` by default, with a discreet toggle in the header popover and `History` tab).
- **Sticky Recently Finished Runs**: Keeps a just-finished Swarm or parallel run visible (`keepFinishedSwarmVisible: true`) with a blue `• Finished` indicator until you switch or close it from the header popover.
- **Keyboard Shortcuts**: Toggle the panel globally with **`Alt+S`** (`agySwarm.openPanel`). Inside the panel, press `1`–`4` across visible tabs (`Now` / `Board` / `Details` / `History`), `ArrowLeft`/`ArrowRight`/`Home`/`End` across tabs, `/` to focus search in the active tab, and `Esc` to close popovers/modals/lightbox or clear filters.
- **Desktop Notifications**: Optional desktop notifications (`notifyOnSwarmEvents: true`) when an active Swarm reports a `stall`, `escalate`, or finishes all workers.
- **Native Theme & Security**: Inherits Orca `--orca-*` CSS variables across dark/light themes, makes zero external network requests, strictly escapes all disk-sourced fields against XSS, and validates screenshot previews as `data:image/*`.

## Installation

Install directly from GitHub via the Orca CLI:

```bash
orca plugin install yohangumiel/orca-agy-swarm-panel
```

For local development and verification:

```bash
orca plugin validate /path/to/orca-agy-swarm-panel --json
orca plugin check /path/to/orca-agy-swarm-panel --json
orca plugin test /path/to/orca-agy-swarm-panel --json
```

## Permissions (`orca-plugin.json`)

This plugin runs with `execution: "trusted-worker"` and requests the following capabilities:

| Capability | Purpose |
| --- | --- |
| `workspace:read` | Read focused workspace context, workspace paths, and subscribe to `workspace.changed` events. |
| `agent:read` | Inspect active workspace agent sessions and subscribe to `agent.status.changed` events. |
| `history:read` | Correlate past Antigravity sessions with discovered Swarms in the current workspace. |
| `notifications:show` | Display desktop notifications for Swarm `stall`, `escalate`, and completion events. |
| `settings:own` | Read plugin configuration settings. |
| `storage:own` | Persist plugin state such as auto-opened Swarm tracking. |

## Settings

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `autoOpenOnSwarmStart` | `boolean` | `false` | Automatically open the right-sidebar AgY Swarm panel once when an active Swarm is detected in the focused workspace. Off by default so the panel stays closed until opened with `Alt+S`. |
| `hideStatusBarWhenInactive` | `boolean` | `true` | Hide the bottom status bar Swarm indicator when the focused workspace has no active AgY Swarm. |
| `pollIntervalMs` | `integer` | `2000` | Fallback polling interval in milliseconds (`1000`–`15000`) alongside `fs.watch`. |
| `keepFinishedSwarmVisible` | `boolean` | `false` | Keep the current workspace's just-finished Swarm or Parallel run pinned on screen instead of automatically clearing back to Solo/Ready + Recent History once the orchestrator returns the turn. |
| `showOtherWorkspaces` | `boolean` | `false` | Include Swarms from other workspaces in the history list and switcher popover. Off by default so the panel stays focused on the active workspace. |
| `notifyOnSwarmEvents` | `boolean` | `true` | Show a desktop notification when an active Swarm reports a stall, escalation, or finishes all workers. |
| `extraBrainPaths` | `string` | `""` | Comma-separated extra AgY `brain` root directories to scan in addition to default paths. |

## Credits & License

Originally created by [437204933](https://github.com/437204933) ([`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel)), extended in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel).

Released under the **MIT License**.
