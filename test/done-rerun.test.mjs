import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkCommand } from '../commands/check.mjs';
import { doneCommand, doneWithRerun } from '../commands/done.mjs';
import { testOnlyCommand } from '../commands/test.mjs';
import { knowledgeCommand } from '../commands/knowledge.mjs';
import { reviewCommand } from '../commands/review.mjs';
import { coverageFor, briefIdIn } from './helpers/review.mjs';
import { measureGrowth } from './helpers/growth.mjs';
import { walkSpecReview } from './helpers/spec-review.mjs';
import { writeGate } from '../lib/gate-store.mjs';
import { hashFile } from '../lib/hash.mjs';
import { taskSourceHash } from '../lib/task-hash.mjs';
import { exemptAll } from './helpers/red-first.mjs';

// CP-123 — issue #11 mục 1–2: `done` tự chạy lại gate máy đã cũ, và `test --only` chạy vài case mà
// không ghi bằng chứng.

const tempDir = (prefix) => mkdtempSync(path.join(tmpdir(), prefix));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function put(root, rel, body) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
}
function commit(dir, msg = 'work') {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', msg);
}

const LAYER = { H: 'Happy', V: 'Validation', E: 'Error', EC: 'Edge', S: 'Security', P: 'Performance' };
const SPEC = (o) => exemptAll(SPEC_RAW(o));
const SPEC_RAW = ({ type = 'fix', cases = ['H1', 'H2'] } = {}) => `# T-1: Rerun
Loại: ${type}
Phạm vi: src/

${/^feature-[ml]$/.test(type) ? '## Yêu cầu gốc\nAC-1: Rerun (fixture, CP-128).\n\n' : ''}## Mục tiêu
x

## Môi trường
Không áp dụng: fixture của test.

## Ràng buộc
Không có.

## Rủi ro hồi quy
Không có.

${/^feature-[ml]$/.test(type) ? '## Tình huống thật\nKhông áp dụng: fixture của test (CP-127).\n\n' : ''}## Test cases
| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
${cases.map((id, i) => `| ${id} | ${LAYER[id.replace(/\d+$/, '')]} | ${i === 0 && /^feature-[ml]$/.test(type) ? '[AC-1] ' : ''}a | b | P0 |`).join('\n')}
`;

// Bộ test của fixture: một script tự in TAP, mỗi case một dòng, đỏ khi `src/a.js` chứa BROKEN. Đối số
// đầu (nếu có) là regex lọc tên test, như `--test-name-pattern`. Không dùng `node --test` lồng trong
// suite này: tiến trình con thừa hưởng `NODE_TEST_CONTEXT` và không in tên test. `ran.log` ghi mỗi lần
// lệnh test chạy, để đo "không chạy lệnh nào".
const SUITE = (cases) => `import { readFileSync, appendFileSync } from 'node:fs';
appendFileSync(new URL('../ran.log', import.meta.url), 'run\\n');
const v = readFileSync(new URL('../src/a.js', import.meta.url), 'utf8');
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
let n = 0;
let failed = false;
for (const id of ${JSON.stringify(cases)}) {
  const name = 'T-1-' + id + ' case';
  if (only && !only.test(name)) continue;
  n += 1;
  const ok = !v.includes('BROKEN');
  if (!ok) failed = true;
  console.log((ok ? 'ok ' : 'not ok ') + n + ' - ' + name);
}
process.exitCode = failed ? 1 : 0;
`;

function repo({ type = 'fix', cases = ['H1', 'H2'], config = {}, knowledge = false } = {}) {
  const root = tempDir('compass-cp123-');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'config', 'user.name', 'T');
  git(root, 'config', 'core.autocrlf', 'false');
  put(root, '.gitignore', 'ran.log\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node test/a.test.mjs', ...config }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  put(root, 'test/a.test.mjs', SUITE(cases));
  if (knowledge) put(root, '.knowledge/decided/notes.md', '# notes\n');
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ type, cases }));
  // CP-128: spec feature-m/l chỉ xanh sau hai bước soi spec.
  if (/^feature-[ml]$/.test(type)) walkSpecReview(root, 'T-1');
  if (knowledge) {
    put(root, 'src/Button.jsx', 'export function Button({ a }) { return null; }\n');
    knowledgeCommand({ cwd: root, sync: true });
  }
  return root;
}
const runs = (root) => (existsSync(path.join(root, 'ran.log')) ? readFileSync(path.join(root, 'ran.log'), 'utf8').split('\n').filter(Boolean).length : 0);
const check = (root) => checkCommand({ cwd: root, taskId: 'T-1' });
const done = (root, opts = {}) => doneWithRerun({ cwd: root, taskId: 'T-1', ...opts });
const only = (root, ids) => testOnlyCommand({ cwd: root, taskId: 'T-1', only: ids });
const NODE_ONLY = { testOnly: 'node test/a.test.mjs "{pattern}"' };
const evidenceSnapshot = (root) => {
  const dir = path.join(root, '.compass', 'T-1', 'evidence');
  return Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => path.join(e.parentPath ?? e.path, e.name))
    .map((file) => [path.relative(dir, file), readFileSync(file, 'base64')]));
};

