import { readFile, writeFile } from 'node:fs/promises';
import { config as loadDotenv } from 'dotenv';
import { configFile } from './paths.js';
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

export async function loadConfig(): Promise<GameTeamConfig> {
  await ensureDir(stateDir);
  let raw: string;
  try {
    raw = await readFile(configFile, 'utf8');
  } catch {
    await writeFile(configFile, `${JSON.stringify(defaultConfig, null, 2)}\n`, 'utf8');
    return defaultConfig;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<GameTeamConfig>;
    return {
      ...defaultConfig,
      ...parsed,
      models: {
        ...defaultConfig.models,
        ...parsed.models,
      },
      commands: {
        ...defaultConfig.commands,
        ...parsed.commands,
      },
    };
  } catch (error) {
    throw new Error(
      `Invalid ${configFile}. Fix the JSON syntax instead of overwriting it. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

export function isMockMode(): boolean {
  return process.env.GAME_TEAM_MOCK === '1' || process.env.GAME_TEAM_MOCK === 'true';
}
