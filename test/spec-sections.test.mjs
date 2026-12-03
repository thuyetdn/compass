import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { specCommand } from '../commands/spec.mjs';
import { initCommand } from '../commands/init.mjs';
import { withinBudget } from './helpers/timing.mjs';
import { walkSpecReview } from './helpers/spec-review.mjs';

// CP-127 (issue #16, item 1): the spec template asks for the test command, the known pitfalls,
// the real-world checklist and the design scale, and the spec gate checks each one.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, '..');

const ITEMS = [
  'Đăng nhập thật bằng từng vai trò',
  'Router không phân biệt hoa thường',
  'Redirect sau khi đăng nhập',
  'Đổi tài khoản không reload',
  'Modal hoặc drawer đang mở sẵn',
  'Dữ liệu từng môi trường',
  'Runbook và thứ tự deploy',
  'Codegen và quy ước import',
];

const FIX_CASES = [
  '| H1 | Happy | Main case | Returns 1 | P0 |',
  '| H2 | Happy | Second case | Returns 2 | P0 |',
];

const LAYERS = ['Happy', 'Validation', 'Error', 'Edge', 'Security', 'Performance'];
const PREFIX = { Happy: 'H', Validation: 'V', Error: 'E', Edge: 'EC', Security: 'S', Performance: 'P' };
function mCases() {
  const count = {};
  const rows = [];
  for (let i = 0; i < 21; i++) {
    const layer = LAYERS[i % LAYERS.length];
    count[layer] = (count[layer] ?? 0) + 1;
    rows.push(`| ${PREFIX[layer]}${count[layer]} | ${layer} | [AC-1] Case ${i} | Returns ${i} | P0 |`);
  }
  return rows;
}

const ALL_NA = '## Tình huống thật\n\nKhông áp dụng: CLI with no login\n\n';

function buildSpec({ type = 'fix', header = '', scope = 'lib/a.mjs', sections = '', cases, env } = {}) {
  const rows = cases ?? (type === 'fix' ? FIX_CASES : mCases());
  const isM = type === 'feature-m' || type === 'feature-l';
  const envBlock = env ?? (isM ? '## Môi trường\n\nKhông áp dụng: library\n\n' : '');
  const real = sections.includes('## Tình huống thật') || !isM ? '' : ALL_NA;
  return [
    '# T-1: Title',
    `Loại: ${type}`,
    `Phạm vi: ${scope}`,
    header,
    '',
    // CP-128: feature-m/l carry the ticket's ACs, and the cases above tag AC-1.
    ...(isM ? ['## Yêu cầu gốc', '', 'AC-1: Fixture rule (CP-128).', ''] : []),
    '## Mục tiêu',
    'Do it.',
    '',
    envBlock + '## Ràng buộc',
    'None.',
    '',
    '## Rủi ro hồi quy',
    'Nothing else.',
    '',
    real + sections,
    '## Test cases',
    '| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |',
    '|----|-----|-------|---------|---------|',
    ...rows,
    '',
  ].join('\n');
}

function makeRoot({ config = '{"test":"npm test"}', pitfalls = null } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'compass-cp127-'));
  mkdirSync(path.join(root, '.compass', 'T-1'), { recursive: true });
  writeFileSync(path.join(root, '.compass', 'config.json'), config);
  if (pitfalls !== null) {
    mkdirSync(path.join(root, '.knowledge', 'decided'), { recursive: true });
    writeFileSync(path.join(root, '.knowledge', 'decided', 'pitfalls.md'), pitfalls);
  }
  return root;
}

function runSpec(root, text) {
  writeFileSync(path.join(root, '.compass', 'T-1', 'spec.md'), text);
  return specCommand({ cwd: root, taskId: 'T-1' });
}

const pitfall = (title, area) => `## ${title}\n\n**Gặp:** 2026-01-01 · X\n**Vùng ảnh hưởng:** ${area}\n**Phòng tránh:** be careful\n`;
const PITFALLS = ['# Bẫy\n', pitfall('INV-1: A breaks', 'lib/a.mjs'), pitfall('INV-2: B breaks', 'lib/b.mjs'), pitfall('INV-3: Docs drift', 'docs/x.md')].join('\n');

const itemsBlock = (map) => '## Tình huống thật\n\n' + ITEMS.map((it) => `- ${it}: ${map(it)}`).join('\n') + '\n\n';

