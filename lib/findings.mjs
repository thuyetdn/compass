import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { inHunk } from './review-rounds.mjs';
import { TASK_TYPES } from './task-types.mjs';
import { sha256 } from './hash.mjs';
import { hasPassingTitle } from './test-parser.mjs';

// Findings come back from an agent that never saw the work being done. The
// format is rigid on purpose: a free-text review is one an author can argue
// with, and Compass has to be able to count what blocks the gate.

export const SEVERITIES = ['Critical', 'Major', 'Minor', 'Info'];
export const BLOCKING = ['Critical', 'Major'];

// Mười việc người soi phải xét (CP-78). Brief in ra danh sách này, và
// `findings.json` phải có kết luận cho từng khóa: một bản soi bỏ qua bảo mật thì
// không còn trông giống một bản soi sạch.
export const CRITERIA = [
  { key: 'spec', question: 'Code có làm đúng từng case trong spec, và không làm gì ngoài phạm vi?' },
  { key: 'convention', question: 'Code có theo convention của repo?' },
  { key: 'impact', question: 'Code vừa đổi đang được những chỗ nào dùng, và những chỗ đó còn chạy đúng không?' },
  { key: 'tests', question: 'Test của từng case có kiểm tra kết quả thật, hay chỉ kiểm tra code chạy được?' },
  { key: 'regression', question: 'Mỗi rủi ro trong mục "Rủi ro hồi quy" của spec đã có test chặn chưa?' },
  { key: 'performance', question: 'Có gọi IO hay truy vấn trong vòng lặp, có đọc cả file lớn vào bộ nhớ không?' },
  { key: 'security', question: 'Input từ ngoài có được escape, có đường dẫn thoát khỏi repo, có lộ secret không?' },
  { key: 'errors', question: 'Input rỗng, file hỏng, đường dẫn Windows, lỗi giữa chừng đã được xử lý chưa?' },
  { key: 'reuse', question: 'Repo đã có helper làm đúng việc này chưa?' },
  { key: 'docs', question: 'README, hướng dẫn và skill còn mô tả đúng hành vi vừa đổi không?' },
];

export const VERDICTS = ['clean', 'findings', 'insufficient'];

// Brief luôn mang đủ spec và diff, nên hai tiêu chí này không có lý do để thiếu dữ liệu.
export const NEVER_INSUFFICIENT = ['spec', 'tests'];

export const BASES = ['declared', 'inferred'];

const REQUIRED = ['severity', 'title', 'detail'];

export function parseFindings(source) {
  let raw;
  try {
    raw = JSON.parse(source);
  } catch (err) {
    return { findings: null, errors: [`findings.json không phải JSON hợp lệ: ${err.message}`] };
  }

  // A bare array cannot carry the brief id, and findings that name no brief
  // answer no particular review. Say that here rather than letting the caller
  // report a missing id as "the code changed".
  if (Array.isArray(raw)) {
    return {
      findings: null,
      errors: ['findings.json phải là object có "brief" và "findings" — mảng trần không mang được id của brief'],
    };
  }

  const list = raw?.findings;
  if (!Array.isArray(list)) {
    return {
      findings: null,
      errors: ['findings.json phải có trường "findings" là mảng'],
    };
  }

  const errors = [];
  const findings = [];

  list.forEach((item, index) => {
    const label = typeof item?.lensFile === 'string' ? `finding thứ ${item.lensIndex} (findings/${item.lensFile}.json)` : `finding thứ ${index + 1}`;

    if (typeof item !== 'object' || item === null) {
      errors.push(`${label} không phải object`);
      return;
    }
    for (const field of REQUIRED) {
      if (typeof item[field] !== 'string' || item[field].trim() === '') {
        errors.push(`${label} thiếu trường "${field}"`);
      }
    }
    if (item.severity !== undefined && !SEVERITIES.includes(item.severity)) {
      errors.push(`${label} có severity "${item.severity}" không hợp lệ. Phải là: ${SEVERITIES.join(', ')}`);
    }
    if (errors.length) return;

    findings.push({
      severity: item.severity,
      title: item.title,
      detail: item.detail,
      file: typeof item.file === 'string' ? item.file : null,
      line: Number.isInteger(item.line) ? item.line : null,
      criterion: typeof item.criterion === 'string' ? item.criterion : null,
      basis: typeof item.basis === 'string' ? item.basis : null,
      ...(typeof item.lensFile === 'string' ? { lensFile: item.lensFile, lensIndex: item.lensIndex } : {}),
    });
  });

  if (errors.length) return { findings: null, errors };

  return {
    findings,
    errors: [],
    blocking: findings.filter((f) => BLOCKING.includes(f.severity)),
    coverage: raw.coverage === undefined ? undefined : raw.coverage,
    // Bản gốc cho luật vòng soi (CP-106): `id`, `disposition`, `closures`… `compass pr`
    // không dùng tới, nên `findings` giữ đúng hình dạng cũ.
    raw,
  };
}

// CP-106: quyết định cho từng finding, nguồn gốc của finding mới, và closure của finding cũ.
export const ACTIONS = ['fix', 'kept'];
export const VERIFY_ORIGINS = ['fix-induced', 'missed', 'env-fact', 'requirement-change'];
export const RUNGS = ['revert', 'narrow', 'reuse', 'mechanism'];
export const CHAIN_LIMIT = 3;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const NEEDS_DISPOSITION = ['Critical', 'Major', 'Minor'];

