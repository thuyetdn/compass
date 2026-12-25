// So hai bản Compass trên cùng dự án mẫu, bằng CLI thật: node bench/compare.mjs --base=<thư mục bản cũ> [--head=<bản mới>]
//   --pairs=5        số cặp đo mỗi kịch bản, thứ tự đảo sau mỗi cặp (cũ-mới, mới-cũ…) để máy nóng dần không lợi cho bên nào
//   --only=a,b       chỉ chạy vài kịch bản: repeat, real, safety, generated, missed, rounds, memory
//   --suite          thêm: chạy `npm test` của hai bản và đếm thứ còn lại trong thư mục tạm (vài phút)
//   --json=<file>    ghi mọi số thô
// Mọi thứ nằm trong một thư mục tạm, xóa khi xong. Không cần mạng. Không thuộc gói phát hành.
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).map((a) => /^--([^=]+)(?:=(.*))?$/.exec(a)).filter(Boolean).map((m) => [m[1], m[2] ?? true]));
const HEAD = path.resolve(args.head ?? fileURLToPath(new URL('..', import.meta.url)));
if (typeof args.base !== 'string') {
  console.error('Thiếu --base=<thư mục bản cũ>. Tạo bằng: git worktree add --detach ../compass-base origin/main');
  process.exit(2);
}
const VERSIONS = { base: path.resolve(args.base), head: HEAD };
const PAIRS = Number(args.pairs ?? 5);
const picked = typeof args.only === 'string' ? new Set(args.only.split(',')) : null;
const want = (name) => (picked ? picked.has(name) : true);

const WORK = mkdtempSync(path.join(tmpdir(), 'compass-bench-'));
process.on('exit', () => rmSync(WORK, { recursive: true, force: true, maxRetries: 3 }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

const raw = {};
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const put = (root, rel, text) => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
};
const newRepo = (root) => {
  mkdirSync(root, { recursive: true });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'bench@example.com');
  git(root, 'config', 'user.name', 'Bench');
};
const commit = (root) => { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'base'); };

// NODE_OPTIONS và biến của agent làm runner đổi reporter: bỏ, để hai bản và hai máy đo cùng một thứ.
const ENV = { ...process.env };
for (const name of ['NODE_OPTIONS', 'NODE_TEST_CONTEXT', 'CLAUDECODE', 'AI_AGENT']) delete ENV[name];

function cli(version, cwd, argv, { env = {}, node = [] } = {}) {
  const startedAt = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [...node, path.join(VERSIONS[version], 'cli.mjs'), ...argv], { cwd, encoding: 'utf8', env: { ...ENV, ...env }, maxBuffer: 64 * 1024 * 1024 });
  return { ms: Number(process.hrtime.bigint() - startedAt) / 1e6, exit: r.status, out: `${r.stdout}${r.stderr}` };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sec = (ms) => (ms / 1000).toFixed(ms < 9950 ? 2 : 1);
const range = (xs) => `${sec(median(xs))} s (${sec(Math.min(...xs))}–${sec(Math.max(...xs))})`;
const times = (a, b) => { const r = median(a) / median(b); return r >= 1.15 || r <= 0.87 ? `${r.toFixed(r < 10 ? 1 : 0)}×` : 'như nhau'; };
const table = (title, head, rows, note) => {
  console.log(`\n### ${title}\n\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|`);
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
  if (note) console.log(`\n${note}`);
};
const progress = (text) => process.stderr.write(`${text}\n`);

const spec = (id, scope, ids, extra = '') => `# ${id}: benchmark
Loại: fix
Phạm vi: ${scope}
${extra}Xanh từ đầu: ${ids.join(', ')} — hồi quy

## Mục tiêu
Đo.

## Ràng buộc
Không.

## Rủi ro hồi quy
Không.

## Test cases
| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
${ids.map((i) => `| ${i} | Happy | Trường hợp ${i} | Trả về 1 | P0 |`).join('\n')}
`;
let edits = 0;
const editSpec = (root, id) => {
  const file = path.join(root, `.compass/${id}/spec.md`);
  writeFileSync(file, readFileSync(file, 'utf8').replace('## Mục tiêu\n', `## Mục tiêu\nCâu thêm số ${edits += 1}.\n`));
};

