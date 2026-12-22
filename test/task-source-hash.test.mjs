import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync, utimesSync, cpSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { taskSourceHash } from '../lib/task-hash.mjs';
import { checkCommand } from '../commands/check.mjs';
import { doneCommand } from '../commands/done.mjs';
import { testCommand } from '../commands/test.mjs';
import { reviewCommand } from '../commands/review.mjs';
import { knowledgeCommand } from '../commands/knowledge.mjs';
import { measureGrowth } from './helpers/growth.mjs';
import { countIo } from './helpers/io-count.mjs';
import { coverageFor, briefIdIn } from './helpers/review.mjs';
import { exemptAll } from './helpers/red-first.mjs';

// CP-120 — issue #10 mục 1–3: mã băm nguồn của một task chỉ phủ repo trong Phạm vi, đọc blob id
// từ index của git thay vì đọc từng file, phủ script test trong `.compass/`, và chạy hai lần mỗi check.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = readFileSync(path.join(REPO, '.compass', 'CP-120', 'spec.md'), 'utf8').match(/^Gốc soi:\s*(\S+)/m)[1];

const tempDir = (prefix) => mkdtempSync(path.join(tmpdir(), prefix));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function put(root, rel, body) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
}
function initGit(dir, { autocrlf = 'false' } = {}) {
  mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'core.autocrlf', autocrlf);
  return dir;
}
function commit(dir, msg = 'work') {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', msg);
  return git(dir, 'rev-parse', 'HEAD');
}

const LAYER = { H: 'Happy', V: 'Validation', E: 'Error', EC: 'Edge', S: 'Security' };
const FIX_CASES = ['H1', 'H2'];
const S_CASES = ['H1', 'H2', 'H3', 'H4', 'H5', 'V1', 'V2', 'E1', 'E2', 'EC1', 'EC2', 'S1', 'S2'];
const OK = (cases) => `node -e "${cases.map((id, i) => `console.log('ok ${i + 1} - T-1-${id} x')`).join(';')}"`;
const SPEC = (o) => exemptAll(SPEC_RAW(o));
const SPEC_RAW = ({ type = 'fix', scope = 'a/', head = '', cases = FIX_CASES } = {}) => `# T-1: Hash
Loại: ${type}
${scope === null ? '' : `Phạm vi: ${scope}\n`}${head}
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

// Gốc có git riêng (bỏ qua thư mục repo con), mỗi repo con có git riêng và convention riêng.
function workspace({ repos = ['a', 'b'], scope = 'a/', type = 'fix', cases = FIX_CASES, rootFiles = {} } = {}) {
  const root = initGit(tempDir('compass-cp120-'));
  put(root, '.gitignore', repos.map((n) => `/${n}/`).join('\n') + '\n');
  put(root, '.compass/config.json', JSON.stringify({ test: OK(cases), repos: Object.fromEntries(repos.map((n) => [n, { test: OK(cases) }])) }));
  for (const n of repos) put(root, `.knowledge/decided/conventions/${n}.md`, `# ${n}\n\nViết code gọn.\n`);
  for (const [rel, body] of Object.entries(rootFiles)) put(root, rel, body);
  commit(root, 'workspace');
  for (const n of repos) {
    const dir = initGit(path.join(root, n));
    put(dir, 'src/x.js', `export const ${n.replace(/\W/g, '_')} = 1;\n`);
    commit(dir);
  }
  put(root, '.compass/T-1/spec.md', SPEC({ type, scope, cases }));
  knowledgeCommand({ cwd: root, sync: true });
  return root;
}
const hash = (root) => taskSourceHash(root, 'T-1');
const check = (root) => checkCommand({ cwd: root, taskId: 'T-1' });
const done = (root) => doneCommand({ cwd: root, taskId: 'T-1' });
const setScope = (root, scope, extra = {}) => put(root, '.compass/T-1/spec.md', SPEC({ scope, ...extra }));

