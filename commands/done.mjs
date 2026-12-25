import { existsSync, readFileSync } from 'node:fs';
import { findRoot, specPath } from '../lib/paths.mjs';
import { parseSpec } from '../lib/spec-parser.mjs';
import { designWarning } from '../lib/design-evidence.mjs';
import { rulesFor } from '../lib/task-types.mjs';
import { readGates, verifyAllGates, writeGate, parseSlot, slotFor } from '../lib/gate-store.mjs';
import { hashFile } from '../lib/hash.mjs';
import { pass, fail, hint } from '../lib/report.mjs';
import { excludedText, sourceChangeText, taskSourceHash } from '../lib/task-hash.mjs';
import {
  IMPLEMENTED_GATES, SOURCE_DEPENDENT_GATES, BROWSER_GATES, LY_DO_KHONG_DEVURL, PER_REPO_GATES, MACHINE_GATES,
} from '../lib/gates.mjs';
import { checkCommand } from './check.mjs';
import { knowledgeCommand } from './knowledge.mjs';
import { gateConfigHash, loadConfig } from '../lib/config.mjs';
import { resolveReposForScope, reposForScope } from '../lib/repos.mjs';
import { pendingLines } from '../lib/repo-conventions.mjs';

// Một bản ghi "gate không chạy được" mà `done` chấp nhận thay cho bản ghi xanh.
// Hẹp hết mức có thể: chỉ gate cần trình duyệt, và chỉ đúng một lý do — cái duy
// nhất `check` sinh ra. Rộng hơn thì đây thành cửa sau, vì bất kỳ gate nào cũng
// tự khai là không chạy được rồi đi thẳng qua cổng cuối.
//
// `done` KHÔNG đọc `config.json` để tự suy ra lý do. Config là thứ được tin
// (SKILL.md), nên suy từ nó nghĩa là xoá `devUrl` sau một lần `ui` chạy đỏ thì
// gate đỏ đó biến mất. Bản ghi đã ký thì không có cửa đó — chữ ký phủ cả
// `skipReason`, nên sửa lời khai là chữ ký lệch.
//
// Danh tính không kiểm tra ở đây: `verifyAllGates` đã chặn bản ghi sửa tay, chuyển
// khe, hay chép từ task khác trước khi vòng nào chạm tới nó.
function laBoQuaHopLe(record, slot) {
  if (!record || typeof record !== 'object') return false;
  if (record.skipped !== true) return false;
  if (!BROWSER_GATES.includes(parseSlot(slot).gate)) return false;
  return record.skipReason === LY_DO_KHONG_DEVURL;
}

// Repo nào nằm trong phạm vi của task. Đọc config chỉ để biết điều này — như `check` — không bao giờ để
// suy ra một lần pass hay một lần bỏ qua: kết quả phải nằm trong bản ghi đã ký.
//   `mot`     — dự án một repo: khe trần như cũ.
//   `nhieu`   — `repos` liệt kê tên repo trong phạm vi (có thể rỗng).
//   `khongRo` — config không đọc được. Không biết task đụng repo nào, nên ba gate theo repo là chưa chạy
//               và khe trần không được dùng làm chỗ dựa. Task đóng được hôm nay không vì thế mà kẹt: config
//               hỏng sau `check` thì `configHash` của bản ghi `test` đã chặn, hỏng trước thì `check` không chạy.
function phamViRepo(root, spec) {
  const cfg = loadConfig(root);
  if (!cfg.ok) return { cheDo: 'khongRo', repos: [] };
  // Repo khai mà chưa có trên máy, ngoài Phạm vi, không làm task thành "không rõ" (CP-103).
  const resolved = resolveReposForScope(root, cfg.config, spec.scope);
  if (!resolved.ok) return { cheDo: 'khongRo', repos: [] };
  const repos = reposForScope(resolved.repos, spec.scope);
  if (repos.some((r) => r.name === null)) return { cheDo: 'mot', repos: [] };
  return { cheDo: 'nhieu', repos: repos.map((r) => r.name), notes: resolved.notes ?? [] };
}

