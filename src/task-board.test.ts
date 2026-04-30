import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { TaskBoard } from './task-board.js';

test('TaskBoard parses plan markdown into todo board tasks', () => {
  const board = TaskBoard.fromMarkdown(
    'demo',
    `# Tasks

- [ ] T-001 Create scene (priority: P0, status: todo)
- [ ] T-002 Add movement (priority: P1, status: todo)
`,
  );

  assert.equal(board.nextImplementableTaskId(), 'T-001');
  assert.equal(board.tasks[0]?.status, 'todo');
  assert.match(board.renderMarkdown(), /## 待开发/);
});

test('TaskBoard status flow moves task toward pending review', () => {
  const board = TaskBoard.fromMarkdown(
    'demo',
    '- [ ] T-001 Create scene (priority: P0, status: todo)',
  );

  board.setStatus('T-001', 'in_progress');
  board.setStatus('T-001', 'dev_done');
  assert.equal(board.hasTasksReadyForBuild(), true);
  board.moveStatus('dev_done', 'testing');
  board.moveStatus('testing', 'pending_review');

  assert.equal(board.hasPendingReview(), true);
  assert.equal(board.nextImplementableTaskId(), undefined);
});

test('TaskBoard.load migrates existing TASKS.md when tasks.json is missing', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-board-'));

  try {
    process.chdir(tempDir);
    const board = TaskBoard.fromMarkdown(
      'demo',
      '- [ ] T-009 Migrated task (priority: P2, status: todo)',
    );
    await board.syncMarkdown();

    const loaded = await TaskBoard.load('demo');
    assert.equal(loaded.nextImplementableTaskId(), 'T-009');
  } finally {
    process.chdir(originalCwd);
  }
});

test('TaskBoard maps legacy markdown done and blocked statuses', () => {
  const board = TaskBoard.fromMarkdown(
    'demo',
    `- [ ] T-001 Finished task (priority: P0, status: done)
- [ ] T-002 Blocked task (priority: P1, status: blocked)
`,
  );

  assert.equal(board.tasks[0]?.status, 'dev_done');
  assert.equal(board.tasks[1]?.status, 'blocked');
});

test('TaskBoard dedupes rework tasks by id and title', () => {
  const board = TaskBoard.fromMarkdown(
    'demo',
    '- [ ] T-001 Existing task (priority: P0, status: blocked)',
  );

  const addedFirst = board.addTasksFromMarkdown(
    `- [ ] T-REWORK-001 Fix problem (priority: P0, status: rework)
- [ ] T-REWORK-002 Fix problem (priority: P0, status: rework)
`,
    'rework',
  );
  const addedSecond = board.addTasksFromMarkdown(
    '- [ ] T-REWORK-001 Fix problem (priority: P0, status: rework)',
    'rework',
  );

  assert.deepEqual(addedFirst, ['T-REWORK-001']);
  assert.deepEqual(addedSecond, []);
});

test('TaskBoard moves blocked tasks to rework until rework limit is reached', () => {
  const board = TaskBoard.fromMarkdown(
    'demo',
    '- [ ] T-001 Existing task (priority: P0, status: blocked)',
  );

  assert.deepEqual(board.moveBlockedToRework(['T-001'], 2), ['T-001']);
  board.setStatus('T-001', 'blocked');
  assert.deepEqual(board.moveBlockedToRework(['T-001'], 2), ['T-001']);
  board.setStatus('T-001', 'blocked');
  assert.deepEqual(board.moveBlockedToRework(['T-001'], 2), []);
  assert.equal(board.find('T-001')?.status, 'blocked');
});
