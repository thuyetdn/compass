# CP-125: a spec change after a graded review round opens a spec-delta round instead of restarting at round 1
Loại: feature-m
Gốc soi: 112855d
Phạm vi: lib/, commands/, skills/compass/SKILL.md, templates/AGENTS.md, README.md, docs/huong-dan.md, test/

## Mục tiêu

Issue #12 and #16 item 4. Today any change to the requirement part of the spec (everything except the
header's review-mechanism lines) restarts the review ledger at round 1, with every lens. One `feature-l`
task (3 repos, 45 cases) went back to round 1 three times: once for a real change (deploy rules rewritten
after a Major finding) and twice for wording fixes in Ràng buộc and in test rows. Each round 1 cost about
1.2M tokens over 6 lenses and 30–100 minutes. Hashing a narrower part of the spec would let real
requirement changes through unreviewed; letting the author flag "wording only" relies on a judgement
that is usually the AI's and gets clicked through.

Done means:

- **The ledger keeps the reviewed spec.** Every graded round records the requirement text of the spec it
  was graded against (`specText`), next to the `specKey` it already records.
- **A spec change opens a spec-delta round.** When the requirement text differs from the last graded
  round's `specText`, and the ledger is otherwise valid, `compass review` writes a brief of kind
  `spec-delta` instead of restarting: the unified diff of the requirement text (old to new), the findings
  of earlier rounds that are closed or kept, and the task's current diff. The brief asks each reviewer
  two questions: does a changed sentence change what was concluded before, and does the current code
  still do what the new sentence says.
- **The answer.** The findings file of a spec-delta round carries `"specDelta": { "verdict": "wording" |
  "behaviour", "note": "…" }` (in each lens file when lenses are declared) and findings as usual, each new
  finding with `"origin": "requirement-change"` and a disposition by the rubric. `note` is required. A
  missing or malformed `specDelta` is a format error (exit 2).
- **Closing it.** No finding with `fix` left: the round passes, the ledger keeps every earlier round and
  adds this one, and the next code change opens a verify round as usual. Findings with `fix`: the gate is
  red, and after the fix the next round is a verify round for those findings.
- **When it still restarts.** The ledger restarts at round 1, as today, when it has no `specText` (written
  before this change), when its signature or task id is wrong, or when the code snapshot of the last
  round is gone. Each case keeps its `ℹ` note.
- **Round numbering and the cap.** A spec-delta round takes the next round number and is shown as
  `vòng N (spec đổi)`. It does not count toward the round-4 cap that needs `Vòng soi tối đa`: the cap is
  about fix chains, and a spec-delta round fixes nothing.
- The skill, `templates/AGENTS.md`, `README.md` and `docs/huong-dan.md` say that the spec is approved once
  and later changes go through a spec-delta round, and what the reviewer writes.

Design choices this spec makes, which the reviewer must approve:
1. **The whole requirement text stays hashed.** Constraints, environment facts and regression risks can be
   real requirements; the delta round decides what a change means instead of a narrower hash.
2. **A reviewer, not the author, judges "wording only".** The verdict comes from the review session that
   reads the spec diff and the code, under the same rubric as any round.
3. **Findings of a delta round go through normal verify rounds.** The issue suggests that a lens which
   finds a behaviour change re-reviews fully in the next round; verify rounds already re-check exactly the
   findings that need a fix, and #13 (verify rounds only for lenses with open findings) is a separate task.
4. **Old ledgers restart once.** A ledger without `specText` cannot show what changed.

Out of scope: which lens files a verify round needs (#13), the brief's mutation limits (#13), cross-review
with `compass pr` (#14).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins only.
- The ledger stays signed with the machine's salt; `specText` is part of the signed body.
- Briefs of round 1 and of verify rounds are unchanged byte for byte when the spec did not change.

## Rủi ro hồi quy

- CP-106 rounds: verify briefs, closures, chains of three, round 4 cap, `Chấp nhận` lines.
- CP-111 lenses: each declared lens file must answer the delta brief; ids unique across files.
- Ledger signature checks (hand-edited, copied from another task, other machine).
- Header lines (`Soi đến`, `Chấp nhận`, `Vòng soi tối đa`, blank header lines) still never count as a spec
  change.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Round 1 graded green, then one sentence of Ràng buộc reworded | review writes a `spec-delta` brief for round 2 that contains the spec diff, not a round-1 brief | P0 |
| H2 | Happy | Delta findings with `specDelta.verdict: wording` and no findings | review exits 0; the ledger has rounds 1 and 2, round 2 of kind `spec-delta` | P0 |
| H3 | Happy | Delta findings with verdict `behaviour` and one Major `fix` finding of origin `requirement-change` | review exits 1 listing it; after a code fix the next brief is a verify brief for that finding | P0 |
| H4 | Happy | Lenses matrix and deploy declared, spec changed after round 1 | the delta brief names both lens files; both answer, review exits 0 | P1 |
| H5 | Happy | Ledger written by this change | every round carries `specText` equal to the requirement text it was graded against | P1 |
| V1 | Validation | Delta findings without `specDelta` | exit 2 naming `specDelta` | P0 |
| V2 | Validation | `specDelta.verdict` other than wording or behaviour, or no `note` | exit 2 naming the field | P1 |
| V3 | Validation | A new finding in a delta round without `origin: requirement-change` | exit 2 naming the finding | P1 |
| E1 | Error | Ledger from before this change (no `specText`), spec changed | restart at round 1 with the existing note | P0 |
| E2 | Error | Ledger hand-edited | restart at round 1 with the signature note | P1 |
| E3 | Error | Snapshot of the last round gone (tree pruned) and spec changed | restart at round 1 with the snapshot note | P2 |
| EC1 | Edge | Only a header line changed (`Soi đến`) | no delta round; the round stays as it was | P0 |
| EC2 | Edge | Spec changed at round 3 | the delta round is shown as round 4 (spec đổi) and does not ask for `Vòng soi tối đa` | P0 |
| EC3 | Edge | Spec changed and code changed in the same step | one delta brief whose diff is the current task diff | P1 |
| EC4 | Edge | Spec changed back to the exact text of the last graded round | no delta round; review reads the existing findings as before | P1 |
| EC5 | Edge | Spec changed while a fix finding of round 1 is still open | the delta brief lists the open finding; the round needs a closure for it and a `specDelta` | P1 |
| S1 | Security | A requirement text containing a line of backticks | the spec diff is fenced so it cannot close the brief's fence | P0 |
| S2 | Security | Ledger `specText` edited by hand | signature fails and review restarts at round 1 | P1 |
| P1 | Performance | Spec of 400 lines with one line changed | building the delta brief takes under 2 s | P2 |
| P2 | Performance | Ledger with 10 rounds | reading and checking it takes under 1 s | P2 |
| P3 | Performance | Delta brief for a one-line change | is at most 10 KB longer than the round-1 brief of the same task | P2 |
