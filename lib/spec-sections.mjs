import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseScopePaths } from './review-brief.mjs';
import { scanFences } from './markdown-fence.mjs';

// Bốn thứ người viết spec phải chốt trước khi xin duyệt (CP-127, issue #16 mục 1): lệnh test,
// các bẫy đã sập ở vùng task đụng tới, các tình huống thật mà review chéo hay bắt, và hệ số
// scale của ảnh thiết kế. Mỗi thứ một luật đo được; gate `spec` gọi `sectionErrors`.

export const PITFALLS_FILE = path.join('.knowledge', 'decided', 'pitfalls.md');
export const PITFALL_SECTION = 'Bẫy đã gặp';
export const REAL_SECTION = 'Tình huống thật';

// Tám tình huống review chéo bắt được mà spec không tính tới (issue #14). Cố định trong Compass:
// brief vòng 1 của gate review và brief của `compass pr` dùng đúng danh sách này (CP-130).
export const REAL_WORLD_ITEMS = [
  'Đăng nhập thật bằng từng vai trò',
  'Router không phân biệt hoa thường',
  'Redirect sau khi đăng nhập',
  'Đổi tài khoản không reload',
  'Modal hoặc drawer đang mở sẵn',
  'Dữ liệu từng môi trường',
  'Runbook và thứ tự deploy',
  'Codegen và quy ước import',
];
const REAL_REQUIRED = ['feature-m', 'feature-l'];

const isTemplate = (text) => text.trim().startsWith('<');
// Dấu đầu dòng không đổi chữ mẫu thành chữ thật (bẫy CP-11).
const isTemplateLine = (line) => /^<.*>$/.test(line.trim().replace(/^[-*+]\s+/, ''));
// Ghi chú, lý do, cách đo còn trống hay còn chữ mẫu thì coi như chưa ghi: dòng gate in ra
// mang `<cách>`, chép nguyên mà không viết gì không được xanh.
const unfilled = (text) => text.trim() === '' || isTemplate(text);

// --- Bẫy đã gặp --------------------------------------------------------------------------

