// Shared protocol & data contract between worker (src/worker.ts) and panel (src/panel.ts).
export {}

export type SwarmSourceKind = 'acp' | 'cli' | 'app' | 'extra'

export type OrchestrationRunKind = 'swarm' | 'parallel'

export type MemberPhase = 'working' | 'waiting' | 'stopped' | 'killed' | 'running' | 'unknown'

export type BoardMessageKind = 'brief' | 'done' | 'stall' | 'escalate' | 'message'

export interface SwarmPlanThread {
  id: string
  title: string
  goal: string
  tasks: string[]
}

export interface SwarmPlan {
  goalTitle: string
  goalLine: string
  tasks: Record<string, string>
  threads: SwarmPlanThread[]
}

export interface SwarmMember {
  name: string
  conversationId: string
  role: string
  phase: MemberPhase
  wakeMode: string
  model: string
  workspaceMode: string
  workspacePath: string | null
  waitSince: number
  lastReadSeq: number
  killed: boolean
  taskBrief?: string
  memberOrigin?: OrchestrationRunKind
  updatedAtMs?: number
  inCurrentTurn?: boolean
  activeSkills?: string[]
  currentActivity?: string
  deliverySummary?: string
  touchedFiles?: string[]
  stepCount?: number
  totalTokens?: number
  hasRecentError?: boolean
  lastErrorSummary?: string
}

export interface BoardMessage {
  seq: number
  agent: string
  text: string
  time: string
  kind: BoardMessageKind
  mentions: string[]
  seqRefs: number[]
  truncated: boolean
}

export interface NarratorSummary {
  updatedAt?: string
  headline?: string
  summary?: string
  raw?: Record<string, unknown>
}

export interface SwarmScreenshotRef {
  seq: number
  agent: string
  path: string
  caption: string
  time: string
}

export interface SwarmSummaryItem {
  swarmId: string
  title: string
  runKind?: OrchestrationRunKind
  source: SwarmSourceKind
  brainRoot: string
  createdAt: string | null
  updatedAtMs: number
  isActive: boolean
  matchesWorkspace: boolean
  activeWorkerCount: number
  totalWorkerCount: number
  messageCount: number
}

export interface SwarmDetail {
  swarmId: string
  title: string
  runKind?: OrchestrationRunKind
  source: SwarmSourceKind
  brainRoot: string
  createdAt: string | null
  updatedAtMs: number
  isActive: boolean
  matchesWorkspace: boolean
  plan: SwarmPlan | null
  members: SwarmMember[]
  messages: BoardMessage[]
  totalMessageCount: number
  messagesTruncated: boolean
  narrator: NarratorSummary | null
  screenshots: SwarmScreenshotRef[]
  lastUserInputAtMs?: number
  orchestratorState?: 'running' | 'waiting' | 'idle'
}

export interface SoloActivityInfo {
  conversationId: string
  title: string
  model: string
  isWorking: boolean
  activeSkills: string[]
  currentActivity: string | null
  updatedAtMs: number
}

export interface SwarmPanelSnapshot {
  generatedAt: number
  workspace: {
    workspaceId: string | null
    displayName: string | null
    branch: string | null
    path: string | null
  }
  selectionMode: 'auto' | 'manual'
  selectedSwarmId: string | null
  activeSwarmId: string | null
  activeSwarm: SwarmDetail | null
  soloActivity?: SoloActivityInfo | null
  isRecentlyFinished: boolean
  showOtherWorkspaces: boolean
  recentSwarms: SwarmSummaryItem[]
  warnings: string[]
}

export interface ScreenshotDataResponse {
  swarmId: string
  path: string
  mimeType: string | null
  dataUrl: string | null
  error: string | null
}

export interface TranscriptStep {
  stepIndex: number
  source: string
  type: string
  status: string
  createdAt: string
  model: string | null
  summary: string
  thinkingPreview: string | null
  inputTokens: number | null
  outputTokens: number | null
}

export interface MemberTranscriptResponse {
  swarmId: string
  memberName: string
  conversationId: string | null
  transcriptPath: string | null
  steps: TranscriptStep[]
  truncatedFromTail: boolean
  error: string | null
}

declare module 'orca' {
  interface PluginRequests {
    'swarm.getState': {
      input: { selectedSwarmId?: string | null } | undefined
      output: SwarmPanelSnapshot
    }
    'swarm.select': {
      input: { swarmId: string | null }
      output: SwarmPanelSnapshot
    }
    'swarm.refresh': {
      output: SwarmPanelSnapshot
    }
    'swarm.getMemberTranscript': {
      input: { swarmId: string; memberName: string; limit?: number }
      output: MemberTranscriptResponse
    }
    'swarm.getScreenshot': {
      input: { swarmId: string; path: string }
      output: ScreenshotDataResponse
    }
  }

  interface PluginPanelEvents {
    'swarm.updated': SwarmPanelSnapshot
  }
}