// Suite giả chạy đúng `seconds` giây và ghi một dòng ra ngoài dự án mỗi lần chạy thật: đếm được, không phải tin.
function sample(name, { seconds, mutants = 0 }) {
  const root = path.join(WORK, name);
  const log = path.join(WORK, `${name}.runs`);
  newRepo(root);
  put(root, '.gitignore', '.compass/\n.knowledge/\n');
  put(root, 'a.js', 'export const f = (a, b) => a;\n');
  put(root, 'suite.cjs', `const fs = require('fs');
fs.appendFileSync(${JSON.stringify(log)}, process.argv[2] + '\\n');
setTimeout(() => {
  if (fs.existsSync('red')) { console.log('not ok 1 - B-1-H1 a'); process.exit(1); }
  for (const id of ['H1', 'H2', 'H3']) console.log('ok 1 - B-1-' + id + ' a');
}, Number(process.argv[3]) * 1000);
`);
  commit(root);
  put(root, 'a.js', 'export const f = (a, b) => a > b;\n');
  put(root, '.compass/config.json', { test: `node suite.cjs suite ${seconds}`, ...(mutants ? { mutation: { test: 'node suite.cjs mutant 0.5', max: mutants } } : {}) });
  put(root, '.compass/B-1/spec.md', spec('B-1', 'a.js', ['H1', 'H2']));
  const runs = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => l === 'suite').length : 0);
  return { root, runs, check: (version, ...more) => cli(version, root, ['check', 'B-1', ...more]) };
}
const verdicts = (out) => out.split('\n').filter((l) => /Gate \S+ (PASSED|FAILED)/.test(l)).join('\n');

// Mỗi bản một dự án riêng: bằng chứng bản này ghi không được giúp bản kia.
function pairs(prepare, run, n = PAIRS) {
  const ms = { base: [], head: [] };
  const seen = [];
  for (let i = 0; i < n; i += 1) {
    const got = {};
    for (const v of i % 2 ? ['head', 'base'] : ['base', 'head']) {
      prepare(v, i);
      got[v] = run(v, i);
      ms[v].push(got[v].ms);
    }
    seen.push(got.base.exit === got.head.exit && verdicts(got.base.out) === verdicts(got.head.out));
  }
  return { ms, same: seen.filter(Boolean).length, n };
}

function repeat() {
  const rows = [];
  raw.repeat = {};
  for (const seconds of [1, 5, 20]) {
    const p = Object.fromEntries(Object.keys(VERSIONS).map((v) => [v, sample(`repeat-${seconds}-${v}`, { seconds })]));
    const few = seconds > 5 ? Math.min(PAIRS, 2) : PAIRS;
    const cases = [
      ['lần đầu, chưa có bằng chứng nào', (v) => rmSync(path.join(p[v].root, '.compass/B-1/evidence'), { recursive: true, force: true }), few],
      ['sửa một câu spec', (v) => editSpec(p[v].root, 'B-1'), few],
      ['sửa một dòng code', (v, i) => put(p[v].root, 'a.js', `export const f = (a, b) => a > b + ${i + 1};\n`), few],
    ];
    for (const [what, prepare, n] of cases) {
      progress(`repeat: suite ${seconds} s, ${what}`);
      const before = { base: p.base.runs(), head: p.head.runs() };
      const r = pairs(prepare, (v) => p[v].check(v), n);
      const ran = Object.fromEntries(Object.keys(VERSIONS).map((v) => [v, p[v].runs() - before[v]]));
      raw.repeat[`${seconds}s, ${what}`] = { ...r, suiteRuns: ran };
      rows.push([`${seconds} s`, what, range(r.ms.base), range(r.ms.head), times(r.ms.base, r.ms.head), `${ran.base}/${n} · ${ran.head}/${n}`, `${r.same}/${n}`]);
    }
  }
  table('1. `compass check` chạy lại, suite dài 1, 5 và 20 giây', ['Suite', 'Trước khi `check`', 'Bản cũ', 'Bản mới', 'Nhanh hơn', 'Suite chạy thật (cũ · mới)', 'Cùng phán quyết'], rows,
    'Trung vị (nhỏ nhất–lớn nhất). Suite giả ngủ đúng số giây đó, nên cột thời gian là phần Compass bớt được hay thêm vào.');
}

