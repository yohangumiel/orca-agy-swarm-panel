# AgY Swarm Panel (`v0.3.0`)

Live Google Antigravity (**AgY**) Swarm monitor inside [Orca](https://www.onorca.dev)'s right sidebar, providing real-time visibility into active and historical swarms without switching terminals.

> **Fork Attribution**: Maintained in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel) as a fork of [`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel), under the original [MIT License](#license).

## Features

- **Multi-Source Discovery (including Windows `agy-sessions`)**: Automatically discovers AgY Swarms across Orca's per-session directories on Windows (`%APPDATA%/orca/agy-sessions`) and macOS/Linux, Orca ACP (`antigravity-acp/brain`), AgY CLI (`~/.gemini/antigravity-cli/brain`), Antigravity App (`~/.gemini/antigravity/brain`), and user-configured extra brain directories.
- **Workspace-Focused Mode & Per-Chat Pills**: Stays focused strictly on the active Orca workspace (`showOtherWorkspaces: false` by default, with a discreet footer toggle and quick history search when `>= 4` swarms are listed). When multiple Swarms belong to the current workspace, compact **per-chat pills** in the header let you switch between them in one click.
- **Sticky Recently Finished Swarms**: Keeps a just-finished Swarm visible in the panel (`keepFinishedSwarmVisible: true`) with a distinct **Finished** pill and a compact **History** button to dismiss it back to the empty/history view whenever you are ready.
- **Keyboard Shortcuts**: Open or toggle the panel globally with **`Alt+S`** (`agySwarm.openPanel`). Inside the panel, press `1` / `2` / `3` to switch tabs, `/` to focus search, and `Esc` to close the screenshot lightbox or clear active filters.
- **3 Focused Views**:
  - **Overview**: Goal title and summary, live member/message metric pills, clickable `escalate` / `stall` alert banners, interactive SVG **Topology & Handoffs** graph with **`#1 → #N` replay** (`Play` / `Pause`, range scrubber, step preview, and `Live` snap-back), Phases & Threads progress cards, Narrator summary, **Screenshots Timeline** (lazy-loaded local thumbnails with an inline lightbox modal and clickable `#seq` jump), and Latest Board Highlights.
  - **Members**: Coordinator and workers with live phase indicators, phase filter pills, search, formatted model badges, workspace mode (`share` / `branch` / `inherit`) and directory basename, unread board count + read cursor (`#seq`), quick jump to Board, and expandable inline **Live Transcript** (`transcript.jsonl` tail steps with Thinking toggle, Expand/Compact, and Copy).
  - **Board**: Real-time `board.jsonl` timeline with compact XSS-safe **Markdown** (headings, bold/italic, lists, fenced & inline code, clickable `@mention` and `#seq`), automatic **collapse/expand** (`Show more` / `Show less`) for long messages, kind & agent filter chips, keyword/`#seq` search, auto-scroll + `↓ N new` indicator, and plain-text copy.
- **Desktop Notifications**: Optional native desktop notifications (`notifyOnSwarmEvents: true`) when an active Swarm reports a `stall`, `escalate`, or completes all workers.
- **Optional Swarm Stage (Live 2D Room)**: Open the optional **Swarm Stage** panel via the compact **Stage** button in the panel header or the **`AgY Swarm: Open Stage (Live Room)`** command (`agySwarm.openStage`). Renders a lightweight procedural 2D pixel-art war room where the coordinator and workers walk between desks to deliver `@mention` speech bubbles, show phase emotes, and support step-by-step **Replay** (`Play` / `Pause`, `1x`/`2x`/`4x`, `#1 → #N` scrubber, and `Live` snap-back) plus a clickable agent **Inspector**. Uses zero CPU/RAM when closed and caps rendering at ~24 FPS (auto-paused when hidden or idle).
- **Native Theme & Security**: Inherits Orca `--orca-*` CSS variables across light/dark themes with zero external network requests, strict HTML escaping for all disk-sourced fields, and worker-validated `data:image/*` previews for screenshots.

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
| `showOtherWorkspaces` | `boolean` | `false` | Include Swarms from other workspaces in the history list and selector dropdown. Off by default so the panel stays focused on the active workspace. |
| `notifyOnSwarmEvents` | `boolean` | `true` | Show a desktop notification when an active Swarm reports a stall, escalation, or finishes all workers. |
| `extraBrainPaths` | `string` | `""` | Comma-separated extra AgY `brain` root directories to scan in addition to default paths. |

## Credits & License

Originally created by [437204933](https://github.com/437204933) ([`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel)), extended in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel).

Released under the **MIT License**.
