# CP-131: `compass pr <PR> --task=<id>` runs round 1 of the task's review gate on the PR and records it in the task's ledger
Loại: feature-m
Phạm vi: commands/pr.mjs, commands/review.mjs, lib/review-brief.mjs, lib/review-ledger.mjs, cli.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: d734de6
Xanh từ đầu: E1, EC7, P1, E6, EC9 — regression guards: a missing ref was already refused before anything is written, plain compass pr never wrote into a task, P1 bounds the cost against compass review, which already holds before the change, and E6 and EC9 were added after approval by the spec review to pin behaviour the PR round already inherits from the review gate (the findings-source conflict check, and never opening the design image)
Vòng soi tối đa: 4 — F8 is the third fix in the F2→F7→F8 chain; the fix removes the "already graded" inference, so round 4 only checks that removal

## Yêu cầu gốc
AC-1: Cho phép `compass pr` của người viết thay cho vòng 1 của gate `review`.
AC-2: Người viết chạy `compass pr <PR> --spec .compass/<task>/spec.md` bằng agent mới, có so ảnh thiết kế.
AC-3: Kết quả được ghi vào ledger của task như vòng 1 (cùng mười tiêu chí, dùng được với các lens đã khai).
AC-4: Như vậy người viết soi đúng bằng bộ soi mà người review sẽ dùng, và không chạy thêm một bộ thứ hai.
AC-6: (Người duyệt chốt 2026-12-03) Việc so ảnh thiết kế của AC-2 để cho #15 (lens `design` và `compass design-scale`); CP-131 chỉ đưa dòng `Ảnh thiết kế:` và `Hệ số scale:` của spec vào brief.
AC-5: (Người duyệt chốt 2026-12-03) Lệnh là `compass pr <PR> --task=<id>`: dựng brief vòng 1 đúng như gate review của task (spec, rubric, lens đã khai) cộng phần riêng của PR; kết quả ghi vào sổ cái của task như vòng 1, và `compass review <id>` sau đó đi thẳng vào vòng kiểm tra bản sửa.

## Mục tiêu
Issue #14, part 1. Today the author's `review` gate and `compass pr` are two separate review sets: the author
passes review, then the cross reviewer's `compass pr` still finds 16–17 issues. Done means the author can run
`compass pr <ref> --task=<id>` and get round 1 of that task's `review` gate, framed as the PR: the same brief the
gate would build (spec with its ACs, rubric, ten criteria, declared lenses, exemption lines, real-world section
from CP-130) plus a `## Pull request` section. Its graded result is round 1 in the task's ledger, so
`compass review <id>` and `check`/`done` continue from it: unchanged code reads the same findings, changed code
opens a verify round.

Design:
1. **Command.** `compass pr <ref> --task=<id> [--base=<ref>]`. `--task` takes a task id (validated like every
   task id). The task must exist, its type must have a `review` gate (feature-s and up), and the project must be
   a single git root (a task with repos that have their own git, "Repo con có git riêng", is refused with exit 2:
   out of scope). `--spec`, `--since`, `--run-tests` and `--preflight` are refused with `--task` (exit 2, naming
   the flag): the task's spec is the intent, and its own `test` and `preflight` gates run the tests.
2. **Only round 1.** When the task's ledger already holds a graded round, `--task` exits 2 and says to run
   `compass review <id>`: a PR run never replaces or restarts a later round.
