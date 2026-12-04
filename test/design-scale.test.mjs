import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { specCommand } from '../commands/spec.mjs';

// CP-133 (issue #15, part 2): `compass design-scale` computes a design image's scale from sizes the person
// measured, and converts other image measurements to CSS px.

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Loaded per test, so a missing command fails each case on its own (red-first).
async function scale(pairs, toCss) {
  const { designScaleCommand } = await import('../commands/design-scale.mjs');
  return designScaleCommand({ pairs, toCss });
}
function tempDir(tag) {
  return mkdtempSync(path.join(tmpdir(), `compass-cp133-${tag}-`));
}
const PASTE = 'Hệ số scale: 1.25 — 2 chi tiết đã biết: 60px thật đo được 75px; 40px thật đo được 50px';

test('CP-133-H1 two agreeing pairs print each ratio and the line to paste', async () => {
  const r = await scale(['60:75', '40:50']);
  assert.equal(r.exitCode, 0, r.output);
  assert.ok(r.output.includes('60px → 75px: 1.25'), r.output);
  assert.ok(r.output.includes('40px → 50px: 1.25'), r.output);
  assert.ok(r.output.split('\n').includes(PASTE), r.output);
});

test('CP-133-H2 --to-css converts image measurements with the printed scale', async () => {
  const r = await scale(['60:75'], '773,120');
  assert.equal(r.exitCode, 0, r.output);
  assert.ok(r.output.includes('773px trên ảnh → 618.4px CSS'), r.output);
  assert.ok(r.output.includes('120px trên ảnh → 96px CSS'), r.output);
});

test('CP-133-H3 one pair still prints the line and says it cannot be cross-checked', async () => {
  const r = await scale(['60:75']);
  assert.equal(r.exitCode, 0, r.output);
  assert.ok(r.output.split('\n').includes('Hệ số scale: 1.25 — 1 chi tiết đã biết: 60px thật đo được 75px'), r.output);
  const note = r.output.split('\n').find((l) => l.startsWith('ℹ'));
  assert.ok(note && /một chi tiết/.test(note) && /không đối chiếu/.test(note), r.output);
});

