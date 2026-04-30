import { strict as assert } from 'node:assert';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  archiveProject,
  createProjectId,
  createUniqueProjectId,
  listProjectStates,
  loadActiveProjectId,
  loadState,
  saveState,
} from './state.js';
import type { ProjectState } from './types.js';

test('createProjectId creates a stable slug from mixed language ideas', () => {
  assert.equal(
    createProjectId('做一个竖屏微信小游戏，玩家自动攻击怪物，升级时三选一技能'),
    '做一个竖屏微信小游戏-玩家自动攻击怪物-升级时三选一技能',
  );
});

test('createProjectId falls back when idea has no slug characters', () => {
  assert.match(createProjectId('!!!'), /^project-\d+$/);
});

test('state tracks multiple projects and switches active state through saves', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-state-'));

  try {
    process.chdir(tempDir);
    await saveState(makeState('alpha', 'idea'));
    await saveState(makeState('beta', 'gdd'));

    assert.equal(await loadActiveProjectId(), 'beta');
    assert.equal((await loadState())?.projectId, 'beta');
    assert.equal((await loadState('alpha'))?.phase, 'idea');

    const projects = await listProjectStates();
    assert.deepEqual(
      projects.map((project) => project.projectId).sort(),
      ['alpha', 'beta'],
    );
  } finally {
    process.chdir(originalCwd);
  }
});

test('archiveProject hides archived projects and clears active pointer', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-archive-'));

  try {
    process.chdir(tempDir);
    await saveState(makeState('alpha', 'implementation'));
    await archiveProject('alpha');

    assert.equal(await loadActiveProjectId(), undefined);
    assert.equal(await loadState(), undefined);
    assert.deepEqual(await listProjectStates(), []);
    assert.equal((await listProjectStates({ includeArchived: true }))[0]?.archived, true);
  } finally {
    process.chdir(originalCwd);
  }
});

test('createUniqueProjectId avoids existing project state collisions', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-unique-'));

  try {
    process.chdir(tempDir);
    await saveState(makeState('same-idea', 'idea'));
    assert.equal(await createUniqueProjectId('same idea'), 'same-idea-2');
  } finally {
    process.chdir(originalCwd);
  }
});

function makeState(projectId: string, phase: ProjectState['phase']): ProjectState {
  return {
    projectId,
    projectPath: `games/${projectId}`,
    platform: 'web',
    phase,
    idea: projectId,
    updatedAt: new Date().toISOString(),
    failureCounts: {},
    modelEscalations: [],
    recentReports: [],
  };
}
