import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { secretsCommand } from '../commands/secrets.mjs';
import { reviewCommand } from '../commands/review.mjs';

// CP-122 — issue #10 mục 4: gate secrets quét diff bất kể cỡ; giới hạn 2 MB chỉ dành cho diff người đọc.

const BIG = 'x,'.repeat(1_600_000); // 3.2 MB
const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const put = (root, rel, body) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
};
function initGit(dir) {
  mkdirSync(dir, { recursive: true });
  git(dir, ['init', '-q', '-b', 'main']);
  git(dir, ['config', 'user.email', 't@example.com']);
  git(dir, ['config', 'user.name', 'T']);
  git(dir, ['config', 'core.autocrlf', 'false']);
}
function commit(dir, msg) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', msg]);
  return git(dir, ['rev-parse', 'HEAD']);
}

const LAYER = { H: 'Happy', V: 'Validation', E: 'Error', EC: 'Edge', S: 'Security' };
const spec = ({ type = 'bug', base, scope = 'src/', cases = ['H1', 'H2', 'V1', 'E1', 'EC1', 'EC2'] }) => `# T-1: Large diff
Loại: ${type}
Gốc soi: ${base}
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
${cases.map((id) => `| ${id} | ${LAYER[id.replace(/\d+$/, '')]} | a | b | P0 |`).join('\n')}
`;

// Một repo, một file dữ liệu 3.2 MB commit sau Gốc soi.
function bigRepo({ type, cases } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-cp122-'));
  initGit(root);
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e "0"' }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  const base = commit(root, 'base');
  put(root, 'data/a-big.csv', BIG);
  commit(root, 'merge other work');
  put(root, '.compass/T-1/spec.md', spec({ type, base, cases }));
  return root;
}
const secrets = (root) => secretsCommand({ cwd: root, taskId: 'T-1' });

test('CP-122-H1 a 3.2 MB commit after Gốc soi leaves the secrets gate green, without the 2 MB message', () => {
  const r = secrets(bigRepo());
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /Gate secrets PASSED/);
  assert.doesNotMatch(r.output, /Diff quá lớn|giới hạn 2MB/);
});

test('CP-122-H2 the same range with a committed .env file is red naming that file', () => {
  const root = bigRepo();
  put(root, 'config/.env', 'TOKEN=abc\n');
  commit(root, 'oops');
  const r = secrets(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /config\/\.env/);
  assert.doesNotMatch(r.output, /TOKEN=abc/);
});

test('CP-122-V1 review keeps refusing the same 3.2 MB diff with the 2 MB limit', () => {
  const cases = ['H1', 'H2', 'H3', 'H4', 'H5', 'V1', 'V2', 'E1', 'E2', 'EC1', 'EC2', 'S1', 'S2'];
  const root = bigRepo({ type: 'feature-s', cases });
  const r = reviewCommand({ cwd: root, taskId: 'T-1' });
  assert.notEqual(r.exitCode, 0, r.output);
  assert.match(r.output, /Diff quá lớn để soi: 3\.2MB, giới hạn 2MB/);
});

test('CP-122-E1 a Gốc soi that names no commit keeps the gate red with the unreadable-diff message', () => {
  const root = bigRepo();
  put(root, '.compass/T-1/spec.md', spec({ base: 'deadbee' }));
  const r = secrets(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /Không đọc được diff để quét/);
});

test('CP-122-EC1 multi-repo: a 3.2 MB root commit stays green, and a new .env read in repo a turns it red', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-cp122-multi-'));
  initGit(root);
  put(root, '.gitignore', 'a/\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e "0"', repos: { a: { test: 'node -e "0"' } } }));
  const base = commit(root, 'base');
  const a = path.join(root, 'a');
  initGit(a);
  put(a, 'src/x.js', 'export const x = 1;\n');
  const baseA = commit(a, 'base a');
  put(root, '.compass/OTHER/notes.txt', 'other\n');
  put(root, 'shared/a-big.csv', BIG);
  commit(root, 'merge other tasks');
  put(root, '.compass/T-1/spec.md', spec({ base, scope: 'a/src/' }).replace(`Gốc soi: ${base}`, `Gốc soi: ${base}\nGốc soi (a): ${baseA}`));
  const green = secrets(root);
  assert.equal(green.exitCode, 0, green.output);
  assert.doesNotMatch(green.output, /Diff quá lớn/);
  put(a, 'src/leak.js', "import { readFileSync } from 'node:fs';\nreadFileSync('.env');\n");
  const red = secrets(root);
  assert.equal(red.exitCode, 1, red.output);
  assert.match(red.output, /a\/src\/leak\.js/);
});

test('CP-122-EC2 a .env read placed after the first 2 MB of the diff is still found', () => {
  const root = bigRepo();
  put(root, 'z/leak.js', "import { readFileSync } from 'node:fs';\nreadFileSync('.env');\n");
  commit(root, 'late leak');
  const r = secrets(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /z\/leak\.js:2/);
});
