import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../commands/check.mjs';
import { doneCommand } from '../commands/done.mjs';
import { mutationCommand } from '../commands/mutation.mjs';
import { testCommand } from '../commands/test.mjs';
import { runEnvStamp } from '../lib/run-env.mjs';
import { approveConventions } from './helpers/conventions.mjs';

// `check` dùng lại output test và kết quả mutation khi chỉ spec hay config đổi, còn code, lệnh, `.env` và gói đã
// cài y như lần trước. Không đổi gì mà gõ lại `check` thì chạy thật: người ta gõ lại vì muốn chạy lại. Mỗi lần lệnh
// chạy thật thì nó ghi một dòng vào một file ngoài dự án, nên đếm được số lần chạy.

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), text);
};
let edits = 0;
// Thêm một câu vào Mục tiêu: spec đổi mà không case nào đổi.
const editSpec = (root) => {
  const file = path.join(root, '.compass/T-1/spec.md');
  writeFileSync(file, readFileSync(file, 'utf8').replace('Một.', `Một. Câu ${edits += 1}.`));
};
const spec = (ids, head = '') => `# T-1: x\nLoại: fix\nPhạm vi: a.js\n${head}Xanh từ đầu: ${ids.join(', ')} — hồi quy\n\n## Mục tiêu\nMột.\n\n## Ràng buộc\nKhông.\n\n## Rủi ro hồi quy\nKhông.\n\n## Test cases\n| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |\n|----|-----|-------|---------|---------|\n${ids.map((id) => `| ${id} | Happy | a | b | P0 |`).join('\n')}\n`;

function project(config = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-reuse-'));
  const log = path.join(mkdtempSync(path.join(tmpdir(), 'compass-reuse-log-')), 'runs');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 'T');
  put(root, '.gitignore', '.compass/\n.knowledge/\n');
  put(root, 'a.js', 'export const gt = (a, b) => a;\n');
  put(root, 'run.cjs', `const fs = require('fs');
fs.appendFileSync(${JSON.stringify(log)}, process.argv[2] + '\\n');
if (fs.existsSync('red')) { console.log('not ok 1 - T-1-H1 a'); process.exit(1); }
for (const id of ['H1', 'H2', 'H3']) console.log('ok 1 - T-1-' + id + ' a');
`);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs suite', ...config }));
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2']));
  const runs = (what) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l === what).length : 0);
  return { root, runs };
}
const check = (root, extra = {}) => checkCommand({ cwd: root, taskId: 'T-1', ...extra });
const gates = (root) => JSON.parse(readFileSync(path.join(root, '.compass/T-1/evidence/gate.json'), 'utf8'));

test('after a spec edit, check reuses the signed test output and says so', async () => {
  const { root, runs } = project();
  const first = await check(root);
  assert.doesNotMatch(first.output, /Dùng lại/);
  assert.equal(runs('suite'), 1, first.output);
  const before = gates(root).test;
  editSpec(root);
  const second = await check(root);
  assert.equal(second.exitCode, first.exitCode, second.output);
  assert.equal(runs('suite'), 1);
  assert.match(second.output, /Dùng lại output test .*--fresh/);
  const after = gates(root).test;
  assert.equal(after.startedAt, before.startedAt);
  assert.ok(after.reusedAt);
});

test('a second check with nothing changed runs the suite for real', async () => {
  const { root, runs } = project();
  await check(root);
  const second = await check(root);
  assert.equal(runs('suite'), 2);
  assert.doesNotMatch(second.output, /Dùng lại/);
  // Kể cả ngay sau một lượt đã dùng lại: bản ghi khi đó đã nói về spec mới.
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 2);
  await check(root);
  assert.equal(runs('suite'), 3);
});

