# CP-126: verify rounds ask only the lenses with open findings, a mutation lens gets limits, and the docs say which lenses fit which task
Loại: feature-m
Gốc soi: 5efe2f7
Phạm vi: lib/, commands/, skills/compass/SKILL.md, templates/AGENTS.md, README.md, docs/huong-dan.md, test/
Vòng soi tối đa: 4 — người duyệt cho phép sửa F6 (lời báo lỗi khi code đổi trước khi vòng rút gọn được chấm)

## Mục tiêu

Issue #13, items 1, 3 and 4 (item 2 was CP-119). Over 14 tasks and 37 review rounds, a round ended when
its slowest lens ended, and that was nearly always a `mutation` lens: 14–101 minutes in round 1, once 188
minutes in a verify round, against 5–15 minutes for the other lenses. A verify round still demanded a file
from every declared lens, so six files had to be written even when one lens had findings left.

Done means:

- **Verify rounds ask only the lenses that have work.** When lenses are declared, a verify round requires
  the files of the lenses that wrote a finding that is still waiting for a closure (the `lensFile` the
  ledger recorded). Other lens files are not required; when present they are read as usual. The brief's
  submit sentence and lens section name only the required files. A waiting finding without a recorded
  lens file (written to `findings.json` before lenses were declared) makes every declared lens required,
  as today.
- **Coverage in a reduced round.** Each required lens file judges all ten criteria on the fix diff, so
  the merged coverage is complete. The brief says so.
- **Round 1 and spec-delta rounds are unchanged:** every declared lens is required.
- **A mutation lens gets limits.** When a declared lens is named `mutation`, the round-1 brief adds a short
  section for it: try only logic lines of the diff, at most 20 mutants, use the project's fast test
  command (`mutation.test` from the config, named in the brief when declared), stop after 20 minutes, and
  report mutants that did not run as `Info` findings, which never block. Without a lens named `mutation`
  the brief is unchanged byte for byte.
- **Docs: lenses by task type.** The skill, `README.md` and `docs/huong-dan.md` suggest
  `feature-s`: matrix, hostile, mutation; `feature-m`: those plus deploy; `feature-l`: six lenses, and say
  that a verify round asks only the lenses with open findings.

Design choices this spec makes, which the reviewer must approve:
1. **Ownership comes from the ledger's `lensFile`.** The file a finding was written in is a fact Compass
   recorded; asking reviewers to declare it again would be a second source.
2. **The mutation limits are guidance in the brief, not a gate.** The lens is an agent; Compass cannot
   stop it after 20 minutes. The `mutation` gate (CP-109) stays the machine-measured part.
3. **A required lens judges all ten criteria.** Carrying another lens's earlier verdicts forward would
   judge a fix diff that lens never saw.

Out of scope: spec-delta rounds (CP-125), cross-review (#14).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins only.
- Projects without lenses: briefs and gate output unchanged.
- The lens file format (CP-111) is unchanged.

## Rủi ro hồi quy

- CP-111: duplicate ids across lens files, file names, mixed `findings.json` and `findings/`.
- CP-106: closures for every waiting finding, chains of three, `missed` needs a lens.
- CP-119: the submit sentence names the lens files.
- A finding closed in a lens file other than the one that wrote it must still close.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Lenses matrix and deploy; round 1 has a Major fix only in matrix; code fixed | the verify brief names only `findings/matrix.json` in its submit sentence | P0 |
| H2 | Happy | Same, only matrix.json written with the closure and full coverage | review exits 0 without deploy.json | P0 |
| H3 | Happy | Major fixes in both lenses | the verify brief names both files and both are required | P0 |
| H4 | Happy | A lens named mutation declared, round 1 | the brief has the mutation section with 20 mutants, 20 minutes and Info for not-run mutants | P0 |
| H5 | Happy | Config declares `mutation.test`, lens mutation declared | the mutation section names that command | P1 |
| V1 | Validation | Reduced round, matrix.json missing | review exits 1 naming matrix as missing | P0 |
| V2 | Validation | Reduced round, matrix.json covers five criteria only | exit 2 naming the criteria without a verdict | P1 |
| V3 | Validation | Reduced round, deploy.json also written with a valid answer | it is read and merged; review exits 0 | P1 |
| E1 | Error | A waiting finding recorded without a lens file | every declared lens is required | P0 |
| E2 | Error | Reduced round, a closure written in deploy.json for a matrix finding | accepted, as closures may be in any lens file | P1 |
| E3 | Error | Reduced round, deploy.json answers another brief | exit 2 naming the file | P1 |
| EC1 | Edge | Round 1 with lenses | every lens is required, as today | P0 |
| EC2 | Edge | Spec-delta round with lenses | every lens is required | P1 |
| EC3 | Edge | No lenses declared | verify brief byte-identical to the code at Gốc soi | P0 |
| EC4 | Edge | Lens list without mutation | round-1 brief byte-identical to the code at Gốc soi | P0 |
| EC5 | Edge | A Minor kept finding in deploy, a Major fix in matrix | only matrix is required (kept findings need no closure) | P1 |
| S1 | Security | A lens name in the ledger that is not a declared lens | ignored for the requirement; declared lenses only | P1 |
| S2 | Security | The mutation command from config contains a backtick line | fenced so it cannot close the brief's fence | P2 |
| P1 | Performance | Ledger of 10 rounds with 200 findings | computing the required lenses takes under 200 ms | P2 |
| P2 | Performance | Reduced verify brief | is smaller than the same brief naming all lens files | P2 |
| P3 | Performance | Six lenses, one with open findings | review reads one file, not six (others absent), and exits 0 | P1 |