test('CP-127-H1 init writes the new header lines and sections, the checklist only from feature-m', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'compass-cp127-init-'));
  assert.equal(initCommand({ cwd, taskId: 'T-1', type: 'feature-m' }).exitCode, 0);
  assert.equal(initCommand({ cwd, taskId: 'T-2', type: 'fix' }).exitCode, 0);
  const m = readFileSync(path.join(cwd, '.compass', 'T-1', 'spec.md'), 'utf8');
  const f = readFileSync(path.join(cwd, '.compass', 'T-2', 'spec.md'), 'utf8');
  for (const s of [m, f]) {
    const head = s.slice(0, s.indexOf('\n## '));
    assert.match(head, /^Lệnh test: </m);
    assert.match(head, /^Ảnh thiết kế: </m);
    assert.match(head, /^Hệ số scale: </m);
    assert.match(s, /^## Bẫy đã gặp$/m);
  }
  assert.match(m, /^## Tình huống thật$/m);
  for (const it of ITEMS) assert.ok(m.includes(`- ${it}: `), `missing item ${it}`);
  assert.doesNotMatch(f, /## Tình huống thật/);
});

test('CP-127-H2 a passing spec gate names the test command and where it runs', () => {
  const root = makeRoot();
  const r1 = runSpec(root, buildSpec());
  assert.equal(r1.exitCode, 0, r1.output);
  const line1 = r1.output.split('\n').find((l) => l.includes('Lệnh test'));
  assert.ok(line1, r1.output);
  assert.ok(line1.includes('npm test') && line1.includes('config') && line1.includes(root), line1);
  const r2 = runSpec(root, buildSpec({ header: 'Lệnh test: node --test x.test.mjs' }));
  assert.equal(r2.exitCode, 0, r2.output);
  const line2 = r2.output.split('\n').find((l) => l.includes('Lệnh test'));
  assert.ok(line2.includes('node --test x.test.mjs') && line2.includes('spec'), line2);
});

test('CP-127-H3 only the pitfall whose area overlaps the scope is required, with a line to paste', () => {
  const root = makeRoot({ pitfalls: PITFALLS });
  const r = runSpec(root, buildSpec({ scope: 'lib/a.mjs, test/' }));
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.includes('- INV-1: A breaks — đã xử lý: <cách>'), r.output);
  assert.ok(!r.output.includes('INV-2: B breaks'), r.output);
  assert.ok(!r.output.includes('INV-3: Docs drift'), r.output);
});

test('CP-127-H4 a matching pitfall acked as handled or as not applicable passes', () => {
  const root = makeRoot({ pitfalls: PITFALLS });
  for (const ack of ['đã xử lý: covered by H1', 'không áp dụng: no parser here']) {
    const r = runSpec(root, buildSpec({ sections: `## Bẫy đã gặp\n\n- INV-1: A breaks — ${ack}\n\n` }));
    assert.equal(r.exitCode, 0, r.output);
  }
});

test('CP-127-H5 the real-world checklist passes item by item or as one line', () => {
  const root = makeRoot();
  const byItem = itemsBlock((it) => (it.startsWith('Đăng nhập') ? 'H1, V1' : 'không áp dụng — CLI'));
  // CP-128: a feature-m spec passes only after the two-step spec review.
  runSpec(root, buildSpec({ type: 'feature-m', sections: byItem }));
  const r1 = walkSpecReview(root, 'T-1');
  assert.equal(r1.exitCode, 0, r1.output);
  runSpec(root, buildSpec({ type: 'feature-m', sections: '## Tình huống thật\n\nKhông áp dụng: CLI\n\n' }));
  const r2 = walkSpecReview(root, 'T-1');
  assert.equal(r2.exitCode, 0, r2.output);
});

test('CP-127-H6 design images with a measured scale pass, local path or URL', () => {
  const root = makeRoot();
  mkdirSync(path.join(root, 'design'));
  writeFileSync(path.join(root, 'design', 'a.png'), 'png');
  const scale = 'Hệ số scale: 1.25 — menu bar 60px measured 48px';
  const r1 = runSpec(root, buildSpec({ header: `Ảnh thiết kế: design/a.png\n${scale}` }));
  assert.equal(r1.exitCode, 0, r1.output);
  const r2 = runSpec(root, buildSpec({ header: `Ảnh thiết kế: https://figma.example/file/1\n${scale}` }));
  assert.equal(r2.exitCode, 0, r2.output);
});

