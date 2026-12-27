# AgY Swarm Panel (`v0.5.0`)

Live Google Antigravity (**AgY**) monitor for both **`/swarm`** discussions and **parallel subagents (`invoke_subagent`)** inside [Orca](https://www.onorca.dev)'s right sidebar — unified in a single clean, minimalist panel modeled on the native Antigravity Swarm Board.

> **Fork Attribution**: Maintained in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel) as a fork of [`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel), under the original [MIT License](#license).

## Features

- **Unified Orchestrator View for `/swarm` & Parallel Subagents (`v0.5.0`)**: Automatically adapts the same clean right-sidebar panel (`AgY Swarm`) to whichever orchestration mode is running, always highlighting **how many agents are working**, **which model each one runs**, and a **short task brief** for every agent:
  - **Swarm runs (`runKind: 'swarm'`)**: Single-row header + 4 clean tabs — **`Overview` · `Board N` · `Members N` · `Graph`**.
  - **Parallel subagent runs (`runKind: 'parallel'`, via `invoke_subagent`)**: Adds a discreet `Parallel` header tag and automatically hides the unused `Board` tab, showing 3 clean tabs — **`Overview` · `Agents N` · `Graph`**.
- **Clean Adaptive Tabs**:
  - **Overview**: Goal card, active **Running N** list with each agent's short brief, clickable bee pill, and formatted model badge (`Gemini 4 Neon · High`, `Claude Opus 5.5 · High`), live working/completion progress ring (`2 working · 3 of 5 done`), expandable **Threads** cards, **The team** / **Orchestrator & Agents** strip (clicks filter `Board` in Swarm mode or jump directly to the agent's `Live Transcript` in Parallel mode), and lazy-loaded **Screenshots** with lightbox modal (rendered only when screenshots exist).
  - **Board** *(Swarm mode)*: Clean search bar with a collapsible filter drawer (agent chips, kind chips, `Auto-scroll`, and `Copy`), active removable filter pills, divided post feed with pixel-art bee avatars, `@sender → @target` routing headers, XSS-safe Markdown rendering, smooth `Show more` collapse for long posts, clickable `@mention` / `#seq`, and a floating `↓ N new` indicator.
  - **Members / Agents**: Searchable list grouped into **`@coordinator`/`@orchestrator`**, **`ACTIVE N`**, **`STANDING BY N`**, and collapsed-by-default **`RETIRED N`**, showing status (`Working` / `Waiting` / `Retired`), formatted model, and task brief for every agent. Clicking any agent expands an inline **Live Transcript** drawer backed by its real `transcript.jsonl` (`Thinking`, `Expand`/`Compact`, `Copy`, `Refresh`, plus `Board` jump in Swarm mode).
  - **Graph (`Hive | Mentions | Room`)**:
    - **Hive** *(default)*: Hexagonal honeycomb with the crowned golden **Coordinator** / **Orchestrator** bee at the center and surrounding thread, **Team**, or **Parallel Agents** hexagons showing task completion, bee statuses, and live message / active working / waiting links.
    - **Mentions** *(Swarm mode)*: Directed `@mention` handoff SVG graph driven by the unified replay bar (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N` scrubber, `• Live`, and `1x`/`2x`/`4x` speed).
    - **Room**: Optional 2D pixel-art room canvas where bees sit at desks with glowing blue monitors while `working` and green `✓` badges when done (plus real-time/replay `@mention` walks in Swarm mode). Uses **0% CPU** outside `Graph → Room` and auto-pauses when hidden or idle.
- **Workspace-Focused Discovery (including Windows `agy-sessions`)**: Automatically discovers both `/swarm` and parallel subagent runs across Orca's per-session directories on Windows (`%APPDATA%/orca/agy-sessions`) and macOS/Linux, Orca ACP (`antigravity-acp/brain`), AgY CLI (`~/.gemini/antigravity-cli/brain`), Antigravity App (`~/.gemini/antigravity/brain`), and extra configured directories. Stays focused strictly on the active workspace (`showOtherWorkspaces: false` by default, with a discreet toggle in the header popover and empty state).
- **Sticky Recently Finished Runs**: Keeps a just-finished Swarm or parallel run visible (`keepFinishedSwarmVisible: true`) with a blue `• Finished` indicator until you switch or close it from the header popover.
- **Keyboard Shortcuts**: Toggle the panel globally with **`Alt+S`** (`agySwarm.openPanel`). Inside the panel, press `1`–`4` to switch visible tabs (`Overview` / `Board` / `Members` / `Graph` in Swarm mode; `1`–`3` for `Overview` / `Agents` / `Graph` in Parallel mode), `/` to focus search, and `Esc` to close popovers/lightbox or clear filters.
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
| `autoOpenOnSwarmStart` | `boolean` | `true` | Automatically open the right-sidebar AgY Swarm panel once when an active Swarm is detected in the focused workspace. |
| `hideStatusBarWhenInactive` | `boolean` | `true` | Hide the bottom status bar Swarm indicator when the focused workspace has no active AgY Swarm. |
| `pollIntervalMs` | `integer` | `2000` | Fallback polling interval in milliseconds (`1000`–`15000`) alongside `fs.watch`. |
| `keepFinishedSwarmVisible` | `boolean` | `true` | Keep the current workspace's just-finished Swarm open (while its session stays open or within 15 minutes) instead of immediately switching to the empty state. |
| `showOtherWorkspaces` | `boolean` | `false` | Include Swarms from other workspaces in the history list and switcher popover. Off by default so the panel stays focused on the active workspace. |
| `notifyOnSwarmEvents` | `boolean` | `true` | Show a desktop notification when an active Swarm reports a stall, escalation, or finishes all workers. |
| `extraBrainPaths` | `string` | `""` | Comma-separated extra AgY `brain` root directories to scan in addition to default paths. |

## Credits & License

Originally created by [437204933](https://github.com/437204933) ([`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel)), extended in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel).

Released under the **MIT License**.
