import { access, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  currentProjectFile,
  ensureDir,
  projectStateFile,
  projectsStateDir,
  stateDir,
  stateFile,
} from './paths.js';
import type { ProjectState } from './types.js';

type CurrentProject = {
  projectId: string;
  updatedAt: string;
};

export async function loadActiveProjectId(): Promise<string | undefined> {
  try {
    const current = JSON.parse(await readFile(currentProjectFile, 'utf8')) as CurrentProject;
    if (current.projectId) {
      return current.projectId;
    }
  } catch {
    // Fall back to the legacy single-project state file below.
  }

  const legacy = await loadLegacyState();
  return legacy?.projectId;
}

export async function setActiveProject(projectId: string): Promise<void> {
  await ensureDir(stateDir);
  await writeFile(
    currentProjectFile,
    `${JSON.stringify({ projectId, updatedAt: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
}

export async function clearActiveProject(): Promise<void> {
  await Promise.all([
    rm(currentProjectFile, { force: true }),
    rm(stateFile, { force: true }),
  ]);
}

export async function loadState(projectId?: string): Promise<ProjectState | undefined> {
  const targetProjectId = projectId ?? (await loadActiveProjectId());
  if (targetProjectId) {
    try {
      return JSON.parse(await readFile(projectStateFile(targetProjectId), 'utf8')) as ProjectState;
    } catch {
      // A current pointer may exist before migration; try the legacy state next.
    }
  }

  const legacy = await loadLegacyState();
  if (!projectId || legacy?.projectId === projectId) {
    return legacy;
  }
  return undefined;
}

export async function requireState(projectId?: string): Promise<ProjectState> {
  const state = await loadState(projectId);
  if (!state) {
    throw new Error('No project state found. Run: game-team new "<idea>"');
  }
  if (state.archived) {
    throw new Error(`Project ${state.projectId} is archived. Switch to an active project first.`);
  }
  return state;
}

export async function saveState(
  state: ProjectState,
  options: { setActive?: boolean } = {},
): Promise<void> {
  const nextState = { ...state, updatedAt: new Date().toISOString() };
  await ensureDir(dirname(projectStateFile(state.projectId)));
  await writeFile(projectStateFile(state.projectId), `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');

  if (options.setActive !== false) {
    await setActiveProject(state.projectId);
    await ensureDir(stateDir);
    await writeFile(stateFile, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');
  }
}

export async function listProjectStates(
  options: { includeArchived?: boolean } = {},
): Promise<ProjectState[]> {
  const states = new Map<string, ProjectState>();

  try {
    const entries = await readdir(projectsStateDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      const state = await loadState(entry.name);
      if (state) {
        states.set(state.projectId, state);
      }
    }
  } catch {
    // No multi-project directory yet.
  }

  const legacy = await loadLegacyState();
  if (legacy && !states.has(legacy.projectId)) {
    states.set(legacy.projectId, legacy);
  }

  return [...states.values()]
    .filter((state) => options.includeArchived || !state.archived)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function archiveProject(projectId: string): Promise<ProjectState> {
  const state = await loadState(projectId);
  if (!state) {
    throw new Error(`Project ${projectId} was not found.`);
  }

  const archived = {
    ...state,
    archived: true,
    archivedAt: new Date().toISOString(),
  };
  await saveState(archived, { setActive: false });

  if ((await loadActiveProjectId()) === projectId) {
    await clearActiveProject();
  }

  return archived;
}

export async function createUniqueProjectId(idea: string): Promise<string> {
  const base = createProjectId(idea);
  let candidate = base;
  let suffix = 2;
  while (await projectExists(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

async function projectExists(projectId: string): Promise<boolean> {
  try {
    await access(projectStateFile(projectId));
    return true;
  } catch {
    return false;
  }
}

async function loadLegacyState(): Promise<ProjectState | undefined> {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8')) as ProjectState;
  } catch {
    return undefined;
  }
}

export function createProjectId(idea: string): string {
  const slug = idea
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || `project-${Date.now()}`;
}