// Lệnh chạy lại đúng cho một gate. `compass check` chỉ chạm gate bắt buộc của
// loại task, nên với gate chạy thêm nó không sửa được gì — bảo người ta chạy nó
// là chỉ họ đâm vào tường, rồi chạy lại, rồi vẫn đỏ y nguyên.
// Khe có thể mang tên repo (`test@be`), nhưng `compass test@be` không phải lệnh.
// Lệnh chạy lại là tên gate; chạy nó sẽ đi qua mọi repo trong phạm vi.
function cachChayLai(name, taskId, batBuoc) {
  const { gate } = parseSlot(name);
  return batBuoc
    ? `Chạy lại: compass check ${taskId}`
    : `Chạy lại: compass ${gate} ${taskId} — hoặc xoá khoá "${name}" trong .compass/${taskId}/evidence/gate.json nếu không cần gate này`;
}

// Việc treo của CP-98: đơn vị trong phạm vi task mà chưa có convention đã duyệt. Ở đây
// chỉ in, không đổi mã thoát: từ CP-103 (issue #6) chính gate `convention` chặn repo con
// thiếu convention, và `done` đã đòi bản ghi xanh của gate đó. Dòng này còn lại cho gốc,
// thứ không bao giờ bị chặn, và cho file bị xóa sau lần gate xanh. Config không đọc được
// thì không biết task đụng repo nào, nên không nói gì.
//
// Nhiều repo: mục `Phạm vi` không thuộc repo nào là file của gốc, nên gốc cũng là một
// đơn vị của task — như khối "Gốc workspace" của brief (lần soi thứ hai của CP-98).
// Repo khai mà chưa có trên máy, ngoài Phạm vi: `done` cũng nói ra như `check` (CP-103).
const skipNotes = (phamVi) => (phamVi.notes ?? []).map((n) => `ℹ ${n}`);

function conventionPending(root, phamVi, scope) {
  let keys = [];
  if (phamVi.cheDo === 'mot') keys = [null];
  else if (phamVi.cheDo === 'nhieu') {
    const paths = String(scope ?? '').split(/[,\n]/).map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean);
    const rootToo = paths.some((p) => !phamVi.repos.some((n) => p === n || p.startsWith(`${n}/`)));
    keys = [...(rootToo ? [null] : []), ...phamVi.repos];
  }
  const lines = pendingLines(root, keys);
  return lines.length ? ['', ...lines] : [];
}

// CP-134: `check` bỏ gate ui khi không khai devUrl, nên `done` cũng nhắc khi spec có ảnh thiết kế mà chưa có
// ảnh so sánh. Chỉ thêm một dòng: verdict, exit code và bản ghi giữ nguyên.
export function doneCommand({ cwd, taskId }) {
  const result = doneVerdict({ cwd, taskId });
  const root = taskId ? findRoot(cwd) : null;
  const file = root ? specPath(root, taskId) : null;
  if (!file || !existsSync(file)) return result;
  const warning = designWarning(root, taskId, parseSpec(readFileSync(file, 'utf8')));
  return warning ? { ...result, output: `${result.output}\n${warning}` } : result;
}