test('CP-127-H7 with repos the gate names the command of each repo in scope only', () => {
  const root = makeRoot({ config: JSON.stringify({ test: 'npm test', repos: { be: { test: 'yarn test' }, fe: { test: 'pnpm test' } } }) });
  mkdirSync(path.join(root, 'be'));
  mkdirSync(path.join(root, 'fe'));
  const r = runSpec(root, buildSpec({ scope: 'be/x.js' }));
  assert.equal(r.exitCode, 0, r.output);
  const lines = r.output.split('\n').filter((l) => l.includes('Lệnh test'));
  assert.equal(lines.length, 1, r.output);
  assert.ok(lines[0].includes('yarn test') && lines[0].includes(path.join(root, 'be')), lines[0]);
  assert.ok(!r.output.includes('pnpm test'), r.output);
  // Same repo choice as the test gate: a rejected entry does not widen it, no match names no command.
  const r2 = runSpec(root, buildSpec({ scope: 'be/x.js, ../shared/y.js' }));
  const lines2 = r2.output.split('\n').filter((l) => l.includes('Lệnh test'));
  assert.equal(lines2.length, 1, r2.output);
  assert.ok(lines2[0].includes('yarn test'), r2.output);
  const r3 = runSpec(root, buildSpec({ scope: 'docs/x.md' }));
  assert.ok(!r3.output.includes('yarn test') && !r3.output.includes('pnpm test'), r3.output);
  assert.ok(r3.output.split('\n').some((l) => l.includes('Lệnh test') && l.includes('không khớp repo nào')), r3.output);
});

test('CP-127-H8 the docs describe the four additions', () => {
  for (const file of ['skills/compass/SKILL.md', 'README.md', 'docs/huong-dan.md', 'templates/AGENTS.md']) {
    const text = readFileSync(path.join(repoRoot, file), 'utf8');
    for (const needle of ['## Bẫy đã gặp', '## Tình huống thật', 'Ảnh thiết kế:', 'Hệ số scale:']) {
      assert.ok(text.includes(needle), `${file} does not mention ${needle}`);
    }
  }
});

test('CP-127-V1 header lines left in template form are red, one error each', () => {
  const root = makeRoot();
  const header = ['Lệnh test: <lệnh test>', 'Ảnh thiết kế: <đường dẫn ảnh>', 'Hệ số scale: <số> — <cách đo>'].join('\n');
  const r = runSpec(root, buildSpec({ header }));
  assert.equal(r.exitCode, 1, r.output);
  for (const key of ['Lệnh test:', 'Ảnh thiết kế:', 'Hệ số scale:']) {
    assert.ok(r.output.split('\n').some((l) => l.includes(key) && l.includes('chữ mẫu')), `${key}\n${r.output}`);
  }
});

