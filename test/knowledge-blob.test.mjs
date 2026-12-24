import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync, symlinkSync, cpSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { knowledgeCommand } from '../commands/knowledge.mjs';
import { beginHashSession, endHashSession, taskSourceHash } from '../lib/task-hash.mjs';
import { measureGrowth } from './helpers/growth.mjs';
import { countIo } from './helpers/io-count.mjs';

// CP-121 — issue #10 mục 3: gate knowledge so blob id của git, lấy danh sách file qua git, và ở dự án
// nhiều repo chỉ phán repo của task.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = readFileSync(path.join(REPO, '.compass', 'CP-121', 'spec.md'), 'utf8').match(/^Gốc soi:\s*(\S+)/m)[1];
const VERSION = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;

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
}

const SPEC = (scope) => `# T-1: Knowledge
Loại: fix
${scope === null ? '' : `Phạm vi: ${scope}\n`}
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

const comp = (name, body = 'return null;') => `export function ${name}({ a, b }) { ${body} }\n`;

function repo({ files = { 'src/Button.jsx': comp('Button'), 'src/Card.jsx': comp('Card') }, autocrlf } = {}) {
  const root = initGit(tempDir('compass-cp121-'), { autocrlf });
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  for (const [rel, body] of Object.entries(files)) put(root, rel, body);
  commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC('src/'));
  return root;
}
const sync = (root) => knowledgeCommand({ cwd: root, sync: true });
const gate = (root, taskId = 'T-1') => knowledgeCommand({ cwd: root, taskId });
const manifestOf = (root) => JSON.parse(readFileSync(path.join(root, '.knowledge', 'derived', '.manifest'), 'utf8'));

// ---------------------------------------------------------------- Happy

test('CP-121-H1 sync records git blob ids, the components.json hash and the Compass version', () => {
  const root = repo();
  assert.equal(sync(root).exitCode, 0);
  const m = manifestOf(root);
  const entries = Object.entries(m.sources);
  assert.equal(entries.length, 2);
  for (const [, id] of entries) assert.match(id, /^git:[0-9a-f]{40}$/);
  assert.equal(m.sources['src/Button.jsx'], `git:${git(root, 'rev-parse', 'HEAD:src/Button.jsx')}`);
  assert.match(m.componentsHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(m.compassVersion, VERSION);
  const r = gate(root);
  assert.equal(r.exitCode, 0, r.output);
});

test('CP-121-H2 editing a component after sync is red and lists the file under changed', () => {
  const root = repo();
  sync(root);
  put(root, 'src/Button.jsx', comp('Button', 'return 1;'));
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /Đã sửa \(1\): src\/Button\.jsx/);
  assert.match(r.output, /compass knowledge --sync/);
});

test('CP-121-H3 a new .jsx file and a deleted one are listed as added and removed', () => {
  const root = repo();
  sync(root);
  put(root, 'src/New.jsx', comp('New'));
  rmSync(path.join(root, 'src', 'Card.jsx'));
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /Mới thêm \(1\): src\/New\.jsx/);
  assert.match(r.output, /Đã xóa \(1\): src\/Card\.jsx/);
});

// Gốc có git riêng (bỏ qua thư mục repo con), mỗi repo con có git riêng.
function workspace(scope = 'a/') {
  const root = initGit(tempDir('compass-cp121w-'));
  put(root, '.gitignore', '/a/\n/b/\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: { a: { test: 'node -e 0' }, b: { test: 'node -e 0' } } }));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  commit(root, 'workspace');
  for (const n of ['a', 'b']) {
    const dir = initGit(path.join(root, n));
    put(dir, `src/${n.toUpperCase()}.jsx`, comp(n.toUpperCase()));
    commit(dir);
  }
  put(root, '.compass/T-1/spec.md', SPEC(scope));
  return root;
}

test('CP-121-H4 multi-repo: a component edited in an out-of-scope repo passes with one note', () => {
  const root = workspace();
  sync(root);
  put(root, 'b/src/B.jsx', comp('B', 'return 2;'));
  const r = gate(root);
  assert.equal(r.exitCode, 0, r.output);
  const notes = r.output.split('\n').filter((l) => l.startsWith('ℹ'));
  assert.equal(notes.length, 1, r.output);
  assert.match(notes[0], /1 repo/);
  assert.match(notes[0], /compass knowledge --sync/);
});

test('CP-121-H5 multi-repo: a component edited in the in-scope repo is red naming it', () => {
  const root = workspace();
  sync(root);
  put(root, 'a/src/A.jsx', comp('A', 'return 2;'));
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /a\/src\/A\.jsx/);
});

test('CP-121-H6 an ignored vendor folder is neither listed by sync nor checked', () => {
  const files = { 'src/Button.jsx': comp('Button'), '.gitignore': 'vendor/\n' };
  for (let i = 0; i < 50; i++) files[`vendor/lib${i}.js`] = `export const v${i} = ${i};\n`;
  const root = repo({ files });
  sync(root);
  assert.deepEqual(Object.keys(manifestOf(root).sources), ['src/Button.jsx']);
  put(root, 'vendor/lib0.js', 'export const v0 = 99;\n');
  assert.equal(gate(root).exitCode, 0);
});

// ---------------------------------------------------------------- Validation

async function oldKnowledge() {
  const old = tempDir('compass-cp121-old-');
  for (const dir of ['lib', 'commands']) {
    mkdirSync(path.join(old, dir));
    for (const name of git(REPO, 'ls-tree', '--name-only', BASE, `${dir}/`).split('\n')) {
      writeFileSync(path.join(old, name), execFileSync('git', ['show', `${BASE}:${name}`], { cwd: REPO }));
    }
  }
  cpSync(path.join(REPO, 'templates'), path.join(old, 'templates'), { recursive: true });
  copyFileSync(path.join(REPO, 'package.json'), path.join(old, 'package.json'));
  return import(pathToFileURL(path.join(old, 'commands', 'knowledge.mjs')).href);
}

test('CP-121-V1 a manifest written by the previous version still passes, with a note to resync', async () => {
  const old = await oldKnowledge();
  const root = repo();
  assert.equal(old.knowledgeCommand({ cwd: root, sync: true }).exitCode, 0);
  assert.match(Object.values(manifestOf(root).sources)[0], /^sha256:/);
  const r = gate(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /^ℹ .*--sync/m);
});

test('CP-121-V2 a manifest from another Compass version is stale and says the scanner changed', () => {
  const root = repo();
  sync(root);
  const file = path.join(root, '.knowledge', 'derived', '.manifest');
  const m = manifestOf(root);
  writeFileSync(file, JSON.stringify({ ...m, compassVersion: '0.0.1' }));
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /0\.0\.1/);
  assert.match(r.output, /compass knowledge --sync/);
});

test('CP-121-V3 outside git the manifest keeps sha256 entries and an edit is red as before', () => {
  const root = tempDir('compass-cp121-plain-');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  put(root, 'src/Button.jsx', comp('Button'));
  put(root, '.compass/T-1/spec.md', SPEC('src/'));
  sync(root);
  assert.match(manifestOf(root).sources['src/Button.jsx'], /^sha256:/);
  assert.equal(gate(root).exitCode, 0);
  put(root, 'src/Button.jsx', comp('Button', 'return 3;'));
  assert.equal(gate(root).exitCode, 1);
});

// ---------------------------------------------------------------- Error

test('CP-121-E1 a manifest that is not JSON is red in single and multi-repo projects', () => {
  for (const root of [repo(), workspace()]) {
    sync(root);
    writeFileSync(path.join(root, '.knowledge', 'derived', '.manifest'), '{ broken');
    const r = gate(root);
    assert.equal(r.exitCode, 1, r.output);
    assert.match(r.output, /manifest hỏng/);
  }
});

test('CP-121-E2 a deleted components.json is red saying the document is gone', () => {
  const root = repo();
  sync(root);
  rmSync(path.join(root, '.knowledge', 'derived', 'components.json'));
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /components\.json không còn/);
});

test('CP-121-E3 a .git file pointing at a missing folder falls back to the walk', () => {
  const root = tempDir('compass-cp121-broken-');
  put(root, '.git', 'gitdir: ./nowhere\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  put(root, 'src/Button.jsx', comp('Button'));
  put(root, '.compass/T-1/spec.md', SPEC('src/'));
  assert.equal(sync(root).exitCode, 0);
  assert.match(manifestOf(root).sources['src/Button.jsx'], /^sha256:/);
  assert.equal(gate(root).exitCode, 0);
  put(root, 'src/Button.jsx', comp('Button', 'return 4;'));
  assert.equal(gate(root).exitCode, 1);
});

// ---------------------------------------------------------------- Edge

test('CP-121-EC1 a component edited and restored to its synced content passes', () => {
  const root = repo();
  sync(root);
  put(root, 'src/Button.jsx', comp('Button', 'return 1;'));
  assert.equal(gate(root).exitCode, 1);
  put(root, 'src/Button.jsx', comp('Button'));
  assert.equal(gate(root).exitCode, 0);
});

test('CP-121-EC2 a CRLF checkout with only touched mtimes passes', () => {
  const root = repo({ autocrlf: 'true', files: { 'src/Button.jsx': 'export function Button({ a }) {\r\n  return null;\r\n}\r\n' } });
  sync(root);
  const later = new Date('2031-01-01T00:00:00Z');
  utimesSync(path.join(root, 'src', 'Button.jsx'), later, later);
  const r = gate(root);
  assert.equal(r.exitCode, 0, r.output);

  // `.gitattributes` có mẫu chứa `/` (F1 vòng 1): git chỉ áp mẫu đó khi đường dẫn đưa cho
  // `hash-object` dùng `/`. Đưa dạng `\` của Windows thì file `-text` bị đổi CRLF và thành "đã sửa".
  const attr = repo({ autocrlf: 'true', files: {
    '.gitattributes': 'src/*.jsx -text\n',
    'src/Button.jsx': 'export function Button({ a }) {\r\n  return null;\r\n}\r\n',
  } });
  sync(attr);
  utimesSync(path.join(attr, 'src', 'Button.jsx'), later, later);
  const touched = gate(attr);
  assert.equal(touched.exitCode, 0, touched.output);
});

test('CP-121-EC3 multi-repo without Phạm vi: an edit in b is red', () => {
  const root = workspace(null);
  sync(root);
  put(root, 'b/src/B.jsx', comp('B', 'return 2;'));
  assert.equal(gate(root).exitCode, 1);
});

test('CP-121-EC4 a components.json edited only for a component in b is red', () => {
  const root = workspace();
  sync(root);
  const file = path.join(root, '.knowledge', 'derived', 'components.json');
  const doc = JSON.parse(readFileSync(file, 'utf8'));
  doc.B.usedIn = 7;
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
  const r = gate(root);
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /components\.json không khớp/);
});

test('CP-121-EC5 knowledge without a task id in a multi-repo project is red for an edit in b', () => {
  const root = workspace();
  sync(root);
  put(root, 'b/src/B.jsx', comp('B', 'return 2;'));
  assert.equal(knowledgeCommand({ cwd: root }).exitCode, 1);
});

// ---------------------------------------------------------------- Security

test('CP-121-S1 a component inside a linked worktree is not listed and not checked', () => {
  const root = repo();
  git(root, 'worktree', 'add', '-q', '-b', 'agent', path.join(root, 'wt'));
  sync(root);
  assert.ok(!Object.keys(manifestOf(root).sources).some((k) => k.startsWith('wt/')));
  put(root, 'wt/src/Button.jsx', comp('Button', 'return 5;'));
  assert.equal(gate(root).exitCode, 0);
});

// Symlink file cần quyền trên Windows; máy không tạo được thì dùng junction tới thư mục ngoài gốc —
// đường git for Windows đi xuyên qua và liệt kê file ở chỗ khác như file của repo (issue #5).
test('CP-121-S2 a link to a component outside the root is not listed or read', () => {
  const outer = tempDir('compass-cp121-out-');
  put(outer, 'Evil.jsx', comp('Evil'));
  const root = repo();
  let outsideRel;
  try {
    symlinkSync(path.join(outer, 'Evil.jsx'), path.join(root, 'src', 'Evil.jsx'));
    outsideRel = 'src/Evil.jsx';
  } catch {
    symlinkSync(outer, path.join(root, 'src', 'ext'), 'junction');
    outsideRel = 'src/ext/Evil.jsx';
  }
  sync(root);
  assert.ok(!(outsideRel in manifestOf(root).sources), `${outsideRel} không được vào manifest`);
  const doc = readFileSync(path.join(root, '.knowledge', 'derived', 'components.json'), 'utf8');
  assert.doesNotMatch(doc, /Evil/);
  put(outer, 'Evil.jsx', comp('Evil', 'return 6;'));
  assert.equal(gate(root).exitCode, 0);
});

test('CP-121-S3 multi-repo with a Phạm vi entry a/../b: an edit in b is red', () => {
  const root = workspace('a/../b');
  sync(root);
  put(root, 'b/src/B.jsx', comp('B', 'return 2;'));
  assert.equal(gate(root).exitCode, 1);
});

// ---------------------------------------------------------------- Performance

// "Best of 3" như spec ghi: lần nhanh nhất của gate cũ chia lần nhanh nhất của gate mới. Tỉ số của
// `measureGrowth` là cặp tệ nhất, nên một lần máy khựng giữa suite đủ làm đỏ một gate không chậm.
const bestOf = (result) => Math.min(...result.large) / Math.min(...result.small);

// Trần thời gian là 2,5 lần (CP-138): đo được 7,0 lần khi chạy riêng, 4,7 lần giữa cả suite. Phần không tùy
// máy là phép đếm: gate mới không mở file nguồn nào, gate cũ mở đủ 3.000 (nên bộ đếm có thể đỏ).
test('CP-121-P1 3,000 unchanged files: none is opened and the check is at least 2.5x faster than the previous check', async () => {
  const old = await oldKnowledge();
  const files = {};
  for (let i = 0; i < 3000; i++) files[`src/d${i % 30}/C${i}.jsx`] = `import { C${(i + 1) % 3000} } from './x';\n${comp(`C${i}`)}`;
  const fresh = repo({ files });
  const prev = repo({ files });
  sync(fresh);
  old.knowledgeCommand({ cwd: prev, sync: true });
  // Đo như `compass check` chạy gate: mã băm của task cho bản ghi đã tính một lần cho cả lượt (CP-120).
  // Nhãn 1 là gate mới, 5 là gate cũ (nhãn, không phải cỡ): tỉ số là thời gian cũ chia thời gian mới.
  beginHashSession();
  try {
    taskSourceHash(fresh, 'T-1');
    const result = measureGrowth({ run: (n) => (n === 1 ? gate(fresh) : old.knowledgeCommand({ cwd: prev, taskId: 'T-1' })), small: 1, large: 5, pairs: 3, warmup: 1 });
    const ratio = bestOf(result);
    assert.ok(ratio >= 2.5, `gate mới chỉ nhanh hơn ${ratio.toFixed(1)}×`);
    const openedIn = (root, run) => {
      const io = countIo(run);
      assert.equal(io.value.exitCode, 0, io.value.output);
      const src = path.join(root, 'src') + path.sep;
      return new Set(io.opened.map((f) => path.resolve(f)).filter((f) => f.startsWith(src))).size;
    };
    assert.equal(openedIn(fresh, () => gate(fresh)), 0);
    assert.equal(openedIn(prev, () => old.knowledgeCommand({ cwd: prev, taskId: 'T-1' })), 3000);
  } finally {
    endHashSession();
  }
});

// Đếm thay cho đo thời gian (CP-138): phần còn lại của gate mới là khởi động git, nên tỉ số với gate cũ
// tùy máy. Repo ngoài Phạm vi tốn 0 file và 0 lần gọi git, nên gate không lớn theo chúng.
test('CP-121-P2 10 out-of-scope repos of 300 files, one edited: none of their files opened, no git run there', () => {
  const root = initGit(tempDir('compass-cp121p2-'));
  const names = ['in', ...Array.from({ length: 10 }, (_, i) => `r${i}`)];
  put(root, '.gitignore', names.map((n) => `/${n}/`).join('\n') + '\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: Object.fromEntries(names.map((n) => [n, { test: 'node -e 0' }])) }));
  put(root, '.knowledge/decided/notes.md', '# notes\n');
  commit(root, 'ws');
  for (const n of names) {
    const dir = initGit(path.join(root, n));
    for (let i = 0; i < (n === 'in' ? 20 : 300); i++) put(dir, `src/C${i}.jsx`, comp(`C${i}`));
    commit(dir);
  }
  put(root, '.compass/T-1/spec.md', SPEC('in/'));
  sync(root);
  put(root, 'r0/src/C0.jsx', comp('C0', 'return 9;'));
  const io = countIo(() => gate(root));
  assert.equal(io.value.exitCode, 0, io.value.output);
  const outside = names.slice(1).map((n) => path.join(root, n) + path.sep);
  assert.deepEqual(io.opened.filter((f) => outside.some((dir) => path.resolve(f).startsWith(dir))), []);
  // Đo được 12 lần gọi; thêm một lần cho mỗi repo ngoài Phạm vi là 22, vượt trần.
  assert.ok(io.spawned.length <= 15, io.spawned.join('\n'));
});
