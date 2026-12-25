import { lstatSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Thư mục tạm của Compass. Nơi tạo nào cũng tự dọn khi xong, nhưng một lần chạy bị giết giữa chừng (Ctrl-C, agent
// cắt lệnh quá giờ) thì không: bản sao index, và cả worktree của `mutation`, nằm lại trong tmp mãi.
//
// Quét theo tuổi, không theo pid: hai container dùng chung /tmp không thấy pid của nhau, nên pid "đã chết" có thể
// đang chạy. Không lần chạy nào của Compass dài tới một ngày.
const DAY = 24 * 60 * 60 * 1000;

export function sweepStale(kinds, now = Date.now()) {
  const ours = new RegExp(`^compass-(?:${kinds.join('|')})-[A-Za-z0-9]{6}$`);
  let names = [];
  try { names = readdirSync(tmpdir()).filter((n) => ours.test(n)); } catch { return; }
  for (const name of names) {
    const dir = path.join(tmpdir(), name);
    try {
      const stats = lstatSync(dir);
      if (stats.isDirectory() && now - stats.mtimeMs > DAY) rmSync(dir, { recursive: true, force: true });
    } catch { /* của người dùng khác, hay vừa mất: lần sau */ }
  }
}

let swept = false;
export function scratchDir(kind) {
  if (!swept) {
    swept = true;
    sweepStale(['idx', 'snap', 'run', 'pr']);
  }
  return mkdtempSync(path.join(tmpdir(), `compass-${kind}-`));
}