const text = (v) => typeof v === 'string' && v.trim() !== '';

// Sáu ký tự hex băm mức, tiêu chí, tiêu đề và file của một finding. Gate in nó trong dòng
// `Chấp nhận <id>#<vân tay>:` để người duyệt chấp nhận đúng finding họ đã đọc.
export function findingFingerprint(f) {
  return sha256(`${f.severity}\n${f.criterion ?? ''}\n${f.title}\n${f.file ?? ''}`).slice(7, 13);
}

// Closure mới nhất của mỗi id: một finding đóng lại lần nữa (gỡ cơ chế sau một lần đóng
// bằng `narrow`) thì lần sau thắng.
export function latestClosures(closures) {
  const latest = new Map();
  for (const c of closures) latest.set(c.id, c);
  return latest;
}

// Finding của các vòng trước mà vòng này phải ghi closure:
//   - finding `fix` chưa đóng;
//   - mắt thứ `CHAIN_LIMIT` trở đi của một chuỗi, đóng không bằng `revert` (còn cách gỡ cơ chế).
// Critical/Major `kept` không vào đây: lối ra duy nhất của nó là dòng `Chấp nhận` của người.
// Cho đóng nó bằng closure từng mở đường để mắt thứ ba ghi `kept` thoát luật gỡ cơ chế.
// Không xét dòng `Chấp nhận`: danh sách nằm trong brief và trong id brief, nên thêm một dòng
// chấp nhận không được làm brief đổi. Mục đã được chấp nhận vẫn hiện; gate không chặn nó.
// Lens phải nộp file ở một vòng (CP-126, issue #13 mục 1). Vòng verify chỉ đòi lens đã ghi một finding
// còn chờ sửa (`lensFile` sổ cái ghi); vòng 1, vòng spec-delta, vòng verify không còn finding chờ, hay có
// finding chờ không rõ lens, thì đòi mọi lens. Tên lens không khai trong config bị bỏ qua.
//
// Vòng `delta` (issue #17) thay cho hai vòng, và phần code mới từng được hai người đọc. Gộp lại thì vẫn phải là hai
// người: dự án khai chưa tới hai lens thì thêm người soi có sẵn cho đủ.
export const DELTA_REVIEWERS = ['spec', 'fix'];
export function requiredLenses(lenses, { kind, priors = [] }) {
  if (kind === 'delta') {
    const extra = DELTA_REVIEWERS.filter((n) => !lenses.includes(n));
    return [...lenses, ...extra.slice(0, Math.max(0, 2 - lenses.length))];
  }
  if (!lenses.length || kind !== 'verify') return [...lenses];
  const open = openFindings(priors);
  if (!open.length || open.some((f) => !f.lensFile)) return [...lenses];
  const owners = new Set(open.map((f) => f.lensFile));
  const need = lenses.filter((l) => owners.has(l));
  return need.length ? need : [...lenses];
}

export function openFindings(priors) {
  const all = priors.flatMap((r) => r.findings);
  const byId = new Map(all.map((f) => [f.id, f]));
  const latest = latestClosures(priors.flatMap((r) => r.closures ?? []));
  return all.filter((f) => {
    if (f.disposition?.action !== 'fix') return false;
    const c = latest.get(f.id);
    return c?.status !== 'closed' || (c.rung !== 'revert' && chainOf(byId, f.id).length >= CHAIN_LIMIT);
  });
}

// Chuỗi `causedBy` dẫn tới `id`, gốc trước. Vòng lặp (người soi ghi nhầm) dừng ở chỗ lặp.
export function chainOf(byId, id) {
  const chain = [];
  const seen = new Set();
  let cur = byId.get(id);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur.id);
    cur = cur.causedBy ? byId.get(cur.causedBy) : null;
  }
  return chain;
}

// Luật vòng soi trên findings đã qua `parseFindings`.
//   kind: 'full' (vòng 1); từ vòng 2: 'verify', 'spec-delta', hay 'delta' (spec và code cùng đổi, issue #17)
//   priors: các vòng đã chấm trước vòng này, theo sổ cái
//   acceptances: dòng `Chấp nhận <id>:` trong spec
//   hunks: hunk của bản sửa (`parseHunks`), chỉ cho vòng verify
// Trả `errors` (định dạng sai, exit 2) và các danh sách làm gate đỏ (exit 1).
// `testTitles()` (CP-107): tên test trên dòng pass của log gate `test`, đọc khi một closure
// nêu `redTest`. Trả { ok, titles, log } hay { ok: false, reason }.
// `survivors` (CP-109): id mutant sống của brief vòng 1; null ở vòng verify, nơi không xét mutant.
const SPEC_DELTA_VERDICTS = ['wording', 'behaviour'];
function checkSpecDelta(raw, errors) {
  const entries = Array.isArray(raw.specDeltas)
    ? raw.specDeltas.map((x) => ({ where: `findings/${x.lens}.json: `, value: x.value }))
    : [{ where: '', value: raw.specDelta }];
  for (const { where, value } of entries) {
    if (value === undefined || value === null) {
      errors.push(`${where}vòng spec đổi phải có "specDelta": { "verdict": "wording | behaviour", "note": "…" }`);
    } else if (typeof value !== 'object' || Array.isArray(value)) {
      errors.push(`${where}"specDelta" phải là object { "verdict", "note" }`);
    } else {
      if (!SPEC_DELTA_VERDICTS.includes(value.verdict)) {
        errors.push(`${where}specDelta.verdict ${JSON.stringify(value.verdict)} không hợp lệ. Phải là: ${SPEC_DELTA_VERDICTS.join(', ')}`);
      }
      if (!text(value.note)) errors.push(`${where}specDelta.note trống — nói câu nào đổi, và vì sao đổi hay không đổi kết luận`);
    }
  }
}

