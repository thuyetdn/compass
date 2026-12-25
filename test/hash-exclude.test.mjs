import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../commands/check.mjs';
import { doneCommand } from '../commands/done.mjs';
import { testCommand } from '../commands/test.mjs';
import { loadConfig } from '../lib/config.mjs';
import { hashExcluder, hashExcludeErrors } from '../lib/hash-exclude.mjs';
import { COMPASS_GITIGNORE } from '../lib/signature.mjs';
import { excludedFiles, excludedText, sourceChangeText, taskSourceHash } from '../lib/task-hash.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
const specFor = (scope) => `# T-1: x\nLoại: fix\nPhạm vi: ${scope}\nXanh từ đầu: H1, H2 — hồi quy\n\n## Test cases\n| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |\n|----|-----|-------|---------|---------|\n| H1 | Happy | a | b | P0 |\n| H2 | Happy | a | b | P0 |\n`;
const SPEC = specFor('be/');
const RUN = "console.log('ok 1 - T-1-H1 a\\nok 2 - T-1-H2 b');";

// Gốc không có git, repo `be` có git riêng, và index của một công cụ nằm ở gốc.
function workspace(config = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-exclude-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs', repos: { be: {} }, ...config }));
  put(root, '.compass/T-1/spec.md', SPEC);
  put(root, 'be/a.js', 'export const a = 1;\n');
  put(root, 'be/run.cjs', RUN);
  git(path.join(root, 'be'), 'init', '-q', '-b', 'main');
  git(path.join(root, 'be'), 'config', 'user.email', 't@example.com');
  git(path.join(root, 'be'), 'config', 'user.name', 'T');
  git(path.join(root, 'be'), 'add', '-A');
  git(path.join(root, 'be'), 'commit', '-q', '-m', 'base');
  put(root, 'tool-index/index.db', 'v1');
  return root;
}
const hash = (root) => taskSourceHash(root, 'T-1');

test('a tool index at the root moves the task hash, and no longer once hashExclude names it', () => {
  const plain = workspace();
  const before = hash(plain);
  put(plain, 'tool-index/index.db', 'v2');
  assert.notEqual(hash(plain), before);

  for (const glob of ['tool-index/', 'tool-index', './tool-index/**', '**/index.db']) {
    const root = workspace({ hashExclude: [glob] });
    const first = hash(root);
    put(root, 'tool-index/index.db', 'v2 longer');
    assert.equal(hash(root), first, glob);
    assert.deepEqual(excludedFiles(root, 'T-1'), ['tool-index/index.db'], glob);
  }
});

test('an untracked file a test writes outside the scope can be excluded', () => {
  const root = workspace({ hashExclude: ['**/report.md'] });
  put(root, '.compass/T-1/spec.md', specFor('be/src/'));
  const before = hash(root);
  put(root, 'be/out/report.md', '1');
  assert.equal(hash(root), before);
  assert.deepEqual(excludedFiles(root, 'T-1'), ['be/out/report.md']);
  put(root, 'be/out/other.md', '1');
  assert.notEqual(hash(root), before);
});

// Code mới của task chưa `git add` cũng là file chưa theo dõi: loại nó thì `check` xanh trên code chưa ai chạy.
test('a file inside the scope is never excluded, however the scope is written', () => {
  const cases = [
    ['be/', {}], ['be', {}], ['be/src', {}], ['./be/src/', {}], ['be/src/new.js', {}], ['be/src/*.js', {}], ['BE/src/', {}],
    ['docs/, be/src/ (mới)', {}],
    // Tên repo khác tên thư mục: Phạm vi được viết theo cả hai.
    ['api/src/', { repos: { api: { path: 'be' } } }], ['be/src/', { repos: { api: { path: 'be' } } }],
    ['be/src//', {}], ['be/./src/', {}], ['`be/src/new.js`', {}], ['docs/, be/src/new.js (mới, chưa có)', {}], ['be/src/new.js — file mới', {}],
    ['docs/; be/src/', {}], ['be/{lib,src}/new.js', {}], ['be/{lib,src}/*.js', {}],
    ['all/be/src', { repos: { all: { path: '.' } } }], ['all', { repos: { all: { path: '.' } } }],
  ];
  for (const [scope, config] of cases) {
    const root = workspace({ hashExclude: ['**/src/'], ...config });
    put(root, '.compass/T-1/spec.md', specFor(scope));
    put(root, 'be/src/new.js', 'export const n = 1;\n');
    const before = hash(root);
    put(root, 'be/src/new.js', 'export const n = 22;\n');
    assert.notEqual(hash(root), before, scope);
    assert.deepEqual(excludedFiles(root, 'T-1'), [], scope);
  }
});