// ---------------------------------------------------------------- Happy

test('CP-123-H1 a code edit after a green check: done reruns check and passes', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'src/a.js', 'export const a = 2;\n');
  const r = await done(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /done chạy lại compass check vì gate đã cũ: .*test/);
  assert.match(r.output, /Gate done PASSED/);
});

test('CP-123-H2 the edit breaks a test: done reruns check and is red with the test failure', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'src/a.js', 'export const a = "BROKEN";\n');
  const r = await done(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /done chạy lại compass check/);
  assert.match(r.output, /Gate test FAILED/);
});

test('CP-123-H3 stale knowledge: done syncs, says so, reruns check and passes', async () => {
  const root = repo({ knowledge: true });
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'src/Button.jsx', 'export function Button({ a, b }) { return null; }\n');
  const r = await done(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /compass knowledge --sync/);
  assert.match(r.output, /Gate done PASSED/);
});

test('CP-123-H4 test --only runs just the chosen cases and reports both as passed', () => {
  const root = repo({ cases: ['H1', 'H2', 'V1'], config: NODE_ONLY });
  const r = only(root, 'H1,V1');
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /H1: pass/);
  assert.match(r.output, /V1: pass/);
  assert.doesNotMatch(r.output, /H2/);

  // Qua CLI thật (F5): `--only H1,V1` (cách) và `--only=H1,V1` cùng chạy đúng hai case.
  const cli = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'cli.mjs');
  for (const args of [['--only', 'H1,V1'], ['--only=H1,V1']]) {
    const out = execFileSync(process.execPath, [cli, 'test', 'T-1', ...args], { cwd: root, encoding: 'utf8' });
    assert.match(out, /H1: pass/, args.join(' '));
    assert.match(out, /V1: pass/, args.join(' '));
    assert.doesNotMatch(out, /T-1-H2/, args.join(' '));
  }
});

test('CP-123-H5 test --only leaves gate records and test.log byte-identical', async () => {
  const root = repo({ config: NODE_ONLY });
  assert.equal((await check(root)).exitCode, 0);
  const before = evidenceSnapshot(root);
  assert.equal(only(root, 'H1').exitCode, 0);
  assert.deepEqual(evidenceSnapshot(root), before);
  assert.equal((await done(root)).exitCode, 0);
});

// ---------------------------------------------------------------- Validation

test('CP-123-V1 --only with an ID that is not in the spec exits 2 and runs nothing', () => {
  const root = repo({ config: NODE_ONLY });
  const r = only(root, 'H1,Z9');
  assert.equal(r.exitCode, 2, r.output);
  assert.match(r.output, /Z9/);
  assert.equal(runs(root), 0);
});

test('CP-123-V2 --only with an empty list or a quote exits 2 and runs nothing', () => {
  const root = repo({ config: NODE_ONLY });
  for (const ids of ['', ' ', 'H1,"V1', 'H1 V1']) {
    assert.equal(only(root, ids).exitCode, 2, `--only "${ids}"`);
  }
  assert.equal(runs(root), 0);
});

test('CP-123-V3 --only without testOnly in config exits 2 with the line to add and runner examples', () => {
  const root = repo();
  const r = only(root, 'H1');
  assert.equal(r.exitCode, 2, r.output);
  assert.match(r.output, /"testOnly"/);
  assert.match(r.output, /--test-name-pattern/);
  assert.match(r.output, /vitest/);
  assert.equal(runs(root), 0);
});

test('CP-123-V4 done --no-rerun with a stale test record behaves as before and runs nothing', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'src/a.js', 'export const a = 2;\n');
  const ranBefore = runs(root);
  const plain = doneCommand({ cwd: root, taskId: 'T-1' });
  const r = await done(root, { noRerun: true });
  assert.equal(r.exitCode, plain.exitCode);
  assert.equal(r.output, plain.output);
  assert.equal(r.exitCode, 1);
  assert.match(r.output, /Code đã thay đổi sau khi gate "test" chạy/);
  assert.equal(runs(root), ranBefore);
});

// ---------------------------------------------------------------- Error

test('CP-123-E1 a spec edited after check: done is red with the spec message and runs nothing', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, '.compass/T-1/spec.md', SPEC().replace('## Mục tiêu\nx', '## Mục tiêu\ny'));
  const ranBefore = runs(root);
  const r = await done(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /Spec đã thay đổi/);
  assert.doesNotMatch(r.output, /done chạy lại/);
  assert.equal(runs(root), ranBefore);
});

