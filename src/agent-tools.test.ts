import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { createAgentContext, createProjectTools } from './agent-tools.js';
import type { ProjectState } from './types.js';

test('project tools can list and read files inside project roots', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-tools-'));

  try {
    process.chdir(tempDir);
    await mkdir('docs/demo', { recursive: true });
    await mkdir('games/demo/src', { recursive: true });
    await writeFile('docs/demo/GDD.md', '# GDD\n', 'utf8');
    await writeFile('games/demo/src/main.ts', 'export const answer = 42;\n', 'utf8');

    const context = createAgentContext(projectState());
    const [listProjectFiles, readProjectFile] = createProjectTools();
    const listed = await listProjectFiles.invoke(
      { context } as never,
      JSON.stringify({ area: 'game' }),
    );
    assert.match(JSON.stringify(listed), /games\/demo\/src\/main\.ts/);

    const read = await readProjectFile.invoke(
      { context } as never,
      JSON.stringify({ path: 'games/demo/src/main.ts' }),
    );
    assert.match(JSON.stringify(read), /answer = 42/);
  } finally {
    process.chdir(originalCwd);
  }
});

test('project tools reject reads outside project roots', async () => {
  const originalCwd = process.cwd();
  const tempDir = await mkdtemp(join(tmpdir(), 'game-team-tools-'));

  try {
    process.chdir(tempDir);
    await mkdir('games/demo', { recursive: true });
    await mkdir('games/other', { recursive: true });
    await writeFile('games/other/secret.ts', 'TOP_SECRET_CONTENT\n', 'utf8');

    const context = createAgentContext(projectState());
    const [, readProjectFile] = createProjectTools();

    const result = await readProjectFile.invoke(
      { context } as never,
      JSON.stringify({ path: 'games/other/secret.ts' }),
    );
    assert.match(String(result), /outside allowed project roots/);
    assert.doesNotMatch(String(result), /TOP_SECRET_CONTENT/);
  } finally {
    process.chdir(originalCwd);
  }
});

function projectState(): ProjectState {
  return {
    projectId: 'demo',
    projectPath: 'games/demo',
    platform: 'wechat',
    phase: 'implementation',
    updatedAt: '2026-04-29T00:00:00.000Z',
  };
}