export function checkRubric(parsed, { kind, priors = [], acceptances = {}, hunks = null, testTitles = null, survivors = null }) {
  const errors = [];
  const raw = parsed.raw ?? {};
  const items = Array.isArray(raw.findings) ? raw.findings : [];
  const priorFindings = priors.flatMap((r) => r.findings);
  const priorIds = new Set(priorFindings.map((f) => f.id));
  const fixedBefore = new Set(priorFindings.filter((f) => f.disposition?.action === 'fix').map((f) => f.id));
  const open = openFindings(priors);
  const seen = new Set();
  const record = [];

  items.forEach((item, index) => {
    const f = parsed.findings[index];
    const id = item.id;
    const label = typeof id === 'string' && id ? `finding ${id}` : `finding thứ ${index + 1}`;
    if (!text(id)) {
      errors.push(`${label} thiếu "id" — mỗi finding cần một id để vòng sau đóng được nó`);
    } else if (!ID_RE.test(id)) {
      errors.push(`${label}: id "${id}" không hợp lệ — chỉ chữ, số, ".", "_", "-", tối đa 32 ký tự, mở đầu bằng chữ hay số`);
    } else if (seen.has(id)) {
      errors.push(`${label}: id "${id}" trùng với một finding khác trong file`);
    } else if (priorIds.has(id)) {
      errors.push(`${label}: id "${id}" đã dùng ở vòng trước — finding mới cần id mới`);
    }
    if (text(id)) seen.add(id);

    const d = item.disposition;
    let disposition = null;
    if (d === undefined || d === null) {
      if (NEEDS_DISPOSITION.includes(f.severity)) {
        errors.push(`${label} [${f.severity}] thiếu "disposition" — ${f.severity} cần quyết định fix hay kept theo rubric`);
      }
    } else if (typeof d !== 'object' || Array.isArray(d)) {
      errors.push(`${label}: "disposition" phải là object { "action", "reason" }`);
    } else if (!ACTIONS.includes(d.action)) {
      errors.push(`${label}: disposition.action ${JSON.stringify(d.action)} không hợp lệ. Phải là: ${ACTIONS.join(', ')}`);
    } else if (!text(d.reason) && (d.action === 'kept' || f.severity === 'Minor')) {
      errors.push(d.action === 'kept'
        ? `${label}: kept thì phải có disposition.reason nói vì sao giữ`
        : `${label}: Minor fix thì phải có disposition.reason nói điều kiện nào của rubric`);
    } else {
      disposition = text(d.reason) ? { action: d.action, reason: d.reason.trim() } : { action: d.action };
    }

    let origin = item.origin ?? null;
    if (kind === 'full') {
      if (origin !== null && origin !== 'original') {
        errors.push(`${label}: vòng 1 soi toàn bộ, origin chỉ có thể là "original" (hay bỏ trống)`);
      }
      origin = 'original';
      if (item.causedBy !== undefined) errors.push(`${label}: vòng 1 không có "causedBy" — chưa có bản sửa nào`);
    } else if (kind === 'spec-delta' && origin !== 'requirement-change') {
      // CP-125: vòng spec đổi chỉ hỏi code hiện tại có làm đúng câu spec mới không.
      errors.push(`${label}: vòng spec đổi chỉ nhận finding "origin": "requirement-change" — code hiện tại chưa làm đúng một câu spec vừa đổi`);
    } else if (origin === 'original') {
      errors.push(`${label}: vòng verify không có finding "original". Lỗi ở code vòng trước đã soi mà bị bỏ sót là "missed"`);
    } else if (!VERIFY_ORIGINS.includes(origin)) {
      errors.push(`${label}: origin ${JSON.stringify(origin)} không hợp lệ. Phải là: ${VERIFY_ORIGINS.join(', ')}`);
    } else if (origin === 'fix-induced') {
      if (!text(item.causedBy)) {
        errors.push(`${label}: fix-induced thì phải có "causedBy" — id của finding mà bản sửa của nó sinh ra lỗi này`);
      } else if (!fixedBefore.has(item.causedBy)) {
        errors.push(`${label}: causedBy "${item.causedBy}" không phải finding fix của vòng trước`);
      } else if (!f.file || !inHunks(hunks, f.file, f.line)) {
        errors.push(`${label}: khai fix-induced nhưng ${f.file ? `${f.file}:${f.line ?? '?'}` : 'không nêu file và dòng'} không nằm trong bản sửa — không hunk nào của diff sửa chứa dòng đó`);
      }
    } else if (origin === 'missed' && !text(item.lens)) {
      errors.push(`${label}: missed thì phải có "lens" — góc soi lẽ ra phải bắt lỗi này ở vòng trước`);
    }

    record.push({
      id,
      severity: f.severity,
      criterion: f.criterion,
      title: f.title,
      detail: f.detail,
      file: f.file,
      line: f.line,
      origin,
      causedBy: origin === 'fix-induced' ? item.causedBy : null,
      // Lens của finding: lời người soi, hay tên file lens chứa nó (CP-111).
      lens: text(item.lens) ? item.lens.trim() : (text(item.lensFile) ? item.lensFile : null),
      ...(text(item.lensFile) ? { lensFile: item.lensFile } : {}),
      disposition,
      ...(survivors !== null && text(item.mutant) ? { mutant: item.mutant } : {}),
    });
  });

  const mutants = survivors === null ? [] : checkMutants(raw, items, survivors, errors);

  // Closure: mỗi finding fix còn mở của vòng trước đúng một cái.
  const closures = [];
  const rawClosures = raw.closures;
  if (kind === 'full') {
    if (rawClosures !== undefined && !(Array.isArray(rawClosures) && rawClosures.length === 0)) {
      errors.push('vòng 1 không có "closures" — chưa có finding cũ nào để đóng');
    }
  } else if (!Array.isArray(rawClosures)) {
    errors.push(`vòng verify phải có "closures": mỗi finding đang chờ sửa (${open.map((f) => f.id).join(', ') || 'không có'}) một closure`);
  } else {
    const openIds = new Set(open.map((f) => f.id));
    const got = new Set();
    rawClosures.forEach((c, index) => {
      const label = `closure thứ ${index + 1}`;
      if (typeof c !== 'object' || c === null) { errors.push(`${label} không phải object`); return; }
      if (!openIds.has(c.id)) {
        errors.push(`${label}: id ${JSON.stringify(c.id)} không phải finding đang chờ sửa`);
        return;
      }
      if (got.has(c.id)) { errors.push(`${label}: finding ${c.id} có hai closure`); return; }
      got.add(c.id);
      if (c.status !== 'closed' && c.status !== 'open') {
        errors.push(`closure ${c.id}: status ${JSON.stringify(c.status)} không hợp lệ. Phải là: closed, open`);
        return;
      }
      if (c.status === 'closed' && !RUNGS.includes(c.rung)) {
        errors.push(`closure ${c.id}: closed thì phải có "rung" là một trong ${RUNGS.join(', ')}`);
        return;
      }
      const fields = c.status === 'closed' ? closureTest(c, errors, testTitles) : { redTest: null, rerunBy: null };
      if (!fields) return;
      closures.push({ id: c.id, status: c.status, rung: c.status === 'closed' ? c.rung : null, note: text(c.note) ? c.note.trim() : null, ...fields });
    });
    for (const f of open) {
      if (!got.has(f.id)) errors.push(`finding ${f.id} đang chờ sửa mà không có closure — ghi closed (kèm rung) hay open`);
    }
  }

  // CP-125: vòng spec đổi cần kết luận của người soi về câu vừa đổi. Một file, hay mỗi file lens một cái.
  // Vòng `delta` (issue #17) xét cả câu spec lẫn bản sửa, nên cũng cần nó.
  if (kind === 'spec-delta' || kind === 'delta') checkSpecDelta(raw, errors);

  if (errors.length) return { errors };

  const byId = new Map([...priorFindings, ...record].map((f) => [f.id, f]));
  // Dòng chấp nhận khóa theo id kèm dấu vân tay của finding (`F1#3fa2c1`): một finding khác
  // mang lại id đó — vòng 1 soi lại, sổ làm lại — không được ké quyết định của người duyệt.
  const acceptKey = (id) => (byId.has(id) ? `${id}#${findingFingerprint(byId.get(id))}` : id);
  const accepted = (id) => text(acceptances[acceptKey(id)]);
  const toFix = record.filter((f) => f.disposition?.action === 'fix');
  // Quyết định chỉ người gỡ được thì chặn ở mọi vòng sau, không chỉ vòng nó xuất hiện: một
  // Major giữ lại, hay mắt thứ ba đóng không bằng revert, không được hết chặn chỉ vì code đổi.
  // Chỉ closure mới nhất của mỗi id được tính: gỡ cơ chế ở vòng sau thay được lần đóng cũ.
  const everyFinding = [...priorFindings, ...record];
  const latest = latestClosures([...priors.flatMap((r) => r.closures ?? []), ...closures]);
  const keptMajor = everyFinding.filter((f) => BLOCKING.includes(f.severity) && f.disposition?.action === 'kept');
  const keptBlocking = keptMajor.filter((f) => !accepted(f.id));
  const keptAccepted = keptMajor.filter((f) => accepted(f.id));
  const stillOpen = closures.filter((c) => c.status === 'open').map((c) => byId.get(c.id));
  const longChains = toFix
    .map((f) => chainOf(byId, f.id))
    .filter((chain) => chain.length >= CHAIN_LIMIT);
  const badClosures = [...latest.values()]
    .filter((c) => c.status === 'closed' && c.rung !== 'revert' && !accepted(c.id))
    .map((c) => ({ closure: c, chain: chainOf(byId, c.id) }))
    .filter(({ chain }) => chain.length >= CHAIN_LIMIT);
  const missed = record.filter((f) => f.origin === 'missed');

  return {
    errors: [],
    record,
    closures,
    toFix,
    keptBlocking,
    keptAccepted,
    stillOpen,
    longChains,
    badClosures,
    missed,
    mutants,
    blockingCount: toFix.length + keptBlocking.length + stillOpen.length + badClosures.length,
    acceptKey,
  };
}

