#!/usr/bin/env node
import { Orchestrator } from './orchestrator.js';
import type { AutoRunUntil, BuildTarget, CommandResult } from './types.js';

const orchestrator = new Orchestrator();

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help' || command === '-h') {
    usage();
    return;
  }

  switch (command) {
    case 'new':
      requireArg(args[0], 'Usage: game-team new "<一句话创意>"');
      printResult(await orchestrator.newProject(args.join(' ')));
      return;
    case 'status':
      printResult(await orchestrator.status());
      return;
    case 'list':
      printResult(await orchestrator.listProjects(args.includes('--archived')));
      return;
    case 'switch':
      requireArg(args[0], 'Usage: game-team switch <project-id>');
      printResult(await orchestrator.switchProject(args[0]));
      return;
    case 'archive':
      requireArg(args[0], 'Usage: game-team archive <project-id>');
      printResult(await orchestrator.archiveProject(args[0]));
      return;
    case 'config':
      printResult(await orchestrator.projectConfig(readValueFlag(args, '--project')));
      return;
    case 'choose': {
      requireArg(args[0], 'Usage: game-team choose <方案编号> --notes "<补充决策>"');
      const choice = Number.parseInt(args[0], 10);
      if (!Number.isFinite(choice)) {
        throw new Error('Choice must be a number.');
      }
      printResult(await orchestrator.chooseDirection(choice, readRestFlag(args, '--notes') ?? ''));
      return;
    }
    case 'plan':
      printResult(await orchestrator.planTasks());
      return;
    case 'run': {
      const until = (readValueFlag(args, '--until') ?? 'test-build') as AutoRunUntil;
      if (until !== 'needs-human' && until !== 'test-build') {
        throw new Error('Usage: game-team run [--until needs-human|test-build]');
      }
      const target = (readValueFlag(args, '--target') ?? 'web') as BuildTarget;
      if (target !== 'web' && target !== 'wechat') {
        throw new Error('Usage: game-team run [--target web|wechat]');
      }
      const maxSteps = Number.parseInt(readValueFlag(args, '--max-steps') ?? '20', 10);
      if (!Number.isFinite(maxSteps) || maxSteps < 1) {
        throw new Error('--max-steps must be a positive number.');
      }
      const maxFixCycles = Number.parseInt(readValueFlag(args, '--max-fix-cycles') ?? '3', 10);
      if (!Number.isFinite(maxFixCycles) || maxFixCycles < 0) {
        throw new Error('--max-fix-cycles must be zero or a positive number.');
      }
      printResult(
        await orchestrator.runAuto({
          until,
          target,
          maxSteps,
          autoFix: args.includes('--auto-fix'),
          maxFixCycles,
        }),
      );
      return;
    }
    case 'diagnose': {
      const target = (readValueFlag(args, '--target') ?? 'web') as BuildTarget;
      if (target !== 'web' && target !== 'wechat') {
        throw new Error('Usage: game-team diagnose [--target web|wechat]');
      }
      printResult(await orchestrator.diagnoseFailure(target));
      return;
    }
    case 'implement':
      requireArg(args[0], 'Usage: game-team implement <任务编号>');
      printResult(await orchestrator.implementTask(args[0]));
      return;
    case 'test-build': {
      const target = args[0] as BuildTarget | undefined;
      if (target !== 'web' && target !== 'wechat') {
        throw new Error('Usage: game-team test-build <web|wechat>');
      }
      printResult(await orchestrator.testBuild(target));
      return;
    }
    case 'review':
      requireArg(args[0], 'Usage: game-team review "<试玩反馈>"');
      printResult(await orchestrator.reviewFeedback(args.join(' ')));
      return;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

function usage(): void {
  console.log(`Usage:
  game-team new "<一句话创意>"
  game-team status
  game-team list [--archived]
  game-team switch <project-id>
  game-team archive <project-id>
  game-team config [--project <project-id>]
  game-team choose <方案编号> --notes "<人的补充决策>"
  game-team plan
  game-team run [--until needs-human|test-build] [--target web|wechat] [--max-steps 20] [--auto-fix] [--max-fix-cycles 3]
  game-team diagnose [--target web|wechat]
  game-team implement <任务编号>
  game-team test-build <web|wechat>
  game-team review "<试玩反馈>"

Quote multi-word values, for example:
  game-team choose 1 --notes "首版只做法师，3 个技能，不做装备系统"

Set GAME_TEAM_MOCK=1 for a local dry run without OpenAI API calls.`);
}

function requireArg(value: string | undefined, message: string): asserts value is string {
  if (!value) {
    throw new Error(message);
  }
}

function readRestFlag(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  const values = args.slice(index + 1);
  if (!values.length) {
    throw new Error(`${flag} requires a value.`);
  }
  return values.join(' ');
}

function readValueFlag(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) {
    return undefined;
  }
  const value = args[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function printResult(result: CommandResult): void {
  console.log(`Status: ${result.status}`);
  if (result.phase) {
    console.log(`Phase: ${result.phase}`);
  }
  console.log(`\n${result.summary}`);
  if (result.changedDocs?.length) {
    console.log(`\nWritten docs/files:`);
    for (const file of result.changedDocs) {
      console.log(`- ${file}`);
    }
  }
  if (result.changedFiles?.length) {
    console.log(`\nChanged files:`);
    for (const file of result.changedFiles) {
      console.log(`- ${file}`);
    }
  }
  if (result.proposedTasks?.length) {
    console.log(`\nTasks:`);
    for (const task of result.proposedTasks) {
      console.log(`- ${task}`);
    }
  }
  if (result.risks?.length) {
    console.log(`\nRisks / notes:`);
    for (const risk of result.risks) {
      console.log(`- ${risk}`);
    }
  }
  if (result.nextCommand) {
    console.log(`\nNext: ${result.nextCommand}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
