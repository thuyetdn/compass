import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findRoot, specPath, compassDir, evidenceDir, configPath, validateTaskId } from '../lib/paths.mjs';
import { loadConfig } from '../lib/config.mjs';
import { resolveReposForScope, reposForScope, repoDir, isInside } from '../lib/repos.mjs';
import { parseSpec } from '../lib/spec-parser.mjs';
import { runCommand } from '../lib/test-runner.mjs';
import { extractRanIds, compareWithSpec, failedIds, silentRunner } from '../lib/test-parser.mjs';
import { recordSightings, RED_FIRST_TYPES, neverRed, parseExemptions, neverRedLines, LEGACY_NOTE, REJECTED_NOTE } from '../lib/red-first.mjs';
import { reusableRecord, reuseNote, writeGate } from '../lib/gate-store.mjs';
import { hashFile, sha256 } from '../lib/hash.mjs';
import { pass, fail, hint } from '../lib/report.mjs';
import { taskSourceHash } from '../lib/task-hash.mjs';
import { runEnvStamp } from '../lib/run-env.mjs';

// `repo` là tên repo đang chạy (null nếu dự án một repo). `gateRoot` là thư mục
// gốc — nơi có spec và sổ gate. Lệnh test chạy trong `cwd` của repo, nhưng spec
// và bản ghi vẫn thuộc về task, không thuộc về repo.
export function testCommand(options) {
  // Repo khai mà chưa có trên máy, ngoài Phạm vi: gọi thẳng `compass test` cũng nói ra như
  // `check` (CP-103). Gọi từ `check` thì danh sách repo có sẵn, và `check` tự in dòng đó.
  const notes = [];
  const result = testOnce(options, notes);
  return notes.length ? { ...result, output: [...notes.map((n) => `ℹ ${n}`), result.output].join('\n') } : result;
}

