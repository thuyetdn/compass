import { test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { taskSourceHash } from '../lib/task-hash.mjs';
import { hashSource } from '../lib/source-hash.mjs';
import { knowledgeCommand } from '../commands/knowledge.mjs';

// CP-138 — suite xanh trên Windows có `core.autocrlf=true`: file sinh ra từ template không mang CRLF,
// test chép thư mục không qua `fs.cpSync` (hỏng tên có dấu ở vài bản Node), và hai test hiệu năng đếm
// số file đọc cùng số lần gọi git thay cho đo thời gian.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = (prefix = 'compass-cp138-') => mkdtempSync(path.join(tmpdir(), prefix));
const put = (root, rel, body) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
};
const read = (...parts) => readFileSync(path.join(...parts), 'utf8');
const helper = (name) => import(`./helpers/${name}.mjs`);

// Bản CLI chép ra thư mục tạm, mỗi template đi qua `eol`. `lib`, `commands`, `templates` đều phẳng.
function cliWith(eol) {
  const dist = tempDir('compass-cp138-dist-');
  for (const file of ['cli.mjs', 'package.json']) copyFileSync(path.join(ROOT, file), path.join(dist, file));
  for (const dir of ['lib', 'commands', 'templates']) {
    mkdirSync(path.join(dist, dir));
    for (const name of readdirSync(path.join(ROOT, dir))) copyFileSync(path.join(ROOT, dir, name), path.join(dist, dir, name));
  }
  for (const name of ['spec.md', 'investigation.md']) {
    const lf = read(ROOT, 'templates', name).replaceAll('\r\n', '\n');
    writeFileSync(path.join(dist, 'templates', name), eol(lf));
  }
  return dist;
}
const crlf = (text) => text.replaceAll('\n', '\r\n');
const lf = (text) => text;
const mixed = (text) => text.split('\n').map((l, i, all) => l + (i === all.length - 1 ? '' : i % 2 ? '\n' : '\r\n')).join('');

function runCli(dist, args) {
  const root = tempDir('compass-cp138-prj-');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  const r = spawnSync(process.execPath, [path.join(dist, 'cli.mjs'), ...args], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return root;
}

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
function gitRepo(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', 'false');
  return dir;
}
const commit = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'work'); };
const SPEC = (scope) => `# T-1: Count\nLoại: fix\nPhạm vi: ${scope}\n\n## Mục tiêu\nx\n`;

// ---------------------------------------------------------------- Template

test('CP-138-H1 init with a CRLF template writes a spec without CR', () => {
  const dist = cliWith(crlf);
  assert.match(read(dist, 'templates', 'spec.md'), /\r\n/);
  const spec = read(runCli(dist, ['init', 'T-1', '--type=feature-m']), '.compass', 'T-1', 'spec.md');
  assert.equal(spec.split('\r').length - 1, 0);
  assert.ok(spec.split('\n').includes('Loại: feature-m'), spec);
});

test('CP-138-H2 investigate with a CRLF template writes a file without CR', () => {
  const dist = cliWith(crlf);
  assert.match(read(dist, 'templates', 'investigation.md'), /\r\n/);
  const text = read(runCli(dist, ['investigate', 'INV-1']), '.compass', 'INV-1', 'investigation.md');
  assert.equal(text.split('\r').length - 1, 0);
  assert.ok(text.startsWith('# INV-1:'), text.slice(0, 40));
});

