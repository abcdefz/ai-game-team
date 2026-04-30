import { z } from 'zod';

export const DirectionSchema = z.object({
  title: z.string(),
  summary: z.string(),
  mvpWithinFewCoreScripts: z.boolean(),
  dependsOnComplexPhysicsOrAiOrNetwork: z.boolean(),
  playableWithinTwoDays: z.boolean(),
  fitsWechatMiniGameConstraints: z.boolean(),
  coreAcceptanceAction: z.string(),
  largestTechnicalRisk: z.string(),
  recommendationScore: z.number().min(1).max(5),
});

export const BrainstormOutput = z.object({
  directions: z.array(DirectionSchema).min(3).max(5),
  recommendedDirection: z.string(),
  reasoning: z.string(),
  nextCommand: z.string(),
});

export const WriteGddOutput = z.object({
  title: z.string(),
  gddMarkdown: z.string(),
  acceptanceMarkdown: z.string(),
  assetsMarkdown: z.string(),
  decisionsMarkdown: z.string(),
  scopeCuts: z.array(z.string()),
  nextCommand: z.string(),
});

export const PlanTaskOutput = z.object({
  tasksMarkdown: z.string(),
  recommendedNextTaskId: z.string(),
  riskTasks: z.array(z.string()),
  proposedTasks: z.array(z.string()),
  nextCommand: z.string(),
});

export const FileChangeSchema = z.object({
  path: z.string(),
  content: z.string(),
  operation: z.enum(['write', 'append']),
});

export const ImplementTaskOutput = z.object({
  summary: z.string(),
  fileChanges: z.array(FileChangeSchema),
  changedDocs: z.array(z.string()),
  risks: z.array(z.string()),
  checksToRun: z.array(z.string()),
  nextCommand: z.string(),
});

export const TestBuildAgentOutput = z.object({
  summary: z.string(),
  bugs: z.array(z.string()),
  manualChecks: z.array(z.string()),
  passed: z.boolean(),
  nextCommand: z.string(),
});

export const ReviewFeedbackOutput = z.object({
  tasksMarkdownAppend: z.string(),
  decisionMarkdownAppend: z.string().optional(),
  addedTasks: z.array(z.string()),
  affectsGdd: z.boolean(),
  needsRetest: z.boolean(),
  recommendedNextTaskId: z.string(),
  nextCommand: z.string(),
});

export const DiagnoseFailureOutput = z.object({
  category: z.enum([
    'code',
    'asset',
    'test',
    'build_config',
    'environment',
    'needs_human',
  ]),
  rootCause: z.string(),
  reworkTasksMarkdown: z.string(),
  needsHuman: z.boolean(),
  affectsGdd: z.boolean(),
  blockedTaskIds: z.array(z.string()),
  nextCommand: z.string(),
});

export const TaskStatus = z.enum([
  'todo',
  'in-progress',
  'done',
  'blocked',
]);
