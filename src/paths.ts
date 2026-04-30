import { mkdir } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

export const stateDir = '.game-team';
export const stateFile = join(stateDir, 'state.json');
export const configFile = join(stateDir, 'config.json');
export const tasksFile = join(stateDir, 'tasks.json');
export const currentProjectFile = join(stateDir, 'current.json');
export const projectsStateDir = join(stateDir, 'projects');
export const docsDir = 'docs';
export const gamesDir = 'games';
export const artifactsDir = 'artifacts';

export function projectStateDir(projectId: string): string {
  return join(projectsStateDir, projectId);
}

export function projectStateFile(projectId: string): string {
  return join(projectStateDir(projectId), 'state.json');
}

export function projectTasksFile(projectId: string): string {
  return join(projectStateDir(projectId), 'tasks.json');
}

export function projectConfigFile(projectId: string): string {
  return join(projectStateDir(projectId), 'config.json');
}

export function projectDocsDir(projectId: string): string {
  return join(docsDir, projectId);
}

export function projectArtifactsDir(projectId: string): string {
  return join(artifactsDir, projectId);
}

export async function ensureDir(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

export function assertInsideAllowedRoots(
  root: string,
  candidate: string,
  allowedRoots: string[],
): string {
  if (candidate.startsWith('/') || candidate.includes('\0')) {
    throw new Error(`Refusing unsafe absolute or null path: ${candidate}`);
  }

  const resolvedRoot = resolve(root);
  const resolvedCandidate = resolve(root, candidate);
  const allowed = allowedRoots.some((allowedRoot) => {
    const resolvedAllowed = resolve(root, allowedRoot);
    const rel = relative(resolvedAllowed, resolvedCandidate);
    return rel === '' || (!rel.startsWith('..') && !rel.startsWith(sep));
  });

  if (!allowed) {
    throw new Error(`Refusing path outside allowed project roots: ${candidate}`);
  }

  const relToRoot = relative(resolvedRoot, resolvedCandidate);
  if (relToRoot.startsWith('..') || relToRoot.startsWith(sep)) {
    throw new Error(`Refusing path outside workspace: ${candidate}`);
  }

  return resolvedCandidate;
}