// Mỗi mutant sống của vòng 1 đúng một câu trả lời (CP-109): một finding `tests` mang
// `"mutant"`, hay một mục `equivalent` trong `"mutants"`. Trả các mục đã nhận.
function checkMutants(raw, items, survivors, errors) {
  const alive = new Set(survivors);
  const byFinding = new Set();
  items.forEach((item, index) => {
    if (item?.mutant === undefined) return;
    const label = text(item.id) ? `finding ${item.id}` : `finding thứ ${index + 1}`;
    if (!alive.has(item.mutant)) {
      errors.push(`${label}: "mutant" ${JSON.stringify(item.mutant)} không phải mutant sống của brief này`);
    } else if (item.criterion !== 'tests') {
      errors.push(`${label}: finding cho mutant ${item.mutant} phải mang "criterion": "tests"`);
    } else {
      byFinding.add(item.mutant);
    }
  });
  const entries = [];
  const seen = new Set();
  const list = raw.mutants;
  if (list !== undefined && !Array.isArray(list)) {
    errors.push('"mutants" phải là danh sách { "id", "verdict": "equivalent", "reason" }');
  } else {
    (list ?? []).forEach((e, index) => {
      const label = `mục thứ ${index + 1} của "mutants"`;
      if (typeof e !== 'object' || e === null) { errors.push(`${label} không phải object`); return; }
      if (!alive.has(e.id)) { errors.push(`${label}: id ${JSON.stringify(e.id)} không phải mutant sống của brief này`); return; }
      if (seen.has(e.id)) { errors.push(`${label}: mutant ${e.id} có hai mục`); return; }
      seen.add(e.id);
      if (e.verdict !== 'equivalent') { errors.push(`mutant ${e.id}: verdict ${JSON.stringify(e.verdict)} không hợp lệ. Chỉ nhận "equivalent"; thiếu test thì ghi một finding`); return; }
      if (!text(e.reason)) { errors.push(`mutant ${e.id}: "equivalent" thì phải có "reason" nói vì sao hành vi không đổi`); return; }
      if (byFinding.has(e.id)) { errors.push(`mutant ${e.id} được trả lời hai cách: vừa có finding vừa có mục "equivalent" — chọn một`); return; }
      entries.push({ id: e.id, verdict: e.verdict, reason: e.reason.trim() });
    });
  }
  for (const id of survivors) {
    if (!byFinding.has(id) && !seen.has(id)) {
      errors.push(`mutant sống ${id} chưa có câu trả lời: thêm một finding mang "mutant": "${id}" và "criterion": "tests", hay một mục trong "mutants" với "verdict": "equivalent" và "reason"`);
    }
  }
  return entries;
}

