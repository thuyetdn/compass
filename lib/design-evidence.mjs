import { readdirSync } from 'node:fs';
import path from 'node:path';
import { taskDir } from './paths.mjs';

// CP-134 (issue #15): ảnh thiết kế của spec, và ảnh so sánh lens `design` nộp vào `evidence/design/`.

export const DESIGN_LENS = 'design';
export const DESIGN_DIR = 'design';
const IMAGE = /\.(png|jpe?g|webp)$/i;
const TEMPLATE = /^<.*>$/;

// Các mục dùng được của dòng `Ảnh thiết kế:`: tách theo dấu phẩy, bỏ mục rỗng và chữ mẫu `<…>`.
export function designImagesOf(spec) {
  const line = spec?.designImages;
  if (typeof line !== 'string') return [];
  return line.split(',').map((s) => s.trim()).filter((s) => s && !TEMPLATE.test(s));
}

// Thư mục chỉ đọc một tầng: ảnh trong thư mục con không tính. Không đọc được (chưa có, là file) thì là không có ảnh.
function hasComparisonImage(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((e) => e.isFile() && IMAGE.test(e.name));
  } catch {
    return false;
  }
}

// Dòng `⚠` khi spec khai ảnh thiết kế mà chưa có ảnh so sánh nào; không thì null. Đọc thư mục mỗi lần gọi,
// không giữ trạng thái: cảnh báo theo đúng thứ đang có trên đĩa.
export function designWarning(root, taskId, spec) {
  const images = designImagesOf(spec);
  if (!images.length) return null;
  if (hasComparisonImage(path.join(taskDir(root, taskId), 'evidence', DESIGN_DIR))) return null;
  return `⚠ Spec khai ${images.length} ảnh thiết kế mà .compass/${taskId}/evidence/${DESIGN_DIR}/ chưa có ảnh so sánh nào ` +
    '(PNG, JPG hay WebP). Lens design chụp trang thật cạnh ảnh thiết kế và lưu ảnh ở đó.';
}