function doneVerdict({ cwd, taskId }) {
  if (!taskId) return { exitCode: 2, output: 'Thiếu task id.\nDùng: compass done <id>' };

  const root = findRoot(cwd);
  if (!root) return { exitCode: 2, output: 'Không tìm thấy .compass/config.json.' };

  const file = specPath(root, taskId);
  if (!existsSync(file)) return { exitCode: 2, output: `Không tìm thấy spec: ${file}` };

  const spec = parseSpec(readFileSync(file, 'utf8'));
  const rules = rulesFor(spec.type);
  if (!rules) return { exitCode: 2, output: `Loại task không hợp lệ trong spec: "${spec.type}"` };

  const problems = [];

  // Problem nào đã tự nói cách xử lý thì không cần hint chung ở cuối. Đánh dấu
  // ngay lúc tạo, đừng đoán lại từ chuỗi: đoán từ text hỏi sai câu hỏi, và mọi
  // message viết trước CP-16 đều rơi nhầm nhóm.
  const tuCoLoiKhuyen = new Set();
  const themKemLoiKhuyen = (p) => { problems.push(p); tuCoLoiKhuyen.add(p); };
  const them = (p, batBuoc) => (batBuoc ? problems.push(p) : themKemLoiKhuyen(p));

  const integrity = verifyAllGates(root, taskId);
  if (!integrity.ok) {
    if (integrity.tampered.length) {
      problems.push(`chữ ký không khớp ở gate: ${integrity.tampered.join(', ')} — bản ghi đã bị sửa tay.`);
    }
    if (integrity.misslotted?.length) {
      problems.push(`bản ghi ở gate "${integrity.misslotted.join(', ')}" không thuộc slot này — bị chuyển từ gate khác. Coi như gian lận.`);
    }
    if (integrity.wrongTask?.length) {
      problems.push(`bản ghi ở gate "${integrity.wrongTask.join(', ')}" thuộc task khác — bị copy sang task này. Coi như gian lận.`);
    }
    if (integrity.outdated?.length) {
      problems.push(`bản ghi ở gate "${integrity.outdated.join(', ')}" được ghi từ bản Compass cũ, chưa có taskId — không chứng minh được gì ở bản này. Chạy lại: compass check ${taskId}`);
    }
  }

  let gates;
  try {
    gates = readGates(root, taskId);
  } catch (err) {
    if (err.code === 'COMPASS_GATE_CORRUPT') {
      return {
        exitCode: 2,
        output: `Không thể đọc ledger gate tại ${file.replace(/spec\.md$/, 'evidence/gate.json')}.\nBản ghi có thể bị hỏng. Không thể tin tưởng kết quả gate.`,
      };
    }
    return {
      exitCode: 2,
      output: `Không thể đọc ledger gate tại ${file.replace(/spec\.md$/, 'evidence/gate.json')}.\nLỗi: ${err.message}`,
    };
  }

  const required = rules.gates.filter((g) => IMPLEMENTED_GATES.includes(g));
  const unimplemented = rules.gates.filter((g) => !IMPLEMENTED_GATES.includes(g));

  // Gate bắt buộc mà `check` đã từ chối chạy vì repo không có trang nào để mở.
  // Gom lại để báo cáo cuối nói ra — đóng task với hai gate chưa từng chạy là
  // một sự thật, giấu đi thì cổng cuối nói dối.
  const boQua = [];

  // Ba gate đo từng repo (`convention`, `ui`, `visual`): ở dự án nhiều repo, mỗi repo trong phạm vi phải
  // có khe `<gate>@<repo>` của riêng nó. Dự án một repo giữ khe trần như cũ.
  const phamVi = phamViRepo(root, spec);
  const theoRepo = (gate) => PER_REPO_GATES.includes(gate) && phamVi.cheDo !== 'mot';
  // Khe repo bắt buộc: gate bắt buộc, đo theo repo, và repo nằm trong phạm vi. Vòng bắt buộc soi nó, nên
  // vòng gate chạy thêm phải bỏ qua đúng những khe này — không hơn (CP-16).
  const laKheBatBuoc = (slot) => {
    const { gate, repo } = parseSlot(slot);
    return repo !== null && theoRepo(gate) && required.includes(gate) && phamVi.repos.includes(repo);
  };
  // Bản ghi `verifyAllGates` đã từ chối không được đứng tên repo nào: một bản ghi của `be` chép sang khe
  // `fe` vẫn mang `exitCode: 0`, và đọc nó ở đây là cho fe ké phép đo của be.
  const khongTin = new Set([
    ...integrity.tampered, ...(integrity.misslotted ?? []),
    ...(integrity.wrongTask ?? []), ...(integrity.outdated ?? []),
  ]);

  // Khe trần của gate theo repo, ở dự án nhiều repo: không nói được đã đo repo nào — có thể là repo cuối
  // của lần chạy cũ, có thể là cả gốc trước khi khai `repos`. Không bao giờ tính là pass, gate bắt buộc
  // hay chạy thêm cũng vậy. Ghi bản ghi theo repo của cùng gate là khe này tự mất, nên chạy lại là đủ.
  const kheTranMoc = new Set();
  if (phamVi.cheDo === 'nhieu') {
    for (const gate of PER_REPO_GATES) {
      if (!Object.hasOwn(gates, gate)) continue;
      kheTranMoc.add(gate);
      const danhSach = phamVi.repos.length ? phamVi.repos.join(', ') : '(Phạm vi không khớp repo nào)';
      themKemLoiKhuyen(
        `Gate "${gate}" có bản ghi không mang tên repo — task chạy trên nhiều repo nên không biết bản ghi này đã đo repo nào, và nó không được tính. Phải tách thành bản ghi riêng cho từng repo: ${danhSach}.` +
        `\n    ${cachChayLai(gate, taskId, required.includes(gate))}`,
      );
    }
  }

  // CP-123: lỗi nào máy tự chạy lại được. `done` không chạy gì; nó chỉ đánh dấu, rồi `doneWithRerun`
  // chạy `compass check` khi MỌI lỗi đều thuộc loại này. Gate máy cũ vì code hay config đổi, hay đỏ
  // trên code cũ, thì chạy lại được. Spec đổi, bản ghi bị sửa tay, review, ui, visual thì không.
  const currentSourceHash = taskSourceHash(root, taskId);
  const CONFIG_DEPENDENT_GATES = ['test', 'secrets', 'preflight', 'mutation'];
  const rerunnable = new Set();
  const rerunGates = new Set();
  const staleOn = (record, slot) => {
    const g = parseSlot(slot).gate;
    if (!MACHINE_GATES.includes(g)) return false;
    return (SOURCE_DEPENDENT_GATES.includes(g) && Boolean(record.sourceHash) && record.sourceHash !== currentSourceHash)
      || (CONFIG_DEPENDENT_GATES.includes(g) && Boolean(record.configHash) && record.configHash !== gateConfigHash(root, taskId, g));
  };
  // Gate knowledge đỏ vì file nguồn đổi từ lần sync cuối: `--sync` rồi chạy lại là đủ.
  const docsStale = (record, slot) => parseSlot(slot).gate === 'knowledge' && record.staleCount > 0;
  const redProblem = (record, slot) => {
    const p = `Gate "${slot}" chưa pass (exit code ${record.exitCode}).`;
    problems.push(p);
    if (staleOn(record, slot) || docsStale(record, slot)) {
      rerunnable.add(p);
      rerunGates.add(slot);
    }
  };
  const measuresPages = () => Object.entries(gates).some(([slot, record]) => BROWSER_GATES.includes(parseSlot(slot).gate)
    && batBuocKhe(slot) && record && !laBoQuaHopLe(record, slot));
  // Bản ghi "bỏ qua" của ui/visual (repo không khai devUrl) cũng chạy lại được: `check` ghi lại nó mà
  // không dựng dev server hay trình duyệt nào.
  let codeStale = false;
  // Chỉ khe bắt buộc của task (đúng loại task, repo trong Phạm vi): `check` chỉ chạy những khe đó, nên
  // chạy lại một gate chạy tay ngoài danh sách không làm nó mới đi được (F1 vòng 1).
  const staleProblem = (p, slot, batBuoc, record, byCode = false) => {
    them(p, batBuoc);
    if (byCode) codeStale = true;
    if (batBuoc && (MACHINE_GATES.includes(parseSlot(slot).gate) || laBoQuaHopLe(record, slot))) {
      rerunnable.add(p);
      rerunGates.add(slot);
    }
  };

  for (const name of required) {
    if (theoRepo(name)) {
      // Config không đọc được, hay phạm vi không khớp repo nào: không biết phải đòi khe nào, nên gate
      // chưa chạy. Khe trần không được dùng thay.
      if (phamVi.repos.length === 0) {
        problems.push(`Gate "${name}" chưa chạy.`);
        continue;
      }
      // Từng repo một: thiếu một khe là repo đó chưa chạy, không repo nào được ké bản ghi của repo khác.
      // Khe bỏ qua chỉ hợp lệ cho `ui`/`visual` với đúng lý do `check` ghi (CP-33, CP-47).
      for (const repo of phamVi.repos) {
        const slot = slotFor(name, repo);
        const record = khongTin.has(slot) ? null : gates[slot];
        if (!record) {
          problems.push(`Gate "${slot}" chưa chạy.`);
        } else if (laBoQuaHopLe(record, slot)) {
          boQua.push(slot);
        } else if (typeof record.exitCode !== 'number') {
          problems.push(`Gate "${slot}" có bản ghi không ghi exit code — bản ghi hỏng. ${cachChayLai(slot, taskId, true)}`);
        } else if (record.exitCode !== 0) {
          redProblem(record, slot);
        }
      }
      continue;
    }

    const record = gates[name];
    if (!record) {
      problems.push(`Gate "${name}" chưa chạy.`);
      continue;
    }
    if (laBoQuaHopLe(record, name)) {
      boQua.push(name);
      continue;
    }
    if (typeof record.exitCode !== 'number') {
      problems.push(`Gate "${name}" có bản ghi không ghi exit code — bản ghi hỏng. ${cachChayLai(name, taskId, true)}`);
    } else if (record.exitCode !== 0) {
      redProblem(record, name);
    }
  }

  // Gate chạy thêm ngoài danh sách bắt buộc vẫn phải xanh. Người ta chạy nó vì
  // thấy cần, không phải cho vui — bỏ qua một gate đỏ ở đây đúng là "báo xong
  // khi chưa xong", ngay tại cổng sinh ra để chặn điều đó.
  //
  // Muốn bỏ thì xoá bản ghi, đừng để nó nằm đó đỏ.
  //
  // `done` không nằm trong IMPLEMENTED_GATES nên dòng lọc dưới đã loại nó — không
  // cần kiểm tra riêng.
  //
  // Chỉ đúng lệnh chạy lại được: `compass check --only=<gate>` **từ chối** gate
  // ngoài danh sách loại task, nên bảo người ta chạy nó là bảo họ đâm vào tường.
  // Gọi thẳng `compass <gate> <id>` thì chạy được.
  for (const [name, record] of Object.entries(gates)) {
    // Khe có thể mang tên repo: `convention@be`. So nguyên chuỗi với
    // IMPLEMENTED_GATES thì mọi bản ghi đa repo bị bỏ qua như khoá lạ, và một
    // gate đỏ ở repo nào đó lọt thẳng qua cổng cuối.
    const { gate: ten } = parseSlot(name);
    // Bỏ qua **đúng khe trần** mà vòng bắt buộc đã soi, không bỏ qua mọi khe
    // cùng tên gate. `test@be` rơi giữa hai vòng: vòng kia tra khoá `test`,
    // vòng này thấy `test` nằm trong required rồi đi tiếp — và một gate bắt
    // buộc đỏ ở repo lọt thẳng qua cổng cuối.
    if (name === ten && required.includes(ten)) continue;
    // Khe repo bắt buộc vòng trên đã soi; khe trần mốc đã được báo ở trên.
    if (laKheBatBuoc(name) || kheTranMoc.has(name)) continue;
    if (!IMPLEMENTED_GATES.includes(ten)) continue;
    // Ba vòng còn lại đều có chốt này; thiếu ở đây thì một khoá `null` trong sổ
    // làm `done` ném TypeError thay vì báo bản ghi hỏng.
    if (!record || typeof record !== "object") {
      themKemLoiKhuyen(`Khoá "${name}" trong sổ gate không phải bản ghi — sổ hỏng. Xoá khoá đó rồi chạy lại: compass ${ten} ${taskId}`);
      continue;
    }
    // Một khe repo bỏ qua hợp lệ. Vòng bắt buộc phía trên chỉ tra khe trần, nên
    // `ui@frontend` rơi xuống đây; không có chốt này thì `exitCode: null` bị đọc
    // là bản ghi hỏng và task đa repo không đóng được.
    if (laBoQuaHopLe(record, name)) {
      boQua.push(name);
      continue;
    }
    if (typeof record.exitCode !== 'number') {
      themKemLoiKhuyen(`Gate "${name}" có bản ghi không ghi exit code — bản ghi hỏng. Chạy lại: compass ${parseSlot(name).gate} ${taskId}`);
    } else if (record.exitCode !== 0) {
      const doDay = `Gate "${name}" đã chạy và đỏ (exit code ${record.exitCode}).`;
      themKemLoiKhuyen(required.includes(ten)
        ? `${doDay}\n    Chạy lại: compass check ${taskId}`
        : `${doDay} Loại task "${spec.type}" không bắt buộc gate này, nhưng đã chạy thì phải xanh.` +
          `\n    Chạy lại: compass ${ten} ${taskId}` +
          `\n    Hoặc bỏ hẳn: xoá khoá "${name}" trong .compass/${taskId}/evidence/gate.json`);
    }
  }

  // Mọi gate đã chạy đều phải soi hash, không riêng gate bắt buộc. Chỉ soi
  // `exitCode` thì một bản ghi xanh từ ba tuần trước vẫn đóng được task — "đỏ
  // thì tin, xanh thì tin luôn cả khi đã mốc".
  //
  // Gate theo repo ở dự án nhiều repo không có khe trần để soi: bản ghi của nó
  // nằm ở các khe `<gate>@<repo>`, đi vào qua dòng lọc sổ bên dưới. Khe trần mốc
  // đã bị báo ở trên; soi thêm hash của nó chỉ là báo hai lần một chuyện.
  const soi = [...new Set([
    ...required.filter((g) => !theoRepo(g)),
    // Giữ nguyên tên khe (kèm `@repo`) để đọc đúng bản ghi, nhưng lọc theo
    // phần gate — nếu không thì bản ghi đa repo không bao giờ được soi hash.
    // Lớp thứ hai: vòng CP-16 phía trên đã chặn bản ghi đỏ ở khe repo, nên
    // mutation riêng dòng này sẽ sống sót. Giữ vì nó đúng — bỏ đi thì bản ghi
    // đa repo không bao giờ được soi hash, và một bản ghi xanh mốc lọt qua.
    ...Object.keys(gates).filter((g) => IMPLEMENTED_GATES.includes(parseSlot(g).gate) && !kheTranMoc.has(g)),
  ])];
  // Khe repo bắt buộc đỏ hash thì lời khuyên là `check`, như khe trần bắt buộc —
  // không phải "xoá khoá này", vì xoá đi là repo đó thành chưa chạy.
  const batBuocKhe = (name) => required.includes(name) || laKheBatBuoc(name);

  const currentSpecHash = hashFile(file);
  for (const name of soi) {
    const record = gates[name];
    if (record && record.specHash && record.specHash !== currentSpecHash) {
      problems.push(`Spec đã thay đổi sau khi gate "${name}" chạy — phải chạy lại và duyệt lại.`);
    }
  }

  // done đọc sổ cái chứ không chạy lại gate, nên nếu không so mã nguồn thì mọi
  // bằng chứng đều có thể đã nói về code không còn tồn tại: gate xanh xong sửa
  // code, done vẫn đóng. Đây là giới hạn số một trong ba giới hạn SKILL.md nêu.
  //
  // Gate `spec` không đọc code nên không nằm trong danh sách. Các gate còn lại
  // thiếu trường là bản ghi cũ chứ không phải được miễn — cùng luật với
  // configHash, vì `record.sourceHash &&` sẽ âm thầm miễn trừ gate tương lai
  // nào quên ghi.
  // Các gate thường cũ vì cùng một mã băm: nêu file một lần là đủ.
  const said = new Set();
  const changeText = (hash) => {
    if (said.has(hash)) return '';
    said.add(hash);
    return sourceChangeText(root, taskId, hash);
  };
  for (const name of soi) {
    const record = gates[name];
    // So phần gate, không so nguyên khe: `test@be` không nằm trong danh sách
    // tên gate, nên so nguyên chuỗi thì mọi bản ghi đa repo thoát hết.
    if (!record || !SOURCE_DEPENDENT_GATES.includes(parseSlot(name).gate)) continue;
    if (!record.sourceHash) {
      them(`Gate "${name}" không ghi lại mã nguồn đã kiểm tra — bản ghi từ phiên bản cũ. ${cachChayLai(name, taskId, batBuocKhe(name))}`, batBuocKhe(name));
    } else if (record.sourceHash !== currentSourceHash) {
      staleProblem(`Code đã thay đổi sau khi gate "${name}" chạy — bằng chứng nói về bản cũ.${changeText(record.sourceHash)} ${cachChayLai(name, taskId, batBuocKhe(name))}`, name, batBuocKhe(name), record, true);
    }
  }

  // Gate nào chạy lệnh từ config thì BẮT BUỘC phải ghi configHash. Thiếu là bản
  // ghi cũ, không phải được miễn — dùng `record.configHash &&` sẽ âm thầm miễn
  // trừ mọi gate tương lai nào quên ghi.
  //
  // `secrets` đọc `secretsPublic` từ config (CP-91): gỡ một dòng khai sau khi gate
  // xanh mà bản ghi vẫn được tính thì lời khai thu hồi rồi vẫn còn hiệu lực. Bản ghi
  // `secrets` của 3.1.2 trở về trước băm config theo cách khác, nên cũng lệch và
  // phải chạy lại một lần — lời báo nói cả khả năng đó.
  // `preflight` (CP-108) và `mutation` (CP-109) chạy lệnh từ config như `test`.
  for (const name of soi) {
    const record = gates[name];
    const gate = parseSlot(name).gate;
    if (!record || !CONFIG_DEPENDENT_GATES.includes(gate)) continue;
    const chayLai = cachChayLai(name, taskId, batBuocKhe(name));
    if (!record.configHash) {
      them(gate !== 'test'
        ? `Gate "${name}" không ghi lại config.json đã dùng — bản ghi từ phiên bản cũ. ${chayLai}`
        : `Gate "${name}" không ghi lại lệnh test đã dùng — bản ghi từ phiên bản cũ. ${chayLai}`, batBuocKhe(name));
    } else if (record.configHash !== gateConfigHash(root, taskId, gate)) {
      staleProblem(gate === 'preflight'
        ? `config.json đã đổi kể từ khi gate "${name}" chạy — lệnh preflight hay glob migrations có thể đã khác. ${chayLai}`
        : gate === 'mutation'
        ? `config.json đã đổi kể từ khi gate "${name}" chạy — lệnh test của mutation có thể đã khác. ${chayLai}`
        : gate === 'secrets'
        ? `config.json đã đổi kể từ khi gate "${name}" chạy (hoặc bản ghi từ Compass 3.1.2 trở về trước) — danh sách secretsPublic có thể đã khác. ${chayLai}`
        : `Lệnh test đã đổi kể từ khi gate "${name}" chạy — bằng chứng không còn mô tả đúng lệnh sẽ chạy bây giờ. ${chayLai}`, name, batBuocKhe(name), record);
    }
  }

  if (problems.length) {
    // Chỉ gợi ý `check` khi nó thật sự sửa được gì. Vấn đề nằm hết ở gate ngoài
    // danh sách thì `check` chạy xong vẫn đỏ y nguyên, và người dùng quay vòng.
    const deuTuCoLoiKhuyen = problems.length > 0 && problems.every((p) => tuCoLoiKhuyen.has(p));
    const lines = [fail('done', problems)];
    // Nói cả trên nhánh đỏ. Task tắc vì gate khác vẫn đang thiếu hai lớp đo, và
    // người đọc cần biết ngay — đợi tới lúc mọi thứ xanh mới nói thì họ đã quyết
    // định xong từ lâu.
    if (boQua.length) {
      lines.push('', `Gate ${boQua.join(', ')} chưa từng chạy: ${LY_DO_KHONG_DEVURL}.`);
    }
    if (!deuTuCoLoiKhuyen) lines.push('', hint('Chạy: compass check ' + taskId));
    if (unimplemented.length) {
      lines.push('');
      lines.push(`Ghi chú: Gate ${unimplemented.join(', ')} chưa xây dựng ở giai đoạn này.`);
    }
    lines.push(...conventionPending(root, phamVi, spec.scope), ...skipNotes(phamVi));
    return {
      exitCode: 1,
      output: lines.join('\n'),
      // CP-123: mọi lỗi đều là gate máy cũ, nên `doneWithRerun` chạy lại được. Trừ task có gate review
      // mà code đã đổi: diff của task gần như chắc đã đổi, review phải mở vòng soi mới, và chạy lại
      // cả bộ test trước khi có người soi chỉ tốn thời gian. `done` không tự so lại diff của review.
      // Task có bản ghi ui/visual bắt buộc đã đo trang thật cũng không (F1 vòng 1b): `check` sẽ dựng dev
      // server và trình duyệt, kể cả khi chỉ config.json đổi.
      rerun: problems.every((p) => rerunnable.has(p))
        ? {
          gates: [...rerunGates],
          blockedBy: codeStale && rules.gates.includes('review') ? 'review' : (measuresPages() ? 'browser' : null),
        }
        : null,
    };
  }

  // Cổng cuối cũng phải để lại bằng chứng. Không ghi thì `status` không biết
  // task đã đóng, và cổng quyết định "xong hay chưa" là cổng duy nhất không
  // có sổ sách.
  writeGate(root, taskId, {
    gate: 'done',
    exitCode: 0,
    // `gateCount` đếm gate đã đo, không đếm gate bỏ qua. Ai đọc sổ sau này phải
    // thấy đúng số phép đo đứng sau task, và `skipped` nói phần còn thiếu.
    gateCount: soi.length - boQua.length,
    gates: soi,
    skipped: boQua,
    closedAt: new Date().toISOString(),
    specHash: currentSpecHash,
    sourceHash: currentSourceHash,
    configHash: gateConfigHash(root, taskId, 'test'),
  });

  // Đếm gate thật sự đã đo. Gộp cả gate bỏ qua vào con số này là nói "6 gate đã
  // pass" cho một task chỉ đo được 4 — đúng kiểu báo xong khi chưa xong mà cổng
  // này sinh ra để chặn.
  const daDo = soi.filter((name) => !boQua.includes(name));
  const lines = [pass('done', `${daDo.length} gate đã pass`)];
  if (boQua.length) {
    lines.push(`Gate ${boQua.join(', ')} chưa từng chạy: ${LY_DO_KHONG_DEVURL}. Repo không có trang nào để đo, nên hai lớp này không có bằng chứng nào cả.`);
  }
  if (unimplemented.length) {
    lines.push(`Gate ${unimplemented.join(', ')} chưa xây dựng ở giai đoạn này và không được kiểm tra.`);
  }
  const left = excludedText(root, taskId);
  if (left) lines.push(`ℹ ${left}`);
  lines.push('', `Task ${taskId} hoàn thành. Bằng chứng: .compass/${taskId}/evidence/`);
  lines.push(...conventionPending(root, phamVi, spec.scope), ...skipNotes(phamVi));

  return {
    exitCode: 0,
    output: lines.join('\n'),
  };
}

