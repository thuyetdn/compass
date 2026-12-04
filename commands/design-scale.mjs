// `compass design-scale` (CP-133, issue #15 part 2): the person measures, on the design image, details whose
// real CSS size is known; the machine computes the scale and checks the details agree. It reads and writes no
// file: changing a spec needs the reviewer's approval, so the line is printed for the person to paste.

const USAGE = 'Dùng: compass design-scale <px thật>:<px đo trên ảnh> [<px thật>:<px đo trên ảnh> …] [--to-css=<px trên ảnh>,…]';
// Độ lệch tối đa giữa các chi tiết. Phỏng đoán, không phải số đo: đo tay trên ảnh lệch 1–2px là thường.
const MAX_SPREAD = 0.05;
const NUMBER = /^-?\d+(\.\d+)?$/;

const show = (value) => JSON.stringify(value);
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;
const fmt = (value) => String(Number(value));

function bad(lines) {
  return { exitCode: 2, output: [...lines, '', USAGE].join('\n') };
}

function parsePair(arg) {
  const parts = String(arg).split(':');
  if (parts.length !== 2 || !NUMBER.test(parts[0]) || !NUMBER.test(parts[1])) {
    return { error: `${show(arg)} không phải cặp <px thật>:<px đo trên ảnh> (số dùng dấu chấm, ví dụ 60:75).` };
  }
  const real = Number(parts[0]);
  const measured = Number(parts[1]);
  if (!(real > 0) || !(measured > 0)) return { error: `${show(arg)}: kích thước phải lớn hơn 0.` };
  return { real, measured, ratio: measured / real };
}

export function designScaleCommand({ pairs = [], toCss } = {}) {
  if (!pairs.length) return bad(['Thiếu cặp kích thước nào.']);

  const parsed = [];
  const errors = [];
  for (const arg of pairs) {
    const pair = parsePair(arg);
    if (pair.error) errors.push(pair.error);
    else parsed.push(pair);
  }
  if (errors.length) return bad(errors);

  let conversions = [];
  if (toCss !== undefined) {
    const values = typeof toCss === 'string' ? toCss.split(',') : [''];
    const wrong = values.filter((v) => !NUMBER.test(v) || !(Number(v) > 0));
    if (wrong.length) return bad([`--to-css nhận số đo dương trên ảnh, cách nhau bằng dấu phẩy: ${wrong.map(show).join(', ')} không dùng được.`]);
    conversions = values.map(Number);
  }

  const ratios = parsed.map((p) => p.ratio);
  const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const spread = (Math.max(...ratios) - Math.min(...ratios)) / mean;
  const lines = parsed.map((p) => `${fmt(p.real)}px → ${fmt(p.measured)}px: ${fmt(round(p.ratio, 2))}`);

  if (parsed.length > 1 && spread > MAX_SPREAD) {
    lines.push(
      '',
      `✗ Các chi tiết không khớp nhau: lệch ${fmt(round(spread * 100, 1))}%, tối đa ${MAX_SPREAD * 100}%.`,
      '  Chưa có hệ số để ghi vào spec. Đo lại, hay bỏ chi tiết đo sai.',
    );
    return { exitCode: 1, output: lines.join('\n') };
  }

  const scale = round(mean, 2);
  // Gate spec chỉ nhận hệ số trong (0, 8]: in ra số ngoài khoảng đó là mời người dán một dòng gate sẽ từ chối.
  if (!(scale > 0 && scale <= 8)) {
    lines.push(
      '',
      `✗ Hệ số tính ra là ${fmt(scale)}, ngoài khoảng (0, 8] mà gate spec nhận.`,
      '  Chưa có hệ số để ghi vào spec. Kiểm tra lại thứ tự <px thật>:<px đo trên ảnh> và số đo.',
    );
    return { exitCode: 1, output: lines.join('\n') };
  }
  const how = parsed.map((p) => `${fmt(p.real)}px thật đo được ${fmt(p.measured)}px`).join('; ');
  lines.push('', `Hệ số scale: ${fmt(scale)} — ${parsed.length} chi tiết đã biết: ${how}`);
  if (parsed.length === 1) lines.push('ℹ Chỉ có một chi tiết, nên không đối chiếu được với chi tiết thứ hai. Đo thêm một chi tiết cho chắc.');
  for (const value of conversions) lines.push(`${fmt(value)}px trên ảnh → ${fmt(round(value / scale, 1))}px CSS`);
  lines.push('→ Dán dòng "Hệ số scale" vào spec. Số đo trên ảnh chia cho hệ số ra px CSS.');
  return { exitCode: 0, output: lines.join('\n') };
}
