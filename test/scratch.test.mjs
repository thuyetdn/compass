import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const OLD = new Date('2001-01-01T00:00:00Z');
const aTmp = () => mkdtempSync(path.join(tmpdir(), 'compass-scratch-test-'));
// Bỏ hẳn `NODE_TEST_CONTEXT`: còn biến đó, kể cả rỗng, thì `node --test` lồng trong một test không chạy file nào.
const { NODE_TEST_CONTEXT: _context, COMPASS_SUITE_TMP: _suite, ...ENV } = process.env;
const node = (tmp, args) => execFileSync(process.execPath, args, {
  cwd: REPO, encoding: 'utf8', env: { ...ENV, TMPDIR: tmp, TEMP: tmp, TMP: tmp },
});
const dirIn = (tmp, name, { old = false } = {}) => {
  mkdirSync(path.join(tmp, name));
  writeFileSync(path.join(tmp, name, 'f'), 'x');
  if (old) utimesSync(path.join(tmp, name), OLD, OLD);
};

test('the first scratch folder of a run removes what killed runs left a day ago, and nothing else', () => {
  const tmp = aTmp();
  for (const kind of ['idx', 'snap', 'run', 'pr']) {
    dirIn(tmp, `compass-${kind}-aaaaaa`, { old: true });
    dirIn(tmp, `compass-${kind}-bbbbbb`);
  }
  // Tên gần giống, thư mục của người dùng, và một link mang tên của ta: không đụng.
  const kept = ['compass-idx-mine', 'compass-notes-aaaaaa', 'my-compass-idx-aaaaaa'];
  for (const name of kept) dirIn(tmp, name, { old: true });
  const target = path.join(tmp, 'target');
  dirIn(tmp, 'target');
  symlinkSync(target, path.join(tmp, 'compass-idx-cccccc'), 'junction');

  const made = path.basename(node(tmp, ['--input-type=module', '-e', "const { scratchDir } = await import('./lib/scratch.mjs'); process.stdout.write(scratchDir('idx'));"]));
  const left = readdirSync(tmp);
  for (const kind of ['idx', 'snap', 'run', 'pr']) {
    assert.ok(!left.includes(`compass-${kind}-aaaaaa`), kind);
    assert.ok(left.includes(`compass-${kind}-bbbbbb`), kind);
  }
  for (const name of [...kept, 'compass-idx-cccccc', made]) assert.ok(left.includes(name), name);
  assert.ok(existsSync(path.join(target, 'f')));
});

test('a suite run through the test helper leaves nothing in the temporary folder', () => {
  const tmp = aTmp();
  const file = path.join(tmp, 'leaky.test.mjs');
  writeFileSync(file, `import { test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
test('leaves a folder', () => { mkdtempSync(path.join(tmpdir(), 'leak-')); });
`);
  assert.match(node(tmp, ['--import', './test/helpers/tmp.mjs', '--test', file]), /pass 1\b/);
  assert.deepEqual(readdirSync(tmp), ['leaky.test.mjs']);
  // Không có helper thì đúng là để lại: test này không xanh vô cớ.
  node(tmp, ['--test', file]);
  assert.equal(readdirSync(tmp).filter((n) => n.startsWith('leak-')).length, 1);
  rmSync(tmp, { recursive: true, force: true });
});