// Rung thêm hay đổi code: bản sửa phải có test phủ nó (CP-107, mục 11 của issue #7).
export const RUNGS_NEEDING_TEST = ['narrow', 'reuse', 'mechanism'];

// `redTest` và `rerunBy` của một closure đã đóng. Trả null khi có lỗi (đã ghi vào `errors`).
function closureTest(c, errors, testTitles) {
  if (c.rerunBy !== undefined && !text(c.rerunBy)) {
    errors.push(`closure ${c.id}: "rerunBy" phải là chuỗi không rỗng — tên lens đã chạy lại trên diff của bản sửa`);
    return null;
  }
  const rerunBy = text(c.rerunBy) ? c.rerunBy.trim() : null;
  if (c.redTest === undefined) {
    if (RUNGS_NEEDING_TEST.includes(c.rung)) {
      errors.push(`closure ${c.id}: rung ${c.rung} thêm hay đổi code, nên phải có "redTest": tên test phủ bản sửa, hay null kèm "note" nói vì sao không có test`);
      return null;
    }
    return { redTest: null, rerunBy };
  }
  if (c.redTest === null) {
    if (!text(c.note)) {
      errors.push(`closure ${c.id}: "redTest": null phải kèm "note" nói vì sao bản sửa không có test`);
      return null;
    }
    return { redTest: null, rerunBy };
  }
  if (!text(c.redTest)) {
    errors.push(`closure ${c.id}: "redTest" phải là tên một test (chuỗi không rỗng), hay null kèm "note"`);
    return null;
  }
  const got = testTitles ? testTitles() : { ok: false, reason: 'không có log của gate test để đối chiếu' };
  if (!got.ok) {
    errors.push(`closure ${c.id} nêu redTest "${c.redTest}" nhưng ${got.reason}`);
    return null;
  }
  if (!hasPassingTitle(got.titles, c.redTest)) {
    errors.push(`closure ${c.id}: test "${c.redTest}" không có trên dòng pass nào trong ${got.log} — tên phải khớp nguyên vẹn`);
    return null;
  }
  return { redTest: c.redTest, rerunBy };
}

const inHunks = (hunks, file, line) => Boolean(hunks) && inHunk(hunks, file, line);

