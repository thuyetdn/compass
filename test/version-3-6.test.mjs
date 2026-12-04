import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// CP-136 — bản 3.6.0 (CP-83 dựng test này cho 3.1.0, CP-94 chuyển sang 3.2.0, CP-97 sang 3.2.1, CP-100
// sang 3.3.0, CP-102 sang 3.3.1, CP-105 sang 3.4.0, CP-112 sang 3.5.0, CP-114 sang 3.5.1, CP-118 sang 3.5.2): mọi chỗ khai phiên bản nói cùng một số, và đó là số người dùng thấy khi
// gõ `compass --version`.

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const json = (rel) => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));

test('CP-136-H1 every manifest and the page say 3.6.0', () => {
  assert.equal(json('package.json').version, '3.6.0');
  assert.equal(json('.claude-plugin/plugin.json').version, '3.6.0');
  assert.equal(json('.claude-plugin/marketplace.json').plugins[0].version, '3.6.0');
  assert.equal(json('.codex-plugin/plugin.json').version, '3.6.0');
  const page = readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
  assert.match(page, /Compass 3\.6\.0/);
  assert.match(page, /<span>v3\.6\.0<\/span>/);
  assert.doesNotMatch(page, /3\.5\.\d|3\.4\.\d|3\.3\.\d|3\.2\.\d|3\.1\.\d|3\.0\.0/);
});

test('CP-136-H2 compass --version prints 3.6.0', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli.mjs'), '--version'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), '3.6.0');
});