test('CP-127-V2 the real-world checklist is checked item by item', () => {
  const root = makeRoot();
  const noSection = buildSpec({ type: 'feature-m', sections: '## Tình huống thật\n\n' }).replace('## Tình huống thật\n\n', '');
  const r0 = runSpec(root, noSection);
  assert.equal(r0.exitCode, 1);
  assert.match(r0.output, /cần mục "## Tình huống thật"/);

  const missing = itemsBlock(() => 'không áp dụng — CLI').replace(`- ${ITEMS[3]}: không áp dụng — CLI\n`, '');
  const r1 = runSpec(root, buildSpec({ type: 'feature-m', sections: missing }));
  assert.equal(r1.exitCode, 1);
  assert.ok(r1.output.includes(`thiếu mục "${ITEMS[3]}"`), r1.output);

  const unknownId = itemsBlock((it) => (it === ITEMS[0] ? 'H1, H9' : 'không áp dụng — CLI'));
  const r2 = runSpec(root, buildSpec({ type: 'feature-m', sections: unknownId }));
  assert.equal(r2.exitCode, 1);
  assert.ok(r2.output.includes('H9') && r2.output.includes(ITEMS[0]), r2.output);

  const noReason = itemsBlock((it) => (it === ITEMS[1] ? 'không áp dụng' : 'không áp dụng — CLI'));
  const r3 = runSpec(root, buildSpec({ type: 'feature-m', sections: noReason }));
  assert.equal(r3.exitCode, 1);
  assert.ok(r3.output.split('\n').some((l) => l.includes(ITEMS[1]) && l.includes('lý do')), r3.output);
  const templateReason = itemsBlock((it) => (it === ITEMS[1] ? 'không áp dụng — <lý do>' : 'không áp dụng — CLI'));
  const r3b = runSpec(root, buildSpec({ type: 'feature-m', sections: templateReason }));
  assert.equal(r3b.exitCode, 1, r3b.output);
  assert.ok(r3b.output.split('\n').some((l) => l.includes(ITEMS[1]) && l.includes('lý do')), r3b.output);
  const r3c = runSpec(root, buildSpec({ type: 'feature-m', sections: '## Tình huống thật\n\nKhông áp dụng: <lý do>\n\n' }));
  assert.equal(r3c.exitCode, 1, r3c.output);
  assert.match(r3c.output, /"Không áp dụng:" phải kèm lý do/);

  const unknownLabel = itemsBlock(() => 'không áp dụng — CLI').replace('## Tình huống thật\n\n', '## Tình huống thật\n\n- Màn hình tối: H1\n');
  const r4 = runSpec(root, buildSpec({ type: 'feature-m', sections: unknownLabel }));
  assert.equal(r4.exitCode, 1);
  assert.ok(r4.output.includes('"Màn hình tối"'), r4.output);
});

test('CP-127-V3 the scale must be a number in (0, 8] with a method, once images are declared', () => {
  const root = makeRoot();
  const img = 'Ảnh thiết kế: https://figma.example/1';
  const cases = [
    [img, /thiếu dòng "Hệ số scale:"/],
    [`${img}\nHệ số scale: abc — x`, /"abc" không phải số/],
    [`${img}\nHệ số scale: 0 — x`, /phải lớn hơn 0 và không quá 8/],
    [`${img}\nHệ số scale: 9 — x`, /phải lớn hơn 0 và không quá 8/],
    [`${img}\nHệ số scale: 1.25`, /thiếu cách đo/],
    [`${img}\nHệ số scale: 1.25 — <cách đo: thanh menu>`, /thiếu cách đo/],
  ];
  for (const [header, pattern] of cases) {
    const r = runSpec(root, buildSpec({ header }));
    assert.equal(r.exitCode, 1, header);
    assert.match(r.output, pattern, header);
  }
});

test('CP-127-V4 a pitfall ack without a note is red', () => {
  const root = makeRoot({ pitfalls: PITFALLS });
  const r = runSpec(root, buildSpec({ sections: '## Bẫy đã gặp\n\n- INV-1: A breaks — đã xử lý:\n\n' }));
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.split('\n').some((l) => l.includes('INV-1: A breaks') && l.includes('ghi chú')), r.output);
  // The line the gate prints, pasted unchanged, is still a missing note.
  const pasted = runSpec(root, buildSpec({ sections: '## Bẫy đã gặp\n\n- INV-1: A breaks — đã xử lý: <cách>\n\n' }));
  assert.equal(pasted.exitCode, 1, pasted.output);
  assert.ok(pasted.output.split('\n').some((l) => l.includes('INV-1: A breaks') && l.includes('ghi chú')), pasted.output);
});

test('CP-127-V5 a scale without design images is red', () => {
  const root = makeRoot();
  const r = runSpec(root, buildSpec({ header: 'Hệ số scale: 1.25 — x' }));
  assert.equal(r.exitCode, 1, r.output);
  assert.match(r.output, /"Hệ số scale:" mà không có dòng "Ảnh thiết kế:"/);
});

test('CP-127-V6 template lines left in the new sections are red', () => {
  const root = makeRoot();
  const r1 = runSpec(root, buildSpec({ sections: '## Bẫy đã gặp\n\n<compass spec liệt kê bẫy>\n\n' }));
  assert.equal(r1.exitCode, 1);
  assert.ok(r1.output.split('\n').some((l) => l.includes('Bẫy đã gặp') && l.includes('chữ mẫu')), r1.output);
  const bulleted = runSpec(root, buildSpec({ sections: '## Bẫy đã gặp\n\n- <compass spec liệt kê bẫy>\n\n' }));
  assert.equal(bulleted.exitCode, 1, bulleted.output);
  assert.ok(bulleted.output.split('\n').some((l) => l.includes('Bẫy đã gặp') && l.includes('chữ mẫu')), bulleted.output);
  const r2 = runSpec(root, buildSpec({ type: 'feature-m', sections: itemsBlock(() => '<ID case>') }));
  assert.equal(r2.exitCode, 1);
  assert.ok(r2.output.split('\n').some((l) => l.includes('Tình huống thật') && l.includes('chữ mẫu')), r2.output);
});

