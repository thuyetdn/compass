import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findRoot, compassDir, taskDir, specPath, configPath, validateTaskId } from '../lib/paths.mjs';
import { TASK_TYPES, rulesFor } from '../lib/task-types.mjs';
import { DEFAULT_CONFIG, loadConfig } from '../lib/config.mjs';
import { resolveRepos } from '../lib/repos.mjs';
import { pendingLines, readDeclaredRepos } from '../lib/repo-conventions.mjs';
import { hint } from '../lib/report.mjs';
import { ensureCompassGitignore } from '../lib/signature.mjs';
import { conventionStatus } from '../lib/convention-draft.mjs';
import { detectRepos } from '../lib/repo-detect.mjs';
import { REAL_WORLD_ITEMS } from '../lib/spec-sections.mjs';
import { checkCrossText, writeCrossRecord } from '../lib/cross-review.mjs';
import { readLedger, specKeyOf } from '../lib/review-ledger.mjs';
import { parseSpec } from '../lib/spec-parser.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(here, '..', 'templates', 'spec.md');

const ENV_TYPES = ['feature-m', 'feature-l'];
const ENV_TEMPLATE = [
  '## Môi trường',
  '<sự thật ngoài diff mà người soi cần: migration đã chạy ở stage nào, cờ theo stage, PR của team khác, thứ tự merge.',
  'Mỗi hàng một nguồn và một ngày. Không có gì như vậy thì thay cả mục bằng một dòng "Không áp dụng: <lý do>".>',
  '',
  '| Sự thật | Nguồn | Ngày |',
  '|---|---|---|',
  '| <sự thật> | <nguồn> | <YYYY-MM-DD> |',
  '',
  '',
].join('\n');

// Tình huống thật mà review chéo hay bắt (CP-127, issue #16): từ feature-m, mỗi mục trỏ tới case
// hay ghi không áp dụng. Chữ mẫu cố ý không qua gate spec.
const REAL_WORLD_TEMPLATE = [
  '## Tình huống thật',
  '<mỗi tình huống trỏ tới ID case phủ nó, hay "không áp dụng — <lý do>". Không tình huống nào áp dụng thì thay cả mục bằng một dòng "Không áp dụng: <lý do>".>',
  '',
  ...REAL_WORLD_ITEMS.map((it) => `- ${it}: <ID case>`),
  '',
].join('\n');

// AC của ticket chép nguyên văn (CP-128, issue #8): từ feature-m, mỗi case trỏ AC nó phủ bằng tag
// trong mô tả, và spec qua hai bước soi trước khi duyệt. Chữ mẫu cố ý không qua gate spec.
const REQUIREMENTS_TEMPLATE = [
  '## Yêu cầu gốc',
  '<chép nguyên văn AC của ticket, mỗi AC một dòng "AC-<n>: <nội dung>". Mỗi case trong bảng ghi AC nó phủ bằng tag trong mô tả, ví dụ [AC-1].>',
  '',
  'AC-1: <chép nguyên văn AC của ticket>',
  '',
  '',
].join('\n');

// Hỏi git thật xem `data/` của task này có bị bỏ qua không — luật có thể nằm ở
// `.gitignore` gốc repo, ở thư mục cha, hay ở exclude toàn cục, và chỉ git mới
// gộp được hết. Dò một đường dẫn chứ không cần file có thật.
//   true  — git nói đã che (exit 0)
//   false — git nói chưa che (exit 1)
//   null  — không hỏi được: không có git, hay không phải repo (exit 128)
function dataIgnored(root, taskId) {
  const r = spawnSync('git', ['check-ignore', '-q', `.compass/${taskId}/data/x.csv`], {
    cwd: root,
    stdio: 'ignore',
  });
  if (r.error) return null;
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  return null;
}

// Một dòng, chỉ khi có chuyện để nói — dự án mới thì output giữ nguyên.
// Bản nâng nói đúng các dòng vừa thêm: file đã che `data/` mà nghe "thêm data/"
// thì người đọc tưởng trước đó dữ liệu khách đã hở (CP-80).
const VI_SAO = {
  'data/': 'kết quả query, log, dump',
  'review-brief.md': 'brief soi code sinh lại mỗi lần chạy review',
};