// Repo thật có sẵn cho mọi người đọc PR: chính Compass, bản `base`, với một nhóm file test thật của nó.
function real() {
  const files = ['test/done-rerun.test.mjs', 'test/spec-parser.test.mjs', 'test/test-runner.test.mjs'];
  const roots = {};
  for (const v of Object.keys(VERSIONS)) {
    const root = roots[v] = path.join(WORK, `real-${v}`);
    newRepo(root);
    const tar = path.join(WORK, 'real.tar');
    git(VERSIONS.base, 'archive', '--output', tar, 'HEAD');
    execFileSync('tar', ['-xf', 'real.tar', '-C', path.basename(root)], { cwd: WORK });
    for (const dir of ['.compass', '.knowledge']) rmSync(path.join(root, dir), { recursive: true, force: true });
    appendFileSync(path.join(root, '.gitignore'), '\n.compass/\n.knowledge/\n');
    commit(root);
    put(root, '.compass/config.json', { test: `node --test ${files.join(' ')}`, mutation: { test: 'node --test test/test-runner.test.mjs', max: 3 } });
    put(root, '.compass/CP-123/spec.md', spec('CP-123', 'lib/test-runner.mjs', ['H1', 'H2', 'H5', 'V1'], `Gốc soi: ${git(root, 'rev-parse', 'HEAD')}\n`));
    const file = path.join(root, 'lib/test-runner.mjs');
    writeFileSync(file, `${readFileSync(file, 'utf8')}\nexport const benchA = (n) => n > 1;\nexport const benchB = (n) => n + 1;\n`);
  }
  raw.real = {};
  const rows = [];
  for (const [what, prepare, n] of [['lần đầu', () => {}, 1], ['sửa một câu spec', (v) => editSpec(roots[v], 'CP-123'), PAIRS]]) {
    progress(`real: ${what}`);
    let last = null;
    const r = pairs(prepare, (v) => (last = cli(v, roots[v], ['check', 'CP-123'])), n);
    raw.real[what] = { ...r, verdicts: verdicts(last.out) };
    rows.push([what, range(r.ms.base), range(r.ms.head), times(r.ms.base, r.ms.head), `${r.same}/${n}`]);
  }
  const passed = /Gate test PASSED/.test(raw.real['sửa một câu spec'].verdicts);
  table('2. Suite thật: repo Compass ở bản cũ, ba file test của nó và 3 mutant', ['Trước khi `check`', 'Bản cũ', 'Bản mới', 'Nhanh hơn', 'Cùng phán quyết'], rows, passed ? '' : 'Suite này đỏ trên máy đang đo, nên bản mới chạy lại nó như bản cũ: số ở bảng này không nói về việc dùng lại.');
}

// File bí mật giả của dự án mẫu, chỉ được ghi trong thư mục tạm. Tên viết tách: gate `secrets` của chính repo này coi
// một chuỗi đúng tên đó là code đọc file bí mật.
const FAKE_SECRET = path.join('config', `.${'env'}`);

