export type BuildTarget = 'web' | 'wechat';

export type ProjectPhase =
  | 'idea'
  | 'gdd'
  | 'implementation'
  | 'testing'
  | 'accepted';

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
  | 'review-feedback';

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