// Mã băm nguồn chỉ biết cỡ của `.env` và không thấy `node_modules`: hai thứ đó đổi cùng lúc với spec thì chạy thật.
test('an .env edited in place, or packages installed again, make check run the suite even after a spec edit', async () => {
  const { root, runs } = project();
  put(root, '.gitignore', '.compass/\n.knowledge/\n.env\nnode_modules/\nvendor/\n');
  put(root, '.env', 'A=1');
  put(root, 'node_modules/.package-lock.json', '{"a":1}');
  await check(root);
  let expected = 1;
  const old = new Date('2001-01-01T00:00:00Z');
  for (const change of [
    () => put(root, '.env', 'A=2'),
    () => put(root, 'node_modules/.package-lock.json', '{"a":2}'),
    () => put(root, 'node_modules/.modules.yaml', 'x'),
    () => put(root, 'vendor/composer/installed.json', '{}'),
    () => rmSync(path.join(root, 'node_modules'), { recursive: true }),
  ]) {
    for (const f of ['.env', 'node_modules/.package-lock.json']) if (existsSync(path.join(root, f))) utimesSync(path.join(root, f), old, old);
    editSpec(root);
    await check(root);
    expected = runs('suite');
    editSpec(root);
    await check(root);
    assert.equal(runs('suite'), expected, 'không đổi gì ngoài spec: dùng lại');
    change();
    editSpec(root);
    const r = await check(root);
    assert.equal(runs('suite'), expected + 1, `${change}\n${r.output}`);
  }
});

test('new code that hashExclude matches still runs the suite', async () => {
  const { root, runs } = project({ hashExclude: ['**/gen/'] });
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2']).replace('Phạm vi: a.js', 'Phạm vi: src/'));
  put(root, 'src/gen/new.js', 'export const n = 1;\n');
  await check(root);
  put(root, 'src/gen/new.js', 'export const n = 2;\n');
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 2);
});

test('--fresh, --only=test and compass test always run the suite', async () => {
  const { root, runs } = project();
  await check(root);
  await check(root, { fresh: true });
  assert.equal(runs('suite'), 2);
  await check(root, { only: 'test' });
  assert.equal(runs('suite'), 3);
  testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(runs('suite'), 4);
});

test('a changed spec is judged again on the saved output, without a new run', async () => {
  const { root, runs } = project();
  await check(root);
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2', 'H3']));
  const wider = await check(root);
  assert.match(wider.output, /3\/3 test cases/);
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2', 'H9']));
  const missing = await check(root);
  assert.equal(missing.exitCode, 1);
  assert.match(missing.output, /H9/);
  assert.equal(runs('suite'), 1);
});

test('a changed file, a changed command and a changed spec command each run the suite', async () => {
  const { root, runs } = project();
  await check(root);
  appendFileSync(path.join(root, 'a.js'), '// x\n');
  await check(root);
  assert.equal(runs('suite'), 2);
  put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs other' }));
  await check(root);
  assert.equal(runs('other'), 1);
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2'], 'Lệnh test: node run.cjs own\n'));
  await check(root);
  assert.equal(runs('own'), 1);
});

test('a config change that leaves the command alone reuses the run, and the record names the new config', async () => {
  const { root, runs } = project();
  await check(root);
  put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs suite', devUrlNote: 'x' }));
  const r = await check(root);
  assert.equal(runs('suite'), 1, r.output);
  assert.doesNotMatch(doneCommand({ cwd: root, taskId: 'T-1' }).output, /Lệnh test đã đổi/);
});

test('a red suite is never reused', async () => {
  const { root, runs } = project();
  put(root, 'red', '');
  await check(root);
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 2);
});

test('an edited log or an edited record is not reused', async () => {
  const { root, runs } = project();
  await check(root);
  appendFileSync(path.join(root, '.compass/T-1/evidence/test.log'), 'ok 9 - T-1-H9 a\n');
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 2);
  const g = gates(root);
  g.test.durationMs += 1;
  put(root, '.compass/T-1/evidence/gate.json', JSON.stringify(g));
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 3);
});

test('mutation reuses its result on the same code, and runs again when code, settings or mutants.json change', () => {
  const mutation = (extra = {}) => ({ mutation: { test: 'node run.cjs mutant', ...extra } });
  const { root, runs } = project(mutation());
  put(root, 'a.js', 'export const gt = (a, b) => a > b;\n');
  const run = (reuse = true) => mutationCommand({ cwd: root, taskId: 'T-1', reuse });
  const first = run();
  assert.equal(first.exitCode, 0, first.output);
  assert.equal(runs('mutant'), 2, 'baseline và một mutant');
  editSpec(root);
  const again = run();
  assert.equal(runs('mutant'), 2, again.output);
  assert.match(again.output, /1 mutant: 0 bị giết, 1 sống/);
  assert.match(again.output, /Dùng lại kết quả mutation/);
  assert.deepEqual(gates(root).mutation.counts, { candidates: 1, mutants: 1, killed: 0, survived: 1, notRun: 0 });

  editSpec(root);
  run(false);
  assert.equal(runs('mutant'), 4, 'gọi thẳng thì luôn chạy');
  appendFileSync(path.join(root, '.compass/T-1/evidence/mutants.json'), ' ');
  editSpec(root);
  run();
  assert.equal(runs('mutant'), 6, 'mutants.json bị sửa');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node run.cjs suite', ...mutation({ max: 3 }) }));
  run();
  assert.equal(runs('mutant'), 8, 'đổi mutation.max');
  appendFileSync(path.join(root, 'a.js'), '// x\n');
  run();
  assert.equal(runs('mutant'), 10, 'đổi code');
  run();
  assert.equal(runs('mutant'), 12, 'không đổi gì: chạy thật');
});