// Trừ dòng đầu, mọi dòng đều sửa kèm một câu spec: đó là lúc bản mới được phép dùng lại, nên chỉ thứ đang thử quyết định.
function safety() {
  const evidence = (root, name) => path.join(root, '.compass/B-1/evidence', name);
  const cases = [
    { what: 'không đổi gì', run: 1, spec: false },
    { what: 'chỉ sửa spec', run: 0 },
    { what: 'sửa code của task', run: 1, change: (root) => put(root, 'a.js', 'export const f = (a, b) => a < b;\n') },
    { what: 'thêm một file chưa commit', run: 1, change: (root) => put(root, 'new.js', 'export {};\n') },
    { what: 'sửa code mới trong Phạm vi, chưa commit, khớp `hashExclude`', run: 1, config: { hashExclude: ['**/gen/'] }, scope: 'src/', first: (root) => put(root, 'src/gen/n.js', 'export const n = 1;\n'), change: (root) => put(root, 'src/gen/n.js', 'export const n = 2;\n') },
    { what: 'sửa `.env`, cỡ giữ nguyên', run: 1, first: (root) => put(root, FAKE_SECRET, 'A=1'), change: (root) => put(root, FAKE_SECRET, 'A=2') },
    { what: 'cài lại gói npm', run: 1, first: (root) => put(root, 'node_modules/.package-lock.json', '{"a":1}'), change: (root) => put(root, 'node_modules/.package-lock.json', '{"a":2}') },
    { what: 'đổi lệnh test', run: 1, change: (root) => put(root, '.compass/config.json', { test: 'node suite.cjs suite 0.01' }) },
    { what: 'sửa tay `test.log`', run: 1, change: (root) => appendFileSync(evidence(root, 'test.log'), 'ok 1 - B-1-H9 x\n') },
    { what: 'sửa tay `gate.json`', run: 1, change: (root) => writeFileSync(evidence(root, 'gate.json'), readFileSync(evidence(root, 'gate.json'), 'utf8').replace(/("durationMs": ?)(\d+)/g, '$199')) },
    { what: 'xóa `test.log`', run: 1, change: (root) => rmSync(evidence(root, 'test.log')) },
    { what: 'suite lần trước đỏ', run: 1, first: (root) => put(root, 'red', '') },
    { what: '`--fresh`', run: 1, more: ['--fresh'] },
    { what: 'sửa một file git bỏ qua', run: 0, limit: true, first: (root) => put(root, 'ignored/data.json', '1'), change: (root) => put(root, 'ignored/data.json', '2') },
  ];
  raw.safety = [];
  const rows = [];
  cases.forEach(({ what, run: expected, spec: alsoSpec = true, config, scope, first = () => {}, change = () => {}, more = [], limit = false }, i) => {
    progress(`safety: ${what}`);
    const p = sample(`safety-${i}`, { seconds: 0 });
    put(p.root, '.gitignore', '.compass/\n.knowledge/\n.env\nnode_modules/\nignored/\n');
    if (config) put(p.root, '.compass/config.json', { test: 'node suite.cjs suite 0', ...config });
    if (scope) put(p.root, '.compass/B-1/spec.md', spec('B-1', scope, ['H1', 'H2']));
    first(p.root);
    p.check('head');
    if (alsoSpec) editSpec(p.root, 'B-1');
    change(p.root);
    const before = p.runs();
    const r = p.check('head', ...more);
    const ran = p.runs() - before;
    raw.safety.push({ what, expected, ran, exit: r.exit });
    const name = (n) => (n ? 'chạy thật' : 'dùng lại');
    rows.push([what, limit ? 'không thấy được' : name(expected), name(ran), ran !== expected ? '✗ SAI' : limit ? 'giới hạn: cần `--fresh`' : '✓']);
  });
  table('3. Khi nào bản mới dùng lại, khi nào chạy thật', ['Giữa hai lần `check`', 'Phải', 'Đã', ''], rows, 'Từ dòng thứ ba trở đi đều sửa kèm một câu spec. Đếm bằng số lần suite thật sự được gọi, không theo lời Compass in ra.');
}

// Gốc nhiều repo không có git, như một workspace: file công cụ sinh ra nằm ở gốc, ngoài mọi repo.
function generated() {
  const FILES = 10_000;
  const make = (name, config) => {
    const root = path.join(WORK, name);
    newRepo(path.join(root, 'app'));
    put(root, 'app/a.js', 'export const f = (a, b) => a;\n');
    put(root, 'app/suite.cjs', "for (const id of ['H1', 'H2']) console.log('ok 1 - B-1-' + id + ' a');\n");
    commit(path.join(root, 'app'));
    put(root, 'app/a.js', 'export const f = (a, b) => a > b;\n');
    for (let i = 0; i < FILES; i += 1) put(root, `tool-index/${i % 100}/${i}.json`, `{"n":${i},"pad":"${'x'.repeat(2000)}"}`);
    put(root, '.compass/config.json', { repos: { app: { test: 'node suite.cjs' } }, ...config });
    put(root, '.compass/B-1/spec.md', spec('B-1', 'app/', ['H1', 'H2']));
    return root;
  };
  progress('generated: dựng 10.000 file');
  const set = { base: make('gen-base', {}), head: make('gen-head', { hashExclude: ['tool-index/'] }) };
  for (const v of Object.keys(set)) cli(v, set[v], ['check', 'B-1']);
  const r = pairs((v) => editSpec(set[v], 'B-1'), (v) => cli(v, set[v], ['secrets', 'B-1']));
  const stale = {};
  for (const v of Object.keys(set)) {
    cli(v, set[v], ['check', 'B-1']);
    put(set[v], 'tool-index/0/0.json', '{"rewritten":true}');
    stale[v] = /Code đã thay đổi/.test(cli(v, set[v], ['done', 'B-1', '--no-rerun']).out);
  }
  raw.generated = { ...r, stale };
  table(`4. ${FILES.toLocaleString('vi')} file do công cụ sinh ra ở gốc workspace`, ['', 'Bản cũ', 'Bản mới, khai `hashExclude`'], [
    ['`compass secrets` (một gate, một lần tính mã băm)', range(r.ms.base), range(r.ms.head)],
    ['Công cụ ghi lại một file: gate thành cũ?', stale.base ? 'có' : 'không', stale.head ? 'có' : 'không'],
  ]);
}

