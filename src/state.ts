import { readFile, writeFile } from 'node:fs/promises';
import { ensureDir, stateDir, stateFile } from './paths.js';
import type { ProjectState } from './types.js';

export async function loadState(): Promise<ProjectState | undefined> {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8')) as ProjectState;
  } catch {
    return undefined;
  }
}

export async function requireState(): Promise<ProjectState> {
  const state = await loadState();
  if (!state) {
    throw new Error('No project state found. Run: game-team new "<idea>"');
  }
  return state;
}

export async function saveState(state: ProjectState): Promise<void> {
  await ensureDir(stateDir);
  await writeFile(
    stateFile,
    `${JSON.stringify({ ...state, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
}

export function createProjectId(idea: string): string {
  const slug = idea
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || `project-${Date.now()}`;
}
