import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createProjectId } from './state.js';

test('createProjectId creates a stable slug from mixed language ideas', () => {
  assert.equal(
    createProjectId('做一个竖屏微信小游戏，玩家自动攻击怪物，升级时三选一技能'),
    '做一个竖屏微信小游戏-玩家自动攻击怪物-升级时三选一技能',
  );
});

test('createProjectId falls back when idea has no slug characters', () => {
  assert.match(createProjectId('!!!'), /^project-\d+$/);
});