// ---------------------------------------------------------------- Happy

test('CP-120-H1 a green check then an edit in an out-of-scope repo leaves done green', async () => {
  const root = workspace();
  const c = await check(root);
  assert.equal(c.exitCode, 0, c.output);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  const d = await done(root);
  assert.equal(d.exitCode, 0, d.output);
});

test('CP-120-H2 an edit in the in-scope repo after a green check makes done red', async () => {
  const root = workspace();
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'a/src/x.js', 'export const a = 2;\n');
  const d = await done(root);
  assert.equal(d.exitCode, 1, d.output);
  assert.match(d.output, /Code đã thay đổi sau khi gate "test" chạy/);
});

test('CP-120-H3 an edit to a root file that belongs to no repo makes done red', async () => {
  const root = workspace({ rootFiles: { 'scripts/tool.js': 'export const t = 1;\n' } });
  assert.equal((await check(root)).exitCode, 0);
  put(root, 'scripts/tool.js', 'export const t = 2;\n');
  const d = await done(root);
  assert.equal(d.exitCode, 1, d.output);
  assert.match(d.output, /Code đã thay đổi/);
});

// Một repo, `Lệnh test:` chạy một script trong `.compass/scripts/`.
function singleRepo({ script, head = '' } = {}) {
  const root = initGit(tempDir('compass-cp120s-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e "process.exit(1)"' }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  put(root, '.compass/scripts/t.mjs', script ?? "console.log('ok 1 - T-1-H1 x'); console.log('ok 2 - T-1-H2 y');\n");
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/', head: `Lệnh test: node .compass/scripts/t.mjs\n${head}` }));
  return root;
}

test('CP-120-H4 editing the .compass script that Lệnh test runs makes done red on the test gate', async () => {
  const root = singleRepo();
  assert.equal((await check(root)).exitCode, 0);
  put(root, '.compass/scripts/t.mjs', "console.log('ok 1 - T-1-H1 x'); console.log('ok 2 - T-1-H2 y'); // weaker\n");
  const d = await done(root);
  assert.equal(d.exitCode, 1, d.output);
  assert.match(d.output, /Code đã thay đổi sau khi gate "test" chạy/);
});

test('CP-120-H5 a test command that edits source while check runs makes check red', async () => {
  const script = [
    "import { appendFileSync } from 'node:fs';",
    "appendFileSync('src/a.js', '// touched\\n');",
    "console.log('ok 1 - T-1-H1 x'); console.log('ok 2 - T-1-H2 y');",
  ].join('\n');
  const root = singleRepo({ script });
  const c = await check(root);
  assert.equal(c.exitCode, 1, c.output);
  assert.match(c.output, /Code đã thay đổi trong lúc check chạy/);
});

// Review so mã băm với gate test khi chấm closure có `redTest` (CP-107): sửa ở repo ngoài Phạm vi
// không được làm review từ chối bằng chứng test.
test('CP-120-H6 after a green test gate, an edit in an out-of-scope repo does not stop review', () => {
  const root = workspace({ type: 'feature-s', cases: S_CASES });
  const review = () => reviewCommand({ cwd: root, taskId: 'T-1' });
  const findings = (doc) => put(root, '.compass/T-1/evidence/findings.json', JSON.stringify({ brief: briefIdIn(root, 'T-1'), coverage: coverageFor(), ...doc }));
  review();
  findings({ coverage: coverageFor({ spec: { verdict: 'findings' } }), findings: [{ id: 'F1', severity: 'Major', criterion: 'spec', title: 'p', detail: 'd', file: 'a/src/x.js', line: 1, disposition: { action: 'fix' } }] });
  assert.equal(review().exitCode, 1);
  put(root, 'a/src/x.js', 'export const a = 2;\n');
  const t = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(t.exitCode, 0, t.output);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  assert.match(review().output, /vòng 2 chỉ kiểm tra bản sửa/);
  findings({ findings: [], closures: [{ id: 'F1', status: 'closed', rung: 'narrow', redTest: 'T-1-H1 x' }] });
  const r = review();
  assert.doesNotMatch(r.output, /code đã đổi sau khi gate test chạy/);
  assert.equal(r.exitCode, 0, r.output);
});

// ---------------------------------------------------------------- Validation

test('CP-120-V1 nested repos store/backend and store/frontend are separate scopes', () => {
  const root = workspace({ repos: ['store/backend', 'store/frontend'], scope: 'store/backend/' });
  const before = hash(root);
  put(root, 'store/frontend/src/x.js', 'export const f = 2;\n');
  assert.equal(hash(root), before);
  put(root, 'store/backend/src/x.js', 'export const b = 2;\n');
  assert.notEqual(hash(root), before);
});

// Repo trong phạm vi là repo gate test chạy (`reposForScope`); file thuộc repo khai sâu nhất chứa nó.
test('CP-120-V2 nested repos: the hash covers the repos the test gate runs, and tools/pm files belong to tools/pm', () => {
  const root = workspace({ repos: ['tools', 'tools/pm'], scope: 'tools/pm/' });
  let before = hash(root);
  put(root, 'tools/pm/src/x.js', 'export const p = 2;\n');
  assert.notEqual(hash(root), before, 'Phạm vi tools/pm/: sửa tools/pm đổi mã băm');
  before = hash(root);
  put(root, 'tools/src/x.js', 'export const t = 2;\n');
  assert.notEqual(hash(root), before, 'Phạm vi tools/pm/: gate test chạy cả tools, nên sửa tools cũng đổi mã băm');

  setScope(root, 'tools/');
  before = hash(root);
  put(root, 'tools/src/x.js', 'export const t = 3;\n');
  assert.notEqual(hash(root), before, 'Phạm vi tools/: sửa tools đổi mã băm');
  before = hash(root);
  put(root, 'tools/pm/src/x.js', 'export const p = 3;\n');
  assert.equal(hash(root), before, 'Phạm vi tools/: file của tools/pm thuộc tools/pm, nằm ngoài');
});

test('CP-120-V3 Phạm vi listing files inside a repo puts that repo in scope', () => {
  const root = workspace({ scope: 'a/src/x.js, a/test/' });
  const before = hash(root);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  assert.equal(hash(root), before);
  put(root, 'a/src/y.js', 'export const y = 1;\n');
  assert.notEqual(hash(root), before);
});

// ---------------------------------------------------------------- Error

test('CP-120-E1 a multi-repo spec without Phạm vi hashes the whole root', () => {
  const root = workspace({ scope: null });
  const before = hash(root);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  assert.notEqual(hash(root), before);
});

test('CP-120-E2 a Phạm vi that names no declared repo hashes the whole root', () => {
  const root = workspace({ scope: 'zzz/' });
  const before = hash(root);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  assert.notEqual(hash(root), before);
});

async function oldSourceHash() {
  const old = tempDir('compass-cp120-old-');
  for (const dir of ['lib', 'commands']) {
    mkdirSync(path.join(old, dir));
    for (const name of git(REPO, 'ls-tree', '--name-only', BASE, `${dir}/`).split('\n')) {
      writeFileSync(path.join(old, name), execFileSync('git', ['show', `${BASE}:${name}`], { cwd: REPO }));
    }
  }
  cpSync(path.join(REPO, 'templates'), path.join(old, 'templates'), { recursive: true });
  copyFileSync(path.join(REPO, 'package.json'), path.join(old, 'package.json'));
  return {
    hash: await import(pathToFileURL(path.join(old, 'lib', 'source-hash.mjs')).href),
    check: await import(pathToFileURL(path.join(old, 'commands', 'check.mjs')).href),
  };
}

test('CP-120-E3 outside git the task hash equals the 3.5.2 hash of the same tree', async () => {
  const { hash: old } = await oldSourceHash();
  const root = tempDir('compass-cp120-plain-');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  put(root, 'src/b.txt', 'b\n');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  assert.equal(hash(root), old.hashSource(root));
});

test('CP-120-E4 a .git file pointing at a missing git folder falls back to the walk', () => {
  const root = tempDir('compass-cp120-broken-');
  put(root, '.git', 'gitdir: ./nowhere\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  const before = hash(root);
  put(root, 'src/a.js', 'export const a = 2;\n');
  assert.notEqual(hash(root), before);
});

// ---------------------------------------------------------------- Edge

function plainRepo({ autocrlf = 'false', files = { 'src/a.js': 'export const a = 1;\n' } } = {}) {
  const root = initGit(tempDir('compass-cp120g-'), { autocrlf });
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  for (const [rel, body] of Object.entries(files)) put(root, rel, body);
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  return root;
}

test('CP-120-EC1 a file edited and restored to its committed content hashes as before', () => {
  const root = plainRepo();
  const before = hash(root);
  put(root, 'src/a.js', 'export const a = 2;\n');
  assert.notEqual(hash(root), before);
  put(root, 'src/a.js', 'export const a = 1;\n');
  assert.equal(hash(root), before);

  // Gốc Compass là thư mục con của một git lớn hơn (F1): git báo file đổi theo đường dẫn từ đỉnh
  // repo, `ls-files` theo đường dẫn từ thư mục chạy; hai bên phải khớp nhau.
  const outer = initGit(tempDir('compass-cp120sub-'));
  put(outer, 'proj/.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(outer, 'proj/src/a.js', 'export const a = 1;\n');
  commit(outer, 'base');
  const sub = path.join(outer, 'proj');
  put(sub, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  const subBefore = hash(sub);
  put(sub, 'src/a.js', 'export const a = 2;\n');
  assert.notEqual(hash(sub), subBefore, 'sửa file trong gốc là thư mục con phải đổi mã băm');
  put(sub, 'src/a.js', 'export const a = 1;\n');
  // Mtime lệch index thì git báo file đổi, và mã băm đi qua `hash-object` — lệnh đọc đường dẫn từ
  // đỉnh repo, không từ thư mục con. Đặt mtime cố định để nhánh đó luôn chạy, không tùy may rủi.
  const later = new Date('2031-01-01T00:00:00Z');
  utimesSync(path.join(sub, 'src', 'a.js'), later, later);
  assert.equal(hash(sub), subBefore, 'khôi phục nội dung trong gốc là thư mục con cho lại mã băm cũ');
});

test('CP-120-EC2 a staged change and a further unstaged change both count', () => {
  const root = plainRepo();
  put(root, 'src/a.js', 'export const a = 2;\n');
  git(root, 'add', 'src/a.js');
  const staged = hash(root);
  put(root, 'src/a.js', 'export const a = 3;\n');
  assert.notEqual(hash(root), staged);
  put(root, 'src/a.js', 'export const a = 2;\n');
  assert.equal(hash(root), staged);

  // File đánh dấu assume-unchanged (F2): git không báo nó đổi, nên không được tin là khớp index.
  commit(root, 'staged');
  git(root, 'update-index', '--assume-unchanged', 'src/a.js');
  const marked = hash(root);
  put(root, 'src/a.js', 'export const a = 4;\n');
  assert.notEqual(hash(root), marked, 'sửa file assume-unchanged phải đổi mã băm');
});

test('CP-120-EC3 a declared repo missing on disk outside Phạm vi is ignored', () => {
  const root = workspace();
  const before = hash(root);
  const cfg = JSON.parse(readFileSync(path.join(root, '.compass', 'config.json'), 'utf8'));
  cfg.repos.c = { test: 'node -e 0' };
  put(root, '.compass/config.json', JSON.stringify(cfg));
  assert.equal(hash(root), before);
});

test('CP-120-EC4 a file moved from b into a changes the hash', () => {
  const root = workspace();
  put(root, 'b/src/m.js', 'export const m = 1;\n');
  const before = hash(root);
  renameSync(path.join(root, 'b', 'src', 'm.js'), path.join(root, 'a', 'src', 'm.js'));
  assert.notEqual(hash(root), before);
});

test('CP-120-EC5 a record written by 3.5.2 in a git repo asks for one more check', async () => {
  const { check: oldCheck } = await oldSourceHash();
  const root = singleRepo();
  const first = await oldCheck.checkCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(first.exitCode, 0, first.output);
  const stale = await done(root);
  assert.equal(stale.exitCode, 1, stale.output);
  assert.match(stale.output, /Code đã thay đổi/);
  assert.equal((await check(root)).exitCode, 0);
  const d = await done(root);
  assert.equal(d.exitCode, 0, d.output);
});

test('CP-120-EC6 a CRLF checkout with core.autocrlf=true is stable when only mtimes change', () => {
  const root = plainRepo({ autocrlf: 'true', files: { 'src/a.js': 'export const a = 1;\r\nexport const b = 2;\r\n' } });
  const before = hash(root);
  assert.equal(hash(root), before);
  const later = new Date('2031-01-01T00:00:00Z');
  utimesSync(path.join(root, 'src', 'a.js'), later, later);
  assert.equal(hash(root), before);

  // Checkout kiểu Windows `core.symlinks=false`: symlink git theo dõi nằm trên đĩa như file thường,
  // và code import đường dẫn đó chạy đúng nội dung file. Nó phải vào mã băm như `hashSource` (F1 vòng 1b).
  const win = plainRepo();
  git(win, 'config', 'core.symlinks', 'false');
  const blob = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: win, input: 'a.js', encoding: 'utf8' }).trim();
  git(win, 'update-index', '--add', '--cacheinfo', `120000,${blob},src/link.js`);
  put(win, 'src/link.js', 'a.js');
  commit(win, 'link');
  const linked = hash(win);
  put(win, 'src/link.js', 'console.log("anything at all");\n');
  assert.notEqual(hash(win), linked, 'sửa symlink đã thành file thường phải đổi mã băm');
});

// ---------------------------------------------------------------- Security

test('CP-120-S1 a Phạm vi entry with .. hashes the whole root', () => {
  const root = workspace({ scope: 'a/../b' });
  const before = hash(root);
  put(root, 'b/src/x.js', 'export const b = 2;\n');
  assert.notEqual(hash(root), before);
});

test('CP-120-S2 .env files count by size only, tracked or ignored', () => {
  const root = plainRepo({ files: { 'src/a.js': 'a\n', '.gitignore': 'local/.env\n', 'cfg/.env': 'KEY=aaaa\n' } });
  put(root, 'local/.env', 'KEY=bbbb\n');
  const before = hash(root);
  put(root, 'cfg/.env', 'KEY=cccc\n');
  put(root, 'local/.env', 'KEY=dddd\n');
  assert.equal(hash(root), before);
  put(root, 'cfg/.env', 'KEY=cccccc\n');
  assert.notEqual(hash(root), before);
  const mid = hash(root);
  put(root, 'local/.env', 'KEY=dddddd\n');
  assert.notEqual(hash(root), mid);

  // CP-117 vẫn đúng với mã băm của task (F6): thư mục bị ignore không được liệt kê hay đọc.
  put(root, '.gitignore', 'local/.env\nvendor/\n');
  put(root, 'vendor/lib.js', 'one\n');
  const withVendor = hash(root);
  put(root, 'vendor/lib.js', 'two\n');
  put(root, 'vendor/more.js', 'three\n');
  assert.equal(hash(root), withVendor, 'sửa trong thư mục bị ignore không đổi mã băm');
});

test('CP-120-S3 test command tokens outside the root or in Compass state do not count', () => {
  const outer = tempDir('compass-cp120-outer-');
  const root = initGit(path.join(outer, 'root'));
  put(outer, 'outside.js', 'console.log(1);\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node ../outside.js .compass/T-1/evidence/x.txt .compass/T-1/review-brief.md' }));
  put(root, 'src/a.js', 'a\n');
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  put(root, '.compass/T-1/evidence/x.txt', 'one\n');
  put(root, '.compass/T-1/review-brief.md', 'one\n');
  const before = hash(root);
  put(outer, 'outside.js', 'console.log(2);\n');
  put(root, '.compass/T-1/evidence/x.txt', 'two\n');
  put(root, '.compass/T-1/review-brief.md', 'two\n');
  assert.equal(hash(root), before);
});

