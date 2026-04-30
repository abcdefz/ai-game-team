import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  BrainstormOutput,
  DiagnoseFailureOutput,
  ImplementTaskOutput,
  PlanTaskOutput,
  ReviewFeedbackOutput,
  TestBuildAgentOutput,
  WriteGddOutput,
} from './schemas.js';
import { ensureProjectConfig, loadConfig } from './config.js';
import { DocumentStore } from './document-store.js';
import { runTemplate } from './agent-runner.js';
import { LocalTools } from './local-tools.js';
import { ModelRouter } from './model-router.js';
import {
  assertInsideAllowedRoots,
  ensureDir,
  gamesDir,
  projectArtifactsDir,
  projectDocsDir,
  stateDir,
} from './paths.js';
import {
  archiveProject as archiveProjectState,
  createUniqueProjectId,
  listProjectStates,
  loadActiveProjectId,
  loadState,
  requireState,
  saveState,
} from './state.js';
import { saveAcceptanceReport, saveDiagnosisReport } from './reports.js';
import { TaskBoard } from './task-board.js';
import type {
  AcceptanceReport,
  AutoRunOptions,
  BuildTarget,
  CommandResult,
  DiagnosisCategory,
  DiagnosisReport,
  Direction,
  FileChange,
  ProjectState,
  TemplateName,
} from './types.js';

