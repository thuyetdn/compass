# CP-132: a fix-PR task starts from the cross reviewer's findings, and its review only checks the fix
Loại: feature-m
Phạm vi: commands/init.mjs, commands/review.mjs, lib/spec-parser.mjs, lib/cross-review.mjs, cli.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: 0dc4151
Xanh từ đầu: V5 — regression guard: init already refused an existing spec with "Spec đã tồn tại" before this task; V5 checks the new --from path keeps that refusal when the spec has no matching "Từ task:" line

## Yêu cầu gốc
AC-1: Chế độ task sửa PR, ví dụ `compass init <id>-PR --from <id>`:
AC-2: nối vào ledger của task gốc;
AC-3: các lỗi review chéo đưa vào làm finding mở;
AC-4: vòng review của task sửa chỉ soi phần diff sửa, với lens matrix và mutation;
AC-5: vòng 2 của người review chéo là bước xác nhận.
AC-6: Không mở lại vòng 1 đầy đủ.
AC-7: (Người duyệt chốt 2026-12-03) Lỗi review chéo lấy từ file `reported.json` mà `compass pr` của người review ghi.
AC-8: (Người duyệt chốt 2026-12-03) Task sửa PR có sổ cái riêng: vòng 1 của nó là review chéo, ghi `from: <task gốc>`. Sổ cái của task gốc giữ nguyên.
AC-9: (Người duyệt chốt 2026-12-03) Vòng soi bản sửa hỏi các lens khai trong `reviewLenses` cho loại task, như mọi vòng verify; tài liệu khuyên khai `matrix` và `mutation` cho task sửa PR.

## Mục tiêu
Issue #14, part 2. After the cross reviewer runs `compass pr` on the author's PR, the author fixes the findings in
a new task. Today that task's `review` gate starts with a full round 1, which finds 20–32 new things about the
fixes. Done means the author runs `compass init <new> --type=<t> --from=<id> --findings=<reported.json>`, and the
new task's `review` gate starts from the cross reviewer's findings as an already graded round 1: the first review
of the fix task is a verify round on the fix diff only, closing those findings.

Design:
1. **Command.** `compass init <new> --type=<t> --from=<id> --findings=<file>`. Both flags or neither (exit 2,
   naming the missing one). `<id>` is validated like every task id and must have a spec; `<t>` must have a
   `review` gate (feature-s and up), else exit 2. `<file>` is read from the path as given (relative to the
   current directory): the cross reviewer's `reported.json` (`<git-common-dir>/compass/pr/<key>/reported.json` on
   their machine), which they send to the author.
2. **The file is checked before anything is written.** It must parse as findings (`parseFindings`), carry a
   `brief` string, and pass the round-1 rubric (`checkRubric` with kind `full`) after one fill-in: a plain
   `compass pr` brief asks for neither `id` nor `disposition`, so a finding without `id` gets `C<n>` (its position
   in the file, from 1), and a Critical, Major or Minor without `disposition` gets `fix` with the reason
   "review chéo". Given values are kept. Otherwise (bad JSON, no `brief`, an id the rubric refuses or repeats)
   exit 2 with those errors and no file is written.
3. **What init writes.** The spec skeleton as today, plus three header lines: `Từ task: <id>`,
   `Gốc soi: <full HEAD sha>` (the PR head the cross reviewer saw: run init on it, before fixing) and
   `Phạm vi:` copied from `<id>`'s spec. And `.compass/<new>/evidence/cross-review.json`: a record
   `{ version, taskId, from, brief, findings: <file text> }` signed with the machine's salt like the ledger.
   Output counts the findings: how many `fix`, `kept` and `Info`.