// `reuse`: `check` cho phép dùng lại output của lần chạy xanh trước khi chỉ spec hay config đổi. Gọi thẳng
// `compass test` thì luôn chạy: người ta gõ nó để chạy test.
function testOnce({ cwd, taskId, repo = null, gateRoot = null, repos = null, reuse = false }, notes) {
  if (!taskId) return { exitCode: 2, output: 'Thiếu task id.\nDùng: compass test <id>' };

  const validation = validateTaskId(taskId);
  if (!validation.ok) {
    return { exitCode: 2, output: validation.reason };
  }

  const root = gateRoot ?? findRoot(cwd);
  if (!root) return { exitCode: 2, output: 'Không tìm thấy .compass/config.json.' };

  const cfg = loadConfig(root);
  if (!cfg.ok) return { exitCode: 2, output: cfg.errors.join('\n') };

  // Repo khai lệnh riêng thì dùng lệnh đó, chạy trong thư mục repo.
  const repoCfg = repo === null ? null : (cfg.config.repos?.[repo] ?? null);

  const file = specPath(root, taskId);
  if (!existsSync(file)) return { exitCode: 2, output: `Không tìm thấy spec: ${file}` };

  const specText = readFileSync(file, 'utf8');
  const spec = parseSpec(specText);
  const specIds = spec.testCases.map((c) => c.id);

  // Nơi gọi không đưa danh sách repo thì tự nạp. `compass test <id>` gọi thẳng
  // từ CLI cũng phải chạy đúng những repo mà `check` chạy — nếu không, nó ghi
  // đè bằng chứng đỏ của một repo bằng kết quả xanh của lệnh chung ở gốc.
  let danhSachRepo = repos;
  if (danhSachRepo === null) {
    const resolved = resolveReposForScope(root, cfg.config, spec.scope);
    if (!resolved.ok) return { exitCode: 2, output: resolved.errors.join("\n") };
    notes.push(...resolved.notes);
    const khop = reposForScope(resolved.repos, spec.scope);
    if (khop.length === 0) {
      return {
        exitCode: 2,
        output: `Phạm vi "${spec.scope}" không khớp repo nào đã khai.`,
      };
    }
    danhSachRepo = khop;
  }

  // Spec khai lệnh riêng thì dùng lệnh đó. `configHash` vẫn băm config.json,
  // nhưng `specHash` băm cả dòng khai này — đổi lệnh là đổi spec, và `done`
  // bắt được.
  // Việc kiểm tra bằng mắt thì gate nói thẳng nó không đo được gì. Im lặng xanh ở
  // đây là cửa sau: mọi task sẽ khai như vậy.
  const KIEM_HOP_LE = ['mắt', 'người', 'eye', 'manual'];
  if (spec.verifyBy !== null) {
    if (!KIEM_HOP_LE.includes(spec.verifyBy)) {
      return {
        exitCode: 2,
        output: `"${spec.verifyByKeyword}: ${spec.verifyBy}" không hợp lệ. Giá trị nhận: ${KIEM_HOP_LE.join(", ")}.`,
      };
    }
    if (specIds.length === 0) {
      return {
        exitCode: 2,
        output: "Khai kiểm tra bằng mắt vẫn phải liệt kê từng case và cách kiểm tra — bảng test case đang trống.",
      };
    }

    // Có test mang ID của task này là mâu thuẫn với lời khai. Đừng đoán bên nào đúng.
    const thu = runCommand(spec.testCommand ?? cfg.config.test, root);
    // Chỉ test **khai chủ là task này** mới là mâu thuẫn. Một dòng `H1` trần
    // thuộc về ai không rõ — nó chính là lý do task này khai kiểm tra bằng mắt.
    const cuaMinh = specIds.filter((id) => {
      // Escape task id: `.` và `+` là ký tự regex, và `validateTaskId` không chặn
      // chúng. Task id `v1.0+x` sẽ khớp nhầm nếu ghép thẳng vào mẫu.
      const esc = (t) => t.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
      const p = new RegExp(`(^|[^A-Za-z0-9])${esc(taskId)}[^A-Za-z0-9]{0,4}${esc(id)}([^A-Za-z0-9]|$)`, "m");
      return p.test(thu.output);
    });
    if (cuaMinh.length > 0) {
      return {
        exitCode: 2,
        output: [
          `Spec khai kiểm tra bằng ${spec.verifyBy}, nhưng suite có test mang ID của task này: ${cuaMinh.join(", ")}.`,
          `Bỏ dòng "${spec.verifyByKeyword}:" nếu task có test thật, hoặc đổi tên test nếu chúng thuộc task khác.`,
        ].join("\n"),
      };
    }

    writeGate(root, taskId, {
      gate: 'test',
      redFirst: true,
      command: null,
      exitCode: 0,
      verifyBy: spec.verifyBy,
      specIdCount: specIds.length,
      ranIdCount: 0,
      startedAt: new Date().toISOString(),
      durationMs: 0,
      specHash: hashFile(file),
      sourceHash: taskSourceHash(root, taskId),
      configHash: hashFile(configPath(root)),
    }, repo);

    return {
      exitCode: 0,
      output: [
        pass("test", `${specIds.length} case kiểm tra bằng ${spec.verifyBy} — máy không đo gì ở đây`),
        "",
        hint("Gate này chỉ ghi nhận lời khai. Người duyệt phải tự đi qua từng case trong spec."),
      ].join("\n"),
    };
  }

  // Nhiều repo: chạy lệnh từng repo theo thứ tự, nối output lại. Đối chiếu ID
  // diễn ra một lần trên phần nối — repo nào chạy case nào là chuyện của người
  // viết test, Compass chỉ cần biết cuối cùng mọi case đã chạy chưa.
  const danhSach = danhSachRepo.length > 0 && danhSachRepo[0].name !== null
    ? danhSachRepo
    : [{ name: repo, dir: cwd, config: null }];

  const lenhCua = (r) => (r.name === null ? null : (cfg.config.repos?.[r.name] ?? null))?.test ?? spec.testCommand ?? cfg.config.test;
  const env = runEnvStamp(root, taskId, danhSach.map((r) => r.dir));
  const runKey = env && sha256(JSON.stringify([danhSach.map((r) => [r.name, lenhCua(r), path.relative(root, r.dir)]), env]));
  const saved = reuse ? savedRun(root, taskId, repo, runKey) : null;
  if (saved) notes.push(reuseNote(saved.record, taskId, 'output test'));

  const phan = [];
  const daChay = [];
  let run = saved ? saved.run : null;
  for (const r of saved ? [] : danhSach) {
    const lenhR = lenhCua(r);
    daChay.push({ cmd: lenhR, dir: r.dir });
    const ket = runCommand(lenhR, r.dir);
    phan.push(r.name === null ? ket.output : `# repo ${r.name}\n${ket.output}`);
    // Repo đầu tiên đỏ thì dừng — chạy tiếp chỉ tốn thời gian cho kết quả đã đỏ.
    run = run === null ? ket : {
      ...ket,
      exitCode: run.exitCode !== 0 ? run.exitCode : ket.exitCode,
      failure: run.failure ?? ket.failure,
      durationMs: run.durationMs + ket.durationMs,
    };
    if (ket.exitCode !== 0 || ket.failure !== null) break;
  }
  if (!saved) run = { ...run, output: phan.join("\n") };
  const lenh = danhSach.length === 1
    ? (danhSach[0].name === null ? (spec.testCommand ?? cfg.config.test) : `repo ${danhSach[0].name}`)
    : danhSach.map((r) => r.name).join(", ");

  const dir = evidenceDir(root, taskId);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'test.log'), run.output);
  } catch (err) {
    return { exitCode: 2, output: `Không thể ghi evidence: ${err.message}` };
  }

  // Danh sách task và repo thật, để parser đối chiếu thay vì đoán từ hình dạng
  // chuỗi. Không có thì nó tự biết là không biết.
  let knownTasks = null;
  try {
    knownTasks = readdirSync(compassDir(root), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch { /* không đọc được thì thôi, parser tự xử */ }
  const repoNames = danhSach.map((r) => r.name).filter(Boolean);

  const extracted = extractRanIds(run.output, specIds, { taskId, knownTasks, repoNames });
  const comparison = compareWithSpec(specIds, extracted.ran);

  const suiteOk = run.exitCode === 0 && run.failure === null;
  // CP-129: ghi lần đỏ trước bản ghi `test` của lần này, rồi phán đỏ-trước khi mọi thứ khác đã xanh.
  const red = recordSightings(root, taskId, failedIds(run.output, specIds, { taskId, knownTasks }));
  const judged = RED_FIRST_TYPES.includes(spec.type) && !red.legacy;
  const never = suiteOk && comparison.ok && judged ? neverRed(specIds, red.seen, parseExemptions(specText).ids) : [];
  const ok = suiteOk && comparison.ok && never.length === 0;
  const redNotes = [
    ...(red.rejected ? [`⚠ ${REJECTED_NOTE}`] : []),
    ...(red.legacy && RED_FIRST_TYPES.includes(spec.type) ? [`ℹ ${LEGACY_NOTE}`] : []),
  ];
  const redPrefix = redNotes.length ? `${redNotes.join('\n')}\n` : '';

  writeGate(root, taskId, {
    gate: 'test',
    redFirst: true,
    command: lenh,
    exitCode: ok ? 0 : 1,
    ...(never.length ? { neverRed: never } : {}),
    suiteExitCode: run.exitCode,
    suiteFailure: run.failure,
    signal: run.signal,
    runKey,
    startedAt: saved ? saved.record.startedAt : new Date(Date.now() - run.durationMs).toISOString(),
    ...(saved ? { reusedAt: new Date().toISOString() } : {}),
    durationMs: run.durationMs,
    outputHash: sha256(run.output),
    outputFile: 'evidence/test.log',
    specHash: hashFile(file),
    sourceHash: taskSourceHash(root, taskId),
    configHash: hashFile(configPath(root)),
    specIdCount: specIds.length,
    ranIdCount: extracted.ran.length,
    missingIds: comparison.missing,
    seenOnNonPassLines: extracted.seenOnNonPassLines,
    seenOnUnknownLines: extracted.seenOnUnknownLines,
    seenOnSharedLines: extracted.seenOnSharedLines,
    collidedIds: extracted.collided,
    seenOnOtherTasks: extracted.seenOnOtherTasks,
    seenOnBareLines: extracted.seenOnBareLines,
  }, repo);

  if (ok) {
    return {
      exitCode: 0,
      output: redPrefix + pass('test', `${extracted.ran.length}/${specIds.length} test cases đã chạy`),
    };
  }
  if (never.length) {
    return { exitCode: 1, output: redPrefix + fail('test', neverRedLines(taskId, never)) };
  }

  const lines = [];
  if (!suiteOk) {
    if (run.failure) {
      lines.push(`Quá trình không hoàn thành: ${run.failure}`);
    } else {
      lines.push(`Test suite trả về exit code ${run.exitCode}.`);
    }
    lines.push(`Xem output đầy đủ: ${path.join('.compass', taskId, 'evidence', 'test.log')}`);
    lines.push(...folderHints(root, cfg.config, daChay));
  }
  if (!comparison.ok) {
    lines.push(`Spec khai báo ${specIds.length} test cases, chỉ tìm thấy ${extracted.ran.length} đã chạy.`);

    if (extracted.seenOnNonPassLines.length > 0) {
      lines.push(`Xuất hiện nhưng không pass (skip/fail/error): ${extracted.seenOnNonPassLines.join(', ')}`);
    }
    if (extracted.seenOnUnknownLines.length > 0) {
      lines.push(`Xuất hiện trên dòng không rõ định dạng (có thể dùng reporter khác): ${extracted.seenOnUnknownLines.join(', ')}`);
    }
    if (extracted.seenOnSharedLines.length > 0) {
      lines.push(`Cùng xuất hiện chung một dòng pass, không tách được ai chạy ai (mỗi case cần một test riêng): ${extracted.seenOnSharedLines.join(', ')}`);
    }
    if (extracted.seenOnOtherTasks.length > 0) {
      lines.push(`Có test mang ID này nhưng đều khai là của task khác: ${extracted.seenOnOtherTasks.join(", ")}`);
      lines.push(`      Task này chưa viết test cho những case đó.`);
    }
    if (extracted.seenOnBareLines.length > 0) {
      lines.push(`Task này đặt tên test kèm "${taskId}-", nên test tên trần không được tính: ${extracted.seenOnBareLines.join(', ')}`);
      for (const id of extracted.seenOnBareLines) {
        for (const name of extracted.bareMatches[id].slice(0, 3)) {
          lines.push(`      ${name}`);
        }
      }
    }
    if (extracted.collided.length > 0) {
      lines.push(`Khớp nhiều test khác nhau, không rõ cái nào là của task này: ${extracted.collided.join(', ')}`);
      for (const id of extracted.collided) {
        for (const name of extracted.collisions[id].slice(0, 3)) {
          lines.push(`      ${name}`);
        }
      }
    }
    const neverSeen = comparison.missing.filter(
      (id) => !extracted.seenOnNonPassLines.includes(id) &&
              !extracted.seenOnUnknownLines.includes(id) &&
              !extracted.seenOnSharedLines.includes(id) &&
              !extracted.collided.includes(id) &&
              !extracted.seenOnOtherTasks.includes(id) &&
              !extracted.seenOnBareLines.includes(id)
    );
    if (neverSeen.length > 0) {
      lines.push(`Không tìm thấy dấu vết: ${neverSeen.join(', ')}`);
    }
  }

  // Suite xanh mà hầu như không ID nào lộ diện: reporter nhiều khả năng không
  // in tên từng test. Không đòi con số 0 tuyệt đối — Vitest chỉ nêu tên những
  // test chậm, nên một spec 13 case vẫn có thể khớp đúng 1. Khớp được kha khá thì
  // loại trừ: reporter đó rõ ràng in được tên. Chỉ nêu khả năng, vì người dùng
  // vẫn có thể quên viết thật.
  const REPORTER_SUSPECT_RATIO = 0.2;
  const seenAnywhere = new Set([
    ...extracted.ran,
    ...extracted.seenOnNonPassLines,
    ...extracted.seenOnUnknownLines,
    ...extracted.seenOnSharedLines,
    // ID bị đụng độ cũng là ID đã lộ diện. Bỏ chúng ra khỏi đây thì gate vừa in
    // tên test lấy từ output, vừa bảo reporter không in tên test — hai câu chọi
    // nhau trên cùng màn hình, và đẩy người dùng đi sửa reporter đang chạy đúng.
    ...extracted.collided,
    ...extracted.seenOnOtherTasks,
    // Cùng lý do: test tên trần bị bỏ qua vẫn là test đã in tên ra output.
    ...extracted.seenOnBareLines,
  ]).size;
  const reporterLikely = suiteOk && !comparison.ok && specIds.length > 0 &&
    seenAnywhere / specIds.length < REPORTER_SUSPECT_RATIO;

  const hints = [];
  // Chỉ khi còn case thiếu: suite đỏ mà mọi ID đã lộ diện thì reporter không phải chuyện cần nói.
  const silent = comparison.ok ? null : silentRunner(run.output);
  if (silent) {
    hints.push(...silentHints(silent));
  } else if (reporterLikely) {
    hints.push(hint('Suite xanh nhưng gần như không ID nào lộ diện — thường là reporter không in tên từng test. Kiểm tra trước: chạy lệnh test rồi xem output có tên test không. Vitest cần --reporter=tap, Jest cần --verbose.'));
    hints.push(hint('Nếu output đã có tên test mà vẫn không khớp, thì đúng là còn thiếu test — xem hướng dẫn dưới.'));
  }
  if (extracted.collided.length > 0) {
    // Đụng độ không phải "thiếu test" — test viết rồi, chỉ là không biết của
    // ai. Lời khuyên viết thêm test sẽ làm mọi thứ tệ hơn: thêm một dòng nữa
    // mang cùng ID là thêm một dòng đụng.
    hints.push(hint(`Những ID này đã có test chạy, nhưng nhiều test khác nhau cùng mang một ID nên gate không biết cái nào của task này. Đặt tên test kèm task id để chỉ rõ: \`${taskId}-${extracted.collided[0]} …\`. Chỉ cần đổi tên test của task này, không phải đổi test của người khác.`));
  }
  if (extracted.seenOnBareLines.length > 0) {
    const ten = `${taskId}-${extracted.seenOnBareLines[0]}`;
    hints.push(hint(`Test tên trần không cho biết nó của task nào. Nếu đó là test của task này, đổi tên thành \`${ten} …\`. Nếu không, viết test \`${ten} …\` cho case đó. Không cần đổi test của task khác.`));
  }
  hints.push(hint('Viết test cho các case còn thiếu, hoặc sửa spec nếu chúng không còn cần thiết (sửa spec cần duyệt lại).'));

  return {
    exitCode: 1,
    output: redPrefix + [fail('test', lines), '', ...hints].join('\n'),
  };
}

// Output của lần chạy trước, khi `reusableRecord` nhận nó, suite đã xanh, và log trên đĩa còn đúng là log đã
// ký. Suite đỏ thì không bao giờ dùng lại: chạy lại một test đỏ là việc người ta đang chờ.
function savedRun(root, taskId, repo, runKey) {
  const record = reusableRecord(root, taskId, 'test', repo, runKey);
  if (!record || record.suiteExitCode !== 0 || record.suiteFailure !== null) return null;
  let output;
  try { output = readFileSync(path.join(evidenceDir(root, taskId), 'test.log'), 'utf8'); } catch { return null; }
  if (sha256(output) !== record.outputHash) return null;
  return { record, run: { exitCode: 0, output, durationMs: record.durationMs, signal: null, failure: null } };
}

// Lời khuyên khi runner chạy test mà không in tên từng test.
const SILENT_HINTS = {
  jest: [
    'Jest chạy test nhưng không in dòng nào cho từng test, nên Compass không thấy ID. Từ bản 30, khi chạy dưới một agent mà config không khai "reporters", Jest dùng reporter rút gọn, kể cả khi có --verbose.',
    'Thêm --verbose --reporters=default vào lệnh test, và đặt đường dẫn test TRƯỚC cờ đó: `jest src/x --verbose --reporters=default`. --reporters nuốt mọi tham số đứng sau nó. Hoặc khai "reporters": ["default"] trong config của Jest.',
  ],
  vitest: [
    'Vitest chạy test nhưng không in dòng nào cho từng test, nên Compass không thấy ID. Thêm --reporter=verbose hoặc --reporter=tap vào lệnh test.',
  ],
};
const silentHints = (runner) => SILENT_HINTS[runner].map((line) => hint(line));

// ---------------------------------------------------------------- CP-123: `compass test <id> --only <ids>`
//
// Chạy vài case của task trong vòng sửa, bằng lệnh `testOnly` dự án khai, rồi in kết quả từng case.
// Không ghi bản ghi `test` hay `test.log`: một lần chạy một phần không chứng minh được task xanh trên bản
// code cuối, nên `done` và `review` vẫn đòi gate `test` chạy đủ. Nó chỉ ghi các case đỏ vào bản ghi
// `red-first` (CP-129).

const ONLY_HELP = [
  'Khai "testOnly" trong .compass/config.json (ở gốc, hay trong từng repo của "repos"): lệnh chạy riêng',
  'các test có tên khớp {pattern}. Ví dụ:',
  '  "testOnly": "node --test --test-name-pattern=\\"{pattern}\\""',
  '  "testOnly": "npx vitest run -t \\"{pattern}\\""',
  '  "testOnly": "npx jest -t \\"{pattern}\\""',
  '{pattern} là một regex: runner chỉ lọc theo chuỗi con (như @cypress/grep) thì chưa dùng được --only.',
];
const SAFE_TASK_ID = /^[A-Za-z0-9._-]+$/;
const SAFE_CASE_ID = /^[A-Za-z0-9]+$/;
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function testOnlyCommand({ cwd, taskId, only }) {
  const usage = (lines) => ({ exitCode: 2, output: Array.isArray(lines) ? lines.join('\n') : lines });
  const validation = validateTaskId(taskId);
  if (!validation.ok) return usage(validation.reason);
  // Task id đi vào regex và vào dòng lệnh shell: chỉ nhận ký tự không cần escape ở cả hai chỗ.
  if (!SAFE_TASK_ID.test(taskId)) return usage(`Task id "${taskId}" có ký tự ngoài A-Z a-z 0-9 . _ - — không ghép được vào {pattern} an toàn.`);
  const root = findRoot(cwd);
  if (!root) return usage('Không tìm thấy .compass/config.json.');
  const file = specPath(root, taskId);
  if (!existsSync(file)) return usage(`Không tìm thấy spec: ${file}`);
  const spec = parseSpec(readFileSync(file, 'utf8'));
  const specIds = spec.testCases.map((c) => c.id);

  const ids = String(only ?? '').split(',').map((s) => s.trim());
  if (ids.length === 0 || ids.every((s) => s === '')) return usage('--only cần danh sách ID cách nhau bằng dấu phẩy, ví dụ: --only H1,V2');
  const bad = ids.filter((s) => !SAFE_CASE_ID.test(s));
  if (bad.length) return usage(`ID không hợp lệ trong --only: ${bad.map((s) => JSON.stringify(s)).join(', ')} — chỉ chữ và số, cách nhau bằng dấu phẩy.`);
  const unknown = ids.filter((s) => !specIds.includes(s));
  if (unknown.length) return usage(`ID không có trong spec của ${taskId}: ${unknown.join(', ')}. Spec có: ${specIds.join(', ')}`);
  const chosen = [...new Set(ids)];

  const cfg = loadConfig(root, taskId);
  if (!cfg.ok) return usage(cfg.errors.join('\n'));
  let targets;
  if (cfg.config.repos === undefined) {
    targets = [{ name: null, dir: root, command: cfg.config.testOnly }];
  } else {
    const resolved = resolveReposForScope(root, cfg.config, spec.scope);
    if (!resolved.ok) return usage(resolved.errors);
    const chon = reposForScope(resolved.repos, spec.scope);
    if (!chon.length) return usage(`Phạm vi "${spec.scope}" không khớp repo nào đã khai.`);
    targets = chon.map((r) => ({ name: r.name, dir: r.dir, command: r.config.testOnly }));
  }
  // Repo chưa khai `testOnly` không chạy được; repo đã khai vẫn chạy, rồi lệnh thoát mã 2 và nêu tên
  // repo còn thiếu (F2 vòng 1). Không repo nào khai thì không chạy gì.
  const declaredTargets = targets.filter((t) => typeof t.command === 'string' && t.command.trim() !== '');
  const missing = targets.filter((t) => !declaredTargets.includes(t));
  const who = (list) => list.map((t) => (t.name === null ? 'dự án' : `repo ${t.name}`)).join(', ');
  if (!declaredTargets.length) return usage([`Chưa khai "testOnly" cho ${who(missing)}.`, ...ONLY_HELP]);
  const noPattern = declaredTargets.filter((t) => !t.command.includes('{pattern}'));
  if (noPattern.length) {
    return usage([`"testOnly" của ${noPattern.map((t) => (t.name === null ? 'dự án' : `repo ${t.name}`)).join(', ')} không có {pattern}: lệnh đó chạy mọi test, không chọn được case nào.`, ...ONLY_HELP]);
  }

  // Tên test kèm task id (`T-1-H1`), sau nó không còn chữ hay số: H1 không khớp H10.
  const pattern = chosen.map((id) => `${escapeRegex(taskId)}-${id}(?![A-Za-z0-9])`).join('|');
  const parts = [];
  let exitCode = 0;
  for (const t of declaredTargets) {
    const run = runCommand(t.command.split('{pattern}').join(pattern), t.dir);
    parts.push(t.name === null ? run.output : `# repo ${t.name}\n${run.output}`);
    if (run.exitCode !== 0 || run.failure !== null) exitCode = 1;
  }
  const output = parts.join('\n');
  let knownTasks = null;
  try {
    knownTasks = readdirSync(compassDir(root), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch { /* không đọc được thì parser tự biết */ }
  const got = extractRanIds(output, chosen, { taskId, knownTasks, repoNames: declaredTargets.map((t) => t.name).filter(Boolean) });
  const ran = new Set(got.ran);
  const failed = new Set(got.seenOnNonPassLines);
  // CP-129, AC-5: lần đỏ của --only cũng là bằng chứng đỏ-trước. Chỉ ghi lần đỏ, không ghi kết quả gate.
  const sighted = failedIds(output, chosen, { taskId, knownTasks });
  const red = recordSightings(root, taskId, sighted);
  const verdicts = chosen.map((id) => {
    if (ran.has(id)) return `  ${id}: pass`;
    exitCode = 1;
    return failed.has(id) ? `  ${id}: fail` : `  ${id}: không thấy trong output`;
  });
  const silent = chosen.some((id) => !ran.has(id) && !failed.has(id)) ? silentRunner(output) : null;
  return {
    exitCode: missing.length ? 2 : exitCode,
    output: [
      output.trimEnd(),
      '',
      `compass test ${taskId} --only ${chosen.join(',')} — chạy riêng ${chosen.length} case, không ghi kết quả gate:`,
      ...verdicts,
      ...(silent ? ['', ...silentHints(silent)] : []),
      ...(sighted.length ? [`Đã ghi lần đỏ (bằng chứng đỏ-trước): ${sighted.join(', ')}.`] : []),
      ...(red.rejected ? [`⚠ ${REJECTED_NOTE}`] : []),
      '',
      hint(`Không tính là bằng chứng: done vẫn cần gate test chạy đủ trên bản code cuối (compass check ${taskId}).`),
      ...(missing.length ? ['', `Chưa khai "testOnly" cho ${who(missing)}: case của repo đó chưa chạy.`, ...ONLY_HELP] : []),
    ].join('\n'),
  };
}

// CP-124, issue #11 mục 3: suite đỏ mà lệnh test nêu một đường dẫn không có ở thư mục chạy lệnh, nhưng có
// khi tính từ gốc Compass hay từ thư mục một repo khai khác, thì nói thư mục chạy và đường dẫn đúng từ
// đó. Chỉ nói điều đo được: đường dẫn có thật ở chỗ khác. Không bao giờ nêu đường dẫn ra ngoài gốc.
const PATH_TOKEN = /[/\\]|\.[A-Za-z0-9]+$/;
function folderHints(root, config, runs) {
  const bases = [root];
  const repos = config?.repos;
  if (repos && typeof repos === 'object' && !Array.isArray(repos)) {
    for (const [name, own] of Object.entries(repos)) {
      const where = repoDir(root, name, own);
      if (!where.error) bases.push(where.dir);
    }
  }
  const posix = (p) => p.split(path.sep).join('/');
  const hints = [];
  for (const { cmd, dir } of runs) {
    if (typeof cmd !== 'string') continue;
    for (const raw of cmd.split(/\s+/)) {
      const token = raw.replace(/^['"]+|['"]+$/g, '');
      if (!token || token.startsWith('-') || !PATH_TOKEN.test(token) || existsSync(path.resolve(dir, token))) continue;
      const found = bases.map((b) => path.resolve(b, token)).find((p) => isInside(root, p) && existsSync(p));
      if (!found) continue;
      // `../b/…` (file ở repo khác) vẫn nêu: phép kiểm tra "nằm trong gốc" ở trên đã chặn đường ra ngoài.
      const fixed = posix(path.relative(dir, found));
      const where = posix(path.relative(root, dir)) || '.';
      hints.push(`Lệnh test chạy trong \`${where}\`: đường dẫn \`${token}\` không có ở đó. Tính từ thư mục đó, đường dẫn đúng là \`${fixed}\`.`);
    }
  }
  return hints;
}
