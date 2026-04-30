import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { DocumentStore } from './document-store.js';

test('DocumentStore.updateTaskStatus updates only the exact task id line', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-docs-'));

  try {
    process.chdir(tempDir);
    const docs = new DocumentStore('demo');
    await docs.writeDoc(
      'TASKS.md',
      `# Tasks

- [ ] T-001 First task (priority: P0, status: todo)
- [ ] T-0010 Different task (priority: P1, status: todo)
- Note mentioning T-001 should not change.
`,
    );

    await docs.updateTaskStatus('T-001', 'done');
    const updated = await docs.readDoc('TASKS.md');

    assert.match(updated, /T-001 First task .*status: done/);
    assert.match(updated, /T-0010 Different task .*status: todo/);
    assert.match(updated, /Note mentioning T-001 should not change\./);
  } finally {
    process.chdir(originalCwd);
  }
});

test('DocumentStore.findNextTaskId returns the first unchecked non-blocked task', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-docs-'));

  try {
    process.chdir(tempDir);
    const docs = new DocumentStore('demo');
    await docs.writeDoc(
      'TASKS.md',
      `# Tasks

- [ ] T-001 First task (priority: P0, status: done)
- [ ] T-002 Second task (priority: P0, status: todo)
- [x] T-003 Completed task (priority: P1, status: done)
`,
    );

    assert.equal(await docs.findNextTaskId(), 'T-002');
  } finally {
    process.chdir(originalCwd);
  }
});