test('CP-127-E1 no pitfalls file is fine, an unreadable one is red', () => {
  const r1 = runSpec(makeRoot(), buildSpec());
  assert.equal(r1.exitCode, 0, r1.output);
  const root = makeRoot();
  mkdirSync(path.join(root, '.knowledge', 'decided', 'pitfalls.md'), { recursive: true });
  const r2 = runSpec(root, buildSpec());
  assert.equal(r2.exitCode, 1, r2.output);
  assert.match(r2.output, /không đọc được .*pitfalls\.md/);
});

test('CP-127-E2 a declared design image that does not exist is red', () => {
  const root = makeRoot();
  const r = runSpec(root, buildSpec({ header: 'Ảnh thiết kế: design/missing.png\nHệ số scale: 1 — x' }));
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.includes('design/missing.png') && r.output.includes('không có'), r.output);
});

test('CP-127-E3 a broken config does not stop the spec gate from judging the spec', () => {
  const root = makeRoot({ config: '{ not json' });
  const r = runSpec(root, buildSpec());
  assert.equal(r.exitCode, 0, r.output);
  const line = r.output.split('\n').find((l) => l.includes('Lệnh test'));
  assert.ok(line && line.includes('không đọc được config'), r.output);
});

test('CP-127-EC1 only path tokens of an area line match; prose never does', () => {
  const pits = ['# B\n', pitfall('P-1: Paths', '`lib/a.mjs:12`, lib\\b.mjs, và mọi chỗ đọc file'), pitfall('P-2: Prose', 'mọi phép mutation testing, và mọi lần sửa file')].join('\n');
  const root = makeRoot({ pitfalls: pits });
  for (const scope of ['lib/a.mjs', 'lib/b.mjs']) {
    const r = runSpec(root, buildSpec({ scope }));
    assert.equal(r.exitCode, 1, scope);
    assert.ok(r.output.includes('- P-1: Paths — đã xử lý: <cách>'), r.output);
  }
  const r = runSpec(root, buildSpec({ scope: 'lib/', sections: '## Bẫy đã gặp\n\n- P-1: Paths — đã xử lý: ok\n\n' }));
  assert.equal(r.exitCode, 0, r.output);
  assert.ok(!r.output.includes('P-2'), r.output);
});

test('CP-127-EC2 a folder matches the files under it, a name prefix does not', () => {
  const cases = [
    ['lib/test', 'lib/test-parser.mjs', false],
    ['lib/x.mjs', 'lib', true],
    ['commands/', 'commands/test.mjs', true],
  ];
  for (const [area, scope, matches] of cases) {
    const root = makeRoot({ pitfalls: '# B\n\n' + pitfall('Q-1: Edge', area) });
    const r = runSpec(root, buildSpec({ scope }));
    assert.equal(r.exitCode, matches ? 1 : 0, `${area} vs ${scope}\n${r.output}`);
    assert.equal(r.output.includes('Q-1: Edge'), matches, `${area} vs ${scope}`);
  }
});

test('CP-127-EC3 CRLF pitfalls and spec give the same results', () => {
  const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
  const root = makeRoot({ pitfalls: crlf(PITFALLS) });
  const r1 = runSpec(root, crlf(buildSpec({ scope: 'lib/a.mjs, test/' })));
  assert.equal(r1.exitCode, 1);
  assert.ok(r1.output.includes('- INV-1: A breaks — đã xử lý: <cách>'), r1.output);
  assert.ok(!r1.output.includes('INV-2'), r1.output);
  const r2 = runSpec(root, crlf(buildSpec({ sections: '## Bẫy đã gặp\n\n- INV-1: A breaks — đã xử lý: covered\n\n' })));
  assert.equal(r2.exitCode, 0, r2.output);
});

