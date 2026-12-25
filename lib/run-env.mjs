import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { SECRET_FILE } from './secrets-scan.mjs';
import { unseenBySource } from './task-hash.mjs';

// Dấu của những thứ quyết được kết quả một lệnh test mà mã băm nguồn không thấy đổi. `check` chỉ dùng lại kết
// quả khi dấu này còn y nguyên:
//   - file `.env`: mã băm chỉ giữ cỡ của nó, vì mã băm nội dung làm lộ giá trị (CP-40). Ở đây thêm mtime;
//   - file git biết mà mã băm không đọc: trong `build/`, `dist/`…, sau một symlink, hay lớn hơn 5 MB;
//   - gói đã cài: file mà trình quản lý gói ghi lại sau mỗi lần cài, cạnh mọi `package.json` và `composer.json`;
//   - bản Node đang chạy Compass.
// Null khi có code của task mà không cách nào biết đã đổi chưa (repo là worktree liên kết…): khi đó không dùng lại.
// Còn lại thì không thấy được: file bị git bỏ qua, một file sửa tay trong `node_modules`, database, dịch vụ ngoài.
const INSTALLED = [
  'node_modules/.package-lock.json', // npm
  'node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml', '.pnp.cjs', // yarn
  'node_modules/.modules.yaml', // pnpm
  'vendor/composer/installed.json', // composer
];

const stamp = (file) => {
  try {
    const s = statSync(file, { throwIfNoEntry: false });
    return s ? `${s.size}:${s.mtimeMs}` : null;
  } catch (err) {
    return `lỗi ${err.code}`;
  }
};

const listOf = (dir) => { try { return readdirSync(dir); } catch { return []; } };

export function runEnvStamp(root, taskId, dirs) {
  const unseen = unseenBySource(root, taskId);
  if (unseen.blind) return null;
  const files = unseen.files.map((rel) => path.join(root, rel));
  const places = new Set([root, ...dirs, ...unseen.packageDirs.map((rel) => path.join(root, rel))]);
  // Ngoài git thì một file bí mật là symlink không nằm trong danh sách nào: hỏi thẳng thư mục.
  for (const dir of places) files.push(...[...listOf(dir).filter((n) => SECRET_FILE.test(n)), ...INSTALLED].map((f) => path.join(dir, f)));
  return [process.version, ...[...new Set(files)].map((f) => [path.relative(root, f), stamp(f)]).filter(([, s]) => s !== null)];
}