export class Orchestrator {
  async newProject(idea: string): Promise<CommandResult> {
    const config = await loadConfig();
    const projectId = await createUniqueProjectId(idea);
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

    const tasksMd =
      TaskBoard.fromMarkdown(state.projectId, output.tasksMarkdown).tasks.length === 0 &&
      output.proposedTasks.length
        ? [
            '# Tasks',
            '',
            '## 待开发',
            '',
            ...output.proposedTasks.map((id) => `- [ ] ${id} ${id} (status: todo)`),
          ].join('\n')
        : output.tasksMarkdown;
    const tasksPath = await docs.writeDoc('TASKS.md', tasksMd);
    const board = TaskBoard.fromMarkdown(state.projectId, tasksMd);
    await board.save();
    await board.syncMarkdown();
    const nextTaskId = board.nextImplementableTaskId() ?? output.recommendedNextTaskId;
    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: nextTaskId,
    });

    return {
      status: 'success',
      phase: 'implementation',
      summary: `Task board updated. Recommended next task: ${nextTaskId}.`,
      changedDocs: [tasksPath],
      proposedTasks: output.proposedTasks,
      risks: output.riskTasks,
      nextCommand: output.nextCommand,
    };
  }

  async implementTask(taskId: string): Promise<CommandResult> {
    const state = await requireState();
    const docs = new DocumentStore(state.projectId);
    const board = await TaskBoard.load(state.projectId);
    board.setStatus(taskId, 'in_progress');
    await board.save();
    await board.syncMarkdown();
    const context = await docs.loadContext();
    const output = await this.runAgent(
      'implement-task',
      state,
      ImplementTaskOutput,
      `Implement task ${taskId} using this context:\n\n${context}`,
      { taskId },
    );

    const changedFiles = await applyFileChanges(state.projectId, output.fileChanges);

    const config = await loadConfig(state.projectId);
    const tools = new LocalTools(state, config);
    const checks = [];
    if (output.checksToRun.some((check) => check.toLowerCase().includes('typecheck'))) {
      checks.push(await tools.runTypecheck());
    }
    checks.push(await tools.listChangedFiles());
    const hasFailedCheck = checks.some((check) => check.status === 'fail');
    board.setStatus(
      taskId,
      hasFailedCheck ? 'blocked' : 'dev_done',
      hasFailedCheck ? 'Quick checks failed.' : 'Implementation quick checks passed.',
    );
    await board.save();
    const taskStatusPath = await board.syncMarkdown();
    const nextTaskId = hasFailedCheck ? taskId : board.nextImplementableTaskId();

    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: nextTaskId ?? taskId,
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
      nextCommand: hasFailedCheck
        ? output.nextCommand
        : nextTaskId
          ? `game-team implement ${nextTaskId}`
          : 'game-team test-build web',
    };
  }

  async testBuild(target: BuildTarget): Promise<CommandResult> {
    const state = await requireState();
    const config = await loadConfig(state.projectId);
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
    const board = await TaskBoard.load(state.projectId);
    board.moveStatus('dev_done', 'testing', `Started ${target} acceptance checks.`);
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
    if (status === 'pass') {
      board.moveStatus('testing', 'pending_review', `${target} acceptance checks passed.`);
    } else {
      board.moveStatus('testing', 'blocked', `${target} acceptance checks failed.`);
    }
    await board.save();
    const tasksPath = await board.syncMarkdown();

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
      changedDocs: [reportPath, tasksPath],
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
    const board = await TaskBoard.load(state.projectId);
    const addedTaskIds = board.addTasksFromMarkdown(output.tasksMarkdownAppend, 'specified');
    await board.save();
    changedDocs.push(await board.syncMarkdown());
    if (output.decisionMarkdownAppend) {
      changedDocs.push(await docs.appendDoc('DECISIONS.md', output.decisionMarkdownAppend));
    }

    await saveState({
      ...state,
      phase: 'implementation',
      currentTaskId: addedTaskIds[0] ?? output.recommendedNextTaskId,
    });

    return {
      status: 'success',
      phase: 'implementation',
      summary: `Added ${output.addedTasks.length} feedback task(s).`,
      changedDocs,
      proposedTasks: addedTaskIds.length ? addedTaskIds : output.addedTasks,
      risks: output.affectsGdd ? ['Feedback may affect GDD.'] : [],
      nextCommand: output.nextCommand,
    };
  }

  async diagnoseFailure(target: BuildTarget): Promise<CommandResult> {
    const state = await requireState();
    const docs = new DocumentStore(state.projectId);
    const board = await TaskBoard.load(state.projectId);
    const reportInfo = await loadLatestAcceptanceReport(state);
    const blockedTaskIds = board.blockedTaskIds();
    const context = await docs.loadContext();

    const hardStop = classifyHardStop(reportInfo.report, blockedTaskIds);
    const diagnosis = hardStop
      ? {
          category: hardStop.category,
          rootCause: hardStop.rootCause,
          reworkTasksMarkdown: '',
          needsHuman: true,
          affectsGdd: false,
          blockedTaskIds,
          nextCommand: 'game-team status',
        }
      : await this.runAgent(
          'diagnose-failure',
          state,
          DiagnoseFailureOutput,
          [
            `Target: ${target}`,
            `Blocked tasks:\n${JSON.stringify(blockedTaskIds, null, 2)}`,
            `Latest acceptance report:\n${JSON.stringify(reportInfo.report ?? null, null, 2)}`,
            `Project context:\n${context}`,
          ].join('\n\n---\n\n'),
          { target, report: reportInfo.report },
        );

    const taskIdsForRework = diagnosis.blockedTaskIds.length
      ? diagnosis.blockedTaskIds
      : blockedTaskIds;
    const converted = diagnosis.needsHuman
      ? []
      : board.moveBlockedToRework(
          taskIdsForRework,
          2,
          `Auto diagnosis: ${diagnosis.rootCause}`,
        );
    const added = diagnosis.needsHuman
      ? []
      : board.addTasksFromMarkdown(diagnosis.reworkTasksMarkdown, 'rework');

    await board.save();
    const tasksPath = await board.syncMarkdown();
    const decisionPath = await docs.appendDoc(
      'DECISIONS.md',
      `## ${new Date().toISOString().slice(0, 10)}
- 问题：自动诊断
- 结论：${diagnosis.rootCause}
- 分类：${diagnosis.category}
- 需要人工：${diagnosis.needsHuman ? '是' : '否'}
`,
    );

    const diagnosisReport: DiagnosisReport = {
      projectId: state.projectId,
      target,
      status: diagnosis.needsHuman ? 'needs_human' : 'actionable',
      category: diagnosis.category,
      rootCause: diagnosis.rootCause,
      blockedTaskIds,
      reworkTaskIds: [...converted, ...added],
      needsHuman: diagnosis.needsHuman,
      affectsGdd: diagnosis.affectsGdd,
      sourceReport: reportInfo.path,
      createdAt: new Date().toISOString(),
    };
    const reportPath = await saveDiagnosisReport(diagnosisReport);

    if (!diagnosis.needsHuman) {
      await saveState({
        ...state,
        phase: 'implementation',
        currentTaskId: board.nextImplementableTaskId() ?? state.currentTaskId,
      });
    }

    return {
      status: diagnosis.needsHuman ? 'needs_input' : 'success',
      phase: diagnosis.needsHuman ? state.phase : 'implementation',
      summary: diagnosis.rootCause,
      changedDocs: [reportPath, tasksPath, decisionPath],
      proposedTasks: [...converted, ...added],
      risks: diagnosis.needsHuman ? ['Manual configuration or verification is required.'] : [],
      nextCommand: diagnosis.nextCommand,
    };
  }

  async runAuto(options: AutoRunOptions): Promise<CommandResult> {
    const startedState = await loadState();
    if (!startedState) {
      return {
        status: 'needs_input',
        summary: 'No active project.',
        nextCommand: 'game-team new "<一句话创意>"',
      };
    }

    const steps: string[] = [];
    const changedDocs = new Set<string>();
    const changedFiles = new Set<string>();
    const proposedTasks = new Set<string>();
    const risks: string[] = [];
    let fixCycles = 0;

    for (let index = 0; index < options.maxSteps; index += 1) {
      const state = await requireState();

      if (state.phase === 'idea') {
        return summarizeAutoRun({
          status: 'needs_input',
          phase: state.phase,
          steps,
          changedDocs,
          changedFiles,
          proposedTasks,
          risks,
          stopReason: 'Direction selection needs a human decision.',
          nextCommand: 'game-team choose <方案编号> --notes "<补充决策>"',
        });
      }

      if (state.phase === 'gdd') {
        const result = await this.planTasks();
        collectAutoResult('plan', result, steps, changedDocs, changedFiles, proposedTasks, risks);
        if (result.status !== 'success') {
          return summarizeAutoRun({
            status: result.status,
            phase: result.phase,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
            stopReason: 'Task planning did not complete successfully.',
            nextCommand: result.nextCommand,
          });
        }
        continue;
      }

      if (state.phase === 'implementation') {
        const board = await TaskBoard.load(state.projectId);
        const taskId = board.nextImplementableTaskId();
        if (!taskId) {
          if (board.hasPendingReview()) {
            return summarizeAutoRun({
              status: 'needs_input',
              phase: state.phase,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
              stopReason: 'Task board has items waiting for human verification.',
              nextCommand: 'game-team review "<试玩反馈>"',
            });
          }
          if (!board.hasTasksReadyForBuild()) {
            if (options.autoFix && board.blockedTaskIds().length) {
              if (fixCycles >= options.maxFixCycles) {
                return summarizeAutoRun({
                  status: 'needs_input',
                  phase: state.phase,
                  steps,
                  changedDocs,
                  changedFiles,
                  proposedTasks,
                  risks,
                  stopReason: `Reached max auto-fix cycles (${options.maxFixCycles}).`,
                  nextCommand: 'game-team diagnose',
                });
              }
              const result = await this.diagnoseFailure(options.target);
              fixCycles += 1;
              collectAutoResult(
                'diagnose',
                result,
                steps,
                changedDocs,
                changedFiles,
                proposedTasks,
                risks,
              );
              if (result.status !== 'success') {
                return summarizeAutoRun({
                  status: result.status,
                  phase: result.phase,
                  steps,
                  changedDocs,
                  changedFiles,
                  proposedTasks,
                  risks,
                  stopReason: 'Diagnosis requires human input.',
                  nextCommand: result.nextCommand,
                });
              }
              continue;
            }
            return summarizeAutoRun({
              status: 'needs_input',
              phase: state.phase,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
              stopReason: 'No implementable or build-ready tasks were found on the board.',
              nextCommand: 'game-team status',
            });
          }
          const result = await this.testBuild(options.target);
          collectAutoResult(
            `test-build ${options.target}`,
            result,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
          );
          if (result.status !== 'success' && options.autoFix) {
            if (fixCycles >= options.maxFixCycles) {
              return summarizeAutoRun({
                status: 'needs_input',
                phase: result.phase,
                steps,
                changedDocs,
                changedFiles,
                proposedTasks,
                risks,
                stopReason: `Reached max auto-fix cycles (${options.maxFixCycles}).`,
                nextCommand: 'game-team diagnose',
              });
            }
            const diagnosis = await this.diagnoseFailure(options.target);
            fixCycles += 1;
            collectAutoResult(
              'diagnose',
              diagnosis,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
            );
            if (diagnosis.status !== 'success') {
              return summarizeAutoRun({
                status: diagnosis.status,
                phase: diagnosis.phase,
                steps,
                changedDocs,
                changedFiles,
                proposedTasks,
                risks,
                stopReason: 'Diagnosis requires human input.',
                nextCommand: diagnosis.nextCommand,
              });
            }
            continue;
          }
          return summarizeAutoRun({
            status: result.status,
            phase: result.phase,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
            stopReason:
              result.status === 'success'
                ? 'Automatic build checks completed; human playtest is next.'
                : 'Build or acceptance checks failed.',
            nextCommand: result.nextCommand,
          });
        }

        const result = await this.implementTask(taskId);
        collectAutoResult(
          `implement ${taskId}`,
          result,
          steps,
          changedDocs,
          changedFiles,
          proposedTasks,
          risks,
        );
        if (result.status !== 'success') {
          if (options.autoFix) {
            if (fixCycles >= options.maxFixCycles) {
              return summarizeAutoRun({
                status: 'needs_input',
                phase: result.phase,
                steps,
                changedDocs,
                changedFiles,
                proposedTasks,
                risks,
                stopReason: `Reached max auto-fix cycles (${options.maxFixCycles}).`,
                nextCommand: 'game-team diagnose',
              });
            }
            const diagnosis = await this.diagnoseFailure(options.target);
            fixCycles += 1;
            collectAutoResult(
              'diagnose',
              diagnosis,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
            );
            if (diagnosis.status === 'success') {
              continue;
            }
            return summarizeAutoRun({
              status: diagnosis.status,
              phase: diagnosis.phase,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
              stopReason: 'Diagnosis requires human input.',
              nextCommand: diagnosis.nextCommand,
            });
          }
          return summarizeAutoRun({
            status: result.status,
            phase: result.phase,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
            stopReason: `Task ${taskId} failed quick checks.`,
            nextCommand: result.nextCommand,
          });
        }
        continue;
      }

      if (state.phase === 'testing') {
        if (options.autoFix && state.lastBuildStatus === 'fail') {
          if (fixCycles >= options.maxFixCycles) {
            return summarizeAutoRun({
              status: 'needs_input',
              phase: state.phase,
              steps,
              changedDocs,
              changedFiles,
              proposedTasks,
              risks,
              stopReason: `Reached max auto-fix cycles (${options.maxFixCycles}).`,
              nextCommand: 'game-team diagnose',
            });
          }
          const diagnosis = await this.diagnoseFailure(options.target);
          fixCycles += 1;
          collectAutoResult(
            'diagnose',
            diagnosis,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
          );
          if (diagnosis.status === 'success') {
            continue;
          }
          return summarizeAutoRun({
            status: diagnosis.status,
            phase: diagnosis.phase,
            steps,
            changedDocs,
            changedFiles,
            proposedTasks,
            risks,
            stopReason: 'Diagnosis requires human input.',
            nextCommand: diagnosis.nextCommand,
          });
        }
        return summarizeAutoRun({
          status: 'needs_input',
          phase: state.phase,
          steps,
          changedDocs,
          changedFiles,
          proposedTasks,
          risks,
          stopReason: 'Testing phase needs human playtest feedback.',
          nextCommand: 'game-team review "<试玩反馈>"',
        });
      }

      return summarizeAutoRun({
        status: 'success',
        phase: state.phase,
        steps,
        changedDocs,
        changedFiles,
        proposedTasks,
        risks,
        stopReason: 'Project is already accepted.',
        nextCommand: 'MVP accepted',
      });
    }

    const state = await requireState();
    return summarizeAutoRun({
      status: 'needs_input',
      phase: state.phase,
      steps,
      changedDocs,
      changedFiles,
      proposedTasks,
      risks,
      stopReason: `Reached max auto steps (${options.maxSteps}).`,
      nextCommand: 'game-team run --max-steps <更大的数字>',
    });
  }

  async listProjects(includeArchived = false): Promise<CommandResult> {
    const [projects, activeProjectId] = await Promise.all([
      listProjectStates({ includeArchived }),
      loadActiveProjectId(),
    ]);

    if (!projects.length) {
      return {
        status: 'needs_input',
        summary: 'No projects found.',
        nextCommand: 'game-team new "<一句话创意>"',
      };
    }

    return {
      status: 'success',
      summary: projects
        .map((project) =>
          [
            `${project.projectId === activeProjectId ? '* ' : '  '}${project.projectId}${project.archived ? ' (archived)' : ''}`,
            `    phase: ${project.phase}`,
            `    platform: ${project.platform}`,
            project.selectedDirection ? `    direction: ${project.selectedDirection}` : undefined,
            project.updatedAt ? `    updated: ${project.updatedAt}` : undefined,
          ]
            .filter(Boolean)
            .join('\n'),
        )
        .join('\n\n'),
      nextCommand: 'game-team switch <project-id>',
    };
  }

  async switchProject(projectId: string): Promise<CommandResult> {
    const state = await loadState(projectId);
    if (!state) {
      return {
        status: 'needs_input',
        summary: `Project ${projectId} was not found.`,
        nextCommand: 'game-team list --archived',
      };
    }
    if (state.archived) {
      return {
        status: 'needs_input',
        summary: `Project ${projectId} is archived and cannot be activated.`,
        nextCommand: 'game-team list --archived',
      };
    }

    await saveState(state);
    const board = await TaskBoard.load(state.projectId);
    return {
      status: 'success',
      phase: state.phase,
      summary: [
        `Active project: ${state.projectId}`,
        `Phase: ${state.phase}`,
        board.tasks.length ? `Task board: ${board.summary()}` : undefined,
      ]
        .filter(Boolean)
        .join('\n'),
      nextCommand: nextCommandForState(state),
    };
  }

  async archiveProject(projectId: string): Promise<CommandResult> {
    const archived = await archiveProjectState(projectId);
    return {
      status: 'success',
      phase: archived.phase,
      summary: `Archived project ${archived.projectId}. Its docs, game files, and artifacts remain on disk.`,
      nextCommand: 'game-team list --archived',
    };
  }

  async projectConfig(projectId?: string): Promise<CommandResult> {
    const targetProjectId = projectId ?? (await loadActiveProjectId());
    if (!targetProjectId) {
      return {
        status: 'needs_input',
        summary: 'No active project. Pass --project <project-id> or create a project first.',
        nextCommand: 'game-team list',
      };
    }

    const state = await loadState(targetProjectId);
    if (!state) {
      return {
        status: 'needs_input',
        summary: `Project ${targetProjectId} was not found.`,
        nextCommand: 'game-team list --archived',
      };
    }

    const config = await ensureProjectConfig(targetProjectId);
    return {
      status: 'success',
      phase: state.phase,
      summary: [
        `Project config: ${config.path}`,
        '',
        'Effective config:',
        JSON.stringify(config.config, null, 2),
      ].join('\n'),
      changedDocs: [config.path],
      nextCommand: `Edit ${config.path} to override commands for ${targetProjectId}.`,
    };
  }

  async status(): Promise<CommandResult> {
    const state = await loadState();
    if (!state) {
      const projects = await listProjectStates();
      return {
        status: 'needs_input',
        summary: 'No active project.',
        nextCommand: projects.length
          ? 'game-team switch <project-id>'
          : 'game-team new "<一句话创意>"',
      };
    }

    const board = await TaskBoard.load(state.projectId);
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
        board.tasks.length ? `Task board: ${board.summary()}` : undefined,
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
    const config = await loadConfig(state.projectId);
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

function collectAutoResult(
  label: string,
  result: CommandResult,
  steps: string[],
  changedDocs: Set<string>,
  changedFiles: Set<string>,
  proposedTasks: Set<string>,
  risks: string[],
): void {
  steps.push(`${label}: ${result.status}`);
  for (const doc of result.changedDocs ?? []) {
    changedDocs.add(doc);
  }
  for (const file of result.changedFiles ?? []) {
    changedFiles.add(file);
  }
  for (const task of result.proposedTasks ?? []) {
    proposedTasks.add(task);
  }
  risks.push(...(result.risks ?? []));
}

function summarizeAutoRun(input: {
  status: CommandResult['status'];
  phase?: CommandResult['phase'];
  steps: string[];
  changedDocs: Set<string>;
  changedFiles: Set<string>;
  proposedTasks: Set<string>;
  risks: string[];
  stopReason: string;
  nextCommand?: string;
}): CommandResult {
  const stepSummary = input.steps.length
    ? input.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')
    : 'No automatic steps were run.';

  return {
    status: input.status,
    phase: input.phase,
    summary: `Auto run stopped: ${input.stopReason}\n\nSteps:\n${stepSummary}`,
    changedDocs: [...input.changedDocs],
    changedFiles: [...input.changedFiles],
    proposedTasks: [...input.proposedTasks],
    risks: Array.from(new Set(input.risks)),
    nextCommand: input.nextCommand,
  };
}

async function loadLatestAcceptanceReport(state: ProjectState): Promise<{
  path?: string;
  report?: AcceptanceReport;
}> {
  const path = state.recentReports?.[state.recentReports.length - 1];
  if (!path) {
    return {};
  }
  try {
    return {
      path,
      report: JSON.parse(await readFile(path, 'utf8')) as AcceptanceReport,
    };
  } catch {
    return { path };
  }
}

function classifyHardStop(
  report: AcceptanceReport | undefined,
  blockedTaskIds: string[],
): { category: DiagnosisCategory; rootCause: string } | undefined {
  const text = [
    ...(report?.bugs ?? []),
    ...(report?.checks.flatMap((check) => [check.summary, ...(check.errors ?? [])]) ?? []),
  ].join('\n');
  if (
    /No Cocos build command|commands\.build|No web smoke test command|commands\.smokeWeb|No screenshot-capable|No package size command|build directory found/i.test(
      text,
    )
  ) {
    return {
      category: 'build_config',
      rootCause:
        'Build, smoke test, screenshot, or package-size commands are missing. Configure local project commands before auto-fix can continue.',
    };
  }
  if (!report && blockedTaskIds.length === 0) {
    return {
      category: 'needs_human',
      rootCause: 'No failed report or blocked task was found to diagnose.',
    };
  }
  return undefined;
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
