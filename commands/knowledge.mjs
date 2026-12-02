import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { findRoot, specPath, validateTaskId } from '../lib/paths.mjs';
import { renderKnowledgePage } from '../lib/knowledge-page.mjs';
import { scanComponents, SOURCE_EXT } from '../lib/knowledge-scan.mjs';
import { buildIdManifest, compareManifest, compareIds, idsOf } from '../lib/manifest.mjs';
import { listSourceIds } from '../lib/task-hash.mjs';
import { sha256 } from '../lib/hash.mjs';
import { writeGate } from '../lib/gate-store.mjs';
import { hashFile } from '../lib/hash.mjs';
import { pass, fail, hint } from '../lib/report.mjs';
import { taskSourceHash } from '../lib/task-hash.mjs';

const KNOWLEDGE = '.knowledge';
const DERIVED = path.join(KNOWLEDGE, 'derived');
const MANIFEST = path.join(DERIVED, '.manifest');
const COMPONENTS = path.join(DERIVED, 'components.json');
const DECIDED = path.join(KNOWLEDGE, 'decided');
const PAGE = path.join(DERIVED, 'index.html');

// Phiên bản Compass đã quét: manifest của bản khác thì máy quét có thể đã đổi (CP-121). Đọc lúc dùng,
// không lúc nạp module: `package.json` hỏng thì CLI phải còn in được chẩn đoán của nó (CP-77).
const compassVersion = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// File nguồn của gate (CP-121): lấy qua git như mã băm nguồn — theo `.gitignore`, bỏ worktree liên
// kết — rồi chỉ giữ đuôi mà máy quét đọc. Ngoài git thì đi cây.
function sourceEntries(root, taskId = null) {
  const listed = listSourceIds(root, taskId);
  return { ...listed, entries: listed.entries.filter((e) => SOURCE_EXT.has(path.extname(e.rel))) };
}

// Tài liệu người viết, đọc theo thứ tự tên để hai lần chạy ra cùng một trang.
// Thư mục không có thì trả mảng rỗng — dự án chỉ dùng phần máy quét vẫn xem
// được trang.
function readDecided(root) {
  const dir = path.join(root, DECIDED);
  let names;
  try {
    names = readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.md')).sort();
  } catch {
    return [];
  }

  const docs = [];
  for (const name of names) {
    try {
      docs.push({ name, text: readFileSync(path.join(dir, name), 'utf8') });
    } catch {
      // File đọc không được thì bỏ qua: trang thiếu một mục còn hơn không có
      // trang. Gate `knowledge` vẫn là chỗ báo tài liệu hỏng.
    }
  }
  return docs;
}

// `--page`: dựng trang xem bằng trình duyệt từ những gì đã có trên đĩa.
//
// Nó **đọc** `components.json` chứ không quét lại code. Quét lại thì trang có
// thể hiện một tập component khác với tập gate vừa phán — và lúc đó không ai
// biết tin cái nào. Trang cũ hơn code thì `compass knowledge` đã đỏ sẵn để báo.
function pageMode(root) {
  const componentsFile = path.join(root, COMPONENTS);
  let components = {};
  let scanned = true;

  if (existsSync(componentsFile)) {
    try {
      components = JSON.parse(readFileSync(componentsFile, 'utf8'));
    } catch {
      return {
        exitCode: 2,
        output: fail('knowledge', [`${COMPONENTS} không đọc được — JSON hỏng.`, 'Chạy lại: compass knowledge --sync']),
      };
    }
  } else {
    scanned = false;
  }

  const html = renderKnowledgePage({ components, decided: readDecided(root), scanned });

  try {
    mkdirSync(path.join(root, DERIVED), { recursive: true });
    writeFileSync(path.join(root, PAGE), html);
  } catch (err) {
    return { exitCode: 2, output: fail('knowledge', [`Không ghi được ${PAGE}: ${err.message}`]) };
  }

  const count = Object.keys(components).length;
  // Không dùng `pass()` ở đây: nó in "✓ Gate knowledge PASSED", mà `--page`
  // không phán gì và không ghi bản ghi gate nào. Với một công cụ mà cả giá trị
  // nằm ở chỗ "gate xanh là bằng chứng thật", in chữ PASSED cho một thao tác
  // chỉ ghi file đúng là kiểu nhầm lẫn Compass sinh ra để chặn.
  const lines = [`✓ Đã ghi trang xem: ${count} component`];
  if (!scanned) lines.push('', 'Máy quét chưa chạy — trang chỉ có phần tài liệu người viết.');
  lines.push('', hint(`Mở bằng trình duyệt: ${path.join(root, PAGE)}`));
  return { exitCode: 0, output: lines.join('\n') };
}

