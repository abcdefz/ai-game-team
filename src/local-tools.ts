import { exec } from 'node:child_process';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isMockMode } from './config.js';
import { ensureDir, projectArtifactsDir } from './paths.js';
import type { BuildTarget, GameTeamConfig, ProjectState, ToolResult } from './types.js';

const execAsync = promisify(exec);

export class LocalTools {
  constructor(
    private readonly state: ProjectState,
    private readonly config: GameTeamConfig,
  ) {}

  async runTypecheck(): Promise<ToolResult> {
    const configured = this.config.commands?.typecheck;
    if (configured) {
      return runCommand(configured, this.state.projectPath, 'typecheck');
    }

    const projectScript = await packageScript(this.state.projectPath, 'typecheck');
    if (projectScript) {
      return runCommand(projectScript, this.state.projectPath, 'typecheck');
    }

    const rootScript = await packageScript(process.cwd(), 'typecheck');
    if (!rootScript) {
      if (isMockMode()) {
        return {
          status: 'pass',
          summary: 'typecheck: skipped in mock mode because no command is configured.',
        };
      }
      return {
        status: 'fail',
        summary: 'No typecheck command configured.',
        errors: ['Add commands.typecheck to .game-team/config.json or a typecheck npm script.'],
      };
    }
    return runCommand(rootScript, process.cwd(), 'typecheck');
  }

  async runCocosBuild(target: BuildTarget): Promise<ToolResult> {
    const configured = this.config.commands?.build?.[target];
    const script =
      configured ??
      (await packageScript(this.state.projectPath, `build:cocos:${target}`)) ??
      (await packageScript(this.state.projectPath, `build:${target}`));
    if (!script) {
      return {
        status: 'fail',
        summary: `No Cocos build command configured for ${target}.`,
        errors: [
          `Add commands.build.${target} to .game-team/config.json or a build script in the game project.`,
        ],
      };
    }
    return runCommand(script, this.state.projectPath, `cocos build ${target}`);
  }

  async runWebSmokeTest(): Promise<ToolResult> {
    const command = this.config.commands?.smokeWeb;
    if (!command) {
      return {
        status: 'fail',
        summary: 'No web smoke test command configured.',
        errors: ['Add commands.smokeWeb to .game-team/config.json.'],
      };
    }
    return runCommand(command, this.state.projectPath, 'web smoke test');
  }

  async captureScreenshot(name: string): Promise<ToolResult> {
    const dir = join(projectArtifactsDir(this.state.projectId), 'screenshots');
    await ensureDir(dir);
    const marker = join(dir, `${name}.txt`);
    await writeFile(
      marker,
      'Screenshot capture is not configured. Add a smoke test command that captures a real image.\n',
      'utf8',
    );
    return {
      status: 'fail',
      summary: 'Screenshot capture is not configured; wrote a marker artifact.',
      artifacts: [marker],
      errors: ['No screenshot-capable browser automation command is configured.'],
    };
  }

  async checkPackageSize(target: BuildTarget): Promise<ToolResult> {
    const command = this.config.commands?.packageSize?.[target];
    if (command) {
      return runCommand(command, this.state.projectPath, `package size ${target}`);
    }

    const likelyBuildDir = join(this.state.projectPath, 'build', target);
    try {
      const bytes = await directorySize(likelyBuildDir);
      return {
        status: 'pass',
        summary: `Package size for ${target}: ${formatBytes(bytes)}.`,
      };
    } catch {
      return {
        status: 'fail',
        summary: `No package size command or build directory found for ${target}.`,
        errors: [`Expected ${likelyBuildDir} or commands.packageSize.${target}.`],
      };
    }
  }

  async listChangedFiles(): Promise<ToolResult> {
    try {
      const result = await execAsync('git status --short', {
        cwd: process.cwd(),
        timeout: 10_000,
        maxBuffer: 256_000,
      });
      return {
        status: 'pass',
        summary: summarizeOutput(result.stdout) || 'No changed files reported by git.',
      };
    } catch {
      return {
        status: 'pass',
        summary: 'Workspace is not a git repository; changed-file listing skipped.',
      };
    }
  }
}

async function packageScript(cwd: string, scriptName: string): Promise<string | undefined> {
  try {
    const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
    if (pkg.scripts?.[scriptName]) {
      return `npm run ${scriptName}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function runCommand(
  command: string,
  cwd: string,
  label: string,
): Promise<ToolResult> {
  try {
    const shell = process.env.SHELL;
    const result = await execAsync(command, {
      cwd,
      timeout: 120_000,
      maxBuffer: 2_000_000,
      ...(shell ? { shell } : {}),
    });
    return {
      status: 'pass',
      summary: `${label}: pass. ${summarizeOutput(result.stdout)}`,
    };
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    return {
      status: 'fail',
      summary: `${label}: fail.`,
      errors: [summarizeOutput(err.stderr || err.stdout || err.message || 'Unknown error')],
    };
  }
}

function summarizeOutput(output: string): string {
  const lines = output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length <= 15) {
    return lines.join('\n');
  }
  return [...lines.slice(0, 3), '...', ...lines.slice(-12)].join('\n');
}

async function directorySize(path: string): Promise<number> {
  const entries = await readdir(path, { withFileTypes: true });
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      total += await directorySize(child);
    } else {
      total += (await stat(child)).size;
    }
  }
  return total;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
