# CP-119: with lenses declared, the review brief's submit section names the lens files
Loại: bug
Gốc soi: d075b68
Phạm vi: lib/review-brief.mjs, test/

## Mục tiêu

When `.compass/config.json` declares `reviewLenses` for the task type, only the files
`evidence/findings/<lens>.json` count, and a `findings.json` next to them makes the gate refuse. Yet the
"Cách nộp kết quả" section at the top of both briefs still says `Ghi vào .compass/<id>/evidence/findings.json`
(round 1) or `Ghi đè .compass/<id>/evidence/findings.json` (verify rounds). The lens section that says
"thay cho findings.json" comes later. Reviewers follow the first instruction: issue #13 reports it on two
tasks in a row, each costing one more pass.

Done means:

- With lenses declared, the submit sentence of the round-1 brief and of the verify brief names every lens
  file by its full path (`.compass/<id>/evidence/findings/<lens>.json`) and says each lens is a separate
  reviewer writing its own file. No sentence of either brief tells the reviewer to write `findings.json`;
  the only mention left is the existing warning not to write it alongside the lens files.
- Without lenses, both briefs are byte-identical to today's for the same inputs.
- `compass pr` briefs, which pass their own findings path and never declare lenses, are unchanged.

## Ràng buộc

- The lens section (`lensSection`) and the JSON example stay as they are; only the submit sentence changes.
- The brief id covers the brief inputs, not the template, so no id rule changes.

## Rủi ro hồi quy

- Projects without lenses: any byte change in their brief would reopen every review in progress after
  upgrade.
- CP-111 tests that match lens wording in the brief.
- `compass pr` uses `buildBrief` with `findingsPath` set to `.git/compass/pr/<key>/findings.json`.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Round-1 brief built with lenses matrix and deploy | the submit section names `.compass/T/evidence/findings/matrix.json` and `.compass/T/evidence/findings/deploy.json`, and no line says to write `.compass/T/evidence/findings.json` | P0 |
| H2 | Happy | Verify brief built with lenses matrix and deploy | the "Ghi đè" sentence names both lens files, and no line says to write or overwrite `findings.json` | P0 |
| V1 | Validation | Round-1 and verify briefs built without lenses | each equals the brief built by the code at Gốc soi for the same inputs, byte for byte | P0 |
| E1 | Error | reviewLenses declares an invalid lens name, then `compass review` | exit 2, the error names the lens, and no brief file is written (as today) | P1 |
| EC1 | Edge | `compass review` end to end with lenses: round 1 graded, code fixed, review run again | the verify brief written to disk names the lens files in its submit sentence | P0 |
| EC2 | Edge | Brief built the way `compass pr` builds it, with a `.git/compass/pr/pr-1/findings.json` path | the submit sentence names that path, unchanged | P1 |
