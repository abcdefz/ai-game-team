import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadConfig } from './config.js';

test('environment model variables override stale config file models', async () => {
  const originalCwd = process.cwd();
  const originalPlanner = process.env.GAME_TEAM_MODEL_PLANNER;
  const originalExecutor = process.env.GAME_TEAM_MODEL_EXECUTOR;
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-config-'));

  try {
    process.chdir(tempDir);
    await mkdir('.game-team', { recursive: true });
    await writeFile(
      '.game-team/config.json',
      JSON.stringify(
        {
          defaultPlatform: 'wechat',
          models: {
            planner: 'gpt-5.2',
            executor: 'gpt-5.4-mini',
          },
          commands: {},
        },
        null,
        2,
      ),
      'utf8',
    );

    process.env.GAME_TEAM_MODEL_PLANNER = 'deepseek-v4-pro';
    process.env.GAME_TEAM_MODEL_EXECUTOR = 'deepseek-v4-flash';

    const config = await loadConfig();
    assert.equal(config.models.planner, 'deepseek-v4-pro');
    assert.equal(config.models.executor, 'deepseek-v4-flash');
  } finally {
    process.chdir(originalCwd);
    restoreEnv('GAME_TEAM_MODEL_PLANNER', originalPlanner);
    restoreEnv('GAME_TEAM_MODEL_EXECUTOR', originalExecutor);
  }
});

test('generated config file does not pin model names', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-config-template-'));

  try {
    process.chdir(tempDir);
    await loadConfig();

    const configFile = JSON.parse(await readFile('.game-team/config.json', 'utf8')) as {
      models?: unknown;
    };
    assert.equal(configFile.models, undefined);
  } finally {
    process.chdir(originalCwd);
  }
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
