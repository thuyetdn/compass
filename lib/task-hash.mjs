import { lstatSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { SECRET_FILE } from './secrets-scan.mjs';
import { isLinkedWorktree } from './worktree.mjs';
import { configPath, specPath } from './paths.mjs';
import { repoDir, isInside } from './repos.mjs';
import { parseSpec } from './spec-parser.mjs';
import { parseScopePaths } from './review-brief.mjs';
import { linkGuard } from './git-files.mjs';
import { walk, SKIPPED, hashFileInto, MAX_READ_BYTES } from './source-hash.mjs';

// Mã băm nguồn của một task (CP-120, issue #10 mục 1–3). Mọi bản ghi gate, `done`, review và
// preflight so giá trị này, không so `hashSource(root)`:
//   - chỉ phủ repo trong Phạm vi và file không thuộc repo khai nào;
//   - trong git, file khớp index góp blob id của index, chỉ file đã đổi hay chưa theo dõi mới được
//     git băm lại (`hash-object`) — không đọc lại hàng nghìn file mỗi gate;
//   - phủ thêm file trong `.compass/` mà lệnh test của task nhắc tới bằng đường dẫn.
// Ngoài git, không khai repo, lệnh test không nhắc file nào trong `.compass/`: giá trị bằng đúng
// `hashSource(root)`.

// Lệnh git trong `dir`. Không bao giờ ghi index: `--no-optional-locks` cấm `ls-files -m` hay
// `status` làm mới stat trong index của người dùng. Null khi git lỗi.
function gitOut(dir, args, input) {
  try {
    return execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 200_000_000,
      input,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

const split0 = (text) => text.split('\0').filter(Boolean);

// File git biết dưới `dir`, cùng tập với `hashSource` (CP-117), mỗi file một mục `{ rel, id }`.
// `id` là chuỗi góp vào mã băm thay cho nội dung (`git:<blob>`, `secret:<cỡ>`, `size:<cỡ>`), hay
// null khi phải đọc nội dung như `hashSource`. `outside(full)` loại file và thư mục ngoài phạm vi
// trước khi đi vào. Trả false khi git không liệt kê được `dir`; người gọi đi cây thay thế.
// `opts.nested`: `dir` phải là đỉnh của chính git của nó — một `.git` hỏng làm git đi lên git cha và
// liệt kê file theo index của git cha. `opts.secrets`: liệt kê thêm `.env` bị ignore (mã băm cần,
// gate knowledge thì không, vì nó chỉ đọc file nguồn).
function listGitIds(root, dir, out, seen, outside, opts) {
  // Repo lồng phải là đỉnh của git của nó. Gốc thì không hỏi: mỗi lần spawn git tốn vài chục ms.
  if (opts.nested && gitOut(dir, ['rev-parse', '--show-prefix'])?.trim() !== '') return false;
  // Một tiến trình cho hai danh sách, phân biệt bằng nhãn của `-v`: `?` chưa theo dõi mà không bị
  // ignore, còn lại là file trong index kèm blob id. Trên Windows mỗi lần spawn git tốn vài chục ms,
  // nhiều hơn phần việc của nó. File đổi hay xoá so với index lấy bằng `diff-files`: `ls-files -m`
  // cho cùng danh sách mà chậm gấp năm trên 3.000 file (đo: 120 ms so với 23 ms).
  // `-v`, không phải `-t`: file assume-unchanged mang nhãn chữ thường, `-t` in nó là `H` như mọi file
  // khớp index, và `diff-files` cũng bỏ qua nó. `--relative`: không có nó `diff-files` nêu đường dẫn
  // từ đỉnh repo, còn `ls-files` từ thư mục chạy, nên gốc Compass là thư mục con thì không khớp gì.
  const listed = gitOut(dir, ['ls-files', '-z', '-v', '-s', '-c', '-o', '--exclude-standard']);
  const dirty = listed === null ? null : gitOut(dir, ['diff-files', '--relative', '--name-only', '-z']);
  if (listed === null || dirty === null) return false;
  const changed = new Set(split0(dirty));
  const stagedLines = [];
  const otherNames = [];
  for (const item of split0(listed)) {
    const tag = item[0];
    const rest = item.slice(2);
    if (tag === '?') {
      otherNames.push(rest);
      continue;
    }
    stagedLines.push(rest);
    // Nhãn khác `H` (skip-worktree, assume-unchanged, chưa merge): không tin là khớp đĩa.
    if (tag !== 'H') {
      const tab = rest.indexOf('\t');
      if (tab >= 0) changed.add(rest.slice(tab + 1));
    }
  }
  const ignored = opts.secrets
    ? split0(gitOut(dir, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']) ?? '')
    : [];
  // Đường dẫn tính từ gốc, dạng của hệ điều hành như `hashSource`. Tiền tố tính một lần: gọi
  // `path.relative` cho từng file trong repo hàng nghìn file tốn hơn cả một lần spawn git.
  const base = path.relative(root, dir);
  const native = path.sep === '/' ? (name) => name : (name) => name.replaceAll('/', path.sep);
  const rel = base ? (name) => base + path.sep + native(name) : native;
  const scoped = outside !== WHOLE_ROOT;
  const toHash = [];
  const take = (name, blob) => {
    if (SKIPPED(name)) return;
    if (scoped && outside(path.join(dir, name))) return;
    // File thường đã theo dõi mà git không báo đổi hay xoá thì còn trên đĩa và khớp index: khỏi
    // `lstat`, bước tốn nhất khi repo có hàng nghìn file. `.env` vẫn cần kích thước.
    if (blob !== null && !changed.has(name) && !SECRET_FILE.test(name)) {
      out.push({ rel: rel(name), id: `git:${blob}` });
      return;
    }
    const full = path.join(dir, name);
    let stats;
    try { stats = lstatSync(full); } catch { return; }
    if (stats.isDirectory()) {
      nestedIds(root, full, out, seen, outside, opts);
      return;
    }
    if (!stats.isFile()) return;
    const entry = { rel: rel(name), id: null };
    // `.env` theo kích thước, kể cả khi git theo dõi nó: blob id là hàm của nội dung (CP-40).
    if (SECRET_FILE.test(name)) entry.id = `secret:${stats.size}`;
    else if (blob !== null && !changed.has(name)) entry.id = `git:${blob}`;
    else if (stats.size > MAX_READ_BYTES) entry.id = `size:${stats.size}`;
    // Tên có xuống dòng không đi qua `--stdin-paths` được: đọc nội dung như `hashSource`.
    else if (!name.includes('\n')) toHash.push({ entry, name });
    out.push(entry);
  };

  const done = new Set();
  for (const line of stagedLines) {
    // `<mode> <blob> <stage>\t<tên>`; tách bằng vị trí, không bằng regex, vì có hàng nghìn dòng.
    const tab = line.indexOf('\t');
    const sp1 = line.indexOf(' ');
    const sp2 = line.indexOf(' ', sp1 + 1);
    if (tab < 0 || sp1 < 0 || sp2 < 0 || sp2 > tab) continue;
    const mode = line.slice(0, sp1);
    const blob = line.slice(sp1 + 1, sp2);
    const stage = line.slice(sp2 + 1, tab);
    const name = line.slice(tab + 1);
    if (done.has(name)) continue; // xung đột merge có nhiều stage: stage khác 0 coi như đã đổi
    done.add(name);
    // Symlink (120000) và repo lồng (160000) để đĩa quyết, như `hashSource`: symlink thật bị bỏ ở
    // `!stats.isFile()`, còn checkout `core.symlinks=false` (Windows) ghi nó thành file thường thì băm.
    take(name, mode === '120000' || mode === '160000' || stage !== '0' ? null : blob);
  }
  // File chưa theo dõi nằm sau một thư mục symlink hay junction không phải file của repo: git for
  // Windows đi xuyên junction và liệt kê file ở chỗ khác (issue #5). Bỏ, như brief soi code bỏ.
  const linked = linkGuard(dir);
  for (const entry of new Set(otherNames)) {
    const name = entry.replace(/\/$/, '');
    if (!done.has(name) && !linked(name)) take(name, null);
  }
  for (const entry of ignored) {
    if (entry.endsWith('/') || SKIPPED(entry) || !SECRET_FILE.test(entry) || linked(entry)) continue;
    const full = path.join(dir, entry);
    if (outside(full)) continue;
    try {
      const stats = lstatSync(full);
      if (stats.isFile()) out.push({ rel: rel(entry), id: `secret:${stats.size}` });
    } catch { /* đã mất */ }
  }

  // Một tiến trình cho mọi file cần băm. `hash-object` theo đường dẫn áp cùng bộ lọc (autocrlf)
  // với index, nên file chỉ đổi mtime cho lại đúng blob id của index.
  // `--stdin-paths` đọc đường dẫn tương đối tính từ đỉnh repo, không từ thư mục chạy: gốc Compass là
  // thư mục con thì tên tương đối không mở được. Đường dẫn tuyệt đối thì đúng ở mọi chỗ, nhưng phải
  // dùng `/`: với `\` của Windows, git bỏ qua mẫu `.gitattributes` có `/` và `.gitattributes` ở thư mục
  // con, nên một file `-text` bị đổi CRLF và mang blob id khác index (F1 vòng 1 của CP-121).
  if (toHash.length) {
    const abs = (name) => path.join(dir, name).split(path.sep).join('/');
    const ids = gitOut(dir, ['hash-object', '--stdin-paths'], toHash.map((t) => abs(t.name)).join('\n') + '\n');
    const list = ids === null ? [] : ids.split('\n').filter(Boolean);
    const ok = list.length === toHash.length && list.every((id) => /^[0-9a-f]{40,64}$/.test(id));
    if (ok) toHash.forEach((t, i) => { t.entry.id = `git:${list[i]}`; });
  }
  return true;
}

// Repo lồng có git riêng, hay submodule: liệt kê bằng git của nó; git hỏng thì đi cây, đọc nội
// dung. Worktree liên kết thì bỏ (CP-60).
function nestedIds(root, dir, out, seen, outside, opts) {
  if (seen.has(dir) || isLinkedWorktree(dir)) return;
  seen.add(dir);
  if (listGitIds(root, dir, out, seen, outside, { ...opts, nested: true })) return;
  const files = [];
  walk(root, dir, files);
  for (const rel of files) if (!outside(path.join(root, rel))) out.push({ rel, id: null });
}

// Repo khai trong config có git riêng, trong gốc, không nằm dưới thư mục bị bỏ qua và không ngoài phạm vi.
function ownGitRepos(root, config, outside) {
  const repos = config?.repos;
  if (typeof repos !== 'object' || repos === null || Array.isArray(repos)) return [];
  const dirs = [];
  for (const [name, own] of Object.entries(repos)) {
    const where = repoDir(root, name, own);
    if (where.error || where.dir === root || !existsSync(path.join(where.dir, '.git'))) continue;
    if (SKIPPED(posixRel(root, where.dir))) continue;
    if (outside(where.dir)) continue;
    dirs.push(where.dir);
  }
  return dirs;
}

// Repo khai trong config mà git của gốc ignore: git của gốc không liệt kê chúng (CP-117).
function declaredIds(root, config, out, seen, outside, opts) {
  for (const dir of ownGitRepos(root, config, outside)) nestedIds(root, dir, out, seen, outside, opts);
}

const posixRel = (root, full) => path.relative(root, full).split(path.sep).join('/');

// Phạm vi của task theo repo. Null khi phải băm cả gốc: không khai repo, không đọc được spec hay
// config, Phạm vi trống, có mục tuyệt đối hay `..`, lời khai repo hỏng, hay Phạm vi không khớp repo
// nào. Nghi ngờ thì băm rộng: rộng quá tốn một lần chạy lại, hẹp quá giấu một thay đổi.
function taskScope(root, config, spec) {
  if (!config || config.repos === undefined || !spec) return null;
  const repos = config.repos;
  if (typeof repos !== 'object' || repos === null || Array.isArray(repos)) return null;
  const { paths, rejected } = parseScopePaths(spec.scope);
  if (rejected.length || !paths.length) return null;
  const declared = [];
  for (const [name, own] of Object.entries(repos)) {
    const where = repoDir(root, name, own);
    if (where.error) return null;
    const rel = posixRel(root, where.dir);
    // Cùng luật với `reposForScope`: đúng tên, hay mở đầu bằng `<tên>/`; nhận cả đường dẫn khai.
    // Repo trong phạm vi là repo gate test chạy: `tools/pm/` chọn cả `tools` lẫn `tools/pm`, vì gate
    // test chạy cả hai (F3 của CP-120). Bằng chứng phải phủ đúng code mà lần chạy đó đã đo.
    const names = (p) => p === name || p.startsWith(`${name}/`) || p === rel || p.startsWith(`${rel}/`);
    declared.push({ name, dir: where.dir, inScope: paths.some(names) });
  }
  if (!declared.some((d) => d.inScope)) return null;
  // Sâu nhất trước: một file thuộc repo đầu tiên trong danh sách chứa nó. Phạm vi `tools/` thì file
  // của `tools/pm` lồng bên trong thuộc `tools/pm`, nằm ngoài.
  declared.sort((a, b) => b.dir.length - a.dir.length);
  return { declared };
}

// Ngoài phạm vi: repo khai sâu nhất chứa nó nằm ngoài Phạm vi, và nó không chứa repo nào trong
// Phạm vi (đi vào `tools` để tới `tools/pm`). File không thuộc repo nào luôn được băm.
const WHOLE_ROOT = () => false;
function outsideOf(scope) {
  if (!scope) return WHOLE_ROOT;
  return (full) => {
    const owner = scope.declared.find((d) => isInside(d.dir, full));
    if (!owner || owner.inScope) return false;
    return !scope.declared.some((d) => d.inScope && isInside(full, d.dir));
  };
}

// Lệnh test mà gate test chạy cho task, kèm thư mục chạy, chọn như `commands/test.mjs`: một repo
// thì `Lệnh test:` rồi `test` ở gốc; nhiều repo thì mỗi repo trong Phạm vi lấy `test` riêng, rồi
// `Lệnh test:`, rồi `test` chung, chạy trong thư mục của repo.
function testCommands(root, config, spec, scope) {
  const repos = config?.repos;
  if (typeof repos !== 'object' || repos === null || Array.isArray(repos)) {
    const cmd = spec?.testCommand ?? config?.test;
    return typeof cmd === 'string' ? [{ cmd, cwd: root }] : [];
  }
  const list = [];
  for (const [name, own] of Object.entries(repos)) {
    const where = repoDir(root, name, own);
    if (where.error) continue;
    if (scope && !scope.declared.find((d) => d.name === name)?.inScope) continue;
    const cmd = own?.test ?? spec?.testCommand ?? config.test;
    if (typeof cmd === 'string') list.push({ cmd, cwd: where.dir });
  }
  return list;
}

// Trạng thái Compass không bao giờ vào mã băm, kể cả khi lệnh test nhắc tới: bản ghi gate,
// findings, brief, dữ liệu query, salt.
const STATE_DIRS = new Set(['evidence', 'review', 'data']);
const STATE_FILES = new Set(['review-brief.md', '.salt']);
const isState = (rel) => {
  const segs = rel.split('/');
  return segs.some((s) => STATE_DIRS.has(s)) || STATE_FILES.has(segs[segs.length - 1]);
};

// File trong `.compass/` mà lệnh test nhắc tới bằng đường dẫn: token tách theo khoảng trắng, bỏ
// nháy, tính từ thư mục chạy lệnh; thư mục thì lấy mọi file bên trong. Token ra ngoài `.compass/`
// thì bỏ, không bao giờ đọc. Không đi theo symlink.
function testScripts(root, commands) {
  const compass = path.join(root, '.compass');
  const found = new Set();
  const add = (full) => {
    const rel = posixRel(root, full);
    if (full === compass || !isInside(compass, full) || isState(rel)) return;
    let stats;
    try { stats = lstatSync(full); } catch { return; }
    if (stats.isFile()) {
      found.add(rel);
      return;
    }
    if (!stats.isDirectory()) return;
    let entries;
    try { entries = readdirSync(full); } catch { return; }
    for (const name of entries) add(path.join(full, name));
  };
  for (const { cmd, cwd } of commands) {
    for (const raw of cmd.split(/\s+/)) {
      const token = raw.replace(/^['"]+|['"]+$/g, '');
      if (token === '' || token.startsWith('-')) continue;
      add(path.resolve(cwd, token));
    }
  }
  return [...found].sort();
}

function listEntries(root, config, scope, { secrets = true } = {}) {
  const opts = { secrets, nested: false };
  const outside = outsideOf(scope);
  const out = [];
  const seen = new Set([root]);
  if (listGitIds(root, root, out, seen, outside, opts)) {
    declaredIds(root, config, out, seen, outside, opts);
    return out;
  }
  // Gốc không có git (CP-135): repo khai có git riêng liệt kê bằng git của nó, phần còn lại đi cây như cũ.
  const own = ownGitRepos(root, config, outside);
  const files = [];
  walk(root, root, files, own.length ? new Set(own.map((d) => path.resolve(d))) : null);
  const entries = files.filter((rel) => !outside(path.join(root, rel))).map((rel) => ({ rel, id: null }));
  for (const dir of own) nestedIds(root, dir, entries, seen, outside, opts);
  return entries;
}

// Cùng thứ tự và cùng dạng với `hashSource`: mục `id: null` góp nội dung y như ở đó, nên ngoài git
// giá trị trùng từng byte. Mục có `id` góp chuỗi đó, mở đầu bằng \u0001 để không trùng nội dung file.
function digestOf(root, entries, scripts) {
  const digest = createHash('sha256');
  const rels = entries.map((e) => e.rel);
  const byRel = new Map(entries.map((e) => [e.rel, e.id]));
  for (const rel of [...new Set(rels)].sort()) {
    digest.update(rel.split(path.sep).join('/'));
    digest.update('\0');
    const id = byRel.get(rel);
    if (id !== null) digest.update(`\u0001${id}`);
    else hashFileInto(digest, path.join(root, rel), rel);
    digest.update('\0');
  }
  for (const rel of scripts) {
    digest.update(`\u0001script:${rel}`);
    digest.update('\0');
    hashFileInto(digest, path.join(root, rel), rel);
    digest.update('\0');
  }
  return 'sha256:' + digest.digest('hex');
}

// Phiên băm của `compass check`: mọi gate trong một lượt ghi cùng một giá trị, băm một lần.
let session = null;
export function beginHashSession() {
  session = new Map();
}
export function endHashSession() {
  session = null;
}

export function taskSourceHash(root, taskId) {
  const key = `${root}\0${taskId}`;
  if (session?.has(key)) return session.get(key);
  let config = null;
  try { config = JSON.parse(readFileSync(configPath(root), 'utf8')); } catch { config = null; }
  let spec = null;
  try { spec = parseSpec(readFileSync(specPath(root, taskId), 'utf8')); } catch { spec = null; }
  const scope = taskScope(root, config, spec);
  const value = digestOf(root, listEntries(root, config, scope), testScripts(root, testCommands(root, config, spec, scope)));
  session?.set(key, value);
  return value;
}

// Cho gate `knowledge` (CP-121): file nguồn dưới gốc, cùng cách liệt kê và cùng `id` với mã băm của
// task. `rel` theo dạng posix; `id` null là file phải đọc nội dung (ngoài git, hay git hỏng).
// Không có `taskId` (`--sync`, hay gọi không kèm task) thì liệt kê cả gốc. Có thì, khi phạm vi thu hẹp
// được, repo ngoài Phạm vi không được liệt kê hay đọc: mỗi repo tốn khoảng ba lần gọi git.
//   { entries, outside: (rel) => bool | null, skipped: số repo khai bị bỏ qua }
export function listSourceIds(root, taskId = null) {
  let config = null;
  try { config = JSON.parse(readFileSync(configPath(root), 'utf8')); } catch { config = null; }
  let scope = null;
  if (taskId) {
    let spec = null;
    try { spec = parseSpec(readFileSync(specPath(root, taskId), 'utf8')); } catch { spec = null; }
    scope = taskScope(root, config, spec);
  }
  const entries = listEntries(root, config, scope, { secrets: false })
    .map(({ rel, id }) => ({ rel: rel.split(path.sep).join('/'), id }));
  if (!scope) return { entries, outside: null, skipped: 0 };
  const outside = outsideOf(scope);
  const skipped = scope.declared.filter((d) => !d.inScope && existsSync(d.dir) && outside(d.dir)).length;
  return { entries, outside: (rel) => outside(path.join(root, rel)), skipped };
}
