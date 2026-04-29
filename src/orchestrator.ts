import { appendFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  BrainstormOutput,
  ImplementTaskOutput,
  PlanTaskOutput,
  ReviewFeedbackOutput,
  TestBuildAgentOutput,
  WriteGddOutput,
} from './schemas.js';
import { loadConfig } from './config.js';
import { DocumentStore } from './document-store.js';
import { runTemplate } from './agent-runner.js';
import { LocalTools } from './local-tools.js';
import { ModelRouter } from './model-router.js';
import {
  artifactsDir,
  assertInsideAllowedRoots,
  ensureDir,
  gamesDir,
  projectArtifactsDir,
  projectDocsDir,
  stateDir,
} from './paths.js';
import { createProjectId, loadState, requireState, saveState } from './state.js';
import { saveAcceptanceReport } from './reports.js';
import type {
  AcceptanceReport,
  BuildTarget,
  CommandResult,
  Direction,
  FileChange,
  ProjectState,
  TemplateName,
} from './types.js';

export class Orchestrator {
  async newProject(idea: string): Promise<CommandResult> {
    const config = await loadConfig();
    const projectId = createProjectId(idea);
    const state: ProjectState = {
      projectId,
      projectPath: `${gamesDir}/${projectId}`,
      platform: config.defaultPlatform,
      phase: 'idea',
      idea,
      updatedAt: new Date().toISOString(),
      failureCounts: {},
      modelEscalations: [],
      recentReports: [],
    };
    await ensureProjectDirs(projectId);

    const brainstorm = await this.runAgent(
      'brainstorm',
      state,
      BrainstormOutput,
      `Idea:\n${idea}\n\nTarget platform: ${config.defaultPlatform}`,
    );

    const directions: Direction[] = brainstorm.directions.map((direction, index) => ({
      id: index + 1,
      title: direction.title,
      summary: direction.summary,
      feasibility: [
        direction.mvpWithinFewCoreScripts ? 'small MVP' : 'large MVP',
        direction.playableWithinTwoDays ? 'two-day playable' : 'needs more time',
        direction.fitsWechatMiniGameConstraints ? 'fits WeChat' : 'WeChat risk',
      ].join(', '),
      largestRisk: direction.largestTechnicalRisk,
      recommendationScore: direction.recommendationScore,
    }));

    await saveState({
      ...state,
      directions,
      recommendedDirection: brainstorm.recommendedDirection,
    });

    const docs = new DocumentStore(projectId);
    const decisionSection = `## ${new Date().toISOString().slice(0, 10)}
- 问题：候选方向评估
- 结论：推荐 ${brainstorm.recommendedDirection}
- 原因：${brainstorm.reasoning}
`;
    const existingDecisions = await docs.readDoc('DECISIONS.md');
    const decisionsPath = existingDecisions.trim()
      ? await docs.appendDoc('DECISIONS.md', decisionSection)
      : await docs.writeDoc('DECISIONS.md', `# Decisions\n\n${decisionSection}`);

    return {
      status: 'success',
      phase: 'idea',
      summary: formatDirections(directions, brainstorm.recommendedDirection),
      changedDocs: [decisionsPath],
      nextCommand: brainstorm.nextCommand,
    };
  }

  async chooseDirection(choiceId: number, notes: string): Promise<CommandResult> {
    const state = await requireState();
    const choice = state.directions?.find((direction) => direction.id === choiceId);
    if (!choice) {
      return {
        status: 'needs_input',
        phase: state.phase,
        summary: `Direction ${choiceId} was not found. Run game-team status to see available directions.`,
        nextCommand: 'game-team status',
      };
    }

    const output = await this.runAgent(
      'write-gdd',
      state,
      WriteGddOutput,
      `Selected direction:\n${JSON.stringify(choice, null, 2)}\n\nProducer notes:\n${notes}`,
      { choice, notes },
    );

    const docs = new DocumentStore(state.projectId);
    const changedDocs = [
      await docs.writeDoc('GDD.md', output.gddMarkdown),
      await docs.writeDoc('ACCEPTANCE.md', output.acceptanceMarkdown),
      await docs.writeDoc('ASSETS.md', output.assetsMarkdown),
      await docs.appendDoc('DECISIONS.md', output.decisionsMarkdown),
      await docs.writeDoc('TASKS.md', '# Tasks\n\nRun `game-team plan` to generate tasks.\n'),
    ];

    await saveState({
      ...state,
      phase: 'gdd',
      selectedDirection: choice.title,
    });

    return {
      status: 'success',
      phase: 'gdd',
      summary: `Selected ${choice.title}. GDD and baseline docs are ready.`,
      changedDocs,
      risks: output.scopeCuts,
      nextCommand: output.nextCommand,
    };
  }

