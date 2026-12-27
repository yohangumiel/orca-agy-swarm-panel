import { PANEL_STYLES } from './styles'
import type { PanelDomRefs } from './types'

export const SVG_REFRESH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 3.5v3.25h-3.25"/><path d="M2.5 12.5V9.25h3.25"/><path d="M3.3 6.2a5 5 0 0 1 8.5-1.7l1.7 1.7"/><path d="M12.7 9.8a5 5 0 0 1-8.5 1.7L2.5 9.8"/></svg>'

export const SVG_SEARCH =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.25" cy="7.25" r="4.5"/><path d="m10.7 10.7 2.8 2.8"/></svg>'

export const SVG_FILTER =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M4.5 8h7M6.5 12h3"/></svg>'

export const SVG_COPY =
  '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h.5"/></svg>'

export const SVG_KIND_SWARM =
  '<svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><polygon points="5,1 8.5,3 8.5,7 5,9 1.5,7 1.5,3"/></svg>'

export const SVG_KIND_PARALLEL =
  '<svg viewBox="0 0 10 10" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="2" r="1.1" fill="currentColor" stroke="none"/><path d="M5 3.2V8.2M5 3.4L2 8.2M5 3.4L8 8.2"/></svg>'

export const SVG_KIND_SOLO =
  '<svg viewBox="0 0 8 8" width="8" height="8" fill="currentColor" aria-hidden="true"><circle cx="4" cy="4" r="2.2"/></svg>'

const STYLE_ELEMENT_SELECTOR = 'style[data-agy-swarm-panel-styles="true"]'

