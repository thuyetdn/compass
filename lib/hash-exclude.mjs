import { matchesScope } from './rule-runner.mjs';
import { SECRET_FILE } from './secrets-scan.mjs';

// `"hashExclude"` trong config.json (issue #18): file do công cụ hay test sinh ra, nằm trong tầm băm mà
// không phải code của task — index của công cụ tra code, báo cáo test ghi ra. Chúng đổi giữa hai lệnh
// Compass thì mọi gate thành cũ dù không ai sửa gì.
//
// Ba thứ không bao giờ bị loại, dù mẫu có khớp: file git đang theo dõi (code thật, và một mẫu viết rộng quá
// tay không được giấu nó), file trong Phạm vi của task (code mới chưa `git add` cũng là file chưa theo dõi), và
// file `.env` (gate `secrets` cần thấy nó đổi).

export function hashExcludeErrors(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    return [`"hashExclude" trong config.json phải là danh sách glob (như "tool-index/" hay "**/report.md") — đang là ${JSON.stringify(value)}.`];
  }
  const errors = [];
  for (const g of value) {
    if (typeof g !== 'string' || g.trim() === '') {
      errors.push(`"hashExclude": mục ${JSON.stringify(g)} phải là một glob không rỗng.`);
    } else if (g.startsWith('/') || g.includes('\\') || g.includes(':') || g.split('/').includes('..')) {
      errors.push(`"hashExclude": glob "${g}" phải là đường dẫn tương đối tính từ gốc Compass — không "/" ở đầu, không "..", không "\\", không ":".`);
    } else if (!/[^*?./]/.test(g)) {
      errors.push(`"hashExclude": glob "${g}" khớp mọi file. Nêu tên thư mục hay tên file.`);
    }
  }
  return errors;
}

// `(rel, tracked) => bool`, hay null khi không khai gì hoặc khai hỏng: nghi ngờ thì băm rộng.
// `tool-index` và `tool-index/` đều nghĩa là cả thư mục đó. `inScope(rel)`: file có trong Phạm vi không.
export function hashExcluder(config, inScope = () => false) {
  const value = config?.hashExclude;
  if (!Array.isArray(value) || !value.length || hashExcludeErrors(value).length) return null;
  const globs = value.flatMap((g) => {
    const clean = g.trim().replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
    return [clean, `${clean}/**`];
  });
  return (rel, tracked) => !tracked && !SECRET_FILE.test(rel) && globs.some((g) => matchesScope(rel, g)) && !inScope(rel);
}