// CP-123, issue #11 mục 1: `compass done` tự chạy lại gate máy đã cũ. `doneCommand` chỉ phán và đánh
// dấu; hàm này chạy `compass check` một lần khi mọi lỗi đều chạy lại được, rồi phán lại. Gate knowledge
// đỏ chỉ vì file nguồn đổi từ lần sync cuối thì `--sync` trước. `noRerun` giữ đúng hành vi cũ.
export async function doneWithRerun({ cwd, taskId, noRerun = false }) {
  const first = doneCommand({ cwd, taskId });
  const plain = ({ exitCode, output }) => ({ exitCode, output });
  if (noRerun || first.exitCode === 0 || !first.rerun) return plain(first);
  if (first.rerun.blockedBy) {
    const why = first.rerun.blockedBy === 'review'
      ? 'task có gate review mà code đã đổi, nên review phải mở vòng soi mới'
      : 'task đo giao diện (ui/visual) trên trang thật, nên chạy lại phải dựng dev server và trình duyệt';
    return {
      exitCode: first.exitCode,
      output: [first.output, '', `ℹ Không tự chạy lại: ${why}. Chạy: compass check ${taskId}`].join('\n'),
    };
  }
  const lines = [`ℹ done chạy lại compass check vì gate đã cũ: ${first.rerun.gates.join(', ')}`];
  if (first.rerun.gates.some((slot) => parseSlot(slot).gate === 'knowledge')) {
    const k = knowledgeCommand({ cwd });
    if (k.exitCode === 1 && k.sourcesStale) {
      const synced = knowledgeCommand({ cwd, sync: true });
      lines.push('ℹ Tài liệu máy sinh cũ hơn code: done chạy compass knowledge --sync trước.', synced.output);
    }
  }
  const checked = await checkCommand({ cwd, taskId });
  lines.push(checked.output, '');
  const second = doneCommand({ cwd, taskId });
  return { exitCode: second.exitCode, output: [...lines, second.output].join('\n') };
}
