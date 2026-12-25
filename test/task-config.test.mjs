import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../commands/check.mjs';
import { doneCommand } from '../commands/done.mjs';
import { mutationCommand } from '../commands/mutation.mjs';
import { testOnlyCommand } from '../commands/test.mjs';
import { gateConfigHash, loadConfig } from '../lib/config.mjs';
import { hashFile } from '../lib/hash.mjs';
import { mutationConfigErrors } from '../lib/mutation.mjs';
import { mutantSection, mutationProblems, taskMutantLimits, taskMutationMax } from '../lib/mutation.mjs';
import { configPath, specPath } from '../lib/paths.mjs';
import { parseSpec } from '../lib/spec-parser.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'] });
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), typeof text === 'string' ? text : JSON.stringify(text));
};
const SPEC = '# T-1: x\nLoại: fix\nPhạm vi: be/\nXanh từ đầu: H1, H2 — hồi quy\n\n## Test cases\n| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |\n|----|-----|-------|---------|---------|\n| H1 | Happy | a | b | P0 |\n| H2 | Happy | a | b | P0 |\n';

// Repo `be` có một dòng đổi được, và một gói `dep` chỉ nằm trong `node_modules` mà git bỏ qua.
function workspace(config = {}, own = null) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-own-'));
  put(root, '.compass/config.json', { test: 'node run.cjs', repos: { be: {}, fe: {} }, ...config });
  put(root, '.compass/T-1/spec.md', SPEC);
  put(root, '.compass/T-2/spec.md', SPEC.replace('T-1', 'T-2'));
  if (own !== null) put(root, '.compass/T-1/config.json', own);
  mkdirSync(path.join(root, 'fe'));
  put(root, 'be/.gitignore', 'node_modules\n');
  put(root, 'be/a.cjs', 'module.exports = (a, b) => a;\n');
  put(root, 'be/run.cjs', "console.log('ok 1 - T-1-H1 a\\nok 2 - T-1-H2 b');");
  put(root, 'be/dep.cjs', "require('dep'); process.exit(require('./a.cjs')(1, 1) ? 1 : 0);");
  put(root, 'be/node_modules/dep/index.js', '');
  const be = path.join(root, 'be');
  git(be, 'init', '-q', '-b', 'main');
  git(be, 'config', 'user.email', 't@example.com');
  git(be, 'config', 'user.name', 'T');
  git(be, 'add', '-A');
  git(be, 'commit', '-q', '-m', 'base');
  put(root, 'be/a.cjs', 'module.exports = (a, b) => a > b;\n');
  return root;
}
const gates = (root, task = 'T-1') => JSON.parse(readFileSync(path.join(root, `.compass/${task}/evidence/gate.json`), 'utf8'));
const LINKED = { test: 'node dep.cjs', link: ['node_modules'] };

test('a task config overrides testOnly and mutation per repo, key by key, for that task only', () => {
  const root = workspace(
    { repos: { be: { mutation: { test: 'shared', max: 7 }, testOnly: 'shared {pattern}' }, fe: {} } },
    { repos: { be: { mutation: { test: 'own' }, testOnly: 'own {pattern}' } } },
  );
  const { config } = loadConfig(root, 'T-1');
  assert.deepEqual(config.repos.be, { mutation: { test: 'own', max: 7 }, testOnly: 'own {pattern}' });
  assert.equal(config.test, 'node run.cjs');
  for (const other of [loadConfig(root), loadConfig(root, 'T-2')]) assert.equal(other.config.repos.be.mutation.test, 'shared');
});

test('a task config works at the root of a project without repos', () => {
  const root = workspace({}, { testOnly: 'x {pattern}', mutation: { test: 'y' } });
  const { config } = loadConfig(root, 'T-1');
  assert.equal(config.testOnly, 'x {pattern}');
  assert.deepEqual(config.mutation, { test: 'y' });
});