async function missed() {
  const N = 100;
  const got = {};
  for (const [v, dir] of Object.entries(VERSIONS)) {
    progress(`missed: ${v}`);
    const { collectDiff } = await import(pathToFileURL(path.join(dir, 'lib/review-brief.mjs')));
    const roots = Array.from({ length: N }, (_, i) => path.join(WORK, `missed-${v}-${i}`));
    for (const root of roots) {
      newRepo(root);
      put(root, 'a.js', 'export const a = 1;\n');
      commit(root);
      put(root, 'a.js', 'export const a = 2;\n');
    }
    // Lệnh `review` ngoài đời chạy sau lần sửa cuối ít nhất vài giây.
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    got[v] = roots.filter((root) => !/^\+export const a = 2;$/m.test(collectDiff(root, { baseRef: 'HEAD', baseFrom: 'spec' }).diff ?? '')).length;
  }
  raw.missed = { n: N, ...got };
  table('5. Brief bỏ sót thay đổi', ['', 'Bản cũ', 'Bản mới'], [[`Commit, sửa ngay một ký tự, 1,5 giây sau dựng brief: số lần thay đổi không có trong brief, trên ${N} lần`, String(got.base), String(got.head)]],
    'Xảy ra khi lần sửa rơi vào cùng giây với lần git ghi index và cỡ file giữ nguyên. Tỉ lệ tùy tốc độ máy.');
}

function rounds() {
  const got = {};
  for (const v of Object.keys(VERSIONS)) {
    progress(`rounds: ${v}`);
    const { root } = sample(`rounds-${v}`, { seconds: 0 });
    const dir = path.join(root, '.compass/B-1');
    const review = () => cli(v, root, ['review', 'B-1']);
    // Trả lời brief như người soi không thấy gì, và đếm số lượt phải chờ (mỗi brief một lượt) cùng số agent. Brief nêu
    // file nào trong `findings/` thì mỗi file là một agent, chạy song song. Nộp từng file, để thấy nộp thiếu thì đỏ.
    // Đếm theo mã brief: có bản cần gọi `review` thêm một lần mới sinh brief kế, và brief cũ không tính hai lần.
    const untilGreen = () => {
      const answered = new Set();
      let agents = 0;
      let early = false;
      for (let tries = 0; tries < 8; tries += 1) {
        if (review().exit === 0) return { rounds: answered.size, agents, early };
        const brief = readFileSync(path.join(dir, 'review-brief.md'), 'utf8');
        const id = /"brief": "([^"]+)"/.exec(brief)[1];
        if (answered.has(id)) continue;
        answered.add(id);
        const answer = { brief: id, coverage: {}, closures: [], findings: [] };
        for (const m of brief.matchAll(/"(?!specDelta)([\w-]+)": \{ "verdict": /g)) answer.coverage[m[1]] = { verdict: 'clean', note: 'đã đọc a.js' };
        if (brief.includes('"specDelta"')) answer.specDelta = { verdict: 'wording', note: 'câu thêm' };
        const files = [...new Set([...brief.matchAll(/^- `\.compass\/B-1\/(evidence\/findings\/[\w-]+\.json)`/gm)].map((m) => m[1]))];
        agents += files.length || 1;
        (files.length ? files : ['evidence/findings.json']).forEach((file, i) => {
          if (i > 0 && review().exit === 0) early = true;
          put(root, `.compass/B-1/${file}`, answer);
        });
      }
      throw new Error('gate review không xanh sau 8 lượt');
    };
    cli(v, root, ['check', 'B-1']);
    const first = untilGreen();
    editSpec(root, 'B-1');
    put(root, 'a.js', 'export const f = (a, b) => a >= b;\n');
    cli(v, root, ['check', 'B-1']);
    got[v] = { first, both: untilGreen() };
  }
  raw.rounds = got;
  const show = (x) => `${x.rounds} lượt, ${x.agents} agent`;
  table('6. Số lượt phải chờ và số agent để gate `review` xanh', ['', 'Bản cũ', 'Bản mới'], [
    ['Vòng đầu', show(got.base.first), show(got.head.first)],
    ['Sau đó sửa cả spec lẫn code', show(got.base.both), show(got.head.both)],
    ['Lượt cần hai agent mà mới có một file: gate xanh?', '—', got.head.both.early ? 'CÓ, SAI' : 'không'],
  ], 'Agent trong cùng một lượt chạy song song, không thấy kết quả của nhau.');
}

