import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

// Đếm file được mở và tiến trình con được gọi trong lúc `run` chạy (CP-138). Test hiệu năng kiểu "nhanh
// gấp N bản cũ" phụ thuộc giá khởi động git của từng máy; số file đọc và số lần gọi thì không.
// `syncBuiltinESMExports` đưa bản đếm tới cả `import { readFileSync } from 'node:fs'` trong lib/.
// Chỉ cho `run` đồng bộ: mọi thứ khác trong tiến trình cũng bị đếm khi `run` còn chạy.
const FILE_CALLS = ['readFileSync', 'openSync'];
const PROCESS_CALLS = ['execFileSync', 'execSync', 'spawnSync'];

export function countIo(run) {
  const opened = [];
  const spawned = [];
  const originals = [];
  const wrap = (target, name, note) => {
    const original = target[name];
    originals.push([target, name, original]);
    target[name] = (...args) => {
      note(args);
      return original(...args);
    };
  };
  for (const name of FILE_CALLS) wrap(fs, name, ([file]) => { if (typeof file === 'string') opened.push(file); });
  for (const name of PROCESS_CALLS) {
    wrap(childProcess, name, ([command, args]) => spawned.push([command, ...(Array.isArray(args) ? args : [])].join(' ')));
  }
  syncBuiltinESMExports();
  try {
    return { value: run(), opened, spawned };
  } finally {
    for (const [target, name, original] of originals) target[name] = original;
    syncBuiltinESMExports();
  }
}
