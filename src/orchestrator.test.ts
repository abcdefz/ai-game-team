import { mkdir, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { Orchestrator } from './orchestrator.js';
import { saveState } from './state.js';
import { TaskBoard } from './task-board.js';
import type { AcceptanceReport, ProjectState } from './types.js';

test('diagnoseFailure treats missing build commands as human configuration work', async () => {
  const originalCwd = process.cwd();
  const originalMock = process.env.GAME_TEAM_MOCK;
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-diagnose-'));

  try {
    process.chdir(tempDir);
    process.env.GAME_TEAM_MOCK = '1';
    await mkdir('artifacts/demo/reports', { recursive: true });
    await mkdir('docs/demo', { recursive: true });
    await mkdir('games/demo', { recursive: true });

    const reportPath = 'artifacts/demo/reports/fail-web.json';
    const report: AcceptanceReport = {
      projectId: 'demo',
      target: 'web',
      status: 'fail',
      checks: [
        {
          status: 'fail',
          summary: 'No Cocos build command configured for web.',
          errors: ['Add commands.build.web to .game-team/config.json.'],
        },
      ],
      screenshots: [],
      bugs: ['Add commands.build.web to .game-team/config.json.'],
      manualChecks: [],
      createdAt: '2026-04-30T00:00:00.000Z',
    };
    await writeFile(reportPath, JSON.stringify(report), 'utf8');

    const state: ProjectState = {
      projectId: 'demo',
      projectPath: 'games/demo',
      platform: 'wechat',
      phase: 'testing',
      lastBuildStatus: 'fail',
      recentReports: [reportPath],
      updatedAt: '2026-04-30T00:00:00.000Z',
    };
    await saveState(state);

    const board = TaskBoard.fromMarkdown(
      'demo',
      '- [ ] T-001 Build setup task (priority: P0, status: blocked)',
    );
    await board.save();
    await board.syncMarkdown();

    const result = await new Orchestrator().diagnoseFailure('web');

    assert.equal(result.status, 'needs_input');
    assert.match(result.summary, /commands are missing/);
    assert.deepEqual(result.proposedTasks, []);
  } finally {
    process.chdir(originalCwd);
    if (originalMock === undefined) {
      delete process.env.GAME_TEAM_MOCK;
    } else {
      process.env.GAME_TEAM_MOCK = originalMock;
    }
  }
});

test('runAuto with autoFix diagnoses a failed testing phase', async () => {
  const originalCwd = process.cwd();
  const originalMock = process.env.GAME_TEAM_MOCK;
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-autofix-'));

  try {
    process.chdir(tempDir);
    process.env.GAME_TEAM_MOCK = '1';
    await mkdir('artifacts/demo/reports', { recursive: true });
    await mkdir('docs/demo', { recursive: true });
    await mkdir('games/demo', { recursive: true });

    const reportPath = 'artifacts/demo/reports/fail-web.json';
    const report: AcceptanceReport = {
      projectId: 'demo',
      target: 'web',
      status: 'fail',
      checks: [
        {
          status: 'fail',
          summary: 'No Cocos build command configured for web.',
          errors: ['Add commands.build.web to .game-team/config.json.'],
        },
      ],
      screenshots: [],
      bugs: ['Add commands.build.web to .game-team/config.json.'],
      manualChecks: [],
      createdAt: '2026-04-30T00:00:00.000Z',
    };
    await writeFile(reportPath, JSON.stringify(report), 'utf8');

    await saveState({
      projectId: 'demo',
      projectPath: 'games/demo',
      platform: 'wechat',
      phase: 'testing',
      lastBuildStatus: 'fail',
      recentReports: [reportPath],
      updatedAt: '2026-04-30T00:00:00.000Z',
    });

    const result = await new Orchestrator().runAuto({
      until: 'test-build',
      target: 'web',
      maxSteps: 5,
      autoFix: true,
      maxFixCycles: 3,
    });

    assert.equal(result.status, 'needs_input');
    assert.match(result.summary, /diagnose: needs_input/);
  } finally {
    process.chdir(originalCwd);
    if (originalMock === undefined) {
      delete process.env.GAME_TEAM_MOCK;
    } else {
      process.env.GAME_TEAM_MOCK = originalMock;
    }
  }
});
