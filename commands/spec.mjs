import { existsSync, readFileSync } from 'node:fs';
import { findRoot, specPath, validateTaskId } from '../lib/paths.mjs';
import { validateSpec } from '../lib/spec-validator.mjs';
import { writeGate } from '../lib/gate-store.mjs';
import { hashFile } from '../lib/hash.mjs';
import { pass, fail, hint, info } from '../lib/report.mjs';
import { loadConfig } from '../lib/config.mjs';
import { parseSpec } from '../lib/spec-parser.mjs';
import { resolveReposForScope, reposForScope } from '../lib/repos.mjs';

// `reviewHint` mặc định bật: lời nhắc đưa spec đi duyệt thuộc về lúc chạy
// `compass spec` một mình. `check` tắt nó — lúc đó spec đã duyệt, code đã viết.
// Người gọi quyết, không ai lọc câu này khỏi output sau khi nhận về.
export function specCommand({ cwd, taskId, reviewHint = true }) {
  if (!taskId) return { exitCode: 2, output: 'Thiếu task id.\nDùng: compass spec <id>' };

  const validation = validateTaskId(taskId);
  if (!validation.ok) {
    return { exitCode: 2, output: validation.reason };
  }

  const root = findRoot(cwd);
  if (!root) {
    return { exitCode: 2, output: 'Không tìm thấy .compass/config.json.\nChạy: compass init <id> --type=<loại>' };
  }

  const file = specPath(root, taskId);
  if (!existsSync(file)) {
    return { exitCode: 2, output: `Không tìm thấy spec: ${file}` };
  }

  const markdown = readFileSync(file, 'utf8');
  const result = validateSpec(markdown, { root });

  writeGate(root, taskId, {
    gate: 'spec',
    exitCode: result.ok ? 0 : 1,
    checkedAt: new Date().toISOString(),
    specHash: hashFile(file),
    errorCount: result.errors.length,
  });

  if (!result.ok) {
    return {
      exitCode: 1,
      output: [fail('spec', result.errors), '', hint('Sửa spec rồi chạy lại: compass spec ' + taskId)].join('\n'),
    };
  }

  if (!reviewHint) return { exitCode: 0, output: pass('spec') };

  return {
    exitCode: 0,
    output: [
      pass('spec'),
      ...testCommandLines(root, markdown),
      '',
      hint('Đưa spec cho người duyệt. Duyệt xong mới bắt đầu code.'),
    ].join('\n'),
  };
}

// Lệnh gate test sẽ chạy, in cho người duyệt thấy trước khi duyệt (CP-127): `Lệnh test:` sai
// mà duyệt rồi mới phát hiện thì spec phải đổi sau khi duyệt. Chọn đúng như gate test, không chạy.
function testCommandLines(root, markdown) {
  const cfg = loadConfig(root);
  if (!cfg.ok) return [info(`Lệnh test: không đọc được config — ${cfg.errors[0]}`)];
  const spec = parseSpec(markdown);
  // Cùng cách chọn repo với gate test: repo nào không khớp Phạm vi thì không có lệnh nào chạy.
  const resolved = resolveReposForScope(root, cfg.config, spec.scope);
  if (!resolved.ok) return [info(`Lệnh test: ${resolved.errors[0]}`)];
  const repos = reposForScope(resolved.repos, spec.scope);
  if (repos.length === 0) return [info(`Lệnh test: Phạm vi "${spec.scope}" không khớp repo nào đã khai — gate test sẽ dừng.`)];
  return repos.map((r) => {
    const c = testCommandFor(cfg.config, spec, r.name);
    return info(`Lệnh test${r.name ? ` (${r.name})` : ''}: ${c.cmd} (từ ${c.from}, chạy ở ${r.dir})`);
  });
}

// Thứ tự gate test chọn lệnh cho một repo (`commands/test.mjs`): `test` riêng của repo, rồi
// `Lệnh test:` của spec, rồi `test` chung. `null` là dự án một repo.
function testCommandFor(config, spec, name) {
  const own = name === null ? undefined : config.repos?.[name]?.test;
  if (own != null) return { cmd: own, from: `config repos.${name}` };
  if (spec.testCommand !== null) return { cmd: spec.testCommand, from: 'spec' };
  return { cmd: config.test, from: 'config' };
}