test('CP-138-V1 init with an LF template writes the template with its placeholders filled', () => {
  const spec = read(runCli(cliWith(lf), ['init', 'T-1', '--type=fix']), '.compass', 'T-1', 'spec.md');
  assert.ok(spec.startsWith('# T-1: <tiêu đề ngắn>\nLoại: fix\nPhạm vi: <file/module sẽ đụng>\nLệnh test: <'), spec);
  assert.ok(spec.includes('\n## Mục tiêu\n<1-3 câu. Xong nghĩa là gì.>\n\n## Ràng buộc\n'), spec);
  assert.ok(spec.endsWith('| H1 |  |  |  | P0 |\n'), spec);
  assert.doesNotMatch(spec, /\r|\{\{/);
});

test('CP-138-EC2 a template with mixed line endings gives an LF spec with the same number of lines', () => {
  const dist = cliWith(mixed);
  const template = read(dist, 'templates', 'spec.md');
  assert.match(template, /\r\n/);
  assert.match(template, /[^\r]\n/);
  const spec = read(runCli(dist, ['init', 'T-1', '--type=fix']), '.compass', 'T-1', 'spec.md');
  assert.doesNotMatch(spec, /\r/);
  // Loại `fix` để trống ba chỗ chèn; chỗ `{{realWorld}}` đứng một mình nên để lại một dòng rỗng.
  assert.equal(spec.split('\n').length, template.split('\n').length);
});

// ---------------------------------------------------------------- copyTree

const listing = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => path.relative(dir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join('/'))
  .sort();

test('CP-138-H3 copyTree copies a nested folder into a path with Vietnamese characters', async () => {
  const { copyTree } = await helper('copy-tree');
  const src = tempDir();
  put(src, 'a.txt', 'một\r\n');
  put(src, 'con/sâu/b.bin', Buffer.from([0, 255, 13, 10, 128]));
  const parent = tempDir();
  const dest = path.join(parent, 'Thư mục có dấu cách', 'compass');
  copyTree(src, dest);
  assert.deepEqual(readdirSync(parent), ['Thư mục có dấu cách']);
  assert.deepEqual(listing(dest), ['a.txt', 'con/sâu/b.bin']);
  for (const rel of ['a.txt', 'con/sâu/b.bin']) assert.deepEqual(readFileSync(path.join(dest, rel)), readFileSync(path.join(src, rel)));
});

test('CP-138-E1 copyTree from a missing folder throws ENOENT and creates nothing', async () => {
  const { copyTree } = await helper('copy-tree');
  const parent = tempDir();
  assert.throws(() => copyTree(path.join(parent, 'missing'), path.join(parent, 'dest')), { code: 'ENOENT' });
  assert.equal(existsSync(path.join(parent, 'dest')), false);
});

// ---------------------------------------------------------------- Đếm IO

function trackedRepo(count) {
  const root = gitRepo(tempDir());
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  for (let i = 0; i < count; i++) put(root, `src/f${i}.js`, `${i}\n`);
  commit(root);
  put(root, '.compass/T-1/spec.md', SPEC('src/'));
  for (let i = 0; i < 5; i++) put(root, `src/f${i}.js`, `changed ${i}\n`);
  assert.equal(git(root, 'diff', '--name-only').trim().split('\n').length, 5);
  return root;
}
const under = (root, ...dirs) => (file) => dirs.some((d) => path.resolve(file).startsWith(path.join(root, d) + path.sep));

test('CP-138-H4 the task hash opens no source file and starts the same few git processes at any size', async () => {
  const { countIo } = await helper('io-count');
  const spawns = [];
  for (const count of [100, 300]) {
    const root = trackedRepo(count);
    const io = countIo(() => taskSourceHash(root, 'T-1'));
    assert.match(io.value, /^sha256:/);
    assert.deepEqual(io.opened.filter(under(root, 'src')), []);
    spawns.push(io.spawned.length);
  }
  assert.equal(spawns[0], spawns[1]);
  assert.ok(spawns[0] >= 1 && spawns[0] <= 4, `${spawns[0]} lần gọi git`);
});

test('CP-138-EC1 the counter sees the whole-tree hash open every source file', async () => {
  const { countIo } = await helper('io-count');
  const root = trackedRepo(100);
  const io = countIo(() => hashSource(root));
  assert.ok(new Set(io.opened.filter(under(root, 'src'))).size >= 100, `${io.opened.length} file`);
});

test('CP-138-H5 a scoped knowledge gate opens nothing in the other repos and does not grow with them', async () => {
  const { countIo } = await helper('io-count');
  const spawns = [];
  for (const count of [5, 20]) {
    const root = gitRepo(tempDir());
    const repos = ['in', 'r0', 'r1', 'r2'];
    put(root, '.gitignore', repos.map((r) => `/${r}/`).join('\n') + '\n');
    put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: Object.fromEntries(repos.map((r) => [r, { test: 'node -e 0' }])) }));
    put(root, '.knowledge/decided/notes.md', '# notes\n');
    commit(root);
    for (const name of repos) {
      const dir = gitRepo(path.join(root, name));
      for (let i = 0; i < count; i++) put(dir, `src/C${i}.jsx`, `export function C${i}({ a, b }) { return null; }\n`);
      commit(dir);
    }
    put(root, '.compass/T-1/spec.md', SPEC('in/'));
    assert.equal(knowledgeCommand({ cwd: root, sync: true }).exitCode, 0);
    put(root, 'r0/src/C0.jsx', 'export function C0({ a }) { return 9; }\n');
    assert.match(git(path.join(root, 'r0'), 'diff', '--name-only'), /C0\.jsx/);
    const scoped = countIo(() => knowledgeCommand({ cwd: root, taskId: 'T-1' }));
    assert.equal(scoped.value.exitCode, 0, scoped.value.output);
    assert.deepEqual(scoped.opened.filter(under(root, 'r0', 'r1', 'r2')), []);
    const whole = countIo(() => knowledgeCommand({ cwd: root }));
    assert.ok(scoped.spawned.length < whole.spawned.length, `${scoped.spawned.length} và ${whole.spawned.length}`);
    spawns.push(scoped.spawned.length);
  }
  assert.equal(spawns[0], spawns[1]);
});

test('CP-138-E2 an error inside the counted function comes out unchanged and the originals are back', async () => {
  const { countIo } = await helper('io-count');
  const originals = [fs.readFileSync, childProcess.execFileSync];
  const boom = new Error('boom');
  assert.throws(() => countIo(() => { throw boom; }), (err) => err === boom);
  assert.deepEqual([fs.readFileSync, childProcess.execFileSync], originals);
  assert.equal(readFileSync, originals[0], 'named import cũng về bản gốc');
});
