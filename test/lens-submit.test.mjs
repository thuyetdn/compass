import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, cpSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { reviewCommand } from '../commands/review.mjs';
import { buildBrief, buildVerifyBrief, lensSection } from '../lib/review-brief.mjs';
import { coverageFor } from './helpers/review.mjs';
import { noRealWorld } from './helpers/real-world.mjs';

// CP-119 — issue #13 mục 2: khai lens thì câu "Cách nộp kết quả" nêu file của từng lens, không nêu findings.json.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = readFileSync(path.join(REPO, '.compass', 'CP-119', 'spec.md'), 'utf8').match(/^Gốc soi:\s*(\S+)/m)[1];

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const put = (root, rel, body) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
};

const LENSES = ['matrix', 'deploy'];
const MATRIX = '.compass/T/evidence/findings/matrix.json';
const DEPLOY = '.compass/T/evidence/findings/deploy.json';
// Một câu bảo người soi ghi (hay ghi đè) findings.json — đúng thứ làm agent ghi sai chỗ.
const WRITE_FINDINGS_JSON = /Ghi (vào|đè) `[^`]*findings\.json`/;

const fullArgs = { taskId: 'T', spec: '# T\n', diff: 'diff --git a/x b/x\n+y\n', files: ['x'], briefId: 'abc123def456', base: '1234567890', baseFrom: 'spec', context: 'c', rubric: true };
const verifyArgs = { taskId: 'T', round: 2, spec: 's', diff: 'd', files: ['x'], briefId: 'abc', open: [] };
const submitSection = (brief) => brief.slice(brief.indexOf('## Cách nộp kết quả'), brief.indexOf('```json'));

test('CP-119-H1 round-1 brief with lenses names each lens file in the submit section and never says to write findings.json', () => {
  const brief = buildBrief({ ...fullArgs, lenses: lensSection('T', LENSES), lensNames: LENSES });
  const submit = submitSection(brief);
  assert.ok(submit.includes(`\`${MATRIX}\``), submit);
  assert.ok(submit.includes(`\`${DEPLOY}\``), submit);
  assert.match(submit, /Mỗi lens là một người soi riêng/);
  assert.doesNotMatch(brief, WRITE_FINDINGS_JSON);
});

test('CP-119-H2 verify brief with lenses names both lens files in the overwrite sentence', () => {
  const brief = buildVerifyBrief({ ...verifyArgs, lenses: lensSection('T', LENSES), lensNames: LENSES });
  const submit = submitSection(brief);
  assert.match(submit, /ghi đè file của mình/);
  assert.ok(submit.includes(`\`${MATRIX}\``), submit);
  assert.ok(submit.includes(`\`${DEPLOY}\``), submit);
  assert.match(submit, /file của vòng trước đã nằm trong sổ cái/);
  assert.doesNotMatch(brief, WRITE_FINDINGS_JSON);
});

async function oldBriefModule() {
  const old = mkdtempSync(path.join(tmpdir(), 'compass-cp119-old-'));
  for (const dir of ['lib', 'commands']) {
    mkdirSync(path.join(old, dir));
    for (const name of git(REPO, ['ls-tree', '--name-only', BASE, `${dir}/`]).split('\n')) {
      writeFileSync(path.join(old, name), execFileSync('git', ['show', `${BASE}:${name}`], { cwd: REPO }));
    }
  }
  cpSync(path.join(REPO, 'templates'), path.join(old, 'templates'), { recursive: true });
  copyFileSync(path.join(REPO, 'package.json'), path.join(old, 'package.json'));
  return import(pathToFileURL(path.join(old, 'lib', 'review-brief.mjs')).href);
}

test('CP-119-V1 without lenses both briefs equal the briefs of the code at Gốc soi, byte for byte', async () => {
  const before = await oldBriefModule();
  assert.equal(noRealWorld(buildBrief(fullArgs)), before.buildBrief(fullArgs));
  assert.equal(noRealWorld(buildBrief({ ...fullArgs, rubric: false })), before.buildBrief({ ...fullArgs, rubric: false }));
  assert.equal(buildVerifyBrief(verifyArgs), before.buildVerifyBrief(verifyArgs));
  assert.match(buildBrief(fullArgs), /Ghi vào `\.compass\/T\/evidence\/findings\.json`/);
});

