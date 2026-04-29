import { strict as assert } from 'node:assert';
import test from 'node:test';
import { ModelRouter } from './model-router.js';
import type { GameTeamConfig, ProjectState } from './types.js';

const config: GameTeamConfig = {
  defaultPlatform: 'wechat',
  models: {
    planner: 'planner-model',
    executor: 'executor-model',
    reviewer: 'reviewer-model',
    tester: 'tester-model',
    summarizer: 'summarizer-model',
  },
};

const baseState: ProjectState = {
  projectId: 'demo',
  projectPath: 'games/demo',
  platform: 'wechat',
  phase: 'implementation',
  updatedAt: '2026-04-29T00:00:00.000Z',
};

test('ModelRouter escalates executor tasks after two failures', () => {
  const router = new ModelRouter(config);
  const routed = router.modelFor('implement-task', {
    ...baseState,
    failureCounts: { 'implement-task': 2 },
  });

  assert.equal(routed.role, 'planner');
  assert.equal(routed.model, 'planner-model');
  assert.equal(routed.escalation?.fromRole, 'executor');
});

test('ModelRouter keeps planner tasks on planner role', () => {
  const router = new ModelRouter(config);
  const routed = router.modelFor('brainstorm', baseState);

  assert.equal(routed.role, 'planner');
  assert.equal(routed.model, 'planner-model');
  assert.equal(routed.escalation, undefined);
});
