import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { specCommand } from '../../commands/spec.mjs';

// CP-128: a feature-m/l spec passes the spec gate only after the two-step spec review. Fixtures walk the
// two steps the way an agent does: run `compass spec`, read the brief id from the brief it wrote, write
// the answer file, run again. Nothing is computed with the library's own functions.

export const briefFile = (root, taskId) => path.join(root, '.compass', taskId, 'evidence', 'spec-brief.md');
export const briefIdOf = (text) => {
  const m = text.match(/"brief": "([0-9a-f]{12})"/);
  if (!m) throw new Error(`no brief id in:\n${text.slice(0, 500)}`);
  return m[1];
};
export const currentBriefId = (root, taskId) => briefIdOf(readFileSync(briefFile(root, taskId), 'utf8'));

export function writeEvidence(root, taskId, name, doc) {
  const dir = path.join(root, '.compass', taskId, 'evidence');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, name), typeof doc === 'string' ? doc : JSON.stringify(doc, null, 2));
}

// AC ids of a spec and the first case tagging each, read from the spec text.
export function specFacts(markdown) {
  const acs = [...markdown.matchAll(/^(?:[-*+]\s+)?(AC-\d+):/gm)].map((m) => m[1]);
  const rows = markdown.split(/\r?\n/).filter((l) => /^\|\s*[A-Z]+\d+\s*\|/.test(l));
  const firstFor = (ac) => rows.find((r) => r.split('|')[3]?.match(new RegExp(`\\b${ac}\\b`)))?.split('|')[1].trim()
    ?? rows[0]?.split('|')[1].trim();
  return { acs: [...new Set(acs)], firstFor };
}

export const defaultCases = (acs) => acs.map((ac, i) => ({ id: `C${i + 1}`, ac: [ac], case: `Situation for ${ac}`, expect: `Result for ${ac}` }));

// Runs `compass spec` through whichever steps are pending. Returns the last result.
export function walkSpecReview(root, taskId, { cases, matches, findings = [] } = {}) {
  const run = () => specCommand({ cwd: root, taskId });
  const markdown = readFileSync(path.join(root, '.compass', taskId, 'spec.md'), 'utf8');
  const facts = specFacts(markdown);
  let r = run();
  if (r.output.includes('bước 1/2')) {
    writeEvidence(root, taskId, 'spec-cases.json', { brief: currentBriefId(root, taskId), cases: cases ?? defaultCases(facts.acs) });
    r = run();
  }
  if (r.output.includes('bước 2/2')) {
    const blind = JSON.parse(readFileSync(path.join(root, '.compass', taskId, 'evidence', 'spec-cases.json'), 'utf8')).cases;
    const m = matches ?? blind.map((c) => ({ case: c.id, spec: [facts.firstFor(c.ac[0])] }));
    writeEvidence(root, taskId, 'spec-findings.json', { brief: currentBriefId(root, taskId), matches: m, findings });
    r = run();
  }
  return r;
}