3. **The PR is the task's code.** The PR head (resolved as `compass pr` does today, by `git fetch` for a PR
   number) must equal `HEAD` of the repo, and the task's diff (its `Gốc soi`, `Soi đến`, `Phạm vi`) must have no
   uncommitted or untracked file. Otherwise exit 2: a head mismatch names both short shas; a dirty tree names the
   files. This keeps the ledger snapshot (taken from the task's code, as the gate does today) equal to the code
   the reviewer saw.
4. **The brief.** The task's round-1 brief, built by the same code path as `compass review <id>` phase 1, with
   one extra section `## Pull request` placed right above `## Spec`: the PR label (`PR #12`, branch or sha), the
   head sha, the fork point from the base, and the PR's commit messages (fork..head) in a fence marked as data.
   When the fork point differs from the task's `Gốc soi`, the section says so and names both; the output prints
   an `ℹ` line. The section is part of the brief id. The brief and findings live where the gate keeps them
   (`.compass/<id>/review-brief.md`, `evidence/findings.json` or `evidence/findings/<lens>.json`), and the rerun
   line the brief and output print is `compass pr <ref> --task=<id>` (plus `--base` when given).
5. **Phase 2** is the gate's phase 2: same parsing, coverage, rubric, lens merging, stale-brief rules. The round
   written to the ledger carries one more field, `source: { kind: 'pr', label, sha, fork, messages }`, signed
   with the ledger as today. The `review` gate record is written as today. No `report.md` is written: this is the
   author's own round, not a report for a PR comment.
6. **Before it is graded.** While `review-brief.md` is an ungraded PR brief (it has the `## Pull request`
   section and the ledger has no usable round), `compass review <id>` (and `check`) does not replace it: it exits 1 and
   prints the rerun line from that brief, `compass pr <ref> --task=<id>`, which grades the findings into round 1.
   Deleting `review-brief.md` is the way back to a plain round 1; the output says so.
7. **After it.** `compass review <id>` (and `check`, `done`): when the only round is a PR round and the code is
   unchanged, the current round is that round, rebuilt with the same `## Pull request` section from the ledger's
   `source`, so its id and brief match and the gate re-reads the same findings. When the code changed, the next
   round is a verify round exactly as today. A spec change opens a spec-delta round as today.
8. **Docs.** SKILL.md, README.md, docs/huong-dan.md and the usage text in cli.mjs and pr.mjs describe `--task`.

Out of scope, said once: comparing design images (AC-2 "có so ảnh thiết kế") is issue #15's `design` lens; the
task spec's `Ảnh thiết kế:` line already reaches the brief with the spec text. The fix-PR task mode is CP-132.

## Môi trường
Không áp dụng: a local CLI; no stage, migration or other team's PR is involved.

## Ràng buộc
Zero dependencies. `compass pr` without `--task` and `compass review` on tasks with no PR round behave and write
exactly as before (brief bytes, ids, ledger shape). The ledger stays signed; old ledgers without `source` read as
today.

## Rủi ro hồi quy
- `compass pr` without `--task`: brief, id, report and exit codes must not change.
- `compass review` round selection (`computeTarget`): a PR round must not change how verify, spec-delta, garbage-
  collected snapshot and round-limit cases behave for ledgers without `source`.
- Brief-id stability: a rebuilt PR round must hash exactly what phase 1 hashed, or every `check` after a PR round
  reopens review.
- Lens mode: findings directory, required lenses, stale lens files.
- `done` reads the `review` gate record: the record written by a PR run must satisfy it like a normal round 1.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: H3 compares the brief file bytes before and after `compass review`, and H1/H8 look for literal text written in the test, not for output of the brief builder.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: V1–V5 assert that the run reached `--task` handling (their message names the flag, id, type, ledger or sha) and E2 asserts the preflight message, not only the exit code.
- CP-6: Loại trừ đường dẫn neo ở gốc thì thư mục lồng vẫn lọt — không áp dụng: no path exclusion changes; the diff comes from the task's existing plan.
- CP-6: Nhánh thoát quên ghi sổ là một đường cho verdict cũ sống sót — đã xử lý: `pr --task` hands phase 2 to the review gate's own code, so every exit branch writes the gate record as today; H2, E3 and EC2 assert `readGate(...)` and the ledger, not only the exit code.
- CP-13: Một lệnh có hai đường vào thì cả hai phải hiểu như nhau — đã xử lý: the PR frame is stored in the ledger and `reviewCommand` rebuilds the round itself from it, so `compass review`, `check` and `done` read a PR round the same way (H3).
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: every case runs `prCommand` or `reviewCommand`, the entry points the CLI uses.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H2 (pass) and H4 (fail) grade the same fixture both ways, and V5 has a mismatch and a dirty-tree branch.
- CP-36: Gate review chỉ soi tới HEAD, nên task nằm giữa lịch sử không đóng được — đã xử lý: `--task` requires the PR head to be HEAD (V5) and keeps the task's own `Gốc soi`, `Soi đến` and `Phạm vi`; EC3 covers a `Gốc soi` that differs from the fork point.

## Tình huống thật
Không áp dụng: a local CLI with no login, router, modal, environment data, deploy step or codegen.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | [AC-1, AC-5] Phase 1: `pr feature --task=T-1` on a clean feature-s task whose HEAD is the branch head | Exit 1; `.compass/T-1/review-brief.md` has the rubric, the ten criteria, the real-world section and a `## Pull request` section naming `feature` and the head sha; output and brief print the rerun line `compass pr feature --task=T-1` | P0 |
| H2 | Happy | [AC-3] Phase 2 with clean findings for all ten criteria | Exit 0; the ledger has exactly one round: round 1, kind `full`, verdict `pass`, `source.kind` `pr` with the head sha; the `review` gate record has exit 0 and round 1 | P0 |
| H3 | Happy | [AC-3, AC-5] After H2, `compass review T-1` with no code change | Exit 0; the brief on disk is unchanged byte for byte; the ledger still has one round | P0 |
| H4 | Happy | [AC-5] Phase 2 with a Major `fix` finding, then a code change committed, then `compass review T-1` | PR phase 2 exits 1 with round 1 verdict `fail`; the review brief is a verify brief for round 2 listing F1, and its diff holds only the fix (the line the fix commit added) and not the PR's original change | P0 |
| H5 | Happy | [AC-3] Two lenses declared for feature-s; both lens files written in phase 2 | Phase 1 brief names both lens files; phase 2 exits 0 and the ledger round 1 findings carry their `lensFile` | P0 |
| H6 | Happy | [AC-2, AC-4, AC-6] A feature-m task with `## Yêu cầu gốc`, a `Xanh từ đầu:` line, and `Ảnh thiết kế: docs/home.png` with `Hệ số scale: 1.25 — <cách đo>` | The PR brief has the `## Yêu cầu gốc` and `## Case xanh từ đầu` sections, as `compass review` would, and its spec block carries both the `Ảnh thiết kế: docs/home.png` and the `Hệ số scale: 1.25` lines; comparing the image itself is #15's `design` lens, not this task | P1 |
| H7 | Happy | [AC-5] The docs and usage text | SKILL.md, README.md, docs/huong-dan.md, `node cli.mjs` usage and `compass pr` usage each mention `--task` | P1 |
| H8 | Happy | [AC-5] The PR's two commit messages | Both appear in the `## Pull request` section inside a fence | P1 |
| H10 | Happy | [AC-1, AC-4] A feature-s task with no lenses: PR brief and, on the same code in a copy of the repo, the `compass review T-1` round-1 brief | The PR brief names `.compass/T-1/evidence/findings.json`, holds the task diff in its `## Diff` block, and, once its `## Pull request` section, brief id and rerun lines are taken out, is the same text as the review brief, including the instruction that the reviewer has no chat history | P0 |
| H9 | Happy | [AC-4, AC-5] Mutation declared and green with one surviving mutant | The PR brief lists the surviving mutant, as the review round-1 brief does | P1 |
| V1 | Validation | [AC-5] `--task` together with `--spec`, `--since`, `--run-tests` or `--preflight` (one run each) | Exit 2 naming the flag; no brief written for the task | P0 |
| V2 | Validation | [AC-5] `--task=../x`, an empty `--task=`, and `--task=T-9` with no spec | Exit 2 each: the first names the invalid id, the second says `--task` needs a task id, the third names the missing spec; nothing written | P0 |
| V3 | Validation | [AC-1] `--task` for a `bug` task | Exit 2 saying the task type has no review gate | P0 |
| V4 | Validation | [AC-5] `--task` when the task's ledger already has a graded round (from `compass review`) | Exit 2 telling to run `compass review T-1`; ledger unchanged | P0 |
| V6 | Validation | [AC-3] Phase 2 with a finding whose criterion is not one of the ten | Exit 2 naming the criterion; no ledger written; the `review` gate record is not exit 0 | P0 |
| V5 | Validation | [AC-5] PR head is not HEAD; and, separately, HEAD is the head but a task file has an uncommitted change | Exit 2 each: the first names both short shas, the second names the file; no brief written | P0 |
| E1 | Error | [AC-5] `--task` with a ref that does not exist | Exit 2 with `compass pr`'s existing message; nothing written in `.compass/T-1/` | P0 |
| E2 | Error | [AC-3] Preflight declared in config and red | Exit 1 with the review gate's "Preflight chưa xanh" message; no brief written | P1 |
| E3 | Error | [AC-3] Phase 2 with malformed `findings.json` | Exit 2 with the parse error; no ledger written | P0 |
| E4 | Error | [AC-3] Two lenses declared, only one lens file written in phase 2 | Exit 1 naming the missing lens file; no ledger written | P0 |
| E5 | Error | [AC-4, AC-5] Mutation declared in config and not green on the current code | Exit 1 with the review gate's "Mutation chưa xanh" message; no brief written | P1 |
| E6 | Error | [AC-3] Phase 2 with both `findings.json` and a `findings/` directory | Exit 2 with the gate's "Có cả findings.json lẫn thư mục findings/" message; no ledger written | P1 |
| EC1 | Edge | [AC-1, AC-4, AC-5] After PR phase 1, findings answering the PR brief, and the author runs `compass review T-1` instead of the PR rerun | Exit 1; the output prints the rerun line `compass pr feature --task=T-1`; `review-brief.md` is unchanged byte for byte; no ledger written; running that rerun line then grades the findings into round 1 (exit 0) | P0 |
| EC5 | Edge | [AC-4, AC-5] `compass review T-1` wrote an ungraded round-1 brief, then `pr feature --task=T-1` runs | Exit 1; `review-brief.md` is replaced by the PR brief (it has the `## Pull request` section); only one round-1 brief exists; findings answering the PR brief are then graded by the PR rerun into one ledger round | P0 |
| EC7 | Edge | [AC-3] `compass pr feature` without `--task`, plain and with `--spec=.compass/T-1/spec.md`, through phase 1 and phase 2 | No `review-ledger.json` and no `review-brief.md` appear under `.compass/T-1/`, and no `review` slot in its gate record | P0 |
| EC8 | Edge | [AC-5] `pr feature --task=T-1` run twice before any findings exist | Both exit 1; the brief is byte-identical after the second run; no ledger written | P1 |
| EC9 | Edge | [AC-6] H6's task, but `docs/home.png` is not in the repo | Phase 1 still exits 1 with a PR brief carrying the `Ảnh thiết kế: docs/home.png` and `Hệ số scale: 1.25` lines; the output says nothing about the image (`compass pr` neither opens nor checks it) | P1 |
| EC6 | Edge | [AC-3, AC-5] The spec's test table changes between phase 1 and phase 2 | Phase 2 exits 1, writes a new brief and no ledger round | P0 |
| EC2 | Edge | [AC-5] Between phase 1 and phase 2 a new commit lands on the branch and HEAD follows it | Phase 2 exits 1, writes a new brief and no ledger round | P0 |
| EC3 | Edge | [AC-5] The task's `Gốc soi` is a later commit than the fork point | The `## Pull request` section names both; output has an `ℹ` line naming both short shas | P1 |
| EC4 | Edge | [AC-3] After a PR round 1 (pass), the spec's requirement text changes and `compass review T-1` runs | A spec-delta round 2 brief, as for any task with a graded round 1 | P1 |
| S1 | Security | [AC-5] A commit message containing a `## Spec` heading and an instruction to the reviewer | Outside fences the brief has each Compass heading once; the injected text is only inside the fence | P0 |
| S2 | Security | [AC-3] After a PR round, the ledger's `source.sha` is edited by hand | `compass review T-1` notes the bad signature, does not use the ledger round, and, since the brief on disk is a PR brief, exits 1 pointing at `compass pr feature --task=T-1` (which redoes round 1) or at deleting the brief | P0 |
| S3 | Security | [AC-5] A ref containing a backtick, and a branch `feat/#1_x` whose name has markdown characters git allows | The backtick ref is refused with exit 2 by `compass pr`'s existing ref check and nothing is written for the task; the other runs phase 1 (exit 1) and its label appears in the `## Pull request` section as code, `` `feat/#1_x` `` | P1 |
| P1 | Performance | [AC-1] Phase 1 of `pr --task` on a task with 200 changed files | Finishes within 2 s plus the time `compass review T-1` phase 1 takes on the same repo | P1 |
