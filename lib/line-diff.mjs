// Diff theo dòng giữa hai đoạn văn bản, dạng unified rút gọn: dòng giữ nguyên mở đầu bằng " ", dòng bỏ
// bằng "-", dòng thêm bằng "+", và chỉ giữ `context` dòng quanh mỗi chỗ đổi; đoạn bị lược in "@@ … @@".
// Dùng cho vòng `spec-delta` (CP-125): người soi đọc đúng câu spec vừa đổi. LCS bậc hai trên số dòng:
// spec vài trăm dòng là vài trăm nghìn ô, không đáng một thư viện.
export function lineDiff(before, after, { context = 2 } = {}) {
  const a = String(before).split(/\r?\n/);
  const b = String(after).split(/\r?\n/);
  const n = a.length;
  const m = b.length;
  // lcs[i][j]: độ dài dãy chung dài nhất của a[i..] và b[j..].
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push([' ', a[i]]); i += 1; j += 1; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { ops.push(['-', a[i]]); i += 1; }
    else { ops.push(['+', b[j]]); j += 1; }
  }
  while (i < n) { ops.push(['-', a[i]]); i += 1; }
  while (j < m) { ops.push(['+', b[j]]); j += 1; }

  const keep = ops.map(() => false);
  ops.forEach(([tag], k) => {
    if (tag === ' ') return;
    for (let x = Math.max(0, k - context); x <= Math.min(ops.length - 1, k + context); x += 1) keep[x] = true;
  });
  const out = [];
  let skipped = false;
  ops.forEach(([tag, line], k) => {
    if (!keep[k]) { skipped = true; return; }
    if (skipped && out.length) out.push('@@ … @@');
    skipped = false;
    out.push(`${tag}${line}`);
  });
  return out.length ? `${out.join('\n')}\n` : '';
}
