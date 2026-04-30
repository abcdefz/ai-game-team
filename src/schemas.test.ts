import { strict as assert } from 'node:assert';
import test from 'node:test';
import { DiagnoseFailureOutput } from './schemas.js';

test('DiagnoseFailureOutput validates diagnosis payloads', () => {
  const parsed = DiagnoseFailureOutput.parse({
    category: 'code',
    rootCause: 'Typecheck failed after implementation.',
    reworkTasksMarkdown:
      '- [ ] T-REWORK-001 Fix type errors (priority: P0, status: rework)',
    needsHuman: false,
    affectsGdd: false,
    blockedTaskIds: ['T-001'],
    nextCommand: 'game-team run --auto-fix',
  });

  assert.equal(parsed.category, 'code');
  assert.equal(parsed.needsHuman, false);
});