test('CP-123-E2 a hand-edited gate record: done names the tampered gate and runs nothing', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'src/a.js', 'export const a = 2;\n');
  const file = path.join(root, '.compass', 'T-1', 'evidence', 'gate.json');
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  doc.test.durationMs += 1;
  writeFileSync(file, JSON.stringify(doc, null, 2));
  const ranBefore = runs(root);
  const r = await done(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /chữ ký không khớp ở gate: .*test/);
  assert.equal(runs(root), ranBefore);
});

test('CP-123-E3 --only with a failing chosen case reports it as failed and exits 1', () => {
  const root = repo({ cases: ['H1', 'H2'], config: NODE_ONLY });
  put(root, 'src/a.js', 'export const a = "BROKEN";\n');
  const r = only(root, 'H1');
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /H1: fail/);
});

test('CP-123-E4 a testOnly command that fails without printing any chosen ID shows each as not seen', () => {
  const root = repo({ config: { testOnly: 'node -e "process.exit(3)" "{pattern}"' } });
  const r = only(root, 'H1,H2');
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /H1: không thấy/);
  assert.match(r.output, /H2: không thấy/);
});

// ---------------------------------------------------------------- Edge

const S_CASES = ['H1', 'H2', 'H3', 'H4', 'H5', 'V1', 'V2', 'E1', 'E2', 'EC1', 'EC2', 'S1', 'S2'];

test('CP-123-EC1 feature-s with code edited after a green review: done asks for review and runs nothing', async () => {
  const root = repo({ type: 'feature-s', cases: S_CASES });
  await check(root);
  put(root, '.compass/T-1/evidence/findings.json', JSON.stringify({ brief: briefIdIn(root, 'T-1'), coverage: coverageFor(), findings: [] }));
  assert.equal(reviewCommand({ cwd: root, taskId: 'T-1' }).exitCode, 0);
  assert.equal((await done(root)).exitCode, 0);
  put(root, 'src/a.js', 'export const a = 2;\n');
  const ranBefore = runs(root);
  const r = await done(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /review/);
  assert.doesNotMatch(r.output, /done chạy lại/);
  assert.equal(runs(root), ranBefore);
});

test('CP-123-EC2 nothing stale: done output equals the plain done and no command runs', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  const ranBefore = runs(root);
  const plain = doneCommand({ cwd: root, taskId: 'T-1' });
  const r = await done(root);
  assert.equal(r.output, plain.output);
  assert.equal(r.exitCode, 0);
  assert.equal(runs(root), ranBefore);
});

test('CP-123-EC3 a config test command changed after check: done reruns and judges the new run', async () => {
  const root = repo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, '.compass/config.json', JSON.stringify({ test: 'node ./test/a.test.mjs' }));
  const ranBefore = runs(root);
  const r = await done(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /done chạy lại compass check/);
  assert.equal(runs(root), ranBefore + 1);

  // Task đo giao diện thật (F1 vòng 1b): chạy lại `check` sẽ dựng dev server và trình duyệt, nên chỉ
  // config đổi cũng không tự chạy lại; `done` nói vì sao.
  const M_CASES = ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'V1', 'V2', 'V3', 'E1', 'E2', 'E3', 'EC1', 'EC2', 'EC3', 'S1', 'S2', 'S3', 'P1', 'P2', 'P3'];
  const ui = repo({ type: 'feature-m', cases: M_CASES });
  await check(ui);
  put(ui, '.compass/T-1/evidence/findings.json', JSON.stringify({ brief: briefIdIn(ui, 'T-1'), coverage: coverageFor(), findings: [] }));
  assert.equal((await check(ui)).exitCode, 0);
  writeGate(ui, 'T-1', {
    gate: 'ui', exitCode: 0, measured: 1, driftCount: 0, contractHash: null,
    checkedAt: '2031-01-01T00:00:00.000Z',
    specHash: hashFile(path.join(ui, '.compass', 'T-1', 'spec.md')), sourceHash: taskSourceHash(ui, 'T-1'),
  });
  assert.equal((await done(ui)).exitCode, 0);
  put(ui, '.compass/config.json', JSON.stringify({ test: 'node ./test/a.test.mjs' }));
  const uiRan = runs(ui);
  const blocked = await done(ui);
  assert.equal(blocked.exitCode, 1, blocked.output);
  assert.doesNotMatch(blocked.output, /done chạy lại compass check/);
  assert.match(blocked.output, /Không tự chạy lại: .*ui/);
  assert.equal(runs(ui), uiRan);
});