4. **Round 1 is the cross review.** When `compass review <new>` finds no usable ledger round and the spec has
   `Từ task:`, it reads the cross record and uses it as round 1: kind `cross`, findings as graded by the rubric
   (origin `original`, the reviewer's dispositions), snapshot = the tree of the `Gốc soi` commit, files = the
   task's current files, `source: { kind: 'cross', from, brief }`. From there round selection is today's: code
   changed since `Gốc soi` → verify round 2 on the fix diff, listing the open `fix` findings, requiring a closure
   for each. The ledger is written when round 2 is graded, with round 1 in it. A rejected ledger (bad signature)
   is seeded again the same way: never a full round 1.
5. **Nothing to check yet.** Code equal to `Gốc soi` → `review` exits 1 saying there is no fix yet, writes no
   brief and no ledger.
6. **Record problems.** `Từ task:` without a usable cross record (missing, bad JSON, bad signature, another
   task's) → exit 2 naming the problem and the re-import command; no brief, no ledger.
7. **Re-import.** `compass init <new> --from=<id> --findings=<file>` (no `--type` needed) on an existing spec
   whose `Từ task:` is `<id>` rewrites only the cross record, while the ledger has no round; the spec is left as
   is. With a recorded round it exits 2. An existing spec without that line keeps today's "Spec đã tồn tại".
8. **Single git root only.** A task whose repos have their own git is refused by `review` with exit 2, as CP-131
   does.
9. **Docs.** SKILL.md, README.md, docs/huong-dan.md and the usage text in cli.mjs describe the fix-PR task and
   say the cross reviewer's round 2 is `compass pr <ref> --since=<sha>` (CP-111), unchanged.

How the ACs are read:
- AC-2, AC-8: the fix task's ledger holds the cross review as its round 1 and names the original task in that
  round's `source.from`. It does not copy the original task's rounds, and it never reads or writes the original
  task's ledger. Two fix tasks from one origin each have their own record and round 1; an origin that is itself
  a fix task is allowed (its spec only has to exist).
- AC-4, AC-9: the verify round asks the lenses declared for the fix task's type in `reviewLenses`, as every verify
  round does (cross findings carry no lens file, so all declared lenses are asked); no lens declared, no lens
  section. Mutation is the existing `mutation` gate: its mutants come from lines the task changed since `Gốc soi`,
  which is the PR head, so only fix lines are mutated; with no `mutation` config there is none, as today.
- AC-5: the confirmation is the cross reviewer's own run, `compass pr <ref> --since=<sha>` (CP-111), which exists
  and does not change; this task documents it.
- AC-6: every later round of the fix task is a verify round on the change since the previous round, as for any
  task: a finding the author's round 2 keeps open is listed again in round 3, whose diff starts at round 2.

Limit, said once: `reported.json` is written on the cross reviewer's machine and is not signed, so Compass cannot
tell which task or PR it came from, or whether it was edited before import. Init prints the file's `brief` id so
the author can match it with the reviewer's report, and the cross reviewer's confirmation run re-checks every
finding. The record init writes is signed, so edits after import are caught (S2).

## Môi trường
Không áp dụng: a local CLI; no stage, migration or other team's PR is involved.

## Ràng buộc
Zero dependencies. `compass init` without `--from` and `compass review` on a task without `Từ task:` behave and
write exactly as before (spec bytes, brief bytes, ids, ledger shape). Ledgers without a `cross` round read as
today.

## Rủi ro hồi quy
- `compass init` for a normal task: the skeleton must stay byte-identical.
- `compass review` round selection (`computeTarget`): seeding must not change verify, spec-delta, garbage-
  collected snapshot or round-limit behaviour for tasks without `Từ task:`.
- The CP-131 guard for a PR brief on disk and the `pr --task` frame must keep working.
- `parseSpec` gains one header field; specs without it parse as before.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: H1, H3 and H8 compare against literal text and ids written in the test fixture (ids, `brief`, sha from `git rev-parse`), not against output of the code under test.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: V1–V6, E1–E4 and S2–S4 assert the message that names the flag, task, type, path or record, not only the exit code.
- CP-6: Nhánh thoát quên ghi sổ là một đường cho verdict cũ sống sót — đã xử lý: the new exits in review (E1, E2, E4, S2, S4) write a red `review` gate record like the other early exits, and tests assert no brief and no ledger.
- CP-13: Một lệnh có hai đường vào thì cả hai phải hiểu như nhau — đã xử lý: `compass review`, `check` and `done` all reach the seeding inside `reviewCommand`; the cross record is read in one place (`lib/cross-review.mjs`).
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: every case runs `initCommand` or `reviewCommand`, the entry points the CLI uses; H5 makes the input file with `prCommand`.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H3 (all closed, pass) and H4 (one closure missing) grade the same fixture both ways.
- CP-36: Gate review chỉ soi tới HEAD, nên task nằm giữa lịch sử không đóng được — không áp dụng: the fix task keeps the existing `Gốc soi`/`Soi đến` handling; seeding only takes the `Gốc soi` tree as round 1's snapshot.

## Tình huống thật
Không áp dụng: a local CLI with no login, router, modal, environment data, deploy step or codegen.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | [AC-1, AC-7] `init T-2 --type=feature-s --from=T-1 --findings=<file>` with two Major `fix`, one Minor `kept` and one Info | Exit 0; T-2's spec has `Từ task: T-1`, `Gốc soi: <full HEAD sha>` and T-1's `Phạm vi:` line; output says 2 fix, 1 kept, 1 Info and prints the file's `brief` id; `.compass/T-2/evidence/cross-review.json` exists | P0 |
| H2 | Happy | [AC-2, AC-3, AC-4, AC-6] After H1 a fix is committed and `compass review T-2` runs | Exit 1; the brief is the verify brief of round 2; it lists the two Major ids as open and not the kept or Info ones; its diff has the fix line and not T-1's original change | P0 |
| H3 | Happy | [AC-2, AC-8] Phase 2 of H2 with a closure for each open finding and no new finding | Exit 0; the ledger has two rounds: round 1 kind `cross` with `source` `{ kind: 'cross', from: 'T-1', brief: <the file's brief id> }`, round 2 kind `verify` verdict `pass` | P0 |
| H4 | Happy | [AC-3] Phase 2 of H2 closing only one of the two open findings | Exit 2 with the gate's existing closure error naming the other id; no ledger written | P0 |
| H5 | Happy | [AC-7] The `reported.json` that a real `compass pr` phase 2 run writes, answering its brief as asked: a Major and a Minor with neither `id` nor `disposition` | `init --from --findings=<that file>` exits 0 and says 2 fix; the round-2 brief lists them as `C1` and `C2` | P0 |
| H6 | Happy | [AC-5, AC-9] The docs and the usage text | README.md, docs/huong-dan.md and SKILL.md mention `--from=` and `--findings=`, the cross reviewer's `--since=` confirmation run, and `matrix` and `mutation` as the suggested lenses; `compass` usage text mentions `--from=` | P1 |
| H7 | Happy | [AC-4, AC-9] T-1 is feature-m and T-2 feature-s; `reviewLenses` declares `matrix` and `mutation` for feature-s and `deploy` for feature-m; and a project with no `reviewLenses` | With lenses the round-2 brief names `matrix` and `mutation` (T-2's type) and not `deploy`; without, the brief names no lens file | P1 |
| H9 | Happy | [AC-4, AC-9] `mutation` declared in config; T-1's change and the fix touch different lines of one file | Every mutant the `mutation` gate reports for T-2 sits on a line the fix changed, none on T-1's line | P1 |
| H10 | Happy | [AC-5] The cross reviewer's confirmation: `compass pr feature --since=<T-2's Gốc soi>` after the fix commit | Its brief's diff has the fix line and not T-1's original change | P1 |
| H8 | Happy | [AC-1] Re-import on T-2 (spec says `Từ task: T-1`, no ledger round) with a new file | Exit 0; T-2's spec is unchanged byte for byte; the next round-2 brief lists the new file's open ids, not the old ones | P1 |
| V1 | Validation | [AC-1] `--from` without `--findings`, and `--findings` without `--from` | Exit 2 naming the missing flag; no `.compass/T-2/` directory | P0 |
| V2 | Validation | [AC-1] `--from=T-9` where T-9 has no spec | Exit 2 naming T-9; no `.compass/T-2/` directory | P0 |
| V3 | Validation | [AC-1] `--type=bug` with `--from` | Exit 2 saying the type has no `review` gate; no `.compass/T-2/` directory | P0 |
| V4 | Validation | [AC-7] The file is not JSON; has no `brief`; has two findings with the same `id` | Each exits 2 with the parse or rubric error; no `.compass/T-2/` directory | P0 |
| V5 | Validation | [AC-1] `init T-2 --from=T-1 --findings=<file>` when T-2's spec exists without `Từ task: T-1` | Exit 2 with "Spec đã tồn tại"; the spec is unchanged | P1 |
| V6 | Validation | [AC-7] `--findings` names a missing file, and a directory | Exit 2 naming the path; no `.compass/T-2/` directory | P1 |
| E1 | Error | [AC-6] `compass review T-2` right after init, no code change | Exit 1 saying there is no fix since `Gốc soi` yet; no brief, no ledger | P0 |
| E2 | Error | [AC-6] The cross record is deleted, then `compass review T-2` after a fix | Exit 2 naming the missing record and the re-import command; no brief, no ledger | P0 |
| E3 | Error | [AC-2] Re-import after round 2 is recorded | Exit 2 saying the ledger already has rounds; the cross record is unchanged | P1 |
| E4 | Error | [AC-1] A project whose config declares a repo with its own git | `compass review T-2` exits 2 saying a fix-PR task needs a single git root; no brief | P1 |
| EC1 | Edge | [AC-6, AC-8] After H3, the ledger is edited by hand (bad signature) | `compass review T-2` notes the bad signature and builds a round-2 verify brief again (not a full round 1) | P0 |
| EC2 | Edge | [AC-3] A file with zero findings | Init exits 0 and says 0 fix; after a fix commit, review builds a round-2 verify brief with "(không có finding nào đang chờ sửa)" | P1 |
| EC3 | Edge | [AC-2] After H3, T-2's requirement text changes | `compass review T-2` builds a spec-delta round 3 brief, as for any task | P1 |
| EC4 | Edge | [AC-2] Phase 2 of round 2 adds a new finding reusing a cross finding's id | Exit 2 with the gate's "đã dùng ở vòng trước" error | P1 |
| EC5 | Edge | [AC-7] `--findings` given relative to a subfolder the command runs from | Init resolves it against that folder and exits 0 | P1 |
| EC6 | Edge | [AC-3] A Minor `fix` in the file | It is listed as open in the round-2 brief like the Majors | P1 |
| EC7 | Edge | [AC-8] T-1 has a ledger from its own review | Its ledger file is byte-identical after T-2's init and after T-2's round 2 | P0 |
| EC8 | Edge | [AC-8] T-2 and T-3 both `--from=T-1` with different files | Each review lists only its own file's open ids | P1 |
| EC9 | Edge | [AC-8] `init T-3 --from=T-2` where T-2 is itself a fix task | Exit 0; T-3's spec has `Từ task: T-2` | P2 |
| EC10 | Edge | [AC-6] Round 2's phase 2 closes one finding and leaves the other open (`status: open`), then another fix is committed | Round 2 verdict `fail`; `compass review T-2` builds a round-3 verify brief listing only the still-open id, whose diff has only the second fix | P0 |
| EC11 | Edge | [AC-7] A `reported.json` edited by hand before import (one Major removed) | Accepted, as the Limit paragraph says: init exits 0, counts what the file holds, and prints its `brief` id for the author to match with the reviewer's report | P2 |
| EC12 | Edge | [AC-6] After H3, `git gc` has pruned round 2's snapshot (the ledger names a tree git no longer has) | `compass review T-2` notes the pruned snapshot and builds a round-2 verify brief seeded from the cross record, not a full round 1 | P1 |
| S1 | Security | [AC-3] A cross finding whose title holds a `## Spec` heading and an instruction to the reviewer | In the round-2 brief the text is only inside the open-findings fence; each Compass heading appears once outside fences | P0 |
| S2 | Security | [AC-3] The cross record edited by hand to drop a Major | `compass review T-2` exits 2 saying the record's signature does not match; no brief, no ledger | P0 |
| S3 | Security | [AC-1] `--from=../x` | Exit 2 with the task id error; nothing written | P0 |
| S4 | Security | [AC-2] T-2's cross record copied into T-3 (spec `Từ task: T-1`) | `compass review T-3` exits 2 saying the record belongs to T-2; no brief | P1 |
| P1 | Performance | [AC-1] Init with a file of 300 findings | Finishes within 2 s | P1 |
