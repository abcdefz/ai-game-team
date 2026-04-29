import { strict as assert } from 'node:assert';
import test from 'node:test';
import { assertInsideAllowedRoots } from './paths.js';

test('assertInsideAllowedRoots accepts files inside allowed project roots', () => {
  const resolved = assertInsideAllowedRoots('/tmp/workspace', 'games/demo/src/main.ts', [
    'games/demo',
  ]);

  assert.equal(resolved, '/tmp/workspace/games/demo/src/main.ts');
});

test('assertInsideAllowedRoots rejects path traversal outside allowed roots', () => {
  assert.throws(
    () => assertInsideAllowedRoots('/tmp/workspace', 'games/demo/../other/file.ts', [
      'games/demo',
    ]),
    /outside allowed project roots/,
  );
});

test('assertInsideAllowedRoots rejects absolute paths', () => {
  assert.throws(
    () => assertInsideAllowedRoots('/tmp/workspace', '/tmp/workspace/games/demo/main.ts', [
      'games/demo',
    ]),
    /unsafe absolute/,
  );
});