// Những chỗ mã băm không thấy hết code: dùng lại ở đó là để `check` xanh trên code đã hỏng.
// Windows cần quyền riêng để tạo symlink.
const NO_LINKS = { skip: process.platform === 'win32' };
test('where the source hash cannot see all the code, check never reuses', NO_LINKS, async () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'compass-reuse-out-'));
  put(outside, 'lib.js', '1');
  const cases = {
    'file git theo dõi trong build/': (root) => { put(root, 'src/build/x.js', '1'); git(root, 'add', '-Af', 'src'); return () => put(root, 'src/build/x.js', '2'); },
    'file mới trong dist/, không bị ignore': (root) => { put(root, 'dist/x.js', '1'); return () => put(root, 'dist/x.js', '2'); },
    'link git theo dõi trỏ ra ngoài repo': (root) => { symlinkSync(path.join(outside, 'lib.js'), path.join(root, 'link.js')); git(root, 'add', 'link.js'); return () => put(outside, 'lib.js', '3'); },
  };
  for (const [what, prepare] of Object.entries(cases)) {
    const { root, runs } = project();
    const change = prepare(root);
    await check(root);
    change();
    editSpec(root);
    await check(root);
    assert.equal(runs('suite'), 2, what);
  }
});

test('a declared repo that is a linked worktree is never reused', async () => {
  const { root: main, runs } = project();
  const root = mkdtempSync(path.join(tmpdir(), 'compass-reuse-wt-'));
  git(main, 'worktree', 'add', '-q', '-b', 'w', path.join(root, 'be'));
  const config = { test: 'node run.cjs suite', repos: { be: {} } };
  put(root, '.compass/config.json', JSON.stringify(config));
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2']).replace('Phạm vi: a.js', 'Phạm vi: be/'));
  approveConventions(root, config);
  assert.match((await check(root)).output, /Gate test PASSED/);
  put(root, 'be/a.js', 'export const broken = 1;\n');
  editSpec(root);
  const r = await check(root);
  assert.doesNotMatch(r.output, /Dùng lại/);
  assert.equal(runs('suite'), 2);
});

test('an .env behind a link, and packages of a subfolder, count too', NO_LINKS, async () => {
  const outside = mkdtempSync(path.join(tmpdir(), 'compass-reuse-env-'));
  const { root, runs } = project();
  put(root, '.gitignore', '.compass/\n.knowledge/\n.env\nnode_modules/\n');
  put(outside, 'real', 'A=1');
  symlinkSync(path.join(outside, 'real'), path.join(root, '.env'));
  put(root, 'web/package.json', '{}');
  put(root, 'web/node_modules/.package-lock.json', '{"a":1}');
  await check(root);
  editSpec(root);
  await check(root);
  assert.equal(runs('suite'), 1, 'link .env không cản việc dùng lại');
  for (const [i, change] of [() => put(outside, 'real', 'A=222'), () => put(root, 'web/node_modules/.package-lock.json', '{"a":222}')].entries()) {
    change();
    editSpec(root);
    await check(root);
    assert.equal(runs('suite'), 2 + i, String(change));
  }
});

test('a repo without git: an .env behind a link at its top still counts', NO_LINKS, () => {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-reuse-nogit-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'x' }));
  put(root, '.compass/T-1/spec.md', spec(['H1', 'H2']));
  put(root, 'real', 'A=1');
  symlinkSync(path.join(root, 'real'), path.join(root, '.env.local'));
  assert.ok(runEnvStamp(root, 'T-1', [root]).some((x) => x[0] === '.env.local'));
});
