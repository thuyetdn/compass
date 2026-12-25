import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sweepStale } from '../../lib/scratch.mjs';

// Nạp bằng `--import` trong `npm test`. Các test tạo khoảng 1.800 dự án tạm mỗi lần chạy cả suite, gần 900 MB, và
// phần lớn không tự xóa. Mỗi tiến trình trỏ thư mục tạm vào một thư mục riêng rồi xóa nó lúc thoát. Tiến trình của
// một file test nằm trong thư mục của tiến trình chạy suite, nên file bị giết giữa chừng cũng được dọn.
const NAMES = ['TMPDIR', 'TEMP', 'TMP'];
if (!process.env.COMPASS_SUITE_TMP) sweepStale(['suite']);
const dir = mkdtempSync(path.join(tmpdir(), 'compass-suite-'));
process.env.COMPASS_SUITE_TMP = dir;
for (const name of NAMES) process.env[name] = dir;

process.on('exit', () => {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* còn file đang mở: lần sau quét */ }
});
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => process.exit(code));
