// Task sửa PR (CP-132, issue #14 phần 2): findings của người soi chéo thành vòng 1 đã chấm của task sửa.
//
// `compass init <mới> --from=<id> --findings=<reported.json>` kiểm tra file rồi ghi một bản có chữ ký vào
// `evidence/cross-review.json`. Gate `review` của task sửa đọc bản đó làm vòng 1 (kind `cross`) khi sổ cái
// chưa có vòng nào dùng được, nên vòng soi đầu tiên của task sửa là vòng verify trên diff sửa.
//
// `reported.json` ghi trên máy người soi và không có chữ ký: Compass không biết nó đến từ PR nào, hay đã bị
// sửa trước khi nhập. Bản ghi do `init` viết thì có chữ ký, nên sửa sau khi nhập bị bắt.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { evidenceDir } from './paths.mjs';
import { getSalt, signRecord, verifyRecord } from './signature.mjs';
import { parseFindings, checkRubric } from './findings.mjs';

export const CROSS_FILE = 'cross-review.json';

export const crossPath = (root, taskId) => path.join(evidenceDir(root, taskId), CROSS_FILE);

// Nội dung một `reported.json`: `{ ok, errors, brief, record, counts }`. `record` là các finding đã qua
// rubric vòng 1 (id, disposition, origin `original`), đúng hình dạng sổ cái ghi.
export function checkCrossText(text) {
  const parsed = parseFindings(text);
  if (!parsed.findings) return { ok: false, errors: parsed.errors };
  const brief = parsed.raw?.brief;
  if (typeof brief !== 'string' || brief.trim() === '') {
    return { ok: false, errors: ['File findings thiếu trường "brief": không phải kết quả của một brief nào.'] };
  }
  // Brief `compass pr` thường không đòi `id` hay `disposition` (F1 vòng 1): finding thiếu id mang `C<vị trí>`,
  // Critical/Major/Minor thiếu disposition thành `fix`. Giá trị người soi đã ghi thì giữ.
  (parsed.raw.findings ?? []).forEach((item, i) => {
    if (!item || typeof item !== 'object') return;
    if (item.id === undefined || item.id === null || item.id === '') item.id = `C${i + 1}`;
    if ((item.disposition === undefined || item.disposition === null) && ['Critical', 'Major', 'Minor'].includes(item.severity)) {
      item.disposition = { action: 'fix', reason: 'review chéo' };
    }
  });
  const rubric = checkRubric(parsed, { kind: 'full' });
  if (rubric.errors.length) return { ok: false, errors: rubric.errors };
  const action = (f) => f.disposition?.action;
  return {
    ok: true,
    errors: [],
    brief,
    record: rubric.record,
    blockingCount: rubric.blockingCount,
    counts: {
      fix: rubric.record.filter((f) => action(f) === 'fix').length,
      kept: rubric.record.filter((f) => action(f) === 'kept').length,
      info: rubric.record.filter((f) => f.severity === 'Info').length,
    },
  };
}

export function writeCrossRecord(root, taskId, { from, brief, findings }) {
  mkdirSync(evidenceDir(root, taskId), { recursive: true });
  const body = { version: 1, taskId, from, brief, findings, importedAt: new Date().toISOString() };
  writeFileSync(crossPath(root, taskId), JSON.stringify({ ...body, sig: signRecord(body, getSalt(root)) }, null, 2));
}

// `{ ok, record, checked }` hay `{ ok: false, reason }`. `from` là dòng `Từ task:` của spec.
export function readCrossRecord(root, taskId, from) {
  const file = crossPath(root, taskId);
  const rel = `.compass/${taskId}/evidence/${CROSS_FILE}`;
  if (!existsSync(file)) return { ok: false, reason: `Spec có dòng "Từ task: ${from}" mà không có bản ghi review chéo ${rel}.` };
  let record;
  try {
    record = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, reason: `Bản ghi review chéo ${rel} không phải JSON hợp lệ.` };
  }
  if (!verifyRecord(record, getSalt(root))) {
    return { ok: false, reason: `Bản ghi review chéo ${rel} không khớp chữ ký (sửa tay, hay ghi trên máy khác).` };
  }
  if (record.taskId !== taskId) {
    return { ok: false, reason: `Bản ghi review chéo ${rel} là của task ${record.taskId}, không phải ${taskId}.` };
  }
  if (record.from !== from) {
    return { ok: false, reason: `Bản ghi review chéo ${rel} nhập từ task ${record.from}, còn spec ghi "Từ task: ${from}".` };
  }
  const checked = checkCrossText(record.findings);
  if (!checked.ok) return { ok: false, reason: `Bản ghi review chéo ${rel} không qua rubric: ${checked.errors.join('; ')}` };
  return { ok: true, record, checked };
}

// Vòng 1 của task sửa, dựng từ bản ghi: ảnh chụp là tree của commit Gốc soi (đầu PR người soi đã thấy).
export function crossRound({ record, checked, specText, head, tree, files }) {
  return {
    round: 1,
    kind: 'cross',
    brief: record.brief,
    specText,
    recordedAt: record.importedAt,
    verdict: checked.blockingCount > 0 ? 'fail' : 'pass',
    heads: { '.': head },
    snapshot: { '.': tree },
    files,
    findings: checked.record,
    closures: [],
    source: { kind: 'cross', from: record.from, brief: record.brief },
  };
}