// Token của dòng `Vùng ảnh hưởng` là đường dẫn khi không có khoảng trắng, chỉ gồm ký tự của
// đường dẫn, và có `/` hay đuôi file. Chữ như "mọi phép mutation testing" không bao giờ khớp.
function areaPaths(text) {
  const out = [];
  for (const raw of text.split(/[\s,]+/)) {
    const cleaned = raw.replace(/`/g, '').replace(/\\/g, '/').replace(/[.,;:—–]+$/, '').replace(/:\d+$/, '');
    // `commands/` là thư mục: dấu `/` cuối là dấu hiệu đường dẫn, nên xét trước khi cắt.
    const t = cleaned.replace(/\/+$/, '');
    if (t === '' || !/^[\w.@-]+(\/[\w.@-]+)*$/.test(t)) continue;
    if (!cleaned.includes('/') && !/\.[A-Za-z0-9]+$/.test(t)) continue;
    out.push(t);
  }
  return out;
}

const overlaps = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

// Đọc `pitfalls.md`: mỗi heading `## ` ngoài khối code là một bẫy, dòng `**Vùng ảnh hưởng:**`
// của nó cho các đường dẫn. Không có file thì `null`; không đọc được thì ném lỗi cho người gọi.
export function readPitfalls(root) {
  const file = path.join(root, PITFALLS_FILE);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const { inside } = scanFences(lines);
  const list = [];
  let current = null;
  lines.forEach((line, i) => {
    if (inside[i]) return;
    const h = line.match(/^## (.*)$/);
    if (h) { current = { title: h[1].trim(), paths: [] }; list.push(current); return; }
    const area = line.match(/^\*\*Vùng ảnh hưởng:\*\*(.*)$/);
    if (area && current) current.paths.push(...areaPaths(area[1]));
  });
  return list;
}

export function matchingPitfalls(pitfalls, scopePaths) {
  return pitfalls.filter((p) => p.paths.some((a) => scopePaths.some((s) => overlaps(a, s))));
}

const ACK = /^(đã xử lý|không áp dụng):(.*)$/;

function pitfallErrors(root, spec) {
  const errors = [];
  const body = spec.sections.get(PITFALL_SECTION);
  const label = `Mục "## ${PITFALL_SECTION}"`;
  const lines = (body ?? '').split('\n').map((l) => l.trim());
  if (lines.some(isTemplateLine)) errors.push(`${label} còn chữ mẫu <…>: thay bằng các dòng gate in ra, hay "Không có".`);

  let pitfalls;
  try {
    pitfalls = readPitfalls(root);
  } catch (err) {
    return [...errors, `Gate không đọc được ${PITFALLS_FILE.split(path.sep).join('/')}: ${err.code ?? err.message}.`];
  }
  if (pitfalls === null) return errors;
  const matched = matchingPitfalls(pitfalls, parseScopePaths(spec.scope).paths);
  const missing = [];
  for (const p of matched) {
    const prefix = `- ${p.title} — `;
    const line = lines.find((l) => l.startsWith(prefix));
    if (line === undefined) { missing.push(p.title); continue; }
    const ack = line.slice(prefix.length).match(ACK);
    if (!ack || unfilled(ack[2])) {
      errors.push(`${label}: bẫy "${p.title}" cần ghi chú sau "đã xử lý:" hay "không áp dụng:".`);
    }
  }
  if (missing.length) {
    errors.push(
      `${label} thiếu ${missing.length} bẫy khớp Phạm vi. Chép vào mục, mỗi dòng ghi "đã xử lý: <cách>" hay "không áp dụng: <lý do>":\n` +
      missing.map((t) => `      - ${t} — đã xử lý: <cách>`).join('\n'),
    );
  }
  return errors;
}

// --- Tình huống thật ---------------------------------------------------------------------

function realWorldErrors(spec) {
  const label = `Mục "## ${REAL_SECTION}"`;
  if (!spec.sections.has(REAL_SECTION)) {
    return REAL_REQUIRED.includes(spec.type)
      ? [`Loại "${spec.type}" cần mục "## ${REAL_SECTION}": mỗi tình huống một dòng "- <tình huống>: <ID case>" hay "- <tình huống>: không áp dụng — <lý do>", hoặc cả mục là một dòng "Không áp dụng: <lý do>".`]
      : [];
  }
  const body = spec.sections.get(REAL_SECTION).trim();
  if (body === '') return [`${label} đang trống.`];
  const na = body.match(/^Không áp dụng:(.*)$/);
  if (na) return unfilled(na[1]) ? [`${label}: "Không áp dụng:" phải kèm lý do.`] : [];

  const errors = [];
  const ids = new Set(spec.testCases.map((c) => c.id));
  const seen = new Set();
  let template = false;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (isTemplateLine(line)) { template = true; continue; }
    const item = line.match(/^- ([^:]+):(.*)$/);
    if (!item) continue;
    const name = item[1].trim();
    const value = item[2].trim();
    if (!REAL_WORLD_ITEMS.includes(name)) { errors.push(`${label}: tình huống "${name}" không có trong danh sách.`); continue; }
    seen.add(name);
    if (isTemplate(value)) { template = true; continue; }
    const notApplicable = value.match(/^không áp dụng(.*)$/i);
    if (notApplicable) {
      if (unfilled(notApplicable[1].replace(/^\s*[—–-]\s*/, ''))) {
        errors.push(`${label}: "${name}" ghi không áp dụng mà thiếu lý do — viết "không áp dụng — <lý do>".`);
      }
      continue;
    }
    const refs = value.split(',').map((s) => s.trim()).filter(Boolean);
    if (refs.length === 0) { errors.push(`${label}: "${name}" chưa trỏ tới case nào.`); continue; }
    const unknown = refs.filter((r) => !ids.has(r));
    if (unknown.length) errors.push(`${label}: "${name}" trỏ tới ${unknown.join(', ')}, không có trong bảng Test cases.`);
  }
  if (template) errors.push(`${label} còn chữ mẫu <…>.`);
  for (const name of REAL_WORLD_ITEMS) {
    if (!seen.has(name)) errors.push(`${label} thiếu mục "${name}".`);
  }
  return errors;
}

// --- Lời khai ở vùng đầu -----------------------------------------------------------------

function imagePathError(root, entry) {
  const p = entry.replace(/\\/g, '/');
  // Chỉ kiểm tra file có thật, không đọc: gate không bao giờ mở ảnh.
  if (path.isAbsolute(p) || p.split('/').includes('..')) {
    return `Ảnh thiết kế "${entry}" nằm ngoài dự án — chép ảnh vào dự án hay dùng URL.`;
  }
  const full = path.resolve(root, p);
  if (!existsSync(full)) return `Ảnh thiết kế "${entry}" không có trong dự án.`;
  return null;
}

function headerErrors(root, spec) {
  const errors = [];
  if (spec.testCommand !== null && isTemplate(spec.testCommand)) {
    errors.push('Dòng "Lệnh test:" còn chữ mẫu <…>: ghi lệnh thật, hay xoá dòng để dùng lệnh "test" trong config.');
  }
  const images = spec.designImages;
  const scale = spec.designScale;
  if (images !== null && isTemplate(images)) {
    errors.push('Dòng "Ảnh thiết kế:" còn chữ mẫu <…>: ghi đường dẫn hay URL, hay xoá dòng khi task không có ảnh.');
  }
  if (scale !== null && isTemplate(scale)) {
    errors.push('Dòng "Hệ số scale:" còn chữ mẫu <…>: ghi số đã đo, hay xoá dòng khi task không có ảnh.');
  }
  if ((images !== null && isTemplate(images)) || (scale !== null && isTemplate(scale))) return errors;

  if (images !== null) {
    const entries = images.split(',').map((s) => s.trim()).filter(Boolean);
    if (root) {
      for (const e of entries) {
        if (/^https?:\/\//i.test(e)) continue;
        const err = imagePathError(root, e);
        if (err) errors.push(err);
      }
    }
    if (scale === null) errors.push('Có "Ảnh thiết kế:" mà thiếu dòng "Hệ số scale:". Đo một chi tiết đã biết kích thước trên ảnh rồi ghi "Hệ số scale: <số> — <cách đo>".');
  }
  if (scale !== null) {
    if (images === null) errors.push('Có "Hệ số scale:" mà không có dòng "Ảnh thiết kế:" — khai ảnh, hay xoá dòng hệ số.');
    const m = scale.match(/^(\S+?)(?:\s*[—–-]\s*(.*))?$/);
    const num = m ? m[1] : scale;
    if (!/^\d+(\.\d+)?$/.test(num)) {
      errors.push(`"Hệ số scale:" "${num}" không phải số — viết dạng "Hệ số scale: 1.25 — <cách đo>".`);
    } else if (!(Number(num) > 0 && Number(num) <= 8)) {
      errors.push(`"Hệ số scale:" ${num} phải lớn hơn 0 và không quá 8.`);
    }
    if (!m || !m[2] || unfilled(m[2])) errors.push('"Hệ số scale:" thiếu cách đo sau dấu — (chi tiết nào, kích thước thật, số đo trên ảnh).');
  }
  return errors;
}

export function sectionErrors(spec, { root } = {}) {
  return [
    ...headerErrors(root, spec),
    ...(root ? pitfallErrors(root, spec) : []),
    ...realWorldErrors(spec),
  ];
}
