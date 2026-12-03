// CP-129: từ `bug`, gate test đòi mỗi case từng đỏ trong một lần chạy được ghi, trừ case spec khai
// `Xanh từ đầu:`. Test giả của fixture in sẵn dòng pass, không bao giờ đỏ trước. Fixture nào đo chuyện khác
// (skip của gate trình duyệt, khe theo repo, mutation…) thì miễn mọi case của nó bằng helper này, có lý do.

export function exemptAll(spec) {
  const ids = [...new Set([...spec.matchAll(/^\|\s*([A-Z]+\d+)\s*\|/gm)].map((m) => m[1]))];
  if (!ids.length) return spec;
  const line = `Xanh từ đầu: ${ids.join(', ')} — fixture: test giả in sẵn dòng pass, không đo đỏ-trước (CP-129)`;
  return spec.replace(/^(Phạm vi:.*)$/m, (m) => `${m}\n${line}`);
}