test('CP-133-H4 the printed line passes the spec gate in a feature-s spec with a design image', async () => {
  const r = await scale(['60:75', '40:50']);
  const line = r.output.split('\n').find((l) => l.startsWith('Hệ số scale:'));
  assert.equal(line, PASTE);
  const root = tempDir('spec');
  try {
    mkdirSync(path.join(root, '.compass', 'T-1'), { recursive: true });
    writeFileSync(path.join(root, '.compass', 'config.json'), '{"test":"npm test"}');
    mkdirSync(path.join(root, 'design'));
    writeFileSync(path.join(root, 'design', 'home.png'), 'png');
    const layers = ['Happy', 'Validation', 'Error', 'Edge', 'Security'];
    const prefix = { Happy: 'H', Validation: 'V', Error: 'E', Edge: 'EC', Security: 'S' };
    const count = {};
    const rows = [];
    for (let i = 0; i < 13; i++) {
      const layer = layers[i % layers.length];
      count[layer] = (count[layer] ?? 0) + 1;
      rows.push(`| ${prefix[layer]}${count[layer]} | ${layer} | Case ${i} | Returns ${i} | P0 |`);
    }
    const spec = [
      '# T-1: Title', 'Loại: feature-s', 'Phạm vi: lib/a.mjs', 'Ảnh thiết kế: design/home.png', line, '',
      '## Mục tiêu', 'Do it.', '', '## Ràng buộc', 'None.', '', '## Rủi ro hồi quy', 'Nothing else.', '',
      '## Test cases', '| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |', '|----|-----|-------|---------|---------|', ...rows, '',
    ].join('\n');
    writeFileSync(path.join(root, '.compass', 'T-1', 'spec.md'), spec);
    const gate = specCommand({ cwd: root, taskId: 'T-1' });
    assert.ok(!/Hệ số scale/.test(gate.output), gate.output);
    assert.equal(gate.exitCode, 0, gate.output);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CP-133-H5 docs and the usage text list compass design-scale', () => {
  for (const file of ['README.md', 'docs/huong-dan.md', 'skills/compass/SKILL.md']) {
    const text = readFileSync(path.join(REPO, file), 'utf8');
    assert.ok(text.includes('compass design-scale'), file);
  }
  let usage = '';
  try {
    execFileSync(process.execPath, [path.join(REPO, 'cli.mjs'), 'no-such-command'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    usage = err.stdout;
  }
  assert.ok(usage.includes('compass design-scale'), usage);
  const out = execFileSync(process.execPath, [path.join(REPO, 'cli.mjs'), 'design-scale', '60:75', '--to-css=773'], { encoding: 'utf8' });
  assert.ok(out.includes('Hệ số scale: 1.25 — 1 chi tiết đã biết'), out);
  assert.ok(out.includes('773px trên ảnh → 618.4px CSS'), out);
});

test('CP-133-V1 no pair exits 2 with the usage line', async () => {
  const r = await scale([]);
  assert.equal(r.exitCode, 2);
  assert.ok(r.output.includes('Dùng: compass design-scale'), r.output);
});

test('CP-133-V2 malformed pairs exit 2 naming the argument', async () => {
  for (const arg of ['60-75', '60:', 'a:b', '60,5:75']) {
    const r = await scale([arg]);
    assert.equal(r.exitCode, 2, arg);
    assert.ok(r.output.includes(JSON.stringify(arg)), `${arg}: ${r.output}`);
    assert.ok(r.output.includes('Dùng: compass design-scale'), r.output);
  }
});

test('CP-133-V3 zero or negative sizes exit 2 saying sizes must be positive', async () => {
  for (const arg of ['0:75', '60:-1']) {
    const r = await scale([arg]);
    assert.equal(r.exitCode, 2, arg);
    assert.ok(r.output.includes(JSON.stringify(arg)), r.output);
    assert.ok(/lớn hơn 0/.test(r.output), r.output);
  }
});

test('CP-133-V4 a bad --to-css value exits 2 naming it', async () => {
  const bad = await scale(['60:75'], 'abc');
  assert.equal(bad.exitCode, 2);
  assert.ok(bad.output.includes('"abc"'), bad.output);
  const empty = await scale(['60:75'], '');
  assert.equal(empty.exitCode, 2);
  assert.ok(empty.output.includes('""'), empty.output);
  assert.ok(!empty.output.includes('Hệ số scale:'), empty.output);
});

test('CP-133-E1 disagreeing pairs exit 1 with each ratio and the spread, and no line to paste', async () => {
  const r = await scale(['60:75', '40:60']);
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.includes('60px → 75px: 1.25'), r.output);
  assert.ok(r.output.includes('40px → 60px: 1.5'), r.output);
  assert.ok(r.output.includes('18.2%'), r.output);
  assert.ok(!r.output.includes('Hệ số scale:'), r.output);
});

test('CP-133-E2 disagreeing pairs print no conversion', async () => {
  const r = await scale(['60:75', '40:60'], '773');
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(!r.output.includes('trên ảnh →'), r.output);
});

test('CP-133-EC1 the 5 % limit splits a spread of 4.88 % from 5.83 %', async () => {
  const under = await scale(['100:100', '100:105']);
  assert.equal(under.exitCode, 0, under.output);
  const over = await scale(['100:100', '100:106']);
  assert.equal(over.exitCode, 1, over.output);
  assert.ok(over.output.includes('5.8%'), over.output);
});

test('CP-133-EC2 decimal sizes and a scale below 1', async () => {
  const dec = await scale(['60.5:75.6']);
  assert.equal(dec.exitCode, 0, dec.output);
  assert.ok(dec.output.includes('Hệ số scale: 1.25 — 1 chi tiết đã biết: 60.5px thật đo được 75.6px'), dec.output);
  const half = await scale(['100:50']);
  assert.equal(half.exitCode, 0, half.output);
  assert.ok(half.output.includes('Hệ số scale: 0.5 — '), half.output);
});

test('CP-133-EC3 runs in an empty folder outside a project and writes nothing', () => {
  const dir = tempDir('empty');
  try {
    const out = execFileSync(process.execPath, [path.join(REPO, 'cli.mjs'), 'design-scale', '60:75', '40:50'], { cwd: dir, encoding: 'utf8' });
    assert.ok(out.includes(PASTE), out);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CP-133-S1 control characters in an argument are shown escaped', async () => {
  const arg = '60:75\n\u001b[31mred';
  const r = await scale([arg]);
  assert.equal(r.exitCode, 2);
  assert.ok(r.output.includes('\\n'), r.output);
  assert.ok(r.output.includes('\\u001b'), r.output);
  assert.ok(!r.output.includes('\u001b'), 'raw ESC reached the output');
  assert.ok(!r.output.includes('75\n'), 'raw newline from the argument reached the output');
});

test('CP-133-S2 a task spec in the project is byte-identical afterwards', () => {
  const root = tempDir('proj');
  try {
    mkdirSync(path.join(root, '.compass', 'T-1'), { recursive: true });
    writeFileSync(path.join(root, '.compass', 'config.json'), '{"test":"npm test"}');
    const spec = '# T-1: x\nLoại: fix\nẢnh thiết kế: a.png\nHệ số scale: 2 — old\n';
    const file = path.join(root, '.compass', 'T-1', 'spec.md');
    writeFileSync(file, spec);
    execFileSync(process.execPath, [path.join(REPO, 'cli.mjs'), 'design-scale', '60:75'], { cwd: root, encoding: 'utf8' });
    assert.equal(readFileSync(file, 'utf8'), spec);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('CP-133-E3 a scale outside (0, 8] exits 1 and is never offered for pasting', async () => {
  const zero = await scale(['1000:1'], '773');
  assert.equal(zero.exitCode, 1, zero.output);
  assert.ok(!zero.output.includes('Hệ số scale:'), zero.output);
  assert.ok(!zero.output.includes('trên ảnh →'), zero.output);
  assert.ok(!zero.output.includes('Infinity'), zero.output);
  assert.ok(zero.output.includes('Hệ số tính ra là 0, ngoài khoảng (0, 8]'), zero.output);
  const ten = await scale(['1:10']);
  assert.equal(ten.exitCode, 1, ten.output);
  assert.ok(!ten.output.includes('Hệ số scale:'), ten.output);
  assert.ok(ten.output.includes('Hệ số tính ra là 10, ngoài khoảng (0, 8]'), ten.output);
});