export function buildShellDom(): PanelDomRefs {
  if (!document.head.querySelector(STYLE_ELEMENT_SELECTOR)) {
    const styleEl = document.createElement('style')
    styleEl.setAttribute('data-agy-swarm-panel-styles', 'true')
    styleEl.textContent = PANEL_STYLES
    document.head.appendChild(styleEl)
  }

  document.body.innerHTML = ''

  const root = document.createElement('div')
  root.className = 'panel-shell'

  root.innerHTML = `
    <header class="panel-header">
      <div class="header-row">
        <button type="button" class="header-title-btn" data-ref="titleBtn" aria-haspopup="menu" aria-expanded="false">
          <span class="header-title-text" data-ref="titleText">AgY Swarm</span>
          <span class="header-chevron is-hidden" data-ref="titleChevron">▾</span>
        </button>
        <div class="header-right">
          <span class="run-kind-tag is-hidden" data-ref="runKindTag"></span>
          <span class="header-status" data-ref="statusIndicator"><span class="status-dot"></span><span data-ref="statusText">Loading</span></span>
          <button type="button" class="icon-ghost-btn" data-ref="refreshBtn" title="Refresh" aria-label="Refresh">${SVG_REFRESH}</button>
        </div>
      </div>
      <div class="swarm-popover is-hidden" data-ref="popover" role="menu" aria-label="Switch run"></div>
      <div class="history-mode-bar is-hidden" data-ref="historyModeBar" role="status">
        <span class="history-mode-text" data-ref="historyModeText">Viewing history</span>
        <button type="button" class="mini-btn history-return-btn" data-return-live="true">← Back to current</button>
      </div>
      <nav class="tabs-bar is-hidden" data-ref="tabsBar" role="tablist" aria-label="Panel tabs">
        <button type="button" class="tab-btn is-active" id="tab-overview" role="tab" aria-selected="true" aria-controls="panel-overview" tabindex="0" data-tab="overview">Now</button>
        <button type="button" class="tab-btn" id="tab-board" role="tab" aria-selected="false" aria-controls="panel-board" tabindex="-1" data-tab="board">Board <span class="tab-count" data-ref="tabBoardCount"></span></button>
        <button type="button" class="tab-btn" id="tab-details" role="tab" aria-selected="false" aria-controls="panel-details" tabindex="-1" data-tab="details">Details <span class="tab-count" data-ref="tabDetailsCount"></span></button>
        <button type="button" class="tab-btn" id="tab-history" role="tab" aria-selected="false" aria-controls="panel-history" tabindex="-1" data-tab="history">History <span class="tab-count" data-ref="tabHistoryCount"></span></button>
      </nav>
    </header>
    <main class="panel-main" data-ref="main">
      <div data-ref="bannerHost"></div>
      <section class="skeleton-stack" data-ref="loadingView" aria-label="Loading panel">
        <div class="skeleton-block" style="height: 68px;"></div>
        <div class="skeleton-block" style="height: 92px;"></div>
        <div class="skeleton-block" style="height: 80px;"></div>
      </section>
      <section class="is-hidden" data-ref="errorView"></section>
      <section class="is-hidden view-stack" id="panel-solo" role="tabpanel" aria-labelledby="tab-overview" data-ref="emptyView">
        <div data-ref="emptyHero"></div>
        <div data-ref="emptyFooter"></div>
      </section>
      <section class="is-hidden view-stack" id="panel-overview" role="tabpanel" aria-labelledby="tab-overview" data-ref="agoraPanel">
        <div class="agora-mode-bar" data-ref="agoraModeBar" role="group" aria-label="View mode">
          <div class="segmented-control agora-mode-switch">
            <button type="button" class="seg-btn is-active" data-ref="agoraModeFlowBtn" data-agora-mode="flow" aria-pressed="true">Flow</button>
            <button type="button" class="seg-btn" data-ref="agoraModeRoomBtn" data-agora-mode="room" aria-pressed="false">Room</button>
            <button type="button" class="seg-btn" data-ref="agoraModeHiveBtn" data-agora-mode="hive" aria-pressed="false">Hive</button>
          </div>
        </div>
        <div class="view-stack" data-ref="overviewView"></div>
        <div class="is-hidden view-stack" data-ref="graphView">
          <div class="graph-controls" data-ref="graphControls">
            <div class="replay-row" data-ref="graphReplayRow">
              <button type="button" class="replay-btn" data-ref="graphReplayStartBtn" title="Jump to start" aria-label="Jump to start">|&lt;</button>
              <button type="button" class="replay-btn" data-ref="graphReplayPrevBtn" title="Previous post" aria-label="Previous post">&lt;</button>
              <button type="button" class="replay-btn" data-ref="graphReplayPlayBtn" title="Play or pause" aria-label="Play replay">▶</button>
              <button type="button" class="replay-btn" data-ref="graphReplayNextBtn" title="Next post" aria-label="Next post">&gt;</button>
              <input type="range" class="replay-slider" data-ref="graphReplaySlider" min="0" max="0" step="1" value="0" aria-label="Replay timeline" />
              <button type="button" class="replay-live-btn" data-ref="graphReplayLiveBtn" aria-pressed="true" title="Back to live"><span class="replay-live-dot"></span><span>Live</span></button>
            </div>
            <div class="graph-subbar">
              <span class="graph-posts-label" data-ref="graphPostsLabel">0 posts</span>
              <div class="graph-right-tools">
                <div class="segmented-control" role="group" aria-label="Hive mode">
                  <button type="button" class="seg-btn is-active" data-ref="graphModeHiveBtn" data-graph-mode="hive">Hive</button>
                  <button type="button" class="seg-btn" data-ref="graphModeMentionsBtn" data-graph-mode="mentions">Mentions</button>
                </div>
                <select class="speed-select" data-ref="graphSpeedSelect" aria-label="Replay speed" title="Replay speed">
                  <option value="1">1x</option>
                  <option value="2">2x</option>
                  <option value="4">4x</option>
                </select>
              </div>
            </div>
            <div class="graph-caption is-hidden" data-ref="graphCaption" title="Click to open this post on Board"></div>
          </div>
          <div class="graph-svg-stage" data-ref="graphSvgHost"></div>
        </div>
        <div class="is-hidden view-stack" data-ref="roomView">
          <div class="room-controls">
            <div class="replay-row" data-ref="roomReplayRow">
              <button type="button" class="replay-btn" data-ref="roomReplayStartBtn" title="Jump to start" aria-label="Jump to start">|&lt;</button>
              <button type="button" class="replay-btn" data-ref="roomReplayPrevBtn" title="Previous step" aria-label="Previous step">&lt;</button>
              <button type="button" class="replay-btn" data-ref="roomReplayPlayBtn" title="Play or pause" aria-label="Play replay">▶</button>
              <button type="button" class="replay-btn" data-ref="roomReplayNextBtn" title="Next step" aria-label="Next step">&gt;</button>
              <input type="range" class="replay-slider" data-ref="roomReplaySlider" min="0" max="0" step="1" value="0" aria-label="Room timeline" />
              <select class="speed-select" data-ref="roomSpeedSelect" aria-label="Replay speed" title="Replay speed">
                <option value="1">1x</option>
                <option value="2">2x</option>
                <option value="4">4x</option>
              </select>
              <button type="button" class="replay-live-btn" data-ref="roomReplayLiveBtn" aria-pressed="true" title="Back to live"><span class="replay-live-dot"></span><span>Live</span></button>
            </div>
            <div class="room-subbar">
              <span class="room-mode-subtitle" data-ref="roomModeSubtitle"></span>
              <span class="graph-posts-label" data-ref="roomStepLabel"></span>
            </div>
            <div class="graph-caption is-hidden" data-ref="roomCaption"></div>
          </div>
          <div class="room-stage-wrap" data-ref="roomStageWrap">
            <canvas class="room-canvas" data-ref="roomCanvas"></canvas>
            <div class="room-footer" data-ref="roomFooter"></div>
          </div>
        </div>
      </section>
      <section class="is-hidden view-stack" id="panel-board" role="tabpanel" aria-labelledby="tab-board" data-ref="boardView">
        <div class="search-bar-row">
          <div class="search-box">
            <span class="search-box-icon">${SVG_SEARCH}</span>
            <input type="search" class="search-input" data-ref="boardSearchInput" placeholder="Search board" aria-label="Search board" />
          </div>
          <button type="button" class="filter-icon-btn" data-ref="boardFilterBtn" aria-expanded="false" title="Filters" aria-label="Filters">${SVG_FILTER}</button>
        </div>
        <div class="active-filter-pills is-hidden" data-ref="boardActivePills"></div>
        <div class="filter-drawer is-hidden" data-ref="boardFilterDrawer"></div>
        <div class="board-feed" data-ref="boardList"></div>
        <button type="button" class="new-msgs-btn is-hidden" data-ref="boardNewMsgBtn"></button>
      </section>
      <section class="is-hidden view-stack" id="panel-details" role="tabpanel" aria-labelledby="tab-details" data-ref="detailsView">
        <div class="search-box">
          <span class="search-box-icon">${SVG_SEARCH}</span>
          <input type="search" class="search-input" data-ref="detailsSearchInput" placeholder="Search details" aria-label="Search details" />
        </div>
        <div class="view-stack" data-ref="detailsList"></div>
      </section>
      <section class="is-hidden view-stack" id="panel-history" role="tabpanel" aria-labelledby="tab-history" data-ref="historyView">
        <div class="search-box">
          <span class="search-box-icon">${SVG_SEARCH}</span>
          <input type="search" class="search-input" data-ref="historySearchInput" placeholder="Search history" aria-label="Search history" />
        </div>
        <div class="history-filter-pills" data-ref="historyFilterPills" role="group" aria-label="Filter history by type"></div>
        <div class="view-stack" data-ref="historyList"></div>
      </section>
    </main>
    <div class="lightbox-backdrop is-hidden" data-ref="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot preview"></div>
    <div class="lightbox-backdrop is-hidden" data-ref="diagramModal" role="dialog" aria-modal="true" aria-label="Panoramic diagram"></div>
  `

  document.body.appendChild(root)

  const req = <T extends HTMLElement>(sel: string): T => {
    const el = root.querySelector(sel)
    if (!el) throw new Error(`Missing panel element: ${sel}`)
    return el as T
  }

  return {
    root,
    header: req('.panel-header'),
    titleBtn: req('[data-ref="titleBtn"]'),
    titleText: req('[data-ref="titleText"]'),
    titleChevron: req('[data-ref="titleChevron"]'),
    runKindTag: req('[data-ref="runKindTag"]'),
    statusIndicator: req('[data-ref="statusIndicator"]'),
    statusText: req('[data-ref="statusText"]'),
    refreshBtn: req('[data-ref="refreshBtn"]'),
    popover: req('[data-ref="popover"]'),
    historyModeBar: req('[data-ref="historyModeBar"]'),
    historyModeText: req('[data-ref="historyModeText"]'),
    tabsBar: req('[data-ref="tabsBar"]'),
    tabOverviewBtn: req('[data-tab="overview"]'),
    tabBoardBtn: req('[data-tab="board"]'),
    tabDetailsBtn: req('[data-tab="details"]'),
    tabHistoryBtn: req('[data-tab="history"]'),
    tabBoardCount: req('[data-ref="tabBoardCount"]'),
    tabDetailsCount: req('[data-ref="tabDetailsCount"]'),
    tabHistoryCount: req('[data-ref="tabHistoryCount"]'),
    main: req('[data-ref="main"]'),
    bannerHost: req('[data-ref="bannerHost"]'),
    loadingView: req('[data-ref="loadingView"]'),
    errorView: req('[data-ref="errorView"]'),
    emptyView: req('[data-ref="emptyView"]'),
    emptyHero: req('[data-ref="emptyHero"]'),
    emptyFooter: req('[data-ref="emptyFooter"]'),
    agoraPanel: req('[data-ref="agoraPanel"]'),
    agoraModeBar: req('[data-ref="agoraModeBar"]'),
    agoraModeFlowBtn: req('[data-ref="agoraModeFlowBtn"]'),
    agoraModeRoomBtn: req('[data-ref="agoraModeRoomBtn"]'),
    agoraModeHiveBtn: req('[data-ref="agoraModeHiveBtn"]'),
    overviewView: req('[data-ref="overviewView"]'),
    boardView: req('[data-ref="boardView"]'),
    boardSearchInput: req('[data-ref="boardSearchInput"]'),
    boardFilterBtn: req('[data-ref="boardFilterBtn"]'),
    boardActivePills: req('[data-ref="boardActivePills"]'),
    boardFilterDrawer: req('[data-ref="boardFilterDrawer"]'),
    boardList: req('[data-ref="boardList"]'),
    boardNewMsgBtn: req('[data-ref="boardNewMsgBtn"]'),
    detailsView: req('[data-ref="detailsView"]'),
    detailsSearchInput: req('[data-ref="detailsSearchInput"]'),
    detailsList: req('[data-ref="detailsList"]'),
    historyView: req('[data-ref="historyView"]'),
    historySearchInput: req('[data-ref="historySearchInput"]'),
    historyFilterPills: req('[data-ref="historyFilterPills"]'),
    historyList: req('[data-ref="historyList"]'),
    graphView: req('[data-ref="graphView"]'),
    graphControls: req('[data-ref="graphControls"]'),
    graphReplayRow: req('[data-ref="graphReplayRow"]'),
    graphReplayStartBtn: req('[data-ref="graphReplayStartBtn"]'),
    graphReplayPrevBtn: req('[data-ref="graphReplayPrevBtn"]'),
    graphReplayPlayBtn: req('[data-ref="graphReplayPlayBtn"]'),
    graphReplayNextBtn: req('[data-ref="graphReplayNextBtn"]'),
    graphReplaySlider: req('[data-ref="graphReplaySlider"]'),
    graphReplayLiveBtn: req('[data-ref="graphReplayLiveBtn"]'),
    graphPostsLabel: req('[data-ref="graphPostsLabel"]'),
    graphModeHiveBtn: req('[data-ref="graphModeHiveBtn"]'),
    graphModeMentionsBtn: req('[data-ref="graphModeMentionsBtn"]'),
    graphSpeedSelect: req('[data-ref="graphSpeedSelect"]'),
    graphCaption: req('[data-ref="graphCaption"]'),
    graphSvgHost: req('[data-ref="graphSvgHost"]'),
    roomView: req('[data-ref="roomView"]'),
    roomStageWrap: req('[data-ref="roomStageWrap"]'),
    roomReplayRow: req('[data-ref="roomReplayRow"]'),
    roomReplayStartBtn: req('[data-ref="roomReplayStartBtn"]'),
    roomReplayPrevBtn: req('[data-ref="roomReplayPrevBtn"]'),
    roomReplayPlayBtn: req('[data-ref="roomReplayPlayBtn"]'),
    roomReplayNextBtn: req('[data-ref="roomReplayNextBtn"]'),
    roomReplaySlider: req('[data-ref="roomReplaySlider"]'),
    roomSpeedSelect: req('[data-ref="roomSpeedSelect"]'),
    roomReplayLiveBtn: req('[data-ref="roomReplayLiveBtn"]'),
    roomStepLabel: req('[data-ref="roomStepLabel"]'),
    roomModeSubtitle: req('[data-ref="roomModeSubtitle"]'),
    roomCaption: req('[data-ref="roomCaption"]'),
    roomCanvas: req('[data-ref="roomCanvas"]'),
    roomFooter: req('[data-ref="roomFooter"]'),
    lightbox: req('[data-ref="lightbox"]'),
    diagramModal: req('[data-ref="diagramModal"]')
  }
}