test('a neighbour whose name only starts like the scope is outside it', () => {
  const root = workspace({ hashExclude: ['be/src-gen/'] });
  put(root, '.compass/T-1/spec.md', specFor('be/src'));
  put(root, 'be/src-gen/x.js', '1');
  hash(root);
  assert.deepEqual(excludedFiles(root, 'T-1'), ['be/src-gen/x.js']);
});

test('a scope path that is not on disk yet, or no longer, still lets the tool index be excluded', () => {
  const root = workspace({ hashExclude: ['tool-index/'] });
  put(root, '.compass/T-1/spec.md', specFor('be/src/Mới-1.js, be/src/@a/[id].js'));
  hash(root);
  assert.deepEqual(excludedFiles(root, 'T-1'), ['tool-index/index.db']);
});

test('a scope that cannot be read excludes nothing: every file may be the task', () => {
  for (const scope of ['', '../x', '/abs']) {
    const root = workspace({ hashExclude: ['tool-index/'] });
    put(root, '.compass/T-1/spec.md', specFor(scope));
    hash(root);
    assert.deepEqual(excludedFiles(root, 'T-1'), [], JSON.stringify(scope));
  }
});

test('a file git tracks is never excluded, whatever the glob says', () => {
  const root = workspace({ hashExclude: ['be/', '**/a.js'] });
  const before = hash(root);
  put(root, 'be/a.js', 'export const a = 2;\n');
  assert.notEqual(hash(root), before);
});

test('an .env file is never excluded', () => {
  const root = workspace({ hashExclude: ['tool-index/'] });
  const before = hash(root);
  put(root, 'tool-index/.env', 'A=1');
  assert.notEqual(hash(root), before);
});

test('without hashExclude, or with a broken one, the hash covers every file', () => {
  const root = workspace();
  const plain = hash(root);
  for (const value of [[], 'tool-index/', ['**'], ['../x'], ['tool-index/', 3]]) {
    put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs', repos: { be: {} }, hashExclude: value }));
    assert.equal(hash(root), plain, JSON.stringify(value));
  }
  assert.equal(hashExcluder({}), null);
});

test('a hashExclude that is not a list of usable globs is a config error naming it', () => {
  for (const value of ['tool-index/', {}, [''], [3], ['/abs'], ['a/../b'], ['a\\b'], ['C:x'], ['**'], ['*/*'], ['.']]) {
    const [first] = hashExcludeErrors(value);
    assert.match(first ?? '', /"hashExclude"/, JSON.stringify(value));
  }
  assert.deepEqual(hashExcludeErrors(undefined), []);
  assert.deepEqual(hashExcludeErrors(['tool-index/', '**/report.md', '*.db']), []);
  const cfg = loadConfig(workspace({ hashExclude: 'x' }));
  assert.equal(cfg.ok, false);
  assert.match(cfg.errors.join('\n'), /hashExclude/);
});