// Luật của CP-78, tách khỏi `parseFindings` để hàm đó vẫn chỉ lo một việc: đọc
// đúng định dạng từng finding. Lệnh `review` gọi cả hai.
//
// Trả về `errors` rỗng khi mọi tiêu chí có kết luận hợp lệ và kết luận khớp với
// các finding. `insufficient` không phải lỗi; nó được trả về để gate in ra.
export function checkCoverage(coverage, findings, { conventionsDeclared }) {
  const errors = [];
  const keys = CRITERIA.map((c) => c.key);

  if (typeof coverage !== 'object' || coverage === null || Array.isArray(coverage)) {
    return {
      errors: [`findings.json thiếu "coverage": cần một kết luận cho mỗi tiêu chí (${keys.join(', ')})`],
      insufficient: [],
      counts: null,
    };
  }

  for (const key of Object.keys(coverage)) {
    if (!keys.includes(key)) errors.push(`coverage có tiêu chí lạ "${key}". Tiêu chí hợp lệ: ${keys.join(', ')}`);
  }

  const counts = { clean: 0, findings: 0, insufficient: 0 };
  const insufficient = [];

  for (const key of keys) {
    const entry = coverage[key];
    if (entry === undefined) {
      errors.push(`coverage thiếu tiêu chí "${key}" — mỗi tiêu chí phải có kết luận, kể cả khi không thấy gì`);
      continue;
    }
    const verdict = entry?.verdict;
    if (!VERDICTS.includes(verdict)) {
      errors.push(`coverage.${key} có verdict ${JSON.stringify(verdict)} không hợp lệ. Phải là: ${VERDICTS.join(', ')}`);
      continue;
    }
    counts[verdict] += 1;

    const own = findings.filter((f) => f.criterion === key);
    if (verdict === 'findings' && own.length === 0) {
      errors.push(`coverage.${key} ghi "findings" nhưng không có finding nào mang criterion "${key}"`);
    }
    if (verdict === 'clean' && own.length > 0) {
      errors.push(`coverage.${key} ghi "clean" nhưng có ${own.length} finding mang criterion "${key}"`);
    }
    if (verdict === 'insufficient') {
      if (NEVER_INSUFFICIENT.includes(key)) {
        errors.push(`coverage.${key} không được là "insufficient": brief luôn có spec và diff, đủ để xét tiêu chí này`);
      } else if (typeof entry.note !== 'string' || entry.note.trim() === '') {
        errors.push(`coverage.${key} là "insufficient" thì phải có "note" nói thiếu dữ liệu gì`);
      } else {
        insufficient.push({ key, note: entry.note.trim() });
      }
    }
  }

  findings.forEach((f, index) => {
    const label = f.lensFile ? `finding thứ ${f.lensIndex} (findings/${f.lensFile}.json)` : `finding thứ ${index + 1}`;
    if (f.criterion === null) {
      errors.push(`${label} thiếu trường "criterion" — mỗi finding phải thuộc một tiêu chí`);
      return;
    }
    if (!keys.includes(f.criterion)) {
      errors.push(`${label} có criterion "${f.criterion}" không hợp lệ. Phải là: ${keys.join(', ')}`);
      return;
    }
    if (f.criterion === 'convention') {
      if (!BASES.includes(f.basis)) {
        errors.push(`${label} thuộc convention thì phải có "basis": declared (theo luật đã khai) hoặc inferred (suy ra từ code)`);
      } else if (f.basis === 'declared' && !conventionsDeclared) {
        errors.push(`${label} ghi basis "declared" nhưng repo chưa khai convention nào — dùng "inferred"`);
      }
    }
  });

  return { errors, insufficient, counts };
}

export function formatFinding(f) {
  const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : 'không nêu vị trí';
  return `[${f.severity}] ${f.title}\n      ${where}\n      ${f.detail}`;
}

// ---------------------------------------------------------------- Findings theo lens (CP-111)

// Tên lens: tên file trong `evidence/findings/`, và tên trong `reviewLenses` của config.
export const LENS_NAME = /^[a-z0-9-]{1,32}$/;