function gitignoreLine(root, taskId, { state, added = [] }) {
  if (state === 'upgraded') {
    const what = added.map((l) => `${l} (${VI_SAO[l] ?? 'mặc định mới'})`).join(' và ');
    return `Đã nâng .compass/.gitignore: thêm ${what} — không lên git.`;
  }
  const warn = 'Cảnh báo: .compass/.gitignore chưa che data/ — kết quả query production có thể ' +
    'lên git. Thêm dòng `data/` vào .compass/.gitignore.';
  // File của người dùng: không đụng, chỉ nói khi git xác nhận data/ hở. Không
  // hỏi được git thì im — ngoài repo thì chẳng có gì để lọt.
  if (state === 'user') return dataIgnored(root, taskId) === false ? warn : null;
  // Định nâng mà không ghi được: file vẫn thiếu data/. Im chỉ khi git xác nhận
  // có luật khác đã che; còn lại phải nói, không được khai là đã nâng.
  if (state === 'failed') return dataIgnored(root, taskId) === true ? null : warn;
  return null;
}

export function initCommand({ cwd, taskId, type, from = null, findings = null }) {
  if (!taskId) {
    return { exitCode: 2, output: 'Thiếu task id.\nDùng: compass init <id> --type=<loại>' };
  }

  const validation = validateTaskId(taskId);
  if (!validation.ok) {
    return { exitCode: 2, output: validation.reason };
  }
  if (from !== null || findings !== null) return initFromCross({ cwd, taskId, type, from, findings });

  if (!type) {
    return {
      exitCode: 2,
      output: `Thiếu --type. Phải là một trong: ${TASK_TYPES.join(', ')}`,
    };
  }
  const rules = rulesFor(type);
  if (!rules) {
    return {
      exitCode: 2,
      output: `Loại task không hợp lệ: "${type}". Phải là một trong: ${TASK_TYPES.join(', ')}`,
    };
  }

  const found = findRoot(cwd);
  const root = found ?? cwd;
  const isNewProject = !found;

  mkdirSync(compassDir(root), { recursive: true });
  if (!existsSync(configPath(root))) {
    writeFileSync(configPath(root), JSON.stringify(DEFAULT_CONFIG, null, 2));
  }

  // .salt không được rời khỏi máy này, và data/ — kết quả query production —
  // cũng vậy. Ghi qua cùng hàm `getSalt` dùng, nên lệnh nào chạy trước cũng ra
  // cùng một file. `init` chạy đầu mỗi task, nên đây cũng là chỗ dự án cũ được
  // nâng: file một dòng `.salt` do bản trước viết.
  const ignoreState = ensureCompassGitignore(root);

  const spec = specPath(root, taskId);
  if (existsSync(spec)) {
    return { exitCode: 2, output: `Spec đã tồn tại: ${spec}` };
  }

  mkdirSync(taskDir(root, taskId), { recursive: true });
  // Git trên Windows (`core.autocrlf`) checkout template với CRLF; file sinh ra luôn dùng LF (CP-138).
  const filled = readFileSync(TEMPLATE, 'utf8')
    .replaceAll('\r\n', '\n')
    .replaceAll('{{taskId}}', taskId)
    .replaceAll('{{type}}', type)
    .replaceAll('{{minTests}}', String(rules.minTests))
    .replaceAll('{{layers}}', rules.requiredLayers.join(', '))
    // Từ feature-m, spec phải có sự thật môi trường (CP-108). Hàng mẫu cố ý không qua gate spec.
    .replaceAll('{{environment}}', ENV_TYPES.includes(type) ? ENV_TEMPLATE : '')
    .replaceAll('{{realWorld}}', ENV_TYPES.includes(type) ? REAL_WORLD_TEMPLATE : '')
    .replaceAll('{{requirements}}', ENV_TYPES.includes(type) ? REQUIREMENTS_TEMPLATE : '')
    .replaceAll('{{acTag}}', ENV_TYPES.includes(type) ? '[AC-1]' : '');
  writeFileSync(spec, filled);

  const lines = [];
  if (isNewProject) {
    lines.push(`Khởi tạo dự án Compass mới tại: ${root}`);
  }
  lines.push(
    `Đã tạo task ${taskId} (loại ${type})`,
    `  spec: ${spec}`,
  );
  const ignoreLine = gitignoreLine(root, taskId, ignoreState);
  if (ignoreLine) lines.push(ignoreLine);
  // Task nào cũng mở bằng `init`, nên đây là chỗ convention thiếu hay đã cũ được
  // nói ra trước khi ai viết spec — không đợi người nhớ mà hỏi (CP-82).
  lines.push(...conventionStatus(root).lines);
  // Từng repo con chưa có convention đã duyệt (CP-103, issue #6): gate `convention` sẽ đỏ
  // ở repo đó, nên nói ngay lúc mở task, khi chưa ai viết dòng code nào. Spec còn trống
  // nên chưa biết Phạm vi: nhắc mọi repo khai mà có trên máy.
  const declared = readDeclaredRepos(root);
  if (declared.ok && declared.repos !== null) {
    const cfg = loadConfig(root);
    const present = cfg.ok ? resolveRepos(root, cfg.config, { allowMissing: true }) : { ok: false };
    if (present.ok) lines.push(...pendingLines(root, present.repos.map((r) => r.name).filter((n) => n !== null)));
  }
  lines.push(
    '',
    hint('Điền spec, rồi chạy: compass spec ' + taskId)
  );

  return {
    exitCode: 0,
    output: lines.join('\n'),
  };
}