test('done names the file that changed after a gate ran, once, and points an untracked one at hashExclude', async () => {
  const root = workspace();
  await checkCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(testCommand({ cwd: root, taskId: 'T-1' }).exitCode, 0);
  put(root, 'tool-index/index.db', 'v2 longer');
  const stale = doneCommand({ cwd: root, taskId: 'T-1' }).output;
  assert.equal(stale.split('File đổi: tool-index/index.db.').length, 2, stale);
  assert.match(stale, /tool-index\/index\.db không được git theo dõi.*"hashExclude"/);

  put(root, 'tool-index/index.db', 'v1');
  put(root, 'be/a.js', 'export const a = 22;\n');
  testCommand({ cwd: root, taskId: 'T-1' });
  put(root, 'be/a.js', 'export const a = 333;\n');
  const code = doneCommand({ cwd: root, taskId: 'T-1' }).output;
  assert.match(code, /File đổi: be\/a\.js\./);
  // File của task thì không khuyên khai hashExclude: khai cũng không có tác dụng.
  testCommand({ cwd: root, taskId: 'T-1' });
  put(root, 'be/gen.js', '1');
  assert.match(doneCommand({ cwd: root, taskId: 'T-1' }).output, /be\/gen\.js không được git theo dõi và nằm trong Phạm vi.*\.gitignore/);
  assert.doesNotMatch(code, /không được git theo dõi/);
});

test('many changed files are cut to five and counted', () => {
  const root = workspace();
  const before = hash(root);
  testCommand({ cwd: root, taskId: 'T-1' });
  for (let i = 1; i <= 7; i += 1) put(root, `be/n${i}.js`, 'x');
  assert.notEqual(hash(root), before);
  assert.match(sourceChangeText(root, 'T-1', before), /File đổi: be\/n1\.js, be\/n2\.js, be\/n3\.js, be\/n4\.js, be\/n5\.js và 2 file nữa\./);
});

test('without a usable list, or for another hash, no file is named', () => {
  const root = workspace();
  const before = hash(root);
  assert.equal(sourceChangeText(root, 'T-1', before), '');
  testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(sourceChangeText(root, 'T-1', 'sha256:other'), '');
  appendFileSync(path.join(root, 'be/a.js'), '// x\n');
  hash(root);
  assert.notEqual(sourceChangeText(root, 'T-1', before), '');
  writeFileSync(path.join(root, '.compass/T-1/evidence/data/source-files.json.gz'), 'not gzip');
  assert.equal(sourceChangeText(root, 'T-1', before), '');
  rmSync(path.join(root, '.compass/T-1/evidence/data/source-files.json.gz'));
  assert.equal(sourceChangeText(root, 'T-1', before), '');
});

test('the list of files never enters git where evidence is committed', () => {
  const root = workspace();
  git(root, 'init', '-q');
  put(root, '.compass/.gitignore', COMPASS_GITIGNORE);
  testCommand({ cwd: root, taskId: 'T-1' });
  assert.ok(existsSync(path.join(root, '.compass/T-1/evidence/data/source-files.json.gz')));
  const seen = String(git(root, 'status', '--porcelain', '-uall', '--', '.compass'));
  assert.match(seen, /evidence\/gate\.json/);
  assert.doesNotMatch(seen, /source-files/);
});

test('done names the excluded files, five at most', () => {
  const root = workspace({ hashExclude: ['tool-index/'] });
  hash(root);
  assert.equal(excludedText(root, 'T-1'), '1 file ngoài Phạm vi không nằm trong mã băm nguồn vì "hashExclude": tool-index/index.db.');
  for (let i = 1; i <= 6; i += 1) put(root, `tool-index/n${i}`, 'x');
  hash(root);
  assert.match(excludedText(root, 'T-1'), /^7 file ngoài Phạm vi .*: tool-index\/index\.db, tool-index\/n1, .*n4 và 2 file nữa\.$/);
  const plain = workspace();
  hash(plain);
  assert.equal(excludedText(plain, 'T-1'), '');
});

test('for a generated file in a scope folder outside any git, the advice is not .gitignore', () => {
  const root = workspace({ hashExclude: ['notes/'] });
  put(root, '.compass/T-1/spec.md', specFor('be/, notes/'));
  testCommand({ cwd: root, taskId: 'T-1' });
  const before = hash(root);
  put(root, 'notes/report.md', '1');
  hash(root);
  const text = sourceChangeText(root, 'T-1', before);
  assert.match(text, /notes\/report\.md nằm trong Phạm vi và ngoài mọi repo git.*thu hẹp Phạm vi/);
  assert.doesNotMatch(text, /\.gitignore/);
});
