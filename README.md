# AgY Swarm Panel (`v0.12.0`)

Live Google Antigravity (**AgY**) monitor for **`Swarm`** discussions (`/swarm`), independent **`Parallel`** subagents (`invoke_subagent`), and **`Solo`** chat state inside [Orca](https://www.onorca.dev)'s right sidebar — unified in a single clean, minimalist panel modeled on the native Antigravity Swarm Board.

> **Fork Attribution**: Maintained in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel) as a fork of [`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel), under the original [MIT License](#license).

## Features

- **Active Skill Badges (`⚡ <skill>`) & Live Current Step (`▸ ...`) Across Solo, Parallel, Swarm & Agentes (`v0.12.0`)**: Makes it immediately obvious *which skill is active* and *what step each agent is executing right now*:
  - **Live Solo Activity**: Detects when the main single-agent chat is working, updating the header status (`Trabalhando`), Solo card heading (`Trabalhando agora`), active bee indicator, formatted model, up to 3 `⚡ <skill>` pills, and a live `▸ <etapa atual>` line in both compact HTML and panoramic SVG/modal views.
  - **Skills & Current Step in `Parallel`, `Swarm`, and `Agentes`**: Displays `⚡ <skill>` badges and `▸ <currentActivity>` lines on active Orchestrator, `@coordinator`, parallel subagents, and Swarm workers in both compact HTML and panoramic SVG diagrams, plus inside active cards in the `Agentes` tab (all strictly XSS-escaped).
  - **Readable 2-Line Recent History in Narrow Sidebars (`< 340px`)**: Stacks `Histórico recente` rows cleanly onto 2 lines in narrow sidebars (e.g. `240px`) so titles wrap legibly up to 2 lines instead of being squeezed next to the mode badge and metadata.
- **Simplified Navigation & Full Portuguese UI (`v0.11.0`)**: Cuts top-level tab clutter so the sidebar stays clean, intuitive, and fits without scrolling even at `220px`:
  - **3 Tabs in `Swarm`, 2 in `Parallel`**: Top navigation now shows only **`Agora` · `Mural N` · `Agentes N`** in `Swarm` mode and **`Agora` · `Agentes N`** in `Parallel` mode (hiding `Mural` since parallel subagents do not exchange peer messages), with keyboard shortcuts `1`–`3` (Swarm) / `1`–`2` (Parallel), `ArrowLeft`/`ArrowRight`, and `/`.
  - **Unified Visual Mode Selector Inside `Agora`**: Consolidates the visual views into a single segmented control at the top of `Agora` — **`[ Fluxo | Sala | Colmeia ]`** in `Swarm` and **`[ Fluxo | Sala ]`** in `Parallel` — removing redundant `Hive` / `Room ▶` buttons from diagram headers while keeping `⤢` panoramic zoom in `Fluxo` and automatically pausing replay timers / `requestAnimationFrame` loops whenever leaving `Sala` or `Colmeia`.
  - **100% Consistent Portuguese Interface & Less Visual Noise**: All status indicators (`Ao vivo`, `Encerrado`, `Histórico`, `Pronto`, `Carregando`, `Erro`), tabs, filters (`Buscar no mural`, `Filtros`, `Todos`, `↓ N novas`), agent sections (`ATIVOS`, `AGUARDANDO`, `ENCERRADOS`, `Transcrição ao vivo`), `Frentes`, `Capturas`, `Colmeia | Menções`, popover labels (`Automático (ativo)`, `Neste workspace`, `Outros workspaces`), and the streamlined `Solo` (`Turno com você`) card are unified in Portuguese. The compact `META` card is only rendered when a plan adds goal context beyond the header title.
- **"Working Now" Active-First Diagrams & Clean Turn Reset (`v0.10.0`)**: Keeps `Agora` (`Fluxo`) and `Solo` laser-focused on agents actively working in the current turn while preserving full history one click away:
  - **Active-Only Parallel Wave + Expandable Pill**: While live, renders only currently `working`/`waiting` subagents of the current turn (`inCurrentTurn !== false`) — when 5 finish and 1 is still running, you see 1 crisp card plus a clickable **`✓ 5 concluídos nesta rodada (ver)`** pill (and `+ N de rodadas anteriores` linking to `Agents`). Once all wave subagents deliver and the Orchestrator is synthesizing the final answer, shows a clean **`✓ N entregas recebidas · Orquestrador montando resposta`** status block. Multi-row panoramic SVGs route row-2+ arrows through dedicated inter-column gutters without overlapping text or pills.
  - **Active-Only Swarm Ring & Uncluttered Single-Arc Cycle**: While live, hides retired/killed workers by default behind a **`Mostrar aposentados (N)`** toggle. Bidirectional exchanges between any pair `{A, B}` merge into a **single outward-curved double-headed arc (`⇄`)** (max 6 most recent pairs) with collision-free labels that stay clear of the central `MURAL · N POSTS` box and agent cards.
  - **Clean Solo Ready State & Explicit History Mode**: When the turn returns to you (`activeSwarm === null`), the header shows **`AgY Swarm · Solo · Pronto`** with **`Turno com você`** and a **`Histórico recente`** section below. Opening a past run displays an explicit **`Histórico · Rodada encerrada`** banner with **`← Voltar ao vivo`**.
  - **Smart Live Hybrid Switcher**: In hybrid sessions, `[ ⇄ Swarm | ⑂ Parallel ]` reports active counts (`2 ativos`, `1 rodando`) and automatically focuses whichever layer is actually working now, keeping wide `Overview` clean without dumping historical agent lists beneath the live diagram.
- **Responsive Architecture Diagrams + Panoramic Zoom Modal (`v0.9.0`)**: Opening the panel (`Alt+S`) adapts seamlessly from narrow `219px` right sidebars up to wide panels, making the active orchestration mode unmistakably legible at any width:
  - **Crisp HTML+SVG Compact Diagrams (`< 440px`)**: In narrow sidebars (e.g. `219px`), switches automatically via `ResizeObserver` to native HTML agent cards (sharp `11–12px` Orca typography) connected by pure SVG directional arrows — eliminating microscopic scaled SVG text and removing duplicated agent lists below `Overview`.
  - **Full Panoramic SVG Diagrams (`>= 440px`) & Expandable Zoom Modal (`⤢`)**: Preserves the full `640px` panoramic SVG architecture diagrams at wider widths and adds a discreet **`⤢`** button in the diagram header (`Overview`, `Fan-out`, and `Solo`) to inspect the full panoramic SVG inside a horizontally scrollable modal with clickable nodes and `#seq` pills (`Esc` or backdrop closes).
  - **Scrollable Cut-Free Tabs & Cleaner Task Briefs**: The top tab bar scrolls smoothly without ugly scrollbars (`overflow-x: auto`) and automatically scrolls the active tab into view on click or keyboard navigation (`ArrowLeft`/`ArrowRight`), keeping every tab reachable even at `219px`, paired with cleaner task briefs stripped of noisy preambles.
  - **`Solo`** *(empty workspace state)*: Renders **`Você ⇄ Agente único`** (`↓ prompt` / `↑ resposta`) in compact HTML+SVG (`< 440px`) or panoramic SVG (`>= 440px`), followed by recent workspace runs and the discreet `Other workspaces (N)` toggle.
  - **`Parallel`** *(independent subagents via `invoke_subagent`)*: Renders **`Orchestrator` → fan-out** on both `Overview` and `Fan-out` — golden Orchestrator on top, vertical-only arrows (`↓ brief` in blue while working/waiting, `↑ entrega` in green when done), clear visual isolation with **zero** horizontal peer lines between subagents, and clickable cards showing bee sprites, formatted model labels, and readable 2-line task briefs.
  - **`Swarm`** *(collaborative discussion over `board.jsonl`)*: Renders the **Collaborative Cycle (`⇄`)** directly on `Overview` — `@coordinator` on top, central **`MURAL · N POSTS · ⇄ debate em ciclo`** bar with clickable `#seq` exchange chips (or curved Bezier `A → B` / `B → A` arcs in panoramic mode), left cycle rail (compact) or ring (panoramic) of clickable Swarm workers, plus discreet **`⤢`**, **`Hive`**, and **`Room ▶`** shortcuts.
  - **`Hybrid`** *(Swarm + Parallel running in the same session)*: Renders an instant pill switcher **`[ ⇄ Swarm (N) | ⑂ Parallel (M) ]`** right in the Overview diagram header (auto-focusing `Parallel` if only parallel subagents are actively running, otherwise `Swarm`) so you can flip between the Swarm cycle and the Parallel fan-out in one click without duplicating agent lists in compact mode.
  - **0% Idle CPU**: Flow animations (`.anim-flow`, `.anim-pulse`) run only while active and visible, stopping automatically when finished, hidden, or under `prefers-reduced-motion: reduce`.
- **Clear 3-Mode Identity (`Swarm` vs `Parallel` vs `Solo`)**: Automatically distinguishes how agents are working with dedicated badges, icons, and tab layouts while always highlighting **how many agents are working**, **which model each one runs**, and a **short task brief** for every agent:
  - **`Swarm`** *(amber honeycomb badge, `runKind: 'swarm'`)*: Collaborative multi-agent discussion over a shared message board — 3 top-level tabs: **`Agora` · `Mural N` · `Agentes N`** (with `[ Fluxo | Sala | Colmeia ]` inside `Agora`).
  - **`Parallel`** *(blue `1→N` fan-out badge, `runKind: 'parallel'`, via `invoke_subagent`)*: Independent subagents delegated by an Orchestrator with no peer discussion — hides the unused `Mural` tab and shows 2 focused tabs: **`Agora` · `Agentes N`** (with `[ Fluxo | Sala ]` inside `Agora`).
  - **`Solo`** *(neutral dot badge)*: Single-agent chat when no Swarm or parallel subagents are active in the workspace, keeping recent workspace runs one click away.
- **Clean Adaptive Tabs**:
  - **Agora (`[ Fluxo | Sala | Colmeia ]`)**:
    - **Fluxo**: Compact `META` strip (only shown when the plan defines a goal beyond the header title or when alerts exist), immediate full-width architecture diagram (`Swarm` cycle, `Parallel` fan-out, or `Hybrid` `[ ⇄ Swarm | ⑂ Parallel ]` switcher) with `⤢` panoramic zoom, expandable **Frentes** cards, **Coordenador** summary, and lazy-loaded **Capturas** with lightbox modal (rendered only when screenshots exist).
    - **Sala** *(both `Swarm` and `Parallel`)*: Interactive 2D pixel-art studio with full replay controls (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N` slider, `1x`/`2x`/`4x`, `• Ao vivo`) and clickable bees — debaters walking between desks in `Swarm` or Orchestrator dispatch-and-collect choreography in `Parallel`, using **0% CPU** when outside `Sala`, hidden, or idle.
    - **Colmeia (`Colmeia | Menções`)** *(`Swarm` only)*: Hexagonal honeycomb with the crowned golden **Coordenador** bee at the center plus directed `@mention` handoff graph driven by the replay bar (`|<`, `<`, `▶`/`⏸`, `>`, `#1 → #N`, `• Ao vivo`, `1x`/`2x`/`4x`).
  - **Mural** *(`Swarm` mode)*: Clean search bar (`Buscar no mural`) with a collapsible filter drawer (`Filtros`: agent chips with `Todos`, kind chips, `Auto-rolagem`, and `Copiar`), active removable filter pills, divided post feed with pixel-art bee avatars, `@sender → @target` routing headers, XSS-safe Markdown rendering, smooth `Mostrar mais` collapse for long posts, clickable `@mention` / `#seq`, and a floating `↓ N novas` indicator.
  - **Agentes**: Searchable list (`Buscar agentes`) grouped into **`@coordinator`/`@orchestrator`**, **`ATIVOS N`**, **`AGUARDANDO N`**, and collapsed-by-default **`ENCERRADOS N`**, showing status (`Em andamento` / `Aguardando` / `Encerrado`), formatted model, and task brief for every agent. Clicking any agent expands an inline **Transcrição ao vivo** drawer backed by its real `transcript.jsonl`.
- **Workspace-Focused Discovery (including Windows `agy-sessions`)**: Automatically discovers both `/swarm` and parallel subagent runs across Orca's per-session directories on Windows (`%APPDATA%/orca/agy-sessions`) and macOS/Linux, Orca ACP (`antigravity-acp/brain`), AgY CLI (`~/.gemini/antigravity-cli/brain`), Antigravity App (`~/.gemini/antigravity/brain`), and extra configured directories. Stays focused strictly on the active workspace (`showOtherWorkspaces: false` by default, with a discreet toggle in the header popover and empty state).
- **Sticky Recently Finished Runs**: Keeps a just-finished Swarm or parallel run visible (`keepFinishedSwarmVisible: true`) with a blue `• Encerrado` indicator until you switch or close it from the header popover.
- **Keyboard Shortcuts**: Toggle the panel globally with **`Alt+S`** (`agySwarm.openPanel`). Inside the panel, press `1`–`3` in `Swarm` mode (`Agora` / `Mural` / `Agentes`) or `1`–`2` in `Parallel` mode (`Agora` / `Agentes`), `ArrowLeft`/`ArrowRight` across tabs, `/` to focus search, and `Esc` to close popovers/modals/lightbox or clear filters.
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
| `keepFinishedSwarmVisible` | `boolean` | `false` | Keep the current workspace's just-finished Swarm or Parallel run pinned on screen instead of automatically clearing back to Solo/Ready + Recent History once the orchestrator returns the turn. |
| `showOtherWorkspaces` | `boolean` | `false` | Include Swarms from other workspaces in the history list and switcher popover. Off by default so the panel stays focused on the active workspace. |
| `notifyOnSwarmEvents` | `boolean` | `true` | Show a desktop notification when an active Swarm reports a stall, escalation, or finishes all workers. |
| `extraBrainPaths` | `string` | `""` | Comma-separated extra AgY `brain` root directories to scan in addition to default paths. |

## Credits & License

Originally created by [437204933](https://github.com/437204933) ([`437204933/orca-agy-swarm-panel`](https://github.com/437204933/orca-agy-swarm-panel)), extended in [`yohangumiel/orca-agy-swarm-panel`](https://github.com/yohangumiel/orca-agy-swarm-panel).

Released under the **MIT License**.