test('a task config cannot loosen a shared rule, name an unknown repo, or be broken in silence', () => {
  for (const [own, expected] of [
    [{ secretsPublic: ['be/.env'] }, /"secretsPublic" không đè được/],
    [{ hashExclude: ['be/'] }, /"hashExclude" không đè được/],
    [{ reviewLenses: {} }, /"reviewLenses" không đè được/],
    [{ repos: { be: { test: 'true' } } }, /"repos\.be\.test" không đè được/],
    [{ repos: { nope: {} } }, /repo "nope" không có/],
    [{ repos: { constructor: {} } }, /repo "constructor" không có/],
    [{ repos: [] }, /"repos" phải là object/],
    [{ repos: { be: 'x' } }, /"repos\.be" phải là object/],
    [[], /phải là một object/],
    ['{', /không phải JSON hợp lệ/],
  ]) {
    const r = loadConfig(workspace({}, own), 'T-1');
    assert.equal(r.ok, false, JSON.stringify(own));
    assert.match(r.errors.join('\n'), expected);
    assert.match(r.errors.join('\n'), /\.compass\/T-1\/config\.json/);
  }
});

test('a root key that a repo would ignore is refused, and names the repo', () => {
  const own = { mutation: { max: 2 } };
  const r = loadConfig(workspace({ repos: { be: { mutation: { test: 'be' } }, fe: {} } }, own), 'T-1');
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /"mutation" ở gốc .*\(be\).*"repos"/);
  // Không repo nào khai riêng, hay repo khai riêng một khóa khác, thì khóa ở gốc có tác dụng: nhận.
  assert.equal(loadConfig(workspace({}, own), 'T-1').ok, true);
  assert.equal(loadConfig(workspace({ repos: { be: { testOnly: 'x' }, fe: {} } }, own), 'T-1').ok, true);
});

test('a broken task config stops check, mutation and the brief, and leaves the other tasks alone', async () => {
  const root = workspace({}, { nope: 1 });
  assert.equal((await checkCommand({ cwd: root, taskId: 'T-1' })).exitCode, 2);
  assert.equal(mutationCommand({ cwd: root, taskId: 'T-1' }).exitCode, 2);
  assert.match(mutationProblems(root, 'T-1', parseSpec(readFileSync(specPath(root, 'T-1'), 'utf8'))).join('\n'), /"nope" không đè được/);
  assert.equal(mutationCommand({ cwd: root, taskId: 'T-2' }).exitCode, 0);
});

test('only the mutation record of that task goes stale when its task config changes', () => {
  const root = workspace();
  const shared = hashFile(configPath(root));
  for (const gate of ['test', 'secrets', 'preflight', 'mutation']) assert.equal(gateConfigHash(root, 'T-1', gate), shared, gate);
  put(root, '.compass/T-1/config.json', { repos: { be: { mutation: LINKED } } });
  for (const gate of ['test', 'secrets', 'preflight']) assert.equal(gateConfigHash(root, 'T-1', gate), shared, gate);
  assert.notEqual(gateConfigHash(root, 'T-1', 'mutation'), shared);
  assert.equal(gateConfigHash(root, 'T-2', 'mutation'), shared);

  assert.equal(mutationCommand({ cwd: root, taskId: 'T-1' }).exitCode, 0);
  const said = () => doneCommand({ cwd: root, taskId: 'T-1' }).output;
  assert.doesNotMatch(said(), /mutation@be" chạy/);
  put(root, '.compass/T-1/config.json', { repos: { be: { mutation: { ...LINKED, max: 3 } } } });
  assert.match(said(), /đã đổi kể từ khi gate "mutation@be" chạy/);
});

test('test --only runs the command of the task config', () => {
  const root = workspace({}, { repos: { be: { testOnly: 'node run.cjs "{pattern}"' } } });
  const r = testOnlyCommand({ cwd: root, taskId: 'T-1', only: 'H1' });
  assert.equal(r.exitCode, 0, r.output);
});

test('mutation.link brings node_modules into the temporary worktree, and the real folder is untouched', () => {
  const bare = workspace({ repos: { be: { mutation: { test: 'node dep.cjs' } }, fe: {} } });
  const red = mutationCommand({ cwd: bare, taskId: 'T-1' });
  assert.equal(red.exitCode, 1);
  assert.match(red.output, /Cannot find module 'dep'/);

  const root = workspace({ repos: { be: { mutation: LINKED }, fe: {} } });
  const r = mutationCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /1 mutant: 1 bị giết, 0 sống/);
  assert.ok(existsSync(path.join(root, 'be/node_modules/dep/index.js')));
  assert.ok(!lstatSync(path.join(root, 'be/node_modules')).isSymbolicLink());
});