// `compass init <mới> --type=<loại> --from=<id> --findings=<reported.json>` (CP-132): task sửa PR. Kiểm tra mọi
// thứ trước khi ghi: task gốc, loại có gate review, file findings qua rubric vòng 1. Spec đã có dòng
// `Từ task: <id>` mà sổ cái chưa có vòng nào thì chỉ nhập lại bản ghi review chéo, không đụng spec.
function initFromCross({ cwd, taskId, type, from, findings }) {
  if (from === null || from === '') return { exitCode: 2, output: '--findings cần --from=<task gốc>: task mà người soi chéo đã soi PR của nó.' };
  if (findings === null || findings === '') return { exitCode: 2, output: '--from cần --findings=<reported.json>: file kết quả compass pr của người soi chéo.' };
  const fromCheck = validateTaskId(from);
  if (!fromCheck.ok) return { exitCode: 2, output: `--from: ${fromCheck.reason}` };
  const root = findRoot(cwd);
  if (!root) return { exitCode: 2, output: 'Không tìm thấy .compass/config.json: task sửa PR cần dự án Compass có task gốc.' };
  const originSpec = specPath(root, from);
  if (!existsSync(originSpec)) return { exitCode: 2, output: `Task gốc ${from} không có spec: ${originSpec}` };

  const file = path.resolve(cwd, findings);
  if (!existsSync(file)) return { exitCode: 2, output: `Không thấy file findings: ${file}` };
  if (statSync(file).isDirectory()) return { exitCode: 2, output: `${file} là thư mục, không phải file findings.` };
  const text = readFileSync(file, 'utf8');
  const checked = checkCrossText(text);
  if (!checked.ok) {
    return { exitCode: 2, output: [`File findings ${file} không dùng được:`, ...checked.errors.map((e) => `  ${e}`)].join('\n') };
  }
  const summary = `Nhận ${checked.record.length} finding của review chéo (brief ${checked.brief}): ${checked.counts.fix} fix, ${checked.counts.kept} kept, ${checked.counts.info} Info.`;

  const spec = specPath(root, taskId);
  if (existsSync(spec)) {
    const own = readFileSync(spec, 'utf8');
    if (parseSpec(own).fromTask !== from) return { exitCode: 2, output: `Spec đã tồn tại: ${spec}` };
    const ledger = readLedger(root, taskId, specKeyOf(own));
    if (ledger.rounds.length) {
      return { exitCode: 2, output: `Task ${taskId} đã có vòng ${ledger.rounds.at(-1).round} được chấm: không nhập lại findings của review chéo được nữa.` };
    }
    writeCrossRecord(root, taskId, { from, brief: checked.brief, findings: text });
    return { exitCode: 0, output: [`Đã nhập lại findings của review chéo cho task ${taskId}; spec giữ nguyên.`, summary].join('\n') };
  }

  const rules = type ? rulesFor(type) : null;
  if (rules && !rules.gates.includes('review')) {
    return { exitCode: 2, output: `Loại ${type} không có gate review, nên task sửa PR không có vòng soi nào để nối findings của review chéo vào. Dùng feature-s trở lên.` };
  }
  let head;
  try {
    head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return { exitCode: 2, output: 'Không đọc được HEAD: task sửa PR lấy Gốc soi là đầu PR đang checkout.' };
  }

  const created = initCommand({ cwd, taskId, type });
  if (created.exitCode !== 0) return created;
  const scope = readFileSync(originSpec, 'utf8').match(/^Phạm vi:.*$/m)?.[0] ?? null;
  const filled = readFileSync(spec, 'utf8').replace(/^Phạm vi:.*$/m, (line) => `${scope ?? line}\nTừ task: ${from}\nGốc soi: ${head}`);
  writeFileSync(spec, filled);
  writeCrossRecord(root, taskId, { from, brief: checked.brief, findings: text });
  return {
    exitCode: 0,
    output: [
      created.output.replace(/\n\n→[^\n]*$/, ''),
      summary,
      `Gốc soi: ${head.slice(0, 7)} (HEAD, đầu PR người soi chéo đã thấy). Đối chiếu id brief với báo cáo của người soi.`,
      '',
      hint(`Điền spec, rồi chạy: compass spec ${taskId}`),
    ].join('\n'),
  };
}

