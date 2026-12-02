import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { preflightCommand } from '../commands/preflight.mjs';
import { testCommand } from '../commands/test.mjs';
import { extractRanIds } from '../lib/test-parser.mjs';
import { withinBudget } from './helpers/timing.mjs';
import { measureGrowth } from './helpers/growth.mjs';

// CP-124 — issue #11 mục 3–4: preflight tự fetch upstream (không bao giờ pull) và nêu file trùng; gate
// test đỏ chỉ ra đường dẫn đúng khi lệnh chạy sai thư mục; tên test có tên describe đứng trước vẫn tính.

const tempDir = (prefix) => mkdtempSync(path.join(tmpdir(), prefix));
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
function commit(dir, msg = 'work') {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', msg);
  return git(dir, 'rev-parse', 'HEAD');
}

const LAYER = { H: 'Happy', V: 'Validation', E: 'Error', EC: 'Edge', S: 'Security' };
const SPEC = ({ base = null, scope = 'src/', cases = ['H1', 'H2'] } = {}) => `# T-1: Fetch
Loại: fix
${base ? `Gốc soi: ${base}\n` : ''}Phạm vi: ${scope}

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

// Repo có upstream là một repo bare trên đĩa. `ahead`: số commit upstream có mà repo chưa fetch.
function withUpstream({ ahead = 0, upstreamFiles = {}, config = {} } = {}) {
  const outer = tempDir('compass-cp124-');
  const bare = path.join(outer, 'remote.git');
  git(outer, 'init', '-q', '--bare', '-b', 'main', bare);
  const root = initGit(path.join(outer, 'work'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', ...config }));
  put(root, 'src/a.js', 'export const a = 1;\n');
  const base = commit(root, 'base');
  git(root, 'remote', 'add', 'origin', bare);
  git(root, 'push', '-q', '-u', 'origin', 'main');
  if (ahead || Object.keys(upstreamFiles).length) {
    const other = initGit(path.join(outer, 'other'));
    git(other, 'pull', '-q', bare, 'main');
    for (const [rel, body] of Object.entries(upstreamFiles)) put(other, rel, body);
    for (let i = 0; i < Math.max(ahead, 1); i++) {
      put(other, `up/n${i}.txt`, `${i}\n`);
      commit(other, `up ${i}`);
    }
    git(other, 'push', '-q', bare, 'HEAD:main');
  }
  put(root, '.compass/T-1/spec.md', SPEC({ base }));
  return { root, bare };
}
const pre = (root) => preflightCommand({ cwd: root, taskId: 'T-1' });
const remoteRef = (root) => git(root, 'rev-parse', 'origin/main');

// ---------------------------------------------------------------- Happy

test('CP-124-H1 multi-repo: a red suite names the folder it ran in and the path that works from there', () => {
  const root = initGit(tempDir('compass-cp124m-'));
  put(root, '.gitignore', '/a/\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: { a: { test: 'node a/test/x.test.mjs' } } }));
  commit(root, 'ws');
  const a = initGit(path.join(root, 'a'));
  put(a, 'test/x.test.mjs', "console.log('ok 1 - T-1-H1 x');\n");
  commit(a, 'a');
  put(root, '.compass/T-1/spec.md', SPEC({ scope: 'a/' }));
  const r = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /chạy trong `a`/);
  assert.match(r.output, /`a\/test\/x\.test\.mjs`/);
  assert.match(r.output, /đúng là `test\/x\.test\.mjs`/);

  // File nằm trong thư mục một repo khác (F1 vòng 1): đường dẫn đúng đi ra khỏi thư mục chạy lệnh
  // (`../b/…`) nhưng vẫn nằm trong gốc, nên gợi ý vẫn phải hiện.
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: { a: { test: 'node test/y.mjs' }, b: { test: 'node -e 0' } } }));
  put(root, '.gitignore', '/a/\n/b/\n');
  const b = initGit(path.join(root, 'b'));
  put(b, 'test/y.mjs', 'process.exit(0);\n');
  commit(b, 'b');
  const other = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(other.exitCode, 1, other.output);
  assert.match(other.output, /đúng là `\.\.\/b\/test\/y\.mjs`/);
});

const ids = (output, known = ['H1', 'H2'], opts = {}) => extractRanIds(output, known, { taskId: 'T-1', knownTasks: ['T-1', 'T-12'], ...opts });

test('CP-124-H2 a passing title prefixed by a describe title counts for the task', () => {
  const r = ids('✔ Login page T-1-H1 adds an item (3ms)\n✔ T-1-H2 b (1ms)\n');
  assert.deepEqual(r.ran.sort(), ['H1', 'H2']);
  // Chữ hoa kèm số trong tên describe (ES6, UTF8, IE11) không phải ID trần; ngoặc mở sát tên cũng được (F2).
  for (const line of ['✔ ES6 build T-1-H1 x (1ms)', '✔ UTF8 T-1-H1 x (1ms)', '✔ IE11 T-1-H1 x (1ms)', '✔ Login(T-1-H1) x (1ms)']) {
    assert.deepEqual(ids(`${line}\n✔ T-1-H2 b (1ms)\n`).ran.sort(), ['H1', 'H2'], line);
  }
});

test('CP-124-H3 preflight fetches: the line counts the upstream commit and says it just fetched', () => {
  const { root } = withUpstream({ ahead: 1 });
  const before = remoteRef(root);
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.notEqual(remoteRef(root), before, 'fetch phải cập nhật origin/main');
  assert.match(r.output, /So với upstream origin\/main: chậm 1 commit, nhanh 0 commit \(vừa fetch\)/);
});

test('CP-124-H4 a file changed upstream that the task also changed is listed', () => {
  const { root } = withUpstream({ upstreamFiles: { 'src/a.js': 'export const a = 9;\n' } });
  put(root, 'src/a.js', 'export const a = 2;\n');
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /File vừa đổi trên upstream mà task cũng sửa: `src\/a\.js`/);
});

test('CP-124-H5 a title prefixed by "Suite:" counts for the task', () => {
  const r = ids('✓ Suite: T-1-V1 rejects empty\n', ['V1']);
  assert.deepEqual(r.ran, ['V1']);
});

// ---------------------------------------------------------------- Validation

test('CP-124-V1 preflightFetch false: no fetch runs and the line still reads the local ref', () => {
  const { root } = withUpstream({ ahead: 1, config: { preflightFetch: false } });
  const before = remoteRef(root);
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.equal(remoteRef(root), before);
  assert.match(r.output, /chậm 0 commit, nhanh 0 commit \(theo ref local/);
});

test('CP-124-V2 preflightFetch that is not a boolean is a config error naming the key', () => {
  const { root } = withUpstream({ config: { preflightFetch: 'yes' } });
  const r = pre(root);
  assert.equal(r.exitCode, 2, r.output);
  assert.match(r.output, /"preflightFetch"/);
});

test('CP-124-V3 more than 10 overlapping files: 10 listed and the rest counted', () => {
  const files = {};
  for (let i = 0; i < 15; i++) files[`src/f${String(i).padStart(2, '0')}.js`] = `export const u${i} = 1;\n`;
  const { root } = withUpstream({ upstreamFiles: files });
  for (let i = 0; i < 15; i++) put(root, `src/f${String(i).padStart(2, '0')}.js`, `export const t${i} = 1;\n`);
  const r = pre(root);
  const line = r.output.split('\n').find((l) => l.includes('File vừa đổi trên upstream'));
  assert.ok(line, r.output);
  assert.equal((line.match(/`src\/f\d\d\.js`/g) ?? []).length, 10);
  assert.match(line, /và 5 file nữa/);
});

// ---------------------------------------------------------------- Error

test('CP-124-E1 an unreachable remote: one ℹ line says the fetch failed and preflight stays green', () => {
  const { root } = withUpstream();
  git(root, 'remote', 'set-url', 'origin', path.join(tempDir('compass-cp124x-'), 'missing.git'));
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /^ℹ Không fetch được origin\/main/m);

  // Fetch không bao giờ hỏi mật khẩu hay mở cửa sổ đăng nhập (F5): tiến trình git con thấy
  // GIT_TERMINAL_PROMPT=0 và GCM_INTERACTIVE=never. upload-pack giả ghi lại môi trường nó nhận.
  const seen = path.join(tempDir('compass-cp124env-'), 'env.txt');
  const { root: quiet } = withUpstream();
  git(quiet, 'config', 'remote.origin.uploadpack', `node -e "require('fs').writeFileSync(process.argv[1], process.env.GIT_TERMINAL_PROMPT + ' ' + process.env.GCM_INTERACTIVE); process.exit(1)" "${seen.replaceAll('\\', '/')}"`);
  assert.equal(pre(quiet).exitCode, 0);
  assert.equal(readFileSync(seen, 'utf8'), '0 never');
});

test('CP-124-E2 a branch without upstream: no fetch, the existing note, preflight green', () => {
  const root = initGit(tempDir('compass-cp124n-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0' }));
  put(root, 'src/a.js', 'a\n');
  const base = commit(root, 'base');
  put(root, '.compass/T-1/spec.md', SPEC({ base }));
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /không có upstream/);
  assert.doesNotMatch(r.output, /fetch được|vừa fetch/);
});

test('CP-124-E3 a fetch that hangs is stopped at the limit and preflight stays green', () => {
  const { root } = withUpstream();
  // Remote trên đĩa: git chạy upload-pack theo lệnh này, và lệnh này treo.
  git(root, 'config', 'remote.origin.uploadpack', 'node -e "setTimeout(() => {}, 120000)"');
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /^ℹ Fetch origin\/main quá 20 giây/m);
});

// ---------------------------------------------------------------- Edge

test('CP-124-EC1 a red suite whose path tokens all exist from its folder gets no folder hint', () => {
  const root = initGit(tempDir('compass-cp124e1-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node test/fail.mjs' }));
  put(root, 'test/fail.mjs', 'process.exit(1);\n');
  commit(root, 'b');
  put(root, '.compass/T-1/spec.md', SPEC());
  const r = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 1);
  assert.doesNotMatch(r.output, /chạy trong/);
});

test('CP-124-EC2 a red suite whose path token exists nowhere gets no folder hint', () => {
  const root = initGit(tempDir('compass-cp124e2-'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node test/nowhere.mjs' }));
  commit(root, 'b');
  put(root, '.compass/T-1/spec.md', SPEC());
  const r = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 1);
  assert.doesNotMatch(r.output, /chạy trong/);
});

test('CP-124-EC3 a title that only mentions another known task id does not count for this task', () => {
  const r = ids('✔ helper for T-12-H1 cases (1ms)\n', ['H1']);
  assert.deepEqual(r.ran, []);
  assert.deepEqual(r.seenOnOtherTasks, ['H1']);
});

test('CP-124-EC4 a longer case id is not read as its shorter prefix', () => {
  const r = ids('✔ Suite T-1-H10 x (1ms)\n', ['H1', 'H10']);
  assert.deepEqual(r.ran, ['H10']);
});

// ---------------------------------------------------------------- Security

test('CP-124-S1 a fetching preflight leaves the working tree, index, HEAD and branch unchanged', () => {
  const { root } = withUpstream({ ahead: 2 });
  put(root, 'src/a.js', 'export const a = 3;\n');
  const snap = () => [git(root, 'rev-parse', 'HEAD'), git(root, 'rev-parse', 'refs/heads/main'), git(root, 'status', '--porcelain', '--', '.', ':!.compass'),
    readFileSync(path.join(root, '.git', 'index')).toString('hex'), readFileSync(path.join(root, 'src', 'a.js'), 'utf8')];
  const before = snap();
  assert.equal(pre(root).exitCode, 0);
  assert.deepEqual(snap(), before);
});

test('CP-124-S2 the folder hint never names a path outside the root', () => {
  const outer = tempDir('compass-cp124s2-');
  put(outer, 'outside/x.js', 'x\n');
  const root = initGit(path.join(outer, 'root'));
  put(root, '.compass/config.json', JSON.stringify({ test: 'node ../outside/x.js && node -e "process.exit(1)"' }));
  commit(root, 'b');
  put(root, '.compass/T-1/spec.md', SPEC());
  const r = testCommand({ cwd: root, taskId: 'T-1' });
  assert.equal(r.exitCode, 1);
  assert.doesNotMatch(r.output, /chạy trong/);
  assert.doesNotMatch(r.output, /outside/);

  // Đường dẫn không có ở thư mục repo `a`, nhưng tính từ gốc thì có — ở ngoài gốc (F3): chỉ phép
  // kiểm tra "nằm trong gốc" chặn được nó, nên test này đo đúng phép kiểm tra đó.
  const multi = initGit(path.join(outer, 'multi'));
  put(outer, 'shared/y.js', 'y\n');
  put(multi, '.gitignore', '/a/\n');
  put(multi, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: { a: { test: 'node ../shared/y.js' } } }));
  commit(multi, 'ws');
  const a = initGit(path.join(multi, 'a'));
  put(a, 'x.js', 'x\n');
  commit(a, 'a');
  put(multi, '.compass/T-1/spec.md', SPEC({ scope: 'a/' }));
  const m = testCommand({ cwd: multi, taskId: 'T-1' });
  assert.equal(m.exitCode, 1, m.output);
  assert.doesNotMatch(m.output, /chạy trong/);
  assert.doesNotMatch(m.output, /shared/);
});

test('CP-124-S3 a remote name starting with "-" is not fetched, and a note says why', () => {
  const { root, bare } = withUpstream();
  git(root, 'config', 'remote.-evil.url', bare);
  git(root, 'config', 'branch.main.remote', '-evil');
  const r = pre(root);
  assert.equal(r.exitCode, 0, r.output);
  assert.match(r.output, /^ℹ Không fetch: .*mở đầu bằng "-"/m);
});

// ---------------------------------------------------------------- Performance

test('CP-124-P1 a fetch with nothing new adds under 3 s to preflight', () => {
  const { root } = withUpstream();
  withinBudget({ run: () => pre(root), budgetMs: 3000, label: 'preflight có fetch' });
});

test('CP-124-P2 extracting IDs from 20,000 lines with the wider matching stays under 2 s', () => {
  const lines = [];
  for (let i = 0; i < 20000; i++) lines.push(`✔ Suite ${i} T-${i % 50}-H${i % 7} title ${i} (1ms)`);
  lines.push('✔ Login T-1-H1 x (1ms)');
  const text = lines.join('\n');
  withinBudget({ run: () => ids(text, ['H1']), budgetMs: 2000, label: 'trích ID 20.000 dòng' });
});

test('CP-124-P3 ten in-scope repos whose fetches fail fast add under 10 s to the same preflight without fetch', () => {
  const root = initGit(tempDir('compass-cp124p3-'));
  const names = Array.from({ length: 10 }, (_, i) => `r${i}`);
  put(root, '.gitignore', names.map((n) => `/${n}/`).join('\n') + '\n');
  put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', repos: Object.fromEntries(names.map((n) => [n, { test: 'node -e 0' }])) }));
  commit(root, 'ws');
  for (const n of names) {
    const d = initGit(path.join(root, n));
    put(d, 'x.js', 'x\n');
    commit(d, n);
    git(d, 'remote', 'add', 'origin', path.join(root, 'missing', `${n}.git`));
    git(d, 'config', 'branch.main.remote', 'origin');
    git(d, 'config', 'branch.main.merge', 'refs/heads/main');
  }
  put(root, '.compass/T-1/spec.md', SPEC({ scope: names.map((n) => `${n}/`).join(', ') }));
  // Chênh lệch giữa có và không fetch, lần nhanh nhất mỗi bên: preflight 10 repo vốn đã tốn hàng chục
  // giây cho claim check và diff, nên đo thẳng tổng thời gian là đo việc khác.
  const config = (fetch) => put(root, '.compass/config.json', JSON.stringify({ test: 'node -e 0', preflightFetch: fetch, repos: Object.fromEntries(names.map((n) => [n, { test: 'node -e 0' }])) }));
  // Nhãn 1 là không fetch, 4 là có fetch (nhãn, không phải cỡ).
  const result = measureGrowth({ run: (n) => { config(n === 4); assert.equal(pre(root).exitCode, 0); }, small: 1, large: 4, pairs: 2, warmup: 0 });
  const extra = Math.min(...result.large) - Math.min(...result.small);
  assert.ok(extra < 10000, `10 lần fetch lỗi thêm ${Math.round(extra)} ms`);
});