test('CP-127-EC4 a title with regex characters is matched verbatim', () => {
  const title = 'R-1: `split(*)` (bad)';
  const root = makeRoot({ pitfalls: '# B\n\n' + pitfall(title, 'lib/a.mjs') });
  const ok = runSpec(root, buildSpec({ sections: `## Bẫy đã gặp\n\n- ${title} — đã xử lý: fine\n\n` }));
  assert.equal(ok.exitCode, 0, ok.output);
  const off = runSpec(root, buildSpec({ sections: `## Bẫy đã gặp\n\n- ${title.replace('*', '+')} — đã xử lý: fine\n\n` }));
  assert.equal(off.exitCode, 1, off.output);
  assert.ok(off.output.includes(`- ${title} — đã xử lý: <cách>`), off.output);
  // A `## ` line inside a code block of a pitfall is not a title.
  const fenced = '# B\n\n## R-2: Real\n\n```md\n## Not a title\n```\n**Vùng ảnh hưởng:** lib/a.mjs\n';
  const root2 = makeRoot({ pitfalls: fenced });
  const r = runSpec(root2, buildSpec());
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.includes('- R-2: Real — đã xử lý: <cách>'), r.output);
  assert.ok(!r.output.includes('Not a title'), r.output);
});

test('CP-127-EC5 a design line below the first heading is not a declaration', () => {
  const root = makeRoot();
  const r = runSpec(root, buildSpec().replace('Do it.', 'Do it.\nẢnh thiết kế: a.png'));
  assert.equal(r.exitCode, 0, r.output);
});

test('CP-127-EC6 the checklist is optional below feature-m but checked when present', () => {
  const root = makeRoot();
  assert.equal(runSpec(root, buildSpec()).exitCode, 0);
  const bad = '## Tình huống thật\n\n- Đăng nhập thật bằng từng vai trò: H1\n\n';
  const r = runSpec(root, buildSpec({ type: 'feature-s', cases: mCases().slice(0, 13).concat(mCases().slice(13, 21)), sections: bad }));
  assert.equal(r.exitCode, 1, r.output);
  assert.ok(r.output.includes(`thiếu mục "${ITEMS[1]}"`), r.output);
});

test('CP-127-S1 a design path outside the project is red even when the file exists', () => {
  const root = makeRoot();
  const outside = path.join(path.dirname(root), `cp127-outside-${process.pid}.png`);
  writeFileSync(outside, 'png');
  for (const p of ['../' + path.basename(outside), outside]) {
    const r = runSpec(root, buildSpec({ header: `Ảnh thiết kế: ${p}\nHệ số scale: 1 — x` }));
    assert.equal(r.exitCode, 1, p);
    assert.ok(r.output.includes('ngoài dự án'), r.output);
  }
});

test('CP-127-S2 the spec gate prints the test command without running it', () => {
  const root = makeRoot();
  const cmd = `node -e "require('fs').writeFileSync('ran.txt','x')"`;
  const r = runSpec(root, buildSpec({ header: `Lệnh test: ${cmd}` }));
  assert.equal(r.exitCode, 0, r.output);
  assert.ok(r.output.includes(cmd), r.output);
  assert.equal(existsSync(path.join(root, 'ran.txt')), false);
  assert.equal(existsSync(path.join(process.cwd(), 'ran.txt')), false);
});

test('CP-127-P1 500 pitfalls against 50 scope entries are judged under a second', () => {
  const parts = ['# B\n'];
  for (let i = 0; i < 500; i++) {
    const area = i % 10 === 0 ? `src/m${i}.mjs, docs/d${i}.md, x/y${i}.js` : `other/o${i}.mjs, docs/d${i}.md, z/w${i}.js`;
    parts.push(pitfall(`PF-${i}: case ${i}`, area));
  }
  const root = makeRoot({ pitfalls: parts.join('\n') });
  const scope = Array.from({ length: 50 }, (_, i) => `src/m${i * 10}.mjs`).join(', ');
  const r = withinBudget({ label: 'CP-127-P1', budgetMs: 1000, run: () => runSpec(root, buildSpec({ scope })) }).value;
  assert.equal(r.exitCode, 1);
  const listed = r.output.split('\n').filter((l) => /^\s*- PF-\d+: case \d+ — đã xử lý: <cách>$/.test(l));
  assert.equal(listed.length, 50, r.output.slice(0, 2000));
});
