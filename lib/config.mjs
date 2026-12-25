import { existsSync, readFileSync } from 'node:fs';
import { configPath, taskConfigPath } from './paths.mjs';
import { hashFile, sha256 } from './hash.mjs';
import { hashExcludeErrors } from './hash-exclude.mjs';

export const DEFAULT_CONFIG = {
  test: 'npm test',
};

// `testReporter` từng được kiểm tra hợp lệ rồi trả về, nhưng không chỗ nào đọc —
// một trường hứa việc nó không làm. Nó bẫy đúng chiều tệ nhất: người dùng khai
// "tap" rồi tin là xong, không ghép `--reporter=tap` vào lệnh Vitest, nên output
// chỉ in tên file. Mọi ID biến mất và gate `test` báo thiếu case mà không rõ vì sao.
//
// Bỏ kiểm tra, nhưng không chặn config cũ: `status` nói trường này vô tác dụng và chỉ
// chỗ đúng để ghép cờ. Compass không tự đoán runner rồi ghép hộ — đoán từ chuỗi
// như `yarn test:ci --shard=2/4` mà sai thì hỏng lệnh test đang chạy tốt.
export const DEAD_FIELDS = ['testReporter'];

// Có `taskId` thì đè `.compass/<task>/config.json` lên, khi file đó có (issue #20).
export function loadConfig(root, taskId = null) {
  const shared = loadShared(root);
  if (!shared.ok || taskId === null) return shared;
  const own = readTaskConfig(root, taskId);
  if (own === null) return shared;
  const errors = own.errors ?? taskConfigErrors(own.raw, shared.config);
  if (errors.length) return { ok: false, errors: errors.map((e) => `.compass/${taskId}/config.json: ${e}`) };
  return { ok: true, config: overlay(shared.config, own.raw) };
}

// Chỉ hai khóa này viết cho đúng một task: lệnh chạy riêng vài case, và lệnh test nhanh của mutation. Mọi khóa
// khác (danh sách file bỏ qua, lens review, lệnh của gate `test`…) là luật chung, một task không tự nới được.
// Lệnh gate `test` riêng của task đã có chỗ khai: dòng `Lệnh test:` trong spec, nơi người duyệt nhìn thấy.
const TASK_KEYS = ['testOnly', 'mutation'];
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function readTaskConfig(root, taskId) {
  const file = taskConfigPath(root, taskId);
  if (!existsSync(file)) return null;
  try {
    return { raw: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (err) {
    return { errors: [`không phải JSON hợp lệ: ${err.message}`] };
  }
}

function taskConfigErrors(raw, shared) {
  if (!isObject(raw)) return ['phải là một object.'];
  const errors = [];
  const wrongKeys = (own, where, allowed) => {
    for (const key of Object.keys(own)) {
      if (!allowed.includes(key)) errors.push(`khóa "${where}${key}" không đè được theo task. Đè được: ${TASK_KEYS.map((k) => `"${k}"`).join(', ')}, ở gốc hay trong từng repo của "repos".`);
    }
  };
  wrongKeys(raw, '', [...TASK_KEYS, 'repos']);
  // Repo khai riêng một khóa thì không đọc khóa đó ở gốc nữa: nhận file rồi im lặng chạy lệnh cũ là tệ nhất.
  for (const key of TASK_KEYS.filter((k) => raw[k] !== undefined)) {
    const owners = Object.entries(isObject(shared.repos) ? shared.repos : {}).filter(([, r]) => r?.[key] !== undefined).map(([name]) => name);
    if (owners.length) errors.push(`"${key}" ở gốc không có tác dụng với repo đã khai "${key}" riêng (${owners.join(', ')}). Khai trong "repos", dưới tên repo của task.`);
  }
  if (raw.repos === undefined) return errors;
  if (!isObject(raw.repos)) return [...errors, '"repos" phải là object, mỗi khóa là một repo.'];
  for (const [name, own] of Object.entries(raw.repos)) {
    if (!isObject(shared.repos) || !Object.hasOwn(shared.repos, name)) errors.push(`repo "${name}" không có trong "repos" của config.json chung.`);
    else if (!isObject(own)) errors.push(`"repos.${name}" phải là object.`);
    else wrongKeys(own, `repos.${name}.`, TASK_KEYS);
  }
  return errors;
}

// `mutation` gộp theo từng khóa con: task chỉ nêu `test`, còn `link` hay `max` vẫn lấy ở config chung.
function overlayKeys(base, own) {
  const out = { ...base };
  if (own.testOnly !== undefined) out.testOnly = own.testOnly;
  if (own.mutation !== undefined) out.mutation = isObject(base?.mutation) && isObject(own.mutation) ? { ...base.mutation, ...own.mutation } : own.mutation;
  return out;
}

function overlay(shared, own) {
  const out = overlayKeys(shared, own);
  if (own.repos) {
    out.repos = { ...shared.repos };
    // Repo không khai `mutation` riêng thì dùng bản ở gốc: khóa con mà task không nêu cũng lấy từ đó.
    for (const [name, r] of Object.entries(own.repos)) {
      const base = shared.repos[name];
      out.repos[name] = overlayKeys(r.mutation !== undefined && base?.mutation === undefined && out.mutation !== undefined ? { ...base, mutation: out.mutation } : base, r);
    }
  }
  return out;
}

// `configHash` của một gate. Chỉ gate `mutation` đọc config riêng của task; gate khác, và task không có file
// đó, giữ đúng giá trị như trước.
export function gateConfigHash(root, taskId, gate) {
  const shared = hashFile(configPath(root));
  if (gate !== 'mutation' || !existsSync(taskConfigPath(root, taskId))) return shared;
  return sha256(`${shared}\n${hashFile(taskConfigPath(root, taskId))}`);
}

function loadShared(root) {
  const file = configPath(root);
  if (!existsSync(file)) {
    return { ok: false, errors: [`Không tìm thấy config: ${file}`] };
  }

  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    return { ok: false, errors: [`config.json không phải JSON hợp lệ: ${err.message}`] };
  }

  const errors = [];
  if (typeof raw.test !== 'string' || raw.test.trim() === '') {
    errors.push('config.json thiếu trường "test" (lệnh chạy test)');
  }
  errors.push(...hashExcludeErrors(raw.hashExclude));
  if (errors.length) return { ok: false, errors };
  return { ok: true, config: raw };
}
