export type BuildTarget = 'web' | 'wechat';
export type AutoRunUntil = 'needs-human' | 'test-build';

export type ProjectPhase =
  | 'idea'
  | 'gdd'
  | 'implementation'
  | 'testing'
  | 'accepted';

export type TaskStatus =
  | 'specified'
  | 'todo'
  | 'in_progress'
  | 'dev_done'
  | 'testing'
  | 'test_done'
  | 'pending_review'
  | 'accepted'
  | 'blocked'
  | 'rework';

export type ModelRole =
  | 'planner'
  | 'executor'
  | 'reviewer'
  | 'tester'
  | 'summarizer';

export type TemplateName =
  | 'brainstorm'
  | 'write-gdd'
  | 'plan-task'
  | 'implement-task'
  | 'test-build'
  | 'review-feedback'
  | 'diagnose-failure';

export type ProjectState = {
  projectId: string;
  projectPath: string;
  platform: BuildTarget;
  phase: ProjectPhase;
  selectedDirection?: string;
  currentTaskId?: string;
  lastBuildStatus?: 'pass' | 'fail';
  idea?: string;
  directions?: Direction[];
  recommendedDirection?: string;
  failureCounts?: Partial<Record<TemplateName, number>>;
  modelEscalations?: ModelEscalation[];
  recentReports?: string[];
  archived?: boolean;
  archivedAt?: string;
  updatedAt: string;
};

export type Direction = {
  id: number;
  title: string;
  summary: string;
  feasibility: string;
  largestRisk: string;
  recommendationScore: number;
};

export type GameTeamConfig = {
  defaultPlatform: BuildTarget;
  models: Record<ModelRole, string>;
  commands?: {
    typecheck?: string;
    build?: Partial<Record<BuildTarget, string>>;
    smokeWeb?: string;
    packageSize?: Partial<Record<BuildTarget, string>>;
  };
};

export type TaskTemplateResult = {
  status: 'success' | 'needs_input' | 'failed';
  summary: string;
  changedDocs?: string[];
  changedFiles?: string[];
  proposedTasks?: string[];
  risks?: string[];
  nextCommand?: string;
};

export type BoardTask = {
  id: string;
  title: string;
  status: TaskStatus;
  priority?: string;
  notes?: string[];
  reworkCount?: number;
  createdAt: string;
  updatedAt: string;
};

export type TaskBoardData = {
  projectId: string;
  tasks: BoardTask[];
  updatedAt: string;
};

export type FileChange = {
  path: string;
  content: string;
  operation: 'write' | 'append';
};

export type ToolResult = {
  status: 'pass' | 'fail';
  summary: string;
  artifacts?: string[];
  errors?: string[];
};

export type AcceptanceReport = {
  projectId: string;
  target: BuildTarget;
  status: 'pass' | 'fail';
  checks: ToolResult[];
  screenshots: string[];
  packageSize?: string;
  bugs: string[];
  manualChecks: string[];
  createdAt: string;
};

export type DiagnosisCategory =
  | 'code'
  | 'asset'
  | 'test'
  | 'build_config'
  | 'environment'
  | 'needs_human';

export type DiagnosisReport = {
  projectId: string;
  target: BuildTarget;
  status: 'actionable' | 'needs_human';
  category: DiagnosisCategory;
  rootCause: string;
  blockedTaskIds: string[];
  reworkTaskIds: string[];
  needsHuman: boolean;
  affectsGdd: boolean;
  sourceReport?: string;
  createdAt: string;
};

export type ModelEscalation = {
  template: TemplateName;
  fromRole: ModelRole;
  toRole: ModelRole;
  reason: string;
  createdAt: string;
};

export type CommandResult = TaskTemplateResult & {
  phase?: ProjectPhase;
};

export type AutoRunOptions = {
  until: AutoRunUntil;
  target: BuildTarget;
  maxSteps: number;
  autoFix: boolean;
  maxFixCycles: number;
};