test('CP-120-S4 hashing never writes the index, even with stat-dirty files', () => {
  const root = plainRepo();
  const later = new Date('2031-01-01T00:00:00Z');
  utimesSync(path.join(root, 'src', 'a.js'), later, later);
  const index = path.join(root, '.git', 'index');
  const before = readFileSync(index);
  hash(root);
  hash(root);
  assert.deepEqual(readFileSync(index), before);
});

// ---------------------------------------------------------------- Performance

// "Best of 3" như spec ghi: lần nhanh nhất của bản cũ chia lần nhanh nhất của bản mới. Tỉ số của
// `measureGrowth` là cặp tệ nhất, nên một lần máy khựng giữa suite đủ làm đỏ (CP-123).
const bestOf = (result) => Math.min(...result.large) / Math.min(...result.small);

test('CP-120-P1 20 out-of-scope repos cost at most half of the 3.5.2 whole-root hash', async () => {
  const { hash: old } = await oldSourceHash();
  const repos = Array.from({ length: 20 }, (_, i) => `r${i}`);
  const root = initGit(tempDir('compass-cp120p1-'));
  put(root, '.gitignore', ['/in/', ...repos.map((n) => `/${n}/`)].join('\n') + '\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: Object.fromEntries(['in', ...repos].map((n) => [n, { test: 'node -e 0' }])) }));
  commit(root, 'workspace');
  const blob = 'x'.repeat(2048);
  for (const n of ['in', ...repos]) {
    const dir = initGit(path.join(root, n));
    const count = n === 'in' ? 50 : 500;
    for (let i = 0; i < count; i++) put(dir, `src/d${i % 10}/f${i}.js`, `${blob}${i}\n`);
    commit(dir);
  }
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'in/' }));
  // Nhãn 1 là băm của task, 4 là băm cũ (nhãn, không phải cỡ): tỉ số là thời gian băm cũ chia thời gian băm mới.
  const result = measureGrowth({ run: (n) => (n === 1 ? hash(root) : old.hashSource(root)), small: 1, large: 4, pairs: 3, warmup: 1 });
  const ratio = bestOf(result);
  assert.ok(ratio >= 2, `băm của task chỉ nhanh hơn ${ratio.toFixed(1)}×`);
});

// Đếm thay cho đo thời gian (CP-138): phần còn lại của bản mới là khởi động git, nên tỉ số với bản cũ
// tùy máy. Bản cũ mở mọi file; CP-138-EC1 giữ bằng chứng là bộ đếm thấy được điều đó.
test('CP-120-P2 3,000 tracked files with 5 modified: no source file is opened, at most 4 git processes', () => {
  const root = initGit(tempDir('compass-cp120p2-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  for (let i = 0; i < 3000; i++) put(root, `src/d${i % 30}/f${i}.js`, `${i}\n`);
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'src/' }));
  for (let i = 0; i < 5; i++) put(root, `src/d${i}/f${i}.js`, `changed ${i}\n`);
  const io = countIo(() => hash(root));
  assert.deepEqual(io.opened.filter((f) => path.resolve(f).startsWith(path.join(root, 'src') + path.sep)), []);
  assert.ok(io.spawned.length <= 4, io.spawned.join('\n'));
});
