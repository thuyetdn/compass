import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copyIndex } from '../lib/git-files.mjs';
import { collectDiff } from '../lib/review-brief.mjs';
import { snapshot } from '../lib/review-rounds.mjs';

// Git chỉ đọc lại nội dung một file có mtime không cũ hơn file index. Index tạm mang mtime mới thì một
// lần sửa cùng kích thước ngay sau commit biến mất khỏi brief và khỏi ảnh chụp vòng soi.

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

// Dựng đúng trạng thái đó mà không trông chờ đồng hồ: file, index và lần sửa cùng một giây trong quá khứ.
// `trustctime=false`: ctime không đặt được bằng tay, và trong đời thật nó cũng nằm trong giây đó.
function racyRepo() {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-index-'));
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 'T');
  git(root, 'config', 'core.trustctime', 'false');
  const file = path.join(root, 'a.js');
  const second = 1_700_000_000;
  writeFileSync(file, 'export const a = 1;\n');
  utimesSync(file, second, second);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  const index = path.join(root, '.git', 'index');
  utimesSync(index, second, second);
  writeFileSync(file, 'export const a = 2;\n');
  utimesSync(file, second, second);
  return { root, index, second };
}

test('copyIndex keeps the mtime of the index, never later', () => {
  const { index, second } = racyRepo();
  const to = path.join(mkdtempSync(path.join(tmpdir(), 'compass-index-')), 'index');
  copyIndex(index, to);
  assert.equal(statSync(to).mtimeMs, second * 1000);
});

test('a same-size edit made in the second of the commit is in the diff of the task', () => {
  const { root } = racyRepo();
  const got = collectDiff(root, { baseRef: 'HEAD', baseFrom: 'spec' });
  assert.equal(got.ok, true, got.reason);
  assert.match(got.diff, /^\+export const a = 2;$/m);
});

test('a same-size edit made in the second of the commit is in the round snapshot', () => {
  const { root } = racyRepo();
  const got = snapshot([{ key: '.', dir: root, prefix: '', end: null }], ['a.js']);
  assert.equal(got.ok, true, got.reason);
  assert.equal(git(root, 'show', `${got.trees['.']}:a.js`), 'export const a = 2;');
});
