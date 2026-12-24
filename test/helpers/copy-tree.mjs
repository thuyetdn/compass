import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

// Chép cả cây thư mục (CP-138). Thay cho `fs.cpSync(..., { recursive: true })`: trên Windows, Node 22.23
// chép sang một thư mục tên vỡ khi đường dẫn đích có dấu tiếng Việt. Đọc nguồn trước khi tạo đích, nên
// nguồn không có thì ném lỗi mà không để lại thư mục rỗng. Chỉ thư mục và file thường.
export function copyTree(src, dest) {
  const entries = readdirSync(src, { withFileTypes: true });
  mkdirSync(dest, { recursive: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(from, to);
    else copyFileSync(from, to);
  }
}