test('CP-123-EC4 knowledge red because components.json was hand-edited: done neither syncs nor reruns', async () => {
  const root = repo({ knowledge: true });
  assert.equal((await check(root)).exitCode, 0);
  put(root, '.knowledge/derived/components.json', '{}\n');
  await check(root);
  const ranBefore = runs(root);
  const r = await done(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.doesNotMatch(r.output, /done chạy lại/);
  assert.equal(runs(root), ranBefore);

  // Gate không bắt buộc cho loại task (F1): `check` không chạy nó, nên chạy lại cũng không làm nó mới.
  // Bản ghi mutation chạy tay trên task `fix` cũ đi thì `done` không tự chạy lại gì.
  const fixRoot = repo();
  assert.equal((await check(fixRoot)).exitCode, 0);
  const { mutationCommand } = await import('../commands/mutation.mjs');
  assert.equal(mutationCommand({ cwd: fixRoot, taskId: 'T-1' }).exitCode, 0);
  put(fixRoot, 'src/a.js', 'export const a = 2;\n');
  const fixRan = runs(fixRoot);
  const fixDone = await done(fixRoot);
  assert.equal(fixDone.exitCode, 1, fixDone.output);
  assert.doesNotMatch(fixDone.output, /done chạy lại/);
  assert.equal(runs(fixRoot), fixRan);
});

test('CP-123-EC5 multi-repo: --only with a repo in scope that has no testOnly exits 2 naming it', () => {
  const root = tempDir('compass-cp123m-');
  git(root, 'init', '-q', '-b', 'main');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: { a: { test: 'node -e 0', testOnly: `node -e "require('fs').writeFileSync('ran-a', process.argv[1])" "{pattern}"` }, b: { test: 'node -e 0' } } }));
  put(root, 'a/x.js', 'x\n');
  put(root, 'b/x.js', 'x\n');
  put(root, '.compass/T-1/spec.md', SPEC().replace('Phạm vi: src/', 'Phạm vi: a/, b/'));
  const r = only(root, 'H1');
  assert.equal(r.exitCode, 2, r.output);
  assert.match(r.output, /repo b/);
  // Như spec (F2): repo a vẫn chạy lệnh của nó, rồi mới thoát 2 vì repo b chưa khai.
  assert.equal(readFileSync(path.join(root, 'a', 'ran-a'), 'utf8'), 'T-1-H1(?![A-Za-z0-9])');
});

// ---------------------------------------------------------------- Security

test('CP-123-S1 a task id with a quote or $( is refused before anything runs', () => {
  const root = repo({ config: NODE_ONLY });
  for (const id of ['T-1"x', 'T-1$(touch pwned)']) {
    const r = testOnlyCommand({ cwd: root, taskId: id, only: 'H1' });
    assert.equal(r.exitCode, 2, r.output);
  }
  assert.equal(runs(root), 0);
  assert.equal(existsSync(path.join(root, 'pwned')), false);
});

test('CP-123-S2 an ID list carrying regex metacharacters is refused; the pattern holds only escaped ids', () => {
  const root = repo({ config: { testOnly: 'node -e "console.log(process.argv[1])" "{pattern}"' } });
  assert.equal(only(root, 'H1|.*').exitCode, 2);
  assert.equal(runs(root), 0);
  const r = only(root, 'H1');
  const printed = r.output.split('\n').find((l) => l.includes('T-1'));
  assert.equal(printed?.trim(), 'T-1-H1(?![A-Za-z0-9])', r.output);
});

// ---------------------------------------------------------------- Performance

test('CP-123-P1 --only one case costs under a third of the full test gate run', async () => {
  // Lệnh test đầy đủ chạy thêm 30 file chậm không liên quan (150 ms mỗi file); lệnh `testOnly` chỉ
  // chạy suite của task, lọc theo pattern.
  const root = repo({ config: { ...NODE_ONLY, test: 'node test/a.test.mjs && node test/slow.mjs' } });
  put(root, 'test/slow.mjs', 'const pause = new Int32Array(new SharedArrayBuffer(4));\nfor (let i = 0; i < 30; i++) Atomics.wait(pause, 0, 0, 150);\n');
  commit(root, 'slow');
  const { testCommand } = await import('../commands/test.mjs');
  // Nhãn 1 là `--only`, 4 là gate test đầy đủ (nhãn, không phải cỡ). Best of 2: lần nhanh nhất mỗi bên.
  const result = measureGrowth({ run: (n) => (n === 1 ? only(root, 'H1') : testCommand({ cwd: root, taskId: 'T-1' })), small: 1, large: 4, pairs: 2, warmup: 0 });
  const ratio = Math.min(...result.large) / Math.min(...result.small);
  assert.ok(ratio >= 3, `--only chỉ nhanh hơn ${ratio.toFixed(1)}×`);
});