test('setup runs before the link, so an install that wipes node_modules never reaches the real one', () => {
  const wipe = "const fs = require('fs'); fs.rmSync('node_modules', { recursive: true, force: true }); fs.mkdirSync('node_modules/dep', { recursive: true }); fs.writeFileSync('node_modules/dep/index.js', '');";
  const root = workspace({ repos: { be: { mutation: { ...LINKED, setup: 'node wipe.cjs' } }, fe: {} } });
  put(root, 'be/wipe.cjs', wipe);
  put(root, 'be/node_modules/mine.txt', 'x');
  const r = mutationCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 0, r.output);
  assert.equal(readFileSync(path.join(root, 'be/node_modules/mine.txt'), 'utf8'), 'x');
});

test('a link whose target is missing is red and runs no mutant; a malformed link is a config error', () => {
  const root = workspace({ repos: { be: { mutation: { test: 'node dep.cjs', link: ['vendor'] } }, fe: {} } });
  const r = mutationCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 1);
  assert.match(r.output, /không có vendor trong repo/);
  assert.equal(gates(root)['mutation@be'].exitCode, 1);
  for (const link of ['node_modules', [], [''], ['/abs'], ['../x'], ['a/../b'], ['.git'], ['.'], ['a\\b'], ['C:x'], [3]]) {
    assert.match(mutationConfigErrors({ mutation: { test: 't', link } }).join('\n'), /"mutation\.link"/, JSON.stringify(link));
  }
  assert.deepEqual(mutationConfigErrors({ mutation: { test: 't', link: ['node_modules', 'packages/a/node_modules/'] } }), []);
});

// Agent làm task tự viết được config của task: giới hạn nó tự đặt phải hiện ra, ở gate và cho người soi.
test('a mutant limit set by the task itself is named in the gate output and in the brief', () => {
  const four = 'module.exports = (a, b) => a > b;\nexports.b = (a) => a > 1;\nexports.c = (a) => a > 2;\nexports.d = (a) => a > 3;\n';
  const run = (shared, own) => {
    const root = workspace({ repos: { be: { mutation: { ...LINKED, ...shared } }, fe: {} } }, own && { repos: { be: { mutation: own } } });
    put(root, 'be/a.cjs', four);
    const { output } = mutationCommand({ cwd: root, taskId: 'T-1' });
    return { output, limits: taskMutantLimits(root, 'T-1', parseSpec(readFileSync(specPath(root, 'T-1'), 'utf8'))) };
  };
  const own = run({}, { max: 1 });
  assert.match(own.output, /4 dòng đổi được; chọn 1 rải đều theo "mutation\.max" mà \.compass\/T-1\/config\.json đặt cho riêng task này \(config chung: 40\)\./);
  assert.deepEqual(own.limits, [{ repo: 'be', candidates: 4, mutants: 1, shared: 40 }]);
  assert.match(mutantSection([], own.limits), /## Mutant sống[\s\S]*thử 1 trong 4 dòng đổi được ở be[\s\S]*40/);

  // Giới hạn chung, hay task nới rộng hơn: như trước, brief không đổi byte nào.
  const shared = run({ max: 2 }, null);
  assert.match(shared.output, /chọn 2 rải đều theo "mutation\.max"\./);
  assert.deepEqual(shared.limits, []);
  assert.deepEqual(run({ max: 1 }, { max: 2 }).limits, []);
  assert.deepEqual(run({}, { max: 9 }).limits, []);
  // Repo không khai riêng, giới hạn nằm ở gốc config chung: task chỉ đổi `test` thì giới hạn đó còn nguyên.
  const inherited = workspace({ mutation: { test: 'shared', max: 60 }, repos: { be: {}, fe: {} } }, { repos: { be: { mutation: { test: 'own' } } } });
  assert.deepEqual(loadConfig(inherited, 'T-1').config.repos.be.mutation, { test: 'own', max: 60 });
  put(inherited, '.compass/T-1/config.json', { mutation: { max: 3 }, repos: { be: { mutation: { test: 'own' } } } });
  assert.deepEqual(loadConfig(inherited, 'T-1').config.repos.be.mutation, { test: 'own', max: 3 });
  assert.deepEqual(taskMutationMax(inherited, 'T-1', 'be'), { max: 3, shared: 60 });
  assert.equal(mutantSection([], []), '');
});
