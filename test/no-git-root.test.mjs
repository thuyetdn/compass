import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { knowledgeCommand } from '../commands/knowledge.mjs';
import { listSourceIds, taskSourceHash, beginHashSession, endHashSession } from '../lib/task-hash.mjs';

// CP-135 (follow-up F6 of CP-121): a multi-repo root without git lists each declared repo with that repo's own
// git, instead of walking the whole tree.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function put(root, rel, body) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
}
function initGit(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', 'false');
  return dir;
}
const commit = (dir) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '--allow-empty', '-m', 'work'); };
const comp = (name) => `export function ${name}({ a }) { return null; }\n`;
const SPEC = (scope) => `# T-1: x
Loại: fix
Phạm vi: ${scope}

## Mục tiêu
x

## Ràng buộc
Không có.

## Rủi ro hồi quy
Không có.

## Test cases
| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | a | b | P0 |
| H2 | Happy | a | b | P0 |
`;

// Root without git; `be` and `fe` each a git repo. `be/vendor/` is ignored by be's own .gitignore.
function workspace({ repos = { be: {}, fe: {} }, scope = 'be/, fe/' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-cp135-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos }));
  put(root, '.compass/T-1/spec.md', SPEC(scope));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  const be = initGit(path.join(root, 'be'));
  put(be, '.gitignore', 'vendor/\n');
  put(be, 'src/Api.jsx', comp('Api'));
  put(be, 'vendor/v.js', 'vendored\n');
  commit(be);
  const fe = initGit(path.join(root, 'fe'));
  put(fe, 'src/Page.jsx', comp('Page'));
  commit(fe);
  put(root, 'shared/x.js', 'shared\n');
  // CP-11: the new branch is the one reached: no git at the root, and be's own git lists its files.
  assert.equal(existsSync(path.join(root, '.git')), false);
  assert.match(git(be, 'ls-files'), /src\/Api\.jsx/);
  return root;
}
const byRel = (entries) => new Map(entries.map((e) => [e.rel, e.id]));
const hashOf = (root) => { beginHashSession(); try { return taskSourceHash(root, 'T-1'); } finally { endHashSession(); } };

// ---------------------------------------------------------------- Happy

test('CP-135-H1 each declared repo is listed with its own git, ignored folders left out', () => {
  const root = workspace();
  const m = byRel(listSourceIds(root).entries);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:[0-9a-f]{40}$/);
  assert.match(m.get('fe/src/Page.jsx') ?? '', /^git:[0-9a-f]{40}$/);
  assert.equal(m.has('be/vendor/v.js'), false, [...m.keys()].join(', '));
});

test('CP-135-H2 a file outside every repo is still walked, with no id', () => {
  const root = workspace();
  const m = byRel(listSourceIds(root).entries);
  assert.ok(m.has('shared/x.js'), [...m.keys()].join(', '));
  assert.equal(m.get('shared/x.js'), null);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/, 'repo files listed with their git');
});

test('CP-135-H3 the knowledge gate records blob ids, passes, then names a changed repo file', () => {
  const root = workspace();
  assert.equal(knowledgeCommand({ cwd: root, sync: true }).exitCode, 0);
  const manifest = JSON.parse(readFileSync(path.join(root, '.knowledge', 'derived', '.manifest'), 'utf8'));
  assert.match(manifest.sources['be/src/Api.jsx'] ?? '', /^git:/);
  assert.match(manifest.sources['fe/src/Page.jsx'] ?? '', /^git:/);
  const clean = knowledgeCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(clean.exitCode, 0, clean.output);
  put(root, 'be/src/Api.jsx', comp('Api') + '// changed\n');
  const red = knowledgeCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(red.exitCode, 1, red.output);
  assert.ok(red.output.includes('be/src/Api.jsx'), red.output);
});

test('CP-135-H4 the task source hash follows tracked files and ignores the ignored folder', () => {
  const root = workspace();
  const before = hashOf(root);
  put(root, 'be/vendor/v.js', 'vendored, edited\n');
  assert.equal(hashOf(root), before, 'an ignored file does not move the hash');
  put(root, 'be/src/Api.jsx', comp('Api') + '// changed\n');
  assert.notEqual(hashOf(root), before, 'a tracked file moves the hash');
});

test('CP-135-H5 SKILL.md says a root without git still lists each declared repo with its own git', () => {
  const text = readFileSync(path.join(REPO, 'skills', 'compass', 'SKILL.md'), 'utf8');
  assert.ok(/gốc không có git/i.test(text) && /git của chính repo/i.test(text), 'no sentence about a root without git');
});

// ---------------------------------------------------------------- Validation