function readManifest(root) {
  const file = path.join(root, MANIFEST);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { broken: true }; // corrupt reads as stale, never as fresh
  }
}

function writeDerived(root, scan, entries) {
  const dir = path.join(root, DERIVED);
  mkdirSync(dir, { recursive: true });
  const text = JSON.stringify(scan.components, null, 2) + '\n';
  writeFileSync(path.join(root, COMPONENTS), text);
  const manifest = buildIdManifest(idsOf(root, entries), { componentsHash: sha256(text), compassVersion: compassVersion() });
  writeFileSync(path.join(root, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
}

function describe(result) {
  const lines = [];
  if (result.changed.length) lines.push(`Đã sửa (${result.changed.length}): ${result.changed.slice(0, 8).join(', ')}`);
  if (result.added.length) lines.push(`Mới thêm (${result.added.length}): ${result.added.slice(0, 8).join(', ')}`);
  if (result.missing.length) lines.push(`Đã xóa (${result.missing.length}): ${result.missing.slice(0, 8).join(', ')}`);
  return lines;
}

export function knowledgeCommand({ cwd, taskId, sync, page }) {
  if (taskId) {
    const validation = validateTaskId(taskId);
    if (!validation.ok) return { exitCode: 2, output: validation.reason };
  }

  const root = findRoot(cwd);
  if (!root) return { exitCode: 2, output: 'Không tìm thấy .compass/config.json.' };

  // Not every project keeps derived docs, and a project without them has none
  // to go stale.
  if (!existsSync(path.join(root, KNOWLEDGE))) {
    // --page chỉ xem, không phán: không ghi bản ghi gate cho một lần mở trang.
    if (page) {
      return {
        exitCode: 0,
        output: [
          'Dự án chưa dùng .knowledge — không có gì để xem.',
          '',
          hint('Tạo .knowledge/ rồi chạy: compass knowledge --sync'),
        ].join('\n'),
      };
    }
    if (taskId) {
      const file = specPath(root, taskId);
      if (existsSync(file)) {
        writeGate(root, taskId, {
          gate: 'knowledge',
          exitCode: 0,
          checkedAt: new Date().toISOString(),
          specHash: hashFile(file),
          sourceHash: taskSourceHash(root, taskId),
          scanned: 0,
          staleCount: 0,
        });
      }
    }
    return {
      exitCode: 0,
      output: [
        pass('knowledge', 'dự án chưa dùng .knowledge'),
        '',
        hint('Muốn có tài liệu máy sinh thì tạo .knowledge/ rồi chạy: compass knowledge --sync'),
      ].join('\n'),
    };
  }

  // Trang xem đọc từ đĩa, nên nó đứng trước lần quét: không có lý do gì bắt
  // người muốn mở trang phải đợi quét lại toàn bộ dự án.
  if (page) return pageMode(root);

  if (sync) {
    const { entries } = sourceEntries(root);
    const scan = scanComponents(root, entries.map((e) => e.rel));
    try {
      writeDerived(root, scan, entries);
    } catch (err) {
      return { exitCode: 2, output: fail('knowledge', [`Không ghi được ${DERIVED}: ${err.message}`]) };
    }
    const count = Object.keys(scan.components).length;
    const unsure = Object.values(scan.components).filter((c) => !c.confident).length;
    const dead = Object.entries(scan.components).filter(([, c]) => c.usedIn === 0).map(([n]) => n);

    const lines = [pass('knowledge', `đã sinh lại: ${count} component từ ${scan.files.length} file`)];
    if (unsure) lines.push('', `${unsure} component có prop không đọc được — đánh dấu confident: false, đừng tin phần đó.`);
    if (dead.length) lines.push('', `Không ai dùng (${dead.length}): ${dead.slice(0, 10).join(', ')}`);
    return { exitCode: 0, output: lines.join('\n') };
  }

  const listed = sourceEntries(root, taskId);
  const entries = listed.entries;
  const manifest = readManifest(root);
  const notes = [];
  let result;
  let scanned = entries.length;
  if (manifest?.broken || (manifest && (typeof manifest.sources !== 'object' || manifest.sources === null))) {
    result = { stale: true, reason: 'manifest hỏng — không đọc được', changed: [], missing: [], added: [] };
  } else if (!manifest) {
    result = { stale: true, reason: 'chưa sinh derived lần nào', changed: [], missing: [], added: [] };
  } else if (manifest.compassVersion === undefined) {
    // Manifest của bản trước CP-121: so như cũ, đọc và quét lại mọi file.
    const scan = scanComponents(root);
    scanned = scan.files.length;
    result = legacyCompare(root, manifest, scan);
    notes.push('Manifest sinh bởi bản Compass cũ nên gate đọc lại mọi file. Chạy compass knowledge --sync một lần để các lần kiểm tra sau chỉ so blob id.');
  } else if (manifest.compassVersion !== compassVersion()) {
    result = {
      stale: true,
      reason: `manifest sinh bởi Compass ${manifest.compassVersion}, đang chạy ${compassVersion()} — máy quét có thể đã đổi`,
      changed: [], missing: [], added: [],
    };
  } else {
    result = idCompare(root, manifest, listed, notes);
  }

  if (taskId) {
    const file = specPath(root, taskId);
    if (existsSync(file)) {
      writeGate(root, taskId, {
        gate: 'knowledge',
        exitCode: result.stale ? 1 : 0,
        checkedAt: new Date().toISOString(),
        specHash: hashFile(file),
        sourceHash: taskSourceHash(root, taskId),
        scanned,
        staleCount: result.changed.length + result.added.length + result.missing.length,
      });
    }
  }

  const noteLines = notes.map((n) => `ℹ ${n}`);
  if (result.stale) {
    const detail = result.reason ? [result.reason] : describe(result);
    return {
      exitCode: 1,
      // CP-123: đỏ chỉ vì file nguồn đổi từ lần sync cuối (không phải manifest hỏng, chưa sync lần nào,
      // hay components.json bị sửa tay), nên `--sync` là đủ. `done` đọc cờ này để tự sync.
      sourcesStale: !result.reason,
      output: [
        fail('knowledge', ['Tài liệu máy sinh không còn khớp code:', ...detail]),
        ...noteLines,
        '',
        hint('Chạy: compass knowledge --sync'),
      ].join('\n'),
    };
  }

  return {
    exitCode: 0,
    output: [pass('knowledge', `${scanned} file nguồn còn khớp tài liệu`), ...noteLines].join('\n'),
  };
}

// Manifest cũ (sha256 nội dung, không có `compassVersion`): so như trước CP-121.
function legacyCompare(root, manifest, scan) {
  const result = compareManifest(root, manifest, scan.files);
  // The manifest says the sources have not moved; it says nothing about the
  // document itself. Deleting or rewriting components.json left the gate green
  // over a file that no longer describes anything.
  if (result.stale) return result;
  const expected = JSON.stringify(scan.components, null, 2) + '\n';
  let actual = null;
  try {
    actual = readFileSync(path.join(root, COMPONENTS), 'utf8');
  } catch { /* missing reads as mismatched */ }
  if (actual === expected) return result;
  return {
    stale: true,
    reason: actual === null
      ? `${COMPONENTS} không còn — tài liệu đã bị xóa`
      : `${COMPONENTS} không khớp với code — đã bị sửa tay hoặc sinh từ bản cũ`,
    changed: [], missing: [], added: [],
  };
}

// Manifest theo id (CP-121): so `id` hiện tại với manifest, không đọc file git đã biết là không đổi.
// `components.json` so bằng mã băm đã ghi lúc sync, không quét lại. Dự án nhiều repo thì repo ngoài
// phạm vi của task không được liệt kê hay so, chỉ thành một dòng `ℹ` nêu số repo bỏ qua.
function idCompare(root, manifest, { entries, outside, skipped }, notes) {
  let actual = null;
  try {
    actual = readFileSync(path.join(root, COMPONENTS), 'utf8');
  } catch { /* missing */ }
  if (actual === null) {
    return { stale: true, reason: `${COMPONENTS} không còn — tài liệu đã bị xóa`, changed: [], missing: [], added: [] };
  }
  if (sha256(actual) !== manifest.componentsHash) {
    return { stale: true, reason: `${COMPONENTS} không khớp với code — đã bị sửa tay hoặc sinh từ bản cũ`, changed: [], missing: [], added: [] };
  }
  // Mục manifest của repo ngoài Phạm vi không được so: repo đó không được liệt kê, nên so thì mọi file
  // của nó thành "đã xóa".
  const recorded = outside
    ? { ...manifest, sources: Object.fromEntries(Object.entries(manifest.sources).filter(([rel]) => !outside(rel))) }
    : manifest;
  const diff = compareIds(recorded, idsOf(root, entries));
  if (skipped > 0) {
    notes.push(`Bỏ qua ${skipped} repo ngoài Phạm vi: không liệt kê, không đọc, không so. Đồng bộ cả workspace khi tiện: compass knowledge --sync`);
  }
  return { stale: diff.changed.length + diff.missing.length + diff.added.length > 0, reason: null, ...diff };
}
