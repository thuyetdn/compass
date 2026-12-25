import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { testCommand, testOnlyCommand } from '../commands/test.mjs';
import { failedIds, hasPassingTitle, passingTitles, silentRunner } from '../lib/test-parser.mjs';

// Output chép từ Jest 30.5.2 chạy dưới một agent (config không khai `reporters`), và từ Vitest 3.2.
const JEST_GREEN = 'Test Suites: 1 passed, 1 total\nTests:       1 passed, 1 total\nSnapshots:   0 total\nTime:        2.559 s\nRan all test suites matching b.\n';
const JEST_RED = 'FAIL ./a.test.js\n  ● T-1-H2 subs\n\n    expect(received).toBe(expected) // Object.is equality\n\nTest Suites: 1 failed, 1 passed, 2 total\nTests:       1 failed, 2 passed, 3 total\n';
const JEST_VERBOSE = `PASS ./b.test.js\n  ✓ T-1-H1 adds (8 ms)\n\n${JEST_GREEN}`;
const VITEST_FILES = ' ✓ src/a.test.ts (3 tests) 5ms\n\n Test Files  1 passed (1)\n      Tests  3 passed (3)\n';

function project(output, exitCode = 0, extra = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-silent-'));
  mkdirSync(path.join(root, '.compass', 'T-1'), { recursive: true });
  writeFileSync(path.join(root, 'out.txt'), output);
  writeFileSync(path.join(root, 'run.cjs'), `process.stdout.write(require('fs').readFileSync('out.txt', 'utf8'));process.exitCode=${exitCode};`);
  writeFileSync(path.join(root, '.compass', 'config.json'), JSON.stringify({ test: 'node run.cjs', ...extra }));
  writeFileSync(path.join(root, '.compass', 'T-1', 'spec.md'), '# T-1: x\nLoại: feature-s\nPhạm vi: a.js\n\n## Test cases\n| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |\n|----|-----|-------|---------|---------|\n| H1 | Happy | a | b | P0 |\n| H2 | Happy | a | b | P0 |\n');
  return root;
}

test('silentRunner names the runner that printed a total and no line per test', () => {
  assert.equal(silentRunner(JEST_GREEN), 'jest');
  assert.equal(silentRunner(JEST_RED), 'jest');
  assert.equal(silentRunner(VITEST_FILES), 'vitest');
  assert.equal(silentRunner(`\u001b[2m${'      Tests '}\u001b[22m \u001b[1m\u001b[32m3 passed\u001b[39m\u001b[22m (3)\n`), 'vitest');
});

test('silentRunner stays quiet when tests are listed, when none ran, and on TAP', () => {
  assert.equal(silentRunner(JEST_VERBOSE), null);
  assert.equal(silentRunner('Tests:       0 total\n'), null);
  assert.equal(silentRunner('ok 1 - T-1-H1 adds\n# tests 1\n'), null);
  assert.equal(silentRunner(''), null);
});

test('a green Jest 30 run without test names is told to add --reporters=default after the paths', () => {
  const r = testCommand({ cwd: project(JEST_GREEN), taskId: 'T-1' });
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /--reporters=default/);
  assert.match(r.output, /TRƯỚC/);
  assert.doesNotMatch(r.output, /Vitest cần/);
});

test('a green Vitest run listing only files is told to use a reporter that names tests', () => {
  const r = testCommand({ cwd: project(VITEST_FILES), taskId: 'T-1' });
  assert.match(r.output, /--reporter=verbose/);
  assert.doesNotMatch(r.output, /--reporters=default/);
});

test('a run that lists its tests gets no reporter advice for Jest 30', () => {
  const r = testCommand({ cwd: project(JEST_VERBOSE), taskId: 'T-1' });
  assert.equal(r.exitCode, 1, r.output);
  assert.doesNotMatch(r.output, /--reporters=default/);
});

test('--only gives the same advice when the chosen case is nowhere in the output', () => {
  const r = testOnlyCommand({ cwd: project(JEST_GREEN, 0, { testOnly: 'node run.cjs "{pattern}"' }), taskId: 'T-1', only: 'H1' });
  assert.match(r.output, /H1: không thấy trong output/);
  assert.match(r.output, /--reporters=default/);
});

test('the failure heading Jest prints counts as a red sighting of its case', () => {
  assert.deepEqual(failedIds(JEST_RED, ['H1', 'H2'], { taskId: 'T-1' }), ['H2']);
  assert.deepEqual(failedIds('  ● suite › T-1-H1 adds\n', ['H1'], { taskId: 'T-1' }), ['H1']);
  assert.deepEqual(failedIds('  ● Console\n  ● Test suite failed to run\n', ['H1'], { taskId: 'T-1' }), []);
  const root = project(JEST_RED, 1);
  testCommand({ cwd: root, taskId: 'T-1' });
  const gates = JSON.parse(readFileSync(path.join(root, '.compass', 'T-1', 'evidence', 'gate.json'), 'utf8'));
  assert.deepEqual(Object.keys(gates['red-first'].seen), ['H2']);
});

test('redTest matches a Vitest title whatever its run time says', () => {
  const titles = passingTitles(' ✓ a.test.ts > T-1-H1 keeps the row 626ms\n ✓ a.test.ts > waits 100ms 3ms\n ✓ a.test.ts > fast one\n');
  for (const name of ['a.test.ts > T-1-H1 keeps the row 626ms', 'a.test.ts > T-1-H1 keeps the row 12ms', 'a.test.ts > T-1-H1 keeps the row', 'a.test.ts > waits 100ms', 'a.test.ts > waits 100ms 9ms', 'a.test.ts > fast one 1.2s']) {
    assert.equal(hasPassingTitle(titles, name), true, name);
  }
  for (const name of ['a.test.ts > T-1-H1 keeps', 'keeps the row', '626ms', '']) assert.equal(hasPassingTitle(titles, name), false, name);
});
