import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { LocalTools } from './local-tools.js';
import type { GameTeamConfig, ProjectState } from './types.js';

test('LocalTools skips missing typecheck command in mock mode', async () => {
  const originalMock = process.env.GAME_TEAM_MOCK;
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-local-tools-'));
  const state: ProjectState = {
    projectId: 'mock-project',
    projectPath: tempDir,
    platform: 'web',
    phase: 'implementation',
    idea: 'mock idea',
    updatedAt: new Date().toISOString(),
    failureCounts: {},
    modelEscalations: [],
    recentReports: [],
  };
  const config: GameTeamConfig = {
    defaultPlatform: 'web',
    models: {
      planner: 'planner',
      executor: 'executor',
      reviewer: 'reviewer',
      tester: 'tester',
      summarizer: 'summarizer',
    },
    commands: {},
  };

  try {
    process.env.GAME_TEAM_MOCK = '1';
    process.chdir(tempDir);
    const result = await new LocalTools(state, config).runTypecheck();
    assert.equal(result.status, 'pass');
    assert.match(result.summary, /skipped in mock mode/);
  } finally {
    process.chdir(originalCwd);
    if (originalMock === undefined) {
      delete process.env.GAME_TEAM_MOCK;
    } else {
      process.env.GAME_TEAM_MOCK = originalMock;
    }
  }
});
