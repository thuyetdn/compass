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
import { walk, SKIPPED, isOwnTop, hashFileInto, MAX_READ_BYTES } from './source-hash.mjs';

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
function listGitIds(root, dir, out, seen, outside) {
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
  const ignored = split0(gitOut(dir, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']) ?? '');
  const rel = (name) => path.relative(root, path.join(dir, name));
  const toHash = [];
  const take = (name, blob) => {
    if (SKIPPED(name)) return;
    const full = path.join(dir, name);
    if (outside(full)) return;
    // File thường đã theo dõi mà git không báo đổi hay xoá thì còn trên đĩa và khớp index: khỏi
    // `lstat`, bước tốn nhất khi repo có hàng nghìn file. `.env` vẫn cần kích thước.
    if (blob !== null && !changed.has(name) && !SECRET_FILE.test(name)) {
      out.push({ rel: rel(name), id: `git:${blob}` });
      return;
    }
    let stats;
    try { stats = lstatSync(full); } catch { return; }
    if (stats.isDirectory()) {
      nestedIds(root, full, out, seen, outside);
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
    const m = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]*)$/.exec(line);
    if (!m) continue;
    const [, mode, blob, stage, name] = m;
    if (done.has(name)) continue; // xung đột merge có nhiều stage: stage khác 0 coi như đã đổi
    done.add(name);
    // Symlink (120000) và repo lồng (160000) để đĩa quyết, như `hashSource`: symlink thật bị bỏ ở
    // `!stats.isFile()`, còn checkout `core.symlinks=false` (Windows) ghi nó thành file thường thì băm.
    take(name, mode === '120000' || mode === '160000' || stage !== '0' ? null : blob);
  }
  for (const entry of new Set(otherNames)) {
    const name = entry.replace(/\/$/, '');
    if (!done.has(name)) take(name, null);
  }
  for (const entry of ignored) {
    if (entry.endsWith('/') || SKIPPED(entry) || !SECRET_FILE.test(entry)) continue;
    const full = path.join(dir, entry);
    if (outside(full)) continue;
    try {
      const stats = lstatSync(full);
      if (stats.isFile()) out.push({ rel: rel(entry), id: `secret:${stats.size}` });
    } catch { /* đã mất */ }
  }

  // Một tiến trình cho mọi file cần băm. `hash-object` theo đường dẫn áp cùng bộ lọc (autocrlf)
  // với index, nên file chỉ đổi mtime cho lại đúng blob id của index.
  // `--stdin-paths` đọc đường dẫn tính từ đỉnh repo, không từ thư mục chạy: gốc Compass là thư mục
  // con thì phải gắn tiền tố của nó, không thì git báo không mở được file.
  const prefix = toHash.length ? gitOut(dir, ['rev-parse', '--show-prefix']) : '';
  if (toHash.length && prefix !== null) {
    const top = prefix.trim();
    const ids = gitOut(dir, ['hash-object', '--stdin-paths'], toHash.map((t) => `${top}${t.name}`).join('\n') + '\n');
    const list = ids === null ? [] : ids.split('\n').filter(Boolean);
    const ok = list.length === toHash.length && list.every((id) => /^[0-9a-f]{40,64}$/.test(id));
    if (ok) toHash.forEach((t, i) => { t.entry.id = `git:${list[i]}`; });
  }
  return true;
}

// Repo lồng có git riêng, hay submodule: liệt kê bằng git của nó; git hỏng thì đi cây, đọc nội
// dung. Worktree liên kết thì bỏ (CP-60).
function nestedIds(root, dir, out, seen, outside) {
  if (seen.has(dir) || isLinkedWorktree(dir)) return;
  seen.add(dir);
  if (isOwnTop(dir) && listGitIds(root, dir, out, seen, outside)) return;
  const files = [];
  walk(root, dir, files);
  for (const rel of files) if (!outside(path.join(root, rel))) out.push({ rel, id: null });
}

// Repo khai trong config mà git của gốc ignore: git của gốc không liệt kê chúng (CP-117).
function declaredIds(root, config, out, seen, outside) {
  const repos = config?.repos;
  if (typeof repos !== 'object' || repos === null || Array.isArray(repos)) return;
  for (const [name, own] of Object.entries(repos)) {
    const where = repoDir(root, name, own);
    if (where.error || where.dir === root || !existsSync(path.join(where.dir, '.git'))) continue;
    if (SKIPPED(posixRel(root, where.dir))) continue;
    if (outside(where.dir)) continue;
    nestedIds(root, where.dir, out, seen, outside);
  }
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
function outsideOf(scope) {
  if (!scope) return () => false;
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

function listEntries(root, config, scope) {
  const outside = outsideOf(scope);
  const out = [];
  const seen = new Set([root]);
  if (listGitIds(root, root, out, seen, outside)) {
    declaredIds(root, config, out, seen, outside);
    return out;
  }
  const files = [];
  walk(root, root, files);
  return files.filter((rel) => !outside(path.join(root, rel))).map((rel) => ({ rel, id: null }));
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