  async planTasks(): Promise<CommandResult> {
    const state = await requireState();
    const docs = new DocumentStore(state.projectId);
    const context = await docs.loadContext();
    const output = await this.runAgent(
      'plan-task',
      state,
      PlanTaskOutput,
      `Plan executable tasks from this context:\n\n${context}`,
    );

    const tasksPath = await docs.writeDoc('TASKS.md', output.tasksMarkdown);
    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: output.recommendedNextTaskId,
    });

    return {
      status: 'success',
      phase: 'implementation',
      summary: `Task plan updated. Recommended next task: ${output.recommendedNextTaskId}.`,
      changedDocs: [tasksPath],
      proposedTasks: output.proposedTasks,
      risks: output.riskTasks,
      nextCommand: output.nextCommand,
    };
  }

  async implementTask(taskId: string): Promise<CommandResult> {
    const state = await requireState();
    const docs = new DocumentStore(state.projectId);
    const context = await docs.loadContext();
    const output = await this.runAgent(
      'implement-task',
      state,
      ImplementTaskOutput,
      `Implement task ${taskId} using this context:\n\n${context}`,
      { taskId },
    );

    const changedFiles = await applyFileChanges(state.projectId, output.fileChanges);

    const config = await loadConfig();
    const tools = new LocalTools(state, config);
    const checks = [];
    if (output.checksToRun.some((check) => check.toLowerCase().includes('typecheck'))) {
      checks.push(await tools.runTypecheck());
    }
    checks.push(await tools.listChangedFiles());
    const hasFailedCheck = checks.some((check) => check.status === 'fail');
    const taskStatusPath = await docs.updateTaskStatus(
      taskId,
      hasFailedCheck ? 'blocked' : 'done',
    );

    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: taskId,
    });

    return {
      status: hasFailedCheck ? 'failed' : 'success',
      phase: 'implementation',
      summary: output.summary,
      changedFiles,
      changedDocs: Array.from(new Set([...output.changedDocs, taskStatusPath])),
      risks: [
        ...output.risks,
        ...checks.flatMap((check) => check.errors ?? []),
      ],
      nextCommand: output.nextCommand,
    };
  }

  async testBuild(target: BuildTarget): Promise<CommandResult> {
    const state = await requireState();
    const config = await loadConfig();
    const tools = new LocalTools(state, config);
    const checks = [
      await tools.runTypecheck(),
      await tools.runCocosBuild(target),
    ];

    const screenshots: string[] = [];
    if (target === 'web') {
      checks.push(await tools.runWebSmokeTest());
      const screenshot = await tools.captureScreenshot('web-main');
      checks.push(screenshot);
      screenshots.push(...(screenshot.artifacts ?? []));
    }
    checks.push(await tools.checkPackageSize(target));

    const status = checks.every((check) => check.status === 'pass') ? 'pass' : 'fail';
    const report: AcceptanceReport = {
      projectId: state.projectId,
      target,
      status,
      checks,
      screenshots,
      bugs: checks.flatMap((check) => check.errors ?? []),
      manualChecks: [
        'Open in WeChat DevTools for platform-specific verification.',
        'Run a real-device playtest before accepting the MVP.',
      ],
      createdAt: new Date().toISOString(),
    };
    const reportPath = await saveAcceptanceReport(report);

    const agentSummary = await this.runAgent(
      'test-build',
      state,
      TestBuildAgentOutput,
      `Summarize this acceptance report:\n${JSON.stringify(report, null, 2)}`,
      { target, report },
    );

    await saveState({
      ...state,
      phase: 'testing',
      lastBuildStatus: status,
      recentReports: [...(state.recentReports ?? []), reportPath].slice(-5),
    });

    return {
      status: status === 'pass' ? 'success' : 'failed',
      phase: 'testing',
      summary: agentSummary.summary,
      changedDocs: [reportPath],
      risks: [...agentSummary.bugs, ...agentSummary.manualChecks],
      nextCommand: agentSummary.nextCommand,
    };
  }

  async reviewFeedback(feedback: string): Promise<CommandResult> {
    const state = await requireState();
    const docs = new DocumentStore(state.projectId);
    const context = await docs.loadContext();
    const output = await this.runAgent(
      'review-feedback',
      state,
      ReviewFeedbackOutput,
      `Playtest feedback:\n${feedback}\n\nContext:\n${context}`,
      { feedback },
    );

    const changedDocs = [
      await docs.appendDoc('TASKS.md', output.tasksMarkdownAppend),
    ];
    if (output.decisionMarkdownAppend) {
      changedDocs.push(await docs.appendDoc('DECISIONS.md', output.decisionMarkdownAppend));
    }

    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: output.recommendedNextTaskId,
    });

    return {
      status: 'success',
      phase: 'implementation',
      summary: `Added ${output.addedTasks.length} feedback task(s).`,
      changedDocs,
      proposedTasks: output.addedTasks,
      risks: output.affectsGdd ? ['Feedback may affect GDD.'] : [],
      nextCommand: output.nextCommand,
    };
  }

  async status(): Promise<CommandResult> {
    const state = await loadState();
    if (!state) {
      return {
        status: 'needs_input',
        summary: 'No active project.',
        nextCommand: 'game-team new "<一句话创意>"',
      };
    }

    return {
      status: 'success',
      phase: state.phase,
      summary: [
        `Project: ${state.projectId}`,
        `Phase: ${state.phase}`,
        `Platform: ${state.platform}`,
        state.selectedDirection ? `Direction: ${state.selectedDirection}` : undefined,
        state.currentTaskId ? `Current task: ${state.currentTaskId}` : undefined,
        state.lastBuildStatus ? `Last build: ${state.lastBuildStatus}` : undefined,
        state.directions?.length
          ? `Directions:\n${formatDirections(state.directions, state.recommendedDirection)}`
          : undefined,
      ]
        .filter(Boolean)
        .join('\n'),
      nextCommand: nextCommandForState(state),
    };
  }

  private async runAgent<T>(
    template: TemplateName,
    state: ProjectState,
    schema: Parameters<typeof runTemplate<T>>[0]['schema'],
    prompt: string,
    extra: Partial<Parameters<typeof runTemplate<T>>[0]> = {},
  ): Promise<T> {
    const config = await loadConfig();
    const router = new ModelRouter(config);
    const routed = router.modelFor(template, state);
    if (routed.escalation) {
      await saveState({
        ...state,
        modelEscalations: [...(state.modelEscalations ?? []), routed.escalation],
      });
    }

    try {
      return await runTemplate<T>({
        template,
        model: routed.model,
        schema,
        prompt,
        state,
        escalation: routed.escalation,
        ...extra,
      });
    } catch (error) {
      const failureCounts = {
        ...(state.failureCounts ?? {}),
        [template]: (state.failureCounts?.[template] ?? 0) + 1,
      };
      await saveState({ ...state, failureCounts });
      throw error;
    }
  }
}