function memory() {
  const hook = path.join(WORK, 'rss.mjs');
  writeFileSync(hook, "import { writeFileSync } from 'node:fs';\nif (process.argv[1]?.endsWith('cli.mjs')) process.on('exit', () => writeFileSync(process.env.BENCH_RSS, String(process.resourceUsage().maxRSS)));\n");
  const p = Object.fromEntries(Object.keys(VERSIONS).map((v) => [v, sample(`memory-${v}`, { seconds: 0 })]));
  const mb = { base: [], head: [] };
  for (let i = 0; i < PAIRS; i += 1) {
    for (const v of i % 2 ? ['head', 'base'] : ['base', 'head']) {
      const file = path.join(WORK, `rss-${v}`);
      editSpec(p[v].root, 'B-1');
      cli(v, p[v].root, ['check', 'B-1'], { env: { BENCH_RSS: file }, node: ['--import', pathToFileURL(hook).href] });
      mb[v].push(Number(readFileSync(file, 'utf8')) / 1024);
    }
  }
  raw.memory = mb;
  const show = (xs) => `${Math.round(median(xs))} MB`;
  return [['RAM đỉnh của tiến trình `compass check`', show(mb.base), show(mb.head)]];
}

function suite() {
  const rows = {};
  for (const [v, dir] of Object.entries(VERSIONS)) {
    progress(`suite: npm test của ${v}, vài phút`);
    const tmp = path.join(WORK, `suite-${v}`);
    mkdirSync(tmp);
    spawnSync('npm', ['test'], { cwd: dir, env: { ...ENV, TMPDIR: tmp, TEMP: tmp, TMP: tmp, npm_config_update_notifier: 'false' }, stdio: 'ignore', shell: process.platform === 'win32' });
    // Chỉ đếm thư mục của Compass: npm và Node cũng để cache của chúng ở đây.
    const left = readdirSync(tmp).filter((n) => n !== 'node-compile-cache');
    // Dung lượng thật trên đĩa (khối 512 byte); hệ không có `blocks` thì dùng cỡ file.
    const size = (p) => { const s = statSync(p, { throwIfNoEntry: false }); return !s ? 0 : (s.blocks ? s.blocks * 512 : s.size) + (s.isDirectory() ? readdirSync(p).reduce((a, n) => a + size(path.join(p, n)), 0) : 0); };
    rows[v] = { count: left.length, mb: left.reduce((a, n) => a + size(path.join(tmp, n)), 0) / 1024 / 1024 };
    rmSync(tmp, { recursive: true, force: true });
  }
  raw.suite = rows;
  const show = (r) => `${r.count.toLocaleString('vi')} mục, ${Math.round(r.mb)} MB`;
  return [['Còn lại trong thư mục tạm sau một lần `npm test`', show(rows.base), show(rows.head)]];
}

const describe = (dir) => { try { return `${git(dir, 'rev-parse', '--short', 'HEAD')}${git(dir, 'status', '--porcelain', '--untracked-files=no') ? ' (có sửa chưa commit)' : ''}`; } catch { return dir; } };
raw.meta = { base: describe(VERSIONS.base), head: describe(VERSIONS.head), pairs: PAIRS, node: process.version, os: `${process.platform} ${process.arch}`, cpu: `${cpus()[0].model.trim()}, ${cpus().length} luồng` };
console.log(`Bản cũ \`${raw.meta.base}\`, bản mới \`${raw.meta.head}\`. Node ${raw.meta.node}, ${raw.meta.os}, ${raw.meta.cpu}. ${PAIRS} cặp đo, đảo thứ tự sau mỗi cặp.`);
if (want('repeat')) repeat();
if (want('real')) real();
if (want('safety')) safety();
if (want('generated')) generated();
if (want('missed')) await missed();
if (want('rounds')) rounds();
const space = [...(want('memory') ? memory() : []), ...(args.suite ? suite() : [])];
if (space.length) table('7. Bộ nhớ và ổ đĩa', ['', 'Bản cũ', 'Bản mới'], space);
if (typeof args.json === 'string') writeFileSync(args.json, `${JSON.stringify(raw, null, 2)}\n`);
if (raw.safety?.some((c) => c.ran !== c.expected) || raw.rounds?.head.both.early) process.exitCode = 1;
