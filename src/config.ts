import { readFile, writeFile } from 'node:fs/promises';
import { config as loadDotenv } from 'dotenv';
import { dirname } from 'node:path';
import { configFile, projectConfigFile } from './paths.js';
import type { GameTeamConfig } from './types.js';
import { ensureDir, stateDir } from './paths.js';

loadDotenv({ quiet: true });

export const defaultConfig: GameTeamConfig = {
  defaultPlatform: 'wechat',
  models: {
    planner: process.env.GAME_TEAM_MODEL_PLANNER ?? 'gpt-5.2',
    executor: process.env.GAME_TEAM_MODEL_EXECUTOR ?? 'gpt-5.4-mini',
    reviewer: process.env.GAME_TEAM_MODEL_REVIEWER ?? 'gpt-5.2',
    tester: process.env.GAME_TEAM_MODEL_TESTER ?? 'gpt-5.4-mini',
    summarizer: process.env.GAME_TEAM_MODEL_SUMMARIZER ?? 'gpt-5.4-mini',
  },
  commands: {},
};

export async function loadConfig(projectId?: string): Promise<GameTeamConfig> {
  await ensureDir(stateDir);
  const globalConfig = mergeConfig(
    defaultConfig,
    await loadPartialConfigFile(configFile, defaultConfig, true),
  );
  if (!projectId) {
    return applyEnvironmentModelOverrides(globalConfig);
  }

  const projectConfig = await loadPartialConfigFile(projectConfigFile(projectId), {}, false);
  return applyEnvironmentModelOverrides(mergeConfig(globalConfig, projectConfig));
}

export async function ensureProjectConfig(projectId: string): Promise<{
  path: string;
  config: GameTeamConfig;
}> {
  const path = projectConfigFile(projectId);
  const globalConfig = await loadConfig();
  try {
    await readFile(path, 'utf8');
  } catch {
    await ensureDir(dirname(path));
    await writeFile(
      path,
      `${JSON.stringify({ defaultPlatform: globalConfig.defaultPlatform, commands: {} }, null, 2)}\n`,
      'utf8',
    );
  }

  return {
    path,
    config: await loadConfig(projectId),
  };
}

async function loadPartialConfigFile(
  path: string,
  fallback: Partial<GameTeamConfig>,
  createWhenMissing: boolean,
): Promise<Partial<GameTeamConfig>> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch {
    if (createWhenMissing) {
      await ensureDir(dirname(path));
      await writeFile(path, `${JSON.stringify(defaultConfigFileTemplate(), null, 2)}\n`, 'utf8');
    }
    return fallback;
  }

  try {
    return JSON.parse(raw) as Partial<GameTeamConfig>;
  } catch (error) {
    throw new Error(
      `Invalid ${path}. Fix the JSON syntax instead of overwriting it. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function mergeConfig(
  base: GameTeamConfig,
  override: Partial<GameTeamConfig>,
): GameTeamConfig {
  return {
    ...base,
    ...override,
    models: {
      ...base.models,
      ...override.models,
    },
    commands: {
      ...base.commands,
      ...override.commands,
      build: {
        ...base.commands?.build,
        ...override.commands?.build,
      },
      packageSize: {
        ...base.commands?.packageSize,
        ...override.commands?.packageSize,
      },
    },
  };
}

function applyEnvironmentModelOverrides(config: GameTeamConfig): GameTeamConfig {
  return {
    ...config,
    models: {
      ...config.models,
      ...envModelOverrides(),
    },
  };
}

function envModelOverrides(): Partial<GameTeamConfig['models']> {
  return {
    ...(process.env.GAME_TEAM_MODEL_PLANNER
      ? { planner: process.env.GAME_TEAM_MODEL_PLANNER }
      : {}),
    ...(process.env.GAME_TEAM_MODEL_EXECUTOR
      ? { executor: process.env.GAME_TEAM_MODEL_EXECUTOR }
      : {}),
    ...(process.env.GAME_TEAM_MODEL_REVIEWER
      ? { reviewer: process.env.GAME_TEAM_MODEL_REVIEWER }
      : {}),
    ...(process.env.GAME_TEAM_MODEL_TESTER ? { tester: process.env.GAME_TEAM_MODEL_TESTER } : {}),
    ...(process.env.GAME_TEAM_MODEL_SUMMARIZER
      ? { summarizer: process.env.GAME_TEAM_MODEL_SUMMARIZER }
      : {}),
  };
}

function defaultConfigFileTemplate(): Partial<GameTeamConfig> {
  return {
    defaultPlatform: defaultConfig.defaultPlatform,
    commands: {},
  };
}

export function isMockMode(): boolean {
  return process.env.GAME_TEAM_MOCK === '1' || process.env.GAME_TEAM_MOCK === 'true';
}
