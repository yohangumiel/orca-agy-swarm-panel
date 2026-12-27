# AgY Swarm Panel (`v0.4.0`)

Live Google Antigravity (**AgY**) Swarm monitor inside [Orca](https://www.onorca.dev)'s right sidebar, redesigned into a single clean, unified panel modeled on the native Antigravity Swarm Board.

> **Fork Attribution**: Maintained in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel) as a fork of [`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel), under the original [MIT License](#license).

## Features

- **Single Unified Panel with 4 Clean Tabs**: Everything lives in one right-sidebar panel (`AgY Swarm`) with a single-row header (title switcher popover + live/finished/past status + subtle refresh) and an underline tab bar:
  - **Overview**: Goal card, active **Running N** worker list (with clickable `Stall` / `Escalate` badges when present), compact `X of Y tasks done` progress ring, expandable **Threads** cards, **The team** coordinator card + horizontal bee avatar strip (click any bee to filter the Board), and a lazy-loaded **Screenshots** grid with lightbox modal (rendered only when screenshots exist).
  - **Board**: Clean search bar with a collapsible filter drawer (agent chips, kind chips, `Auto-scroll`, and `Copy`), active removable filter pills, divided post feed with pixel-art bee avatars, `@sender → @target` routing headers, XSS-safe Markdown rendering, smooth `Show more` collapse for long posts, clickable `@mention` / `#seq`, and a floating `↓ N new` indicator.
  - **Members**: Searchable member list grouped into **`@coordinator`**, **`ACTIVE N`**, **`STANDING BY N`**, and collapsed-by-default **`RETIRED N`** (desaturated gray bees). Clicking any member expands an inline **Live Transcript** drawer with `Board` jump, `Thinking` toggle, `Expand`/`Compact`, `Copy`, and `Refresh`.
  - **Graph (`Hive | Mentions | Room`)**: Unified replay bar (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N` scrubber, `• Live`, and `1x`/`2x`/`4x` speed) driving all three visualizations for the exact same Swarm:
    - **Hive** *(default)*: Hexagonal honeycomb with the crowned golden Coordinator bee at the center and up to 6 thread/team hexagons around it, showing task completion, bee statuses, and live message/waiting links.
    - **Mentions**: Directed `@mention` handoff SVG graph using the same pixel-art bee avatars and weighted edges.
    - **Room**: Optional 2D pixel-art room canvas where the exact same bees fly/walk to deliver `@mention` speech bubbles in real time or replay. Uses **0% CPU** outside `Graph → Room` and auto-pauses when hidden or idle.
- **Workspace-Focused Discovery (including Windows `agy-sessions`)**: Automatically discovers Swarms across Orca's per-session directories on Windows (`%APPDATA%/orca/agy-sessions`) and macOS/Linux, Orca ACP (`antigravity-acp/brain`), AgY CLI (`~/.gemini/antigravity-cli/brain`), Antigravity App (`~/.gemini/antigravity/brain`), and extra configured directories. Stays focused strictly on the active workspace (`showOtherWorkspaces: false` by default, with a discreet toggle in the header popover and empty state).
- **Sticky Recently Finished Swarms**: Keeps a just-finished Swarm visible (`keepFinishedSwarmVisible: true`) with a blue `• Finished` indicator until you switch or close it from the header popover.
- **Keyboard Shortcuts**: Toggle the panel globally with **`Alt+S`** (`agySwarm.openPanel`). Inside the panel, press `1` / `2` / `3` / `4` for `Overview` / `Board` / `Members` / `Graph`, `/` to focus search, and `Esc` to close popovers/lightbox or clear filters.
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