test('CP-135-V1 a declared repo folder with no .git is walked as today', () => {
  const root = workspace({ repos: { be: {}, fe: {}, docs: {} }, scope: 'be/, fe/, docs/' });
  put(root, 'docs/a.md', '# a\n');
  const m = byRel(listSourceIds(root).entries);
  assert.ok(m.has('docs/a.md'));
  assert.equal(m.get('docs/a.md'), null);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/);
});

test('CP-135-V2 a config that does not parse, or repos not an object, walks the whole root', () => {
  for (const config of ['{ not json', JSON.stringify({ test: 'x', repos: ['be'] })]) {
    const root = workspace();
    put(root, '.compass/config.json', config);
    const m = byRel(listSourceIds(root).entries);
    assert.ok(m.has('be/vendor/v.js'), `walked: ${config}`);
    assert.equal(m.get('be/src/Api.jsx'), null, config);
    // The same tree with a valid repos config does list be with its git: the walk above is the config's doing.
    put(root, '.compass/config.json', JSON.stringify({ test: 'x', repos: { be: {}, fe: {} } }));
    assert.match(byRel(listSourceIds(root).entries).get('be/src/Api.jsx') ?? '', /^git:/, config);
  }
});

// ---------------------------------------------------------------- Error

test('CP-135-E1 a repo whose .git points at a missing folder is walked; the other keeps its git', () => {
  const root = workspace();
  const fe = path.join(root, 'fe');
  execFileSync(process.platform === 'win32' ? 'cmd' : 'rm', process.platform === 'win32'
    ? ['/c', 'rmdir', '/s', '/q', path.join(fe, '.git')] : ['-rf', path.join(fe, '.git')]);
  writeFileSync(path.join(fe, '.git'), 'gitdir: ../missing-admin\n');
  let listed;
  assert.doesNotThrow(() => { listed = listSourceIds(root); });
  const m = byRel(listed.entries);
  assert.ok(m.has('fe/src/Page.jsx'));
  assert.equal(m.get('fe/src/Page.jsx'), null);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/);
});

test('CP-135-E2 a declared repo path that does not exist is skipped', () => {
  const root = workspace({ repos: { be: {}, fe: {}, gone: {} }, scope: 'be/, fe/' });
  let listed;
  assert.doesNotThrow(() => { listed = listSourceIds(root); });
  const m = byRel(listed.entries);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/);
  assert.ok(![...m.keys()].some((k) => k.startsWith('gone/')));
});

// ---------------------------------------------------------------- Edge

test('CP-135-EC1 with Phạm vi be/ only, fe is neither listed nor counted, and skipped is 1', () => {
  const root = workspace({ scope: 'be/' });
  const r = listSourceIds(root, 'T-1');
  const m = byRel(r.entries);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/);
  assert.ok(![...m.keys()].some((k) => k.startsWith('fe/')), [...m.keys()].join(', '));
  assert.equal(r.skipped, 1);
});

test('CP-135-EC2 a repo declared at . leaves the walk as today', () => {
  const root = workspace({ repos: { all: { path: '.' } }, scope: 'be/' });
  const m = byRel(listSourceIds(root).entries);
  assert.ok(m.has('be/vendor/v.js'), 'whole tree walked');
  assert.equal(m.get('be/src/Api.jsx'), null);
  put(root, '.compass/config.json', JSON.stringify({ test: 'x', repos: { be: {} } }));
  assert.match(byRel(listSourceIds(root).entries).get('be/src/Api.jsx') ?? '', /^git:/, 'declared by name, be uses its git');
});

// ---------------------------------------------------------------- Security

test('CP-135-S1 a repo declared outside the root is not listed', () => {
  const parent = mkdtempSync(path.join(tmpdir(), 'compass-cp135-out-'));
  const outside = initGit(path.join(parent, 'outside'));
  put(outside, 'secret.js', 'x\n');
  commit(outside);
  const root = path.join(parent, 'ws');
  mkdirSync(root);
  put(root, '.compass/config.json', JSON.stringify({ test: 'x', repos: { be: {}, out: { path: '../outside' } } }));
  const be = initGit(path.join(root, 'be'));
  put(be, 'a.js', 'a\n');
  commit(be);
  const m = byRel(listSourceIds(root).entries);
  assert.match(m.get('be/a.js') ?? '', /^git:/);
  assert.ok(![...m.keys()].some((k) => k.includes('secret.js')), [...m.keys()].join(', '));
});

test('CP-135-S2 a repo declared under a skipped folder name is not listed', () => {
  const root = workspace({ repos: { be: {}, fe: {}, pkg: { path: 'node_modules/pkg' } } });
  const pkg = initGit(path.join(root, 'node_modules', 'pkg'));
  put(pkg, 'index.js', 'x\n');
  commit(pkg);
  const m = byRel(listSourceIds(root).entries);
  assert.match(m.get('be/src/Api.jsx') ?? '', /^git:/);
  assert.ok(![...m.keys()].some((k) => k.startsWith('node_modules/')), [...m.keys()].join(', '));
});