// `compass init --multi` — dựng config cho dự án nhiều repo bằng cách đọc các
// thư mục con, thay vì hỏi người dùng từng repo một.
//
// Lệnh này không nhận task id: nó dựng **config**, không mở task. Chạy một lần
// lúc bắt đầu dự án, rồi `init <id> --type=` như bình thường.
//
// Ba lúc nó từ chối ghi, và cả ba đều vì cùng một lý do — ghi ra một config sai
// tệ hơn không ghi gì, vì người dùng tin là nó đúng:
//   - config đã có     → in cái dò được, để người tự gộp
//   - không thấy repo  → dự án một repo, `init <id>` lo được
//   - devUrl trùng nhau → phải người chọn cổng, đoán thì `visual` chụp nhầm trang
export function initMultiCommand({ cwd, taskId }) {
  // `compass init TD-1 --multi` từng ghi config rồi exit 0, im lặng bỏ task id
  // — người gõ tin là TD-1 đã được tạo, mà không có task nào cả. Lệnh này dựng
  // config, không mở task; hai việc đó không gộp được.
  if (taskId) {
    return {
      exitCode: 2,
      output: [
        `--multi không nhận task id, nhưng nhận được "${taskId}".`,
        '',
        hint('Dựng config: compass init --multi · Mở task: compass init <id> --type=<loại>'),
      ].join('\n'),
    };
  }

  const root = findRoot(cwd) ?? cwd;
  const found = detectRepos(root);
  const lines = [];

  const describe = (repo) => {
    const parts = [`  "${repo.name}": test = ${repo.entry.test}`];
    if (repo.entry.devUrl) parts.push(`      dev = ${repo.entry.dev} · ${repo.entry.devUrl}`);
    return parts.join('\n');
  };

  if (found.repos.length === 0) {
    lines.push('Không tìm thấy repo con nào có package.json.');
    for (const p of found.problems) lines.push(`  ${p.name}: ${p.reason}`);
    lines.push('', hint('Dự án một repo thì dùng: compass init <id> --type=<loại>'));
    return { exitCode: 2, output: lines.join('\n') };
  }

  lines.push(`Dò được ${found.repos.length} repo:`);
  for (const repo of found.repos) lines.push(describe(repo));

  if (found.problems.length) {
    lines.push('', 'Cần bạn nhìn:');
    for (const p of found.problems) lines.push(`  ${p.name}: ${p.reason}`);
  }

  const config = { ...DEFAULT_CONFIG, repos: {} };
  for (const repo of found.repos) config.repos[repo.name] = repo.entry;
  const block = JSON.stringify(config, null, 2);

  if (found.conflicts.length) {
    lines.push('', 'Chưa ghi — hai repo cùng một devUrl, phải bạn chọn cổng:');
    for (const c of found.conflicts) {
      lines.push(`  ${c.url} ← ${c.names.join(', ')}`);
    }
    lines.push('', hint('Khai cổng trong config của từng repo rồi chạy lại.'));
    return { exitCode: 2, output: lines.join('\n') };
  }

  if (found.problems.length) {
    lines.push('', 'Chưa ghi — còn thư mục cần bạn quyết. Config dò được:', block);
    return { exitCode: 2, output: lines.join('\n') };
  }

  if (existsSync(configPath(root))) {
    lines.push('', 'Chưa ghi — config.json đã có. Phần dò được, bạn tự gộp:', block);
    return { exitCode: 2, output: lines.join('\n') };
  }

  mkdirSync(compassDir(root), { recursive: true });
  writeFileSync(configPath(root), block);
  ensureCompassGitignore(root);

  lines.push('', `Đã ghi: ${configPath(root)}`);
  lines.push('', hint('Đọc lại cùng người dùng: compass status'));
  return { exitCode: 0, output: lines.join('\n') };
}
