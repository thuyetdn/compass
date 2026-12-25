import { lstatSync, readdirSync, readFileSync, realpathSync, statSync, existsSync } from 'node:fs';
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
import { hashExcluder } from './hash-exclude.mjs';
import { changedFiles, writeSourceFiles } from './source-files.mjs';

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
  // `tracked`: git đang theo dõi file này, nên `hashExclude` không bao giờ loại nó.
  const take = (name, blob, tracked) => {
    if (scoped && outside(path.join(dir, name))) return;
    if (SKIPPED(name)) {
      if (!name.split('/').some((s) => NOT_CODE.has(s))) opts.unseen?.files.push(rel(name));
      return;
    }
    // File thường đã theo dõi mà git không báo đổi hay xoá thì còn trên đĩa và khớp index: khỏi
    // `lstat`, bước tốn nhất khi repo có hàng nghìn file. `.env` vẫn cần kích thước.
    if (blob !== null && !changed.has(name) && !SECRET_FILE.test(name)) {
      out.push({ rel: rel(name), id: `git:${blob}`, tracked });
      return;
    }
    const full = path.join(dir, name);
    let stats;
    try { stats = lstatSync(full); } catch { return; }
    if (stats.isDirectory()) {
      nestedIds(root, full, out, seen, outside, opts);
      return;
    }
    if (stats.isSymbolicLink()) unseenLink(dir, full, rel(name), opts.unseen);
    if (!stats.isFile()) return;
    const entry = { rel: rel(name), id: null, tracked };
    // `.env` theo kích thước, kể cả khi git theo dõi nó: blob id là hàm của nội dung (CP-40).
    if (SECRET_FILE.test(name)) entry.id = `secret:${stats.size}`;
    else if (blob !== null && !changed.has(name)) entry.id = `git:${blob}`;
    else if (stats.size > MAX_READ_BYTES) {
      entry.id = `size:${stats.size}`;
      opts.unseen?.files.push(entry.rel);
    }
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
    take(name, mode === '120000' || mode === '160000' || stage !== '0' ? null : blob, true);
  }
  // File chưa theo dõi nằm sau một thư mục symlink hay junction không phải file của repo: git for
  // Windows đi xuyên junction và liệt kê file ở chỗ khác (issue #5). Bỏ, như brief soi code bỏ.
  const linked = linkGuard(dir);
  for (const entry of new Set(otherNames)) {
    const name = entry.replace(/\/$/, '');
    if (!done.has(name) && !linked(name)) take(name, null, false);
  }
  for (const entry of ignored) {
    if (entry.endsWith('/') || SKIPPED(entry) || !SECRET_FILE.test(entry) || linked(entry)) continue;
    const full = path.join(dir, entry);
    if (outside(full)) continue;
    try {
      const stats = lstatSync(full);
      if (stats.isFile()) out.push({ rel: rel(entry), id: `secret:${stats.size}` });
      else if (stats.isSymbolicLink()) opts.unseen?.files.push(rel(entry));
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

// Thư mục bị mã băm bỏ qua mà cũng không phải code của dự án: gói đã cài, và thứ chính Compass ghi ra.
const NOT_CODE = new Set(['node_modules', '.git', '.compass', '.knowledge']);

// Mã băm không đi theo symlink. Link tới file thì người gọi xem file đích; link tới thư mục trong cùng repo thì
// thư mục đó đã được liệt kê; link tới thư mục nơi khác thì không biết bên trong có gì đổi.
function unseenLink(dir, full, rel, unseen) {
  if (!unseen) return;
  try {
    if (!statSync(full).isDirectory()) unseen.files.push(rel);
    else if (!isInside(realpathSync(dir), realpathSync(full))) unseen.blind = true;
  } catch { /* link gãy: không có gì sau nó */ }
}

// Repo khai trong phạm vi mà mã băm không đọc: worktree liên kết (CP-60), hay nằm dưới thư mục bị bỏ qua.
function unreadRepo(root, config, outside) {
  return Object.entries(isPlainObject(config?.repos) ? config.repos : {}).some(([name, own]) => {
    const where = repoDir(root, name, own);
    if (where.error || where.dir === root || !existsSync(where.dir) || outside(where.dir)) return false;
    return SKIPPED(posixRel(root, where.dir)) || isLinkedWorktree(where.dir);
  });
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

// `(rel) => bool`: file có thuộc Phạm vi của task không, cho `hashExclude`. Phạm vi trống, có mục bị từ chối, hay
// không đọc được spec thì file nào cũng có thể là của task. Mục có glob thì lấy phần trước ký tự glob đầu tiên, và
// so không phân biệt hoa thường: rộng quá chỉ tốn một lần chạy lại. Mục không giống một đường dẫn mà cũng không có
// trên đĩa (`x — ghi chú`, `a; b`, `{a`, nháy ngược) thì không biết nó nói file nào: coi như không đọc được.
const PLAIN_PATH = /^[\p{L}\p{N}\p{M}._@+~$#=\-/[\]]*$/u;
const GLOB_CHAR = /[*?[]/;
function scopeTest(root, config, spec) {
  const { paths, rejected } = parseScopePaths(spec?.scope);
  if (rejected.length || !paths.length) return () => true;
  const norm = (p) => p.normalize('NFC').toLowerCase();
  const repos = [];
  for (const [name, own] of Object.entries(isPlainObject(config?.repos) ? config.repos : {})) {
    const where = repoDir(root, name, own);
    if (where.error) return () => true;
    repos.push([name, posixRel(root, where.dir)]);
  }
  const fixedOf = (p) => { const at = p.search(GLOB_CHAR); return at < 0 ? p : p.slice(0, at); };
  const readable = (p) => existsSync(path.join(root, p))
    || ((PLAIN_PATH.test(fixedOf(p)) || existsSync(path.join(root, fixedOf(p)))) && PLAIN_PATH.test(p.slice(fixedOf(p).length).replace(/[*?]/g, '')));
  const wanted = [];
  for (const entry of paths) {
    const p = path.posix.normalize(entry);
    // Phạm vi viết được theo tên repo khai, và tên đó có thể khác thư mục của repo.
    const ways = [p, ...repos.filter(([name]) => p === name || p.startsWith(`${name}/`)).map(([name, dir]) => path.posix.normalize(`${dir || '.'}${p.slice(name.length)}`))];
    if (ways.includes('.') || !ways.some(readable)) return () => true;
    wanted.push(...ways);
  }
  const tests = wanted.map((p) => {
    if (GLOB_CHAR.test(p)) return (rel) => rel.startsWith(norm(fixedOf(p)));
    return (rel) => rel === norm(p) || rel.startsWith(`${norm(p)}/`);
  });
  return (rel) => tests.some((t) => t(norm(rel)));
}
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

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

// `unseen` (nếu có) nhận thứ thuộc task mà mã băm không thấy nội dung: `files` là các file còn xem được cỡ và
// mtime, `blind` là có chỗ không xem được gì.
function listEntries(root, config, scope, { secrets = true, unseen = null } = {}) {
  const opts = { secrets, unseen, nested: false };
  const outside = outsideOf(scope);
  if (unseen && unreadRepo(root, config, outside)) unseen.blind = true;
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
  return taskSource(root, taskId).hash;
}

// Lần tính gần nhất của mỗi task: `noteSource` ghi danh sách file mà không phải băm lại.
const latest = new Map();

function taskSource(root, taskId) {
  const key = `${root}\0${taskId}`;
  if (session?.has(key)) return session.get(key);
  let config = null;
  try { config = JSON.parse(readFileSync(configPath(root), 'utf8')); } catch { config = null; }
  let spec = null;
  try { spec = parseSpec(readFileSync(specPath(root, taskId), 'utf8')); } catch { spec = null; }
  const scope = taskScope(root, config, spec);
  const unseen = { blind: false, files: [] };
  const listed = listEntries(root, config, scope, { unseen });
  const inScope = scopeTest(root, config, spec);
  const excludes = hashExcluder(config, inScope);
  const excluded = [];
  const entries = excludes === null ? listed : listed.filter((e) => {
    const rel = e.rel.split(path.sep).join('/');
    if (!excludes(rel, e.tracked === true)) return true;
    excluded.push(rel);
    return false;
  });
  const scripts = testScripts(root, testCommands(root, config, spec, scope));
  const value = { hash: digestOf(root, entries, scripts), entries, scripts, excluded: excluded.sort(), inScope, unseen };
  session?.set(key, value);
  latest.set(key, value);
  return value;
}

// Hai hàm dưới chỉ để in ra, và người gọi vừa tính mã băm xong: dùng lại lần tính đó.
const lastSource = (root, taskId) => latest.get(`${root}\0${taskId}`) ?? taskSource(root, taskId);

// File `hashExclude` đang loại khỏi mã băm của task, và câu `done` in ra về chúng (rỗng khi không có file nào).
export const excludedFiles = (root, taskId) => lastSource(root, taskId).excluded;
export function excludedText(root, taskId) {
  const list = excludedFiles(root, taskId);
  return list.length ? `${list.length} file ngoài Phạm vi không nằm trong mã băm nguồn vì "hashExclude": ${firstOf(list)}.` : '';
}

// Cho `runEnvStamp`: file thuộc task mà mã băm không thấy hết nội dung (`.env` chỉ giữ cỡ, link, file rất lớn, file
// trong `build/`…), thư mục có gói cài riêng, và `blind` khi có code không cách nào biết đã đổi hay chưa.
export function unseenBySource(root, taskId) {
  const { entries, unseen } = taskSource(root, taskId);
  const posix = entries.map((e) => e.rel.split(path.sep).join('/'));
  return {
    blind: unseen.blind,
    files: [...new Set([...posix.filter((rel) => SECRET_FILE.test(rel)), ...unseen.files])].sort(),
    packageDirs: [...new Set(posix.filter((rel) => /(^|\/)(package|composer)\.json$/.test(rel)).map((rel) => path.posix.dirname(rel)))].sort(),
  };
}

// `{ <đường dẫn>: <dấu> }` của một lần tính. File mà mã băm đọc nội dung không có blob id; cỡ và mtime đủ để
// nêu tên nó, vì danh sách này không quyết gì.
function marksOf(root, { entries, scripts }) {
  const stamp = (rel) => {
    try { const s = lstatSync(path.join(root, rel)); return `${s.size}:${s.mtimeMs}`; } catch { return 'gone'; }
  };
  const marks = {};
  for (const e of entries) marks[e.rel.split(path.sep).join('/')] = e.id === null ? stamp(e.rel) : e.id.slice(0, 16);
  for (const rel of scripts) marks[rel] = stamp(rel);
  return marks;
}

// Gọi khi một gate vừa ghi `hash`: giữ danh sách file đứng sau nó.
const noted = new Map();
export function noteSource(root, taskId, hash) {
  const key = `${root}\0${taskId}`;
  const now = latest.get(key);
  if (!now || now.hash !== hash || noted.get(key) === hash) return;
  noted.set(key, hash);
  writeSourceFiles(root, taskId, hash, marksOf(root, now));
}

// Câu nêu file làm mã băm khác `hash`, bắt đầu bằng khoảng trắng; rỗng khi không biết.
const SHOWN = 5;
const firstOf = (list) => `${list.slice(0, SHOWN).join(', ')}${list.length > SHOWN ? ` và ${list.length - SHOWN} file nữa` : ''}`;
export function sourceChangeText(root, taskId, hash) {
  const now = lastSource(root, taskId);
  const list = changedFiles(root, taskId, hash, marksOf(root, now));
  if (!list || !list.length) return '';
  const tracked = new Set(now.entries.filter((e) => e.tracked).map((e) => e.rel.split(path.sep).join('/')));
  const loose = list.filter((f) => !tracked.has(f) && existsSync(path.join(root, f)));
  // `hashExclude` không loại file trong Phạm vi, nên chỉ khuyên nó cho file nằm ngoài.
  const noGit = (f) => now.entries.some((e) => e.tracked === undefined && e.rel.split(path.sep).join('/') === f);
  const outside = loose.find((f) => !now.inScope(f));
  const advice = outside !== undefined
    ? ` ${outside} không được git theo dõi: nếu công cụ hay test sinh ra nó thì khai vào "hashExclude" trong config.json.`
    : loose.length ? ` ${loose[0]} ${noGit(loose[0])
      ? 'nằm trong Phạm vi và ngoài mọi repo git: nếu công cụ hay test sinh ra nó thì cho nó ghi chỗ khác, hay thu hẹp Phạm vi.'
      : 'không được git theo dõi và nằm trong Phạm vi: nếu công cụ hay test sinh ra nó thì thêm vào .gitignore.'}` : '';
  return ` File đổi: ${firstOf(list)}.${advice}`;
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