async function ensureProjectDirs(projectId: string): Promise<void> {
  await Promise.all([
    ensureDir(stateDir),
    ensureDir(projectDocsDir(projectId)),
    ensureDir(`${gamesDir}/${projectId}`),
    ensureDir(projectArtifactsDir(projectId)),
  ]);
}

async function applyFileChanges(
  projectId: string,
  changes: FileChange[],
): Promise<string[]> {
  const allowedRoots = [
    stateDir,
    projectDocsDir(projectId),
    `${gamesDir}/${projectId}`,
    projectArtifactsDir(projectId),
  ];
  const validated = changes.map((change) => ({
    change,
    resolved: assertInsideAllowedRoots(process.cwd(), change.path, allowedRoots),
  }));
  const changed: string[] = [];
  for (const { change, resolved } of validated) {
    await ensureDir(dirname(resolved));
    if (change.operation === 'append') {
      await appendFile(resolved, `${change.content.trim()}\n`, 'utf8');
    } else {
      await writeFile(resolved, `${change.content.trim()}\n`, 'utf8');
    }
    changed.push(change.path);
  }
  return changed;
}

function formatDirections(directions: Direction[], recommended?: string): string {
  return directions
    .map((direction) =>
      [
        `${direction.id}. ${direction.title}${direction.title === recommended ? ' (recommended)' : ''}`,
        `   ${direction.summary}`,
        `   Feasibility: ${direction.feasibility}`,
        `   Risk: ${direction.largestRisk}`,
      ].join('\n'),
    )
    .join('\n');
}

function nextCommandForState(state: ProjectState): string {
  switch (state.phase) {
    case 'idea':
      return 'game-team choose <方案编号> --notes "<补充决策>"';
    case 'gdd':
      return 'game-team plan';
    case 'implementation':
      return `game-team implement ${state.currentTaskId ?? '<任务编号>'}`;
    case 'testing':
      return 'game-team review "<试玩反馈>"';
    case 'accepted':
      return 'MVP accepted';
  }
}