// ---------------------------------------------------------------- end to end

const LAYER = { H: 'Happy', V: 'Validation', E: 'Error', EC: 'Edge', S: 'Security' };
const CASES = ['H1', 'H2', 'H3', 'H4', 'H5', 'V1', 'V2', 'E1', 'E2', 'EC1', 'EC2', 'S1', 'S2'];
function makeTask(config) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-cp119-'));
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.email', 't@example.com']);
  git(root, ['config', 'user.name', 'T']);
  git(root, ['config', 'core.autocrlf', 'false']);
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e "0"', ...config }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);
  put(root, '.compass/T-1/spec.md', `# T-1: Bộ lọc
Loại: feature-s
Gốc soi: ${base}
Phạm vi: src/

## Mục tiêu
Lọc.

## Ràng buộc
Không có.

## Rủi ro hồi quy
Không có.

## Test cases
| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
${CASES.map((id) => `| ${id} | ${LAYER[id.replace(/\d+$/, '')]} | a | b | P0 |`).join('\n')}
`);
  put(root, 'src/a.js', 'export const a = 2;\n');
  return root;
}
const briefPath = (root) => path.join(root, '.compass', 'T-1', 'review-brief.md');
const briefText = (root) => readFileSync(briefPath(root), 'utf8');
const lensFile = (root, lens, doc) => put(root, `.compass/T-1/evidence/findings/${lens}.json`,
  JSON.stringify({ brief: briefText(root).match(/"brief": "([^"]+)"/)[1], ...doc }));

test('CP-119-E1 an invalid lens name stops review with exit 2 naming it, and writes no brief', () => {
  const root = makeTask({ reviewLenses: { 'feature-s': ['matrix', 'Bad Lens'] } });
  const r = reviewCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 2, r.output);
  assert.match(r.output, /tên lens "Bad Lens" không hợp lệ/);
  assert.equal(existsSync(briefPath(root)), false);
});

test('CP-119-EC1 end to end: after a graded round and a fix, the verify brief on disk names the lens files', () => {
  const root = makeTask({ reviewLenses: { 'feature-s': LENSES } });
  reviewCommand({ cwd: root, taskId: 'T-1' });
  assert.doesNotMatch(briefText(root), WRITE_FINDINGS_JSON);
  const keys = Object.keys(coverageFor());
  const major = { id: 'F1', severity: 'Major', criterion: 'spec', title: 'p', detail: 'd', file: 'src/a.js', line: 1, disposition: { action: 'fix' } };
  lensFile(root, 'matrix', { coverage: { ...Object.fromEntries(keys.slice(0, 5).map((k) => [k, { verdict: 'clean' }])), spec: { verdict: 'findings' } }, findings: [major] });
  lensFile(root, 'deploy', { coverage: Object.fromEntries(keys.slice(5).map((k) => [k, { verdict: 'clean' }])), findings: [] });
  assert.equal(reviewCommand({ cwd: root, taskId: 'T-1' }).exitCode, 1);
  put(root, 'src/a.js', 'export const a = 3;\n');
  const r = reviewCommand({ cwd: root, taskId: 'T-1' });
  assert.match(r.output, /vòng 2 chỉ kiểm tra bản sửa/);
  const submit = submitSection(briefText(root));
  assert.match(submit, /ghi đè file của mình/);
  assert.ok(submit.includes('`.compass/T-1/evidence/findings/matrix.json`'), submit);
  // CP-126: vòng verify chỉ nêu lens còn finding chờ sửa (F1 ở matrix), nên deploy.json không còn ở đây.
  assert.ok(!submit.includes('deploy.json'), submit);
  assert.doesNotMatch(briefText(root), WRITE_FINDINGS_JSON);
});

test('CP-119-EC2 a brief built the way compass pr builds it keeps its own findings path', () => {
  const brief = buildBrief({ ...fullArgs, taskId: 'PR #1', findingsPath: '.git/compass/pr/pr-1/findings.json' });
  assert.match(submitSection(brief), /Ghi vào `\.git\/compass\/pr\/pr-1\/findings\.json`\./);
});