// `reviewLenses` của config: { "<loại task>": ["<lens>", …] }. Trả { ok, lenses } hay { ok: false, errors }.
export function lensConfig(config) {
  const v = config?.reviewLenses;
  if (v === undefined) return { ok: true, lenses: {} };
  const shape = '"reviewLenses" trong config.json phải là object { "<loại task>": ["<lens>", …] }';
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return { ok: false, errors: [`${shape} — đang là ${JSON.stringify(v)}.`] };
  const errors = [];
  for (const [type, list] of Object.entries(v)) {
    // Gõ sai loại task thì yêu cầu lens tắt lặng lẽ (CP-113): nói ra.
    if (!TASK_TYPES.includes(type)) {
      errors.push(`"reviewLenses.${type}": "${type}" không phải loại task. Loại hợp lệ: ${TASK_TYPES.join(', ')}.`);
      continue;
    }
    if (!Array.isArray(list) || list.some((x) => typeof x !== 'string')) {
      errors.push(`"reviewLenses.${type}" phải là danh sách tên lens — đang là ${JSON.stringify(list)}.`);
      continue;
    }
    for (const name of list.filter((x) => !LENS_NAME.test(x))) {
      errors.push(`"reviewLenses.${type}": tên lens ${JSON.stringify(name)} không hợp lệ — chỉ chữ thường, số và "-", tối đa 32 ký tự.`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, lenses: v };
}

const VERDICT_RANK = { clean: 0, insufficient: 1, findings: 2 };
const rank = (verdict) => VERDICT_RANK[verdict] ?? 3;

// Có cả `findings.json` lẫn `findings/` là chuyện thường sau một vòng `delta` ở dự án không khai lens: vòng đó nộp
// vào thư mục, vòng trước và sau nó nộp một file. Bên nào trả lời một vòng đã chấm mà bên kia thì không thì bên đó
// là đồ cũ, bỏ qua. Không phân được thì từ chối.
function newerSource(file, folder, briefOrder, currentBrief) {
  const briefOf = (p) => { try { return JSON.parse(readFileSync(p, 'utf8'))?.brief ?? null; } catch { return null; } };
  // Brief lạ đứng trên mọi vòng đã chấm: nó là bản nộp của vòng này, trước khi code đổi.
  const age = (b) => (b === currentBrief ? 'current' : briefOrder.indexOf(b) >= 0 ? briefOrder.indexOf(b) : 'unknown');
  const answers = lstatSync(folder).isDirectory()
    ? readdirSync(folder).filter((n) => n.endsWith('.json')).map((n) => path.join(folder, n)).filter((p) => lstatSync(p).isFile()).map(briefOf).map(age) : [];
  const one = age(briefOf(file));
  const many = answers.find((a) => typeof a !== 'number') ?? Math.max(-1, ...answers);
  const graded = (a) => typeof a === 'number' && a >= 0;
  if (graded(one) && (graded(many) ? many > one : many !== -1)) return 'folder';
  if (graded(many) && (graded(one) ? one > many : true)) return 'file';
  return null;
}

// Kết quả soi của một task trong `dir` (thư mục evidence): `findings.json`, hay thư mục `findings/`
// mỗi lens một file, gộp lại thành một findings.json.
//   { kind: 'none' }                              chưa ai nộp
//   { kind: 'error', errors }                     sai định dạng, exit 2
//   { kind: 'missing', missing }                  thiếu lens config đòi, exit 1
//   { kind: 'ok', source, lensed }                `source` là văn bản JSON gộp
// `required`: lens loại task này phải có.
// `briefOrder` (CP-126): id brief của các vòng đã chấm, cũ trước; `currentBrief`: id của brief đang nằm
// trong review-brief.md. Các file lens trả lời những brief khác nhau thì file trả lời brief mới nhất thắng —
// brief hiện tại, rồi vòng muộn nhất trong sổ — và file trả lời brief cũ hơn là đồ của vòng trước (lens vòng
// đó không bị đòi), nên bỏ qua. Có file trả lời một brief lạ (không phải brief hiện tại, không có trong sổ)
// thì không bỏ file nào: gate từ chối và nêu tên từng file (F5 vòng 2).
export function readFindingsSource(dir, required = [], { briefOrder = [], currentBrief = null } = {}) {
  const file = path.join(dir, 'findings.json');
  const folder = path.join(dir, 'findings');
  let hasFile = existsSync(file);
  let hasFolder = false;
  try { hasFolder = lstatSync(folder) !== null; } catch { hasFolder = false; }
  const newer = hasFile && hasFolder ? newerSource(file, folder, briefOrder, currentBrief) : null;
  if (newer) {
    hasFile = newer === 'file';
    hasFolder = !hasFile;
  }
  if (hasFile && hasFolder) {
    return { kind: 'error', errors: ['Có cả findings.json lẫn thư mục findings/ — Compass không đoán bản nào mới. Giữ một trong hai.'] };
  }
  if (!hasFile && !hasFolder) return { kind: 'none' };
  if (hasFile) {
    if (required.length) return { kind: 'missing', missing: required };
    return { kind: 'ok', source: readFileSync(file, 'utf8'), lensed: false };
  }
  if (lstatSync(folder).isSymbolicLink() || !lstatSync(folder).isDirectory()) {
    return { kind: 'error', errors: ['findings/ phải là một thư mục thật, không phải link.'] };
  }

  const errors = [];
  const docs = [];
  for (const name of readdirSync(folder).sort()) {
    const full = path.join(folder, name);
    const st = lstatSync(full);
    // Không đọc xuyên qua link: một link trỏ ra ngoài evidence/ là đọc một file không ai ký.
    if (st.isSymbolicLink() || !st.isFile()) { errors.push(`findings/${name}: chỉ nhận file thường, không nhận link hay thư mục.`); continue; }
    const lens = name.endsWith('.json') ? name.slice(0, -5) : null;
    if (lens === null || !LENS_NAME.test(lens)) {
      errors.push(`findings/${name}: tên file phải là <lens>.json, lens chỉ gồm chữ thường, số và "-", tối đa 32 ký tự.`);
      continue;
    }
    let raw;
    try { raw = JSON.parse(readFileSync(full, 'utf8')); } catch (err) { errors.push(`findings/${name} không phải JSON hợp lệ: ${err.message}`); continue; }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !Array.isArray(raw.findings)) {
      errors.push(`findings/${name} phải là object có "brief" và "findings" là mảng.`);
      continue;
    }
    docs.push({ lens, name, raw });
  }
  if (errors.length) return { kind: 'error', errors };
  if (!docs.length) return { kind: 'error', errors: ['Thư mục findings/ không có file lens nào.'] };

  const rankOf = (b) => (currentBrief !== null && b === currentBrief ? Infinity : briefOrder.indexOf(b));
  const briefs = [...new Set(docs.map((d) => d.raw.brief))];
  const foreign = briefs.filter((b) => rankOf(b) === -1);
  const answersCurrent = currentBrief !== null && briefs.includes(currentBrief);
  if (briefs.length > 1 && foreign.length === 0) {
    const newest = Math.max(...briefs.map(rankOf));
    for (let i = docs.length - 1; i >= 0; i -= 1) if (rankOf(docs[i].raw.brief) < newest) docs.splice(i, 1);
  } else if (briefs.length > 1 && foreign.length === 1 && !answersCurrent) {
    // Không file nào trả lời brief hiện tại, và đúng một brief lạ: bản nộp của vòng này trước khi code đổi
    // (F6 vòng 3). Giữ nó, bỏ file của các vòng đã chấm; gate sẽ nói findings nói về bản cũ, như một file.
    for (let i = docs.length - 1; i >= 0; i -= 1) if (rankOf(docs[i].raw.brief) !== -1) docs.splice(i, 1);
  }
  // File nào lệch thì không đoán được: nói brief của từng file, rồi so với brief hiện tại là thấy.
  const brief = docs[0].raw.brief;
  if (docs.some((d) => d.raw.brief !== brief)) {
    errors.push('Các file lens trả lời những brief khác nhau — mọi lens phải trả lời cùng một brief:',
      ...docs.map((d) => `  findings/${d.name}: brief ${JSON.stringify(d.raw.brief)}`));
  }

  const owner = new Map();
  const findings = [];
  const closures = [];
  const mutants = [];
  const closedBy = new Map();
  const coverage = {};
  let hasClosures = false;
  let hasMutants = false;
  for (const d of docs) {
    for (const [i, item] of d.raw.findings.entries()) {
      // Mục không phải object không mang được tên file đi tiếp: báo ngay, theo file và vị trí trong file.
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        errors.push(`findings/${d.name}: finding thứ ${i + 1} không phải object.`);
        continue;
      }
      if (typeof item.id === 'string') {
        if (owner.has(item.id)) errors.push(`finding ${item.id} có ở cả findings/${owner.get(item.id)} và findings/${d.name} — id không được trùng giữa các lens.`);
        else owner.set(item.id, d.name);
      }
      // File lens chứa finding đi vào `lensFile`, không vào `lens`: `lens` của finding `missed` là góc
      // soi lẽ ra bắt được nó (CP-106), và người soi phải tự nêu. `lensIndex` là vị trí trong chính file đó,
      // để lỗi chỉ đúng finding người soi phải sửa.
      findings.push({ ...item, lensFile: d.lens, lensIndex: i + 1 });
    }
    if (d.raw.closures !== undefined) {
      hasClosures = true;
      for (const c of Array.isArray(d.raw.closures) ? d.raw.closures : [d.raw.closures]) {
        const id = c?.id;
        if (typeof id === 'string' && closedBy.has(id)) errors.push(`closure của ${id} có ở cả findings/${closedBy.get(id)} và findings/${d.name} — mỗi finding một closure.`);
        else if (typeof id === 'string') closedBy.set(id, d.name);
        closures.push(c);
      }
    }
    if (d.raw.mutants !== undefined) {
      hasMutants = true;
      mutants.push(...(Array.isArray(d.raw.mutants) ? d.raw.mutants : [d.raw.mutants]));
    }
    const cov = d.raw.coverage;
    if (cov && typeof cov === 'object' && !Array.isArray(cov)) {
      for (const [key, entry] of Object.entries(cov)) {
        const prev = coverage[key];
        if (!prev || rank(entry?.verdict) > rank(prev.verdict)) coverage[key] = entry;
      }
    }
  }
  if (errors.length) return { kind: 'error', errors };

  const have = new Set(docs.map((d) => d.lens));
  const missing = required.filter((l) => !have.has(l));
  if (missing.length) return { kind: 'missing', missing };

  // CP-125: `specDelta` của từng lens; có file nào khai thì giữ cả danh sách để file thiếu bị nêu tên.
  const specDeltas = docs.some((d) => d.raw.specDelta !== undefined)
    ? docs.map((d) => ({ lens: d.lens, value: d.raw.specDelta ?? null }))
    : null;
  const merged = {
    brief,
    coverage,
    findings,
    ...(hasClosures ? { closures } : {}),
    ...(hasMutants ? { mutants } : {}),
    ...(specDeltas ? { specDeltas } : {}),
  };
  // Tiêu chí mà từng file chưa kết luận. Coverage gộp che mất chúng, còn vòng `delta` đòi mỗi file đủ mười.
  const gaps = docs.map((d) => ({ lens: d.lens, missing: CRITERIA.map((c) => c.key).filter((k) => !VERDICTS.includes(d.raw.coverage?.[k]?.verdict)) }))
    .filter((g) => g.missing.length);
  return { kind: 'ok', source: JSON.stringify(merged, null, 2), lensed: true, present: [...have], gaps };
}
