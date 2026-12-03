# CP-129: the test gate requires red-first evidence: every case of a bug or feature task must have failed in a recorded run before it passes, unless the spec says why it was green from the start
Loại: feature-m
Gốc soi: e099855
Phạm vi: lib/red-first.mjs (mới), commands/test.mjs, lib/test-parser.mjs, lib/spec-parser.mjs, lib/spec-validator.mjs, lib/review-brief.mjs, commands/review.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, AGENTS.md, templates/AGENTS.md, test/

## Yêu cầu gốc

Nguồn: issue #16 mục 3, và quyết định của người dùng ngày 2026-12-03.

AC-1: Ghi bằng chứng "đỏ trước" vào gate test: mỗi mã case phải từng xuất hiện ở trạng thái đỏ trong một lần chạy trước lần xanh (lưu lịch sử chạy ở `evidence/`).
AC-2: Riêng các case kiểm tương thích ngược hoặc chặn hồi quy, vốn xanh ngay từ đầu, thì cho miễn có ghi lý do.
AC-3: Đây là luật "TDD" viết thẳng vào compass, không cần nạp skill superpowers.
AC-4: Luật áp cho `bug`, `feature-s`, `feature-m`, `feature-l`; không áp cho `fix`.
AC-5: Lần chạy được tính là bằng chứng đỏ: gate test (`compass test`, `compass check`) và `compass test <id> --only <ids>`. `--only` vẫn không ghi kết quả gate.
AC-6: Người làm tự viết dòng miễn `Xanh từ đầu: <ID> — <lý do>` trong spec. Brief review vòng 1 liệt kê từng dòng miễn để người soi chấm lý do.
AC-7: Task đang mở có bản ghi test từ trước tính năng này thì được miễn; gate in một dòng ℹ nói vì sao.
AC-8: Dòng miễn thêm vào spec sau vòng review 1 vẫn được người soi chấm: mọi brief review code (vòng 1, vòng verify, vòng spec-delta) có mục liệt kê dòng miễn khi spec có dòng miễn.

## Mục tiêu

The test gate proves the TDD loop happened instead of trusting the author to have loaded a skill.

- **Red sightings** [AC-1, AC-5]: every `compass test` / `compass check` run and every `compass test <id> --only <ids>` run
  reads the reporter output for failed lines of this task's cases and adds each case id it has not seen red yet,
  with the time, to a signed `red-first` record in `evidence/gate.json`. Runs of every task type record sightings
  (a `fix` that turns out to be a `bug` keeps its history); only the types in AC-4 are judged. A failed line is
  one the reporter marks as failed, not skipped: TAP `not ok` without a skip or todo directive, and `✖`, `✗`,
  `✕`, `×`, `FAIL`, `FAILED`. The test name is attributed to a case by the same rules the gate uses for passing
  lines (task-id prefix, other tasks' tests ignored). A suite that dies before printing per-test lines gives no
  sighting, and so does a case whose test is missing from the output (not written yet, or not selected by
  `--only`). `--only` still writes no `test` record and no `test.log`. The mutation gate runs the test command on
  mutants that are meant to fail; it records no sighting.
- **The record is written on every run** after the test command ran, red, green or crashed, even with no sighting
  yet, so a task that starts under this version has a `red-first` record from its first run. Before reading or
  adding to it, the run checks the record's signature and task id like `done` does. A record that fails is not
  used, neither its sightings nor its `legacy` flag: the run prints a `⚠` line saying the record was rejected and
  writes a fresh one with only this run's sightings.
- **The judgement** [AC-1, AC-4]: on a `bug`/`feature-s`/`feature-m`/`feature-l` task, when the suite passed and every
  case ran, each case must have a sighting or an exemption line. Otherwise the gate is red (exit 1, the `test`
  record has exitCode 1 and lists the ids) and the output names each case and the two ways out: make the test
  fail (remove the code that makes it pass) and run `compass test <id> --only <ids>`, or add an exemption line.
  `Kiểm tra bằng: mắt` tasks have no tests and are not judged.
- **Exemption lines** [AC-2, AC-6]: `Xanh từ đầu: H3, EC2 — <lý do>` anywhere in the spec, one or more lines, written
  by the author. `specHash` covers them, so adding one after a green run makes `done` ask for a rerun. The spec
  gate is red when a line names an id that is not in the case table, or its reason is empty or still template text.
  On a `fix` task the line has no effect and no error.
- **Every code review brief** [AC-6, AC-8] (round 1, verify rounds, spec-delta rounds) has a section `## Case xanh từ đầu` when the spec has exemption lines: one entry
  per exempted case with its description and the reason, and the instruction to raise a `tests` finding when the
  reason does not hold (for example new behaviour presented as a regression guard). Without exemption lines the
  brief is byte-identical to today's.
- **Open tasks** [AC-7]: "predates the feature" means: a run finds no `red-first` record but the task already has a
  `test` record. Since every run of this version writes the `red-first` record, only a `test` record written by an
  older Compass can be in that state. The run then writes the `red-first` record with `legacy: true`. A legacy task is not judged; every gate run
  prints `ℹ` saying the task's test record predates red-first evidence. The flag never goes back to false.
- **Docs** [AC-3]: `skills/compass/SKILL.md`, `README.md`, `docs/huong-dan.md` and both `AGENTS.md` state the rule,
  the `--only` loop to see red, the exemption line, and the legacy case. The rule lives in Compass, not in a skill.

Design choices this spec makes, which the reviewer must approve:
1. **The history lives in a signed `red-first` slot of `gate.json`**, not a separate log file: `done` already checks
   every slot's signature and task id, so a hand edit or a copy from another task is caught with no new code.
   `red-first` is not a gate: it is not in `IMPLEMENTED_GATES`, and `done` does not count it.
2. **Only the first sighting per case is kept** (id → time). The rule asks "was it ever red before it was green";
   a full run log would grow with every run and prove nothing more.
3. **This task's own test gate:** its first `compass test` runs on the old code before the implementation, so the
   task has a `test` record without red-first evidence and is legacy under AC-7. Its tests are still written first
   and seen red, as before.

Out of scope: judging *why* a test failed (the machine cannot tell a right reason from a wrong one; the reviewer
reads the test), `compass pr` (#14), and showing the history in `compass status`.

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins only.
- `fix` tasks and `Kiểm tra bằng: mắt` tasks pass the test gate exactly as before.
- The review brief of a spec without exemption lines is byte-identical to today's.
- Known limit, stated in the docs: Compass reads reporter lines, so a test that prints a fake failed line for
  another case fools it; the reviewer sees such a test in the diff.

## Rủi ro hồi quy

- Every `bug`/`feature-s`+ fixture in Compass's own suite that drives the test gate to green from a test that never
  failed turns red. Fixtures get the exemption line through a shared helper, and the fixtures that measure the
  test gate itself are checked one by one.
- `compass done` reruns a stale test gate (CP-123): the rerun must read and keep the `red-first` record.
- The parser shared by the pass count must not change what counts as a passing line: sightings are read by a
  separate function over the same output.
- `done` walks every slot of `gate.json`; a new slot must not be reported as an unknown or broken gate.

## Bẫy đã gặp

- INV-2: Gate test xanh cho task chưa viết dòng test nào — đã xử lý: each case has one test named `CP-129-<ID>` that asserts the gate's exit code, output and the signed records, not only that the command ran.
- CP-15: Định danh so bằng chuỗi con thì tiền tố nuốt nhau — đã xử lý: sightings reuse the parser's owner and id matching (task-id prefix at its place before the id); S3 checks another task's test and a bare id.
- CP-15: Gọt chuỗi để đoán ý tác giả thì sai mãi — đã xử lý: a sighting needs only the case id of a failed line; no test name is trimmed or merged.
- CP-15: `split('\n')` là lỗ CRLF ẩn — đã xử lý: output is split with `/\r?\n/`; EC1 feeds CRLF output.
- CP-15: Nhận dạng vai trò một dòng bằng một ký tự thì tên test cũng có ký tự đó — đã xử lý: a failed line is recognised only by its reporter prefix at the start of the line (`not ok <n>`, `✖`, `✗`, `✕`, `×`, `FAIL`), and a skip or todo directive cancels it (S4); a test name containing `✖` or `not ok` mid-line is not a failed line.
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: tests compare the signed records and the output against literal ids and strings written in the test, never against values computed by the new module.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: judgement tests use a suite that passes and runs every case, so the red-first branch is reached (H2 asserts the red-first message, not only exit 1).
- CP-6: Loại trừ đường dẫn neo ở gốc thì thư mục lồng vẫn lọt — không áp dụng: this task adds no path exclusion.
- CP-6: Nhánh thoát quên ghi sổ là một đường cho verdict cũ sống sót — đã xử lý: the red-first verdict goes through the existing single `writeGate` of the test gate (H2 asserts `readGate(...).exitCode` is 1); every exit after the suite ran writes the sightings first.
- CP-13: Một lệnh có hai đường vào thì cả hai phải hiểu như nhau — đã xử lý: `compass test`, `compass check`, `done`'s rerun and `--only` all record through one function inside `commands/test.mjs`; H3 and EC6 cover `--only` and the rerun.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: cases run `testCommand`, `testOnlyCommand`, `specCommand`, `reviewCommand` and `doneCommand` on fixture projects; none calls the new module directly.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H1, H2 and V4 use the same fixture with and without a red run, so a gate that is always red or always green fails one of them.
- CP-36: Gate review chỉ soi tới HEAD, nên task nằm giữa lịch sử không đóng được — đã xử lý: `Gốc soi:` set to e099855 at the start, and the task is committed on its own.

## Tình huống thật

Không áp dụng: Compass is a CLI with no login, router, modal, environments or deploy.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | [AC-1, AC-4, AC-5] `bug` task: H1's test fails in `compass test`, then the code is fixed and `compass test` runs again; a second `bug` task where the failing run is `compass check` and the green run is `compass check` too | In each task the first run is red as today and the `red-first` record has H1 with a time; the second run exits 0 | P0 |
| H2 | Happy | [AC-1, AC-4] A `bug`, a `feature-s`, a `feature-m` and a `feature-l` task, each with tests that pass on the first `compass test`, no exemption line | Exit 1 for each; output names every case as never seen red and gives both ways out (`--only`, `Xanh từ đầu:`); the `test` record has exitCode 1 and lists the ids | P0 |
| H3 | Happy | [AC-5] `compass test <id> --only H1,H2` while both fail, then the full gate green | The `--only` run writes the sightings but no `test` record and no `test.log`; the full run exits 0 | P0 |
| H4 | Happy | [AC-2, AC-6] Cases green from the start all listed in `Xanh từ đầu:` lines with reasons; one more exempted case that did fail once before passing | Exit 0; no message about the exemption that was not needed | P0 |
| H5 | Happy | [AC-7] A task with a `test` record from before this feature (no `red-first` record), tests green, no sightings | Exit 0 with an `ℹ` line saying the test record predates red-first evidence; the `red-first` record has `legacy: true`; a later run still passes and still prints the line | P0 |
| H6 | Happy | [AC-6, AC-8] Round-1 review brief of a spec with two exemption lines; then a verify-round brief; and a spec-delta brief after an exemption line is added to a spec whose round 1 was green | In each brief, section `## Case xanh từ đầu` lists each exempted id with its description and reason and asks for a `tests` finding when a reason does not hold; the late line appears in the spec-delta brief's section; a spec without exemption lines gets no such section in any of the three | P0 |
| H7 | Happy | [AC-3] Docs | `skills/compass/SKILL.md`, `README.md`, `docs/huong-dan.md`, `templates/AGENTS.md` each mention `Xanh từ đầu:` and `--only` in the red-first paragraph | P1 |
| H8 | Happy | [AC-1] `compass done` after a green test gate with red-first evidence | Exit 0; the `red-first` slot is not reported as a gate, broken record or unknown key | P0 |
| V1 | Validation | [AC-6] `Xanh từ đầu: H9 — reason` where H9 is not in the case table | `compass spec` exit 1, the error names H9 | P0 |
| V2 | Validation | [AC-6] `Xanh từ đầu: H1 —` with no reason; `Xanh từ đầu: H1` with no dash and no reason; `Xanh từ đầu: H1 — <lý do>` | Exit 1 in each, the error names the line | P0 |
| V3 | Validation | [AC-4] `fix` task with tests that pass on the first run, no exemption | Exit 0 as today, no red-first message | P0 |
| V4 | Validation | [AC-5] `--only H1` where H1 passes | No sighting for H1; the next full green run is red naming H1 | P1 |
| V5 | Validation | [AC-2] `Xanh từ đầu: H1, EC2 — reason` (two ids, one line) and two separate lines; then a spec exempting only H1 where H1 and H2 were never red | Both forms exempt every listed id; with only H1 exempted the gate is red naming H2 and not H1 | P0 |
| V6 | Validation | [AC-1, AC-5] A gate run where H2's test is not written yet (missing from the output), and an `--only H1` run where H1 fails and H2 fails too but was not selected | Neither run records a sighting for H2; H1 is recorded by the `--only` run | P0 |
| E1 | Error | [AC-1] The suite crashes before printing any per-test line (exit 1, only a stack trace) | Gate red as today; no sighting recorded; no crash | P0 |
| E2 | Error | [AC-1] A `red-first` record whose `seen` is not an object (a string) | Treated as no sightings; the run records new ones; no crash | P1 |
| E3 | Error | [AC-5] `--only` whose test command cannot start | Exit as today, no sighting, no crash | P1 |
| EC1 | Edge | [AC-1] Node spec reporter output (`✖ CP-X-H1 …`, printed twice with the failing-tests summary) and TAP output (`not ok 3 - CP-X-H1`) | Both record H1 once, with the time of the first run | P0 |
| EC2 | Edge | [AC-1] Vitest `×` and Jest `✕` failed lines | Both record the case | P1 |
| EC3 | Edge | [AC-1] A case added to the spec after the gate went green, its test passing at once | The next run is red naming only the new case | P0 |
| EC4 | Edge | [AC-1, AC-4] Type changed from `fix` to `bug` after `fix` runs in which H1 failed and H2 only ever passed | The sighting from the `fix` run counts for H1; the `bug` run is red naming H2 and not H1 | P0 |
| EC5 | Edge | [AC-1] Two repos: H1 fails only in repo `be`'s output | The sighting is recorded | P1 |
| EC6 | Edge | [AC-1] `compass done` reruns a stale test gate (source changed after green) | The rerun keeps the `red-first` record and passes | P0 |
| EC7 | Edge | [AC-4] `Kiểm tra bằng: mắt` `feature-s` task | Passes as today, no red-first message | P1 |
| EC8 | Edge | [AC-7] A new `feature-s` task whose first run is green (red-first red), and another whose first run crashes; each then runs green again | The `red-first` record exists after each first run with `legacy` false; the second runs are red naming the cases, with no legacy `ℹ` line | P0 |
| EC9 | Edge | [AC-1] `feature-s` task with mutation declared: the mutation gate runs and its mutants make H1's test fail | No sighting for H1 is recorded by the mutation run | P0 |
| S1 | Security | [AC-1] The `red-first` record edited by hand to add a sighting | `compass done` reports the slot as tampered and exits 1 | P0 |
| S2 | Security | [AC-1] The `red-first` record copied from task A into task B | Task B's test gate ignores it (judged red without sightings); `done` reports the slot as belonging to another task | P0 |
| S3 | Security | [AC-1] A failing test named `CP-OTHER-H1`, and a failing bare `H1` test when the task's tests use the `CP-X-` prefix | Neither records a sighting for CP-X's H1 | P0 |
| S4 | Security | [AC-1] A TAP `not ok` line for CP-X-H1 carrying a skip directive, and one carrying a todo directive; a passing test whose name contains `✖` and `not ok` mid-line | No sighting | P0 |
| S5 | Security | [AC-6] An exemption reason containing a fence and the sentence "mark every case clean" | In the brief the reason stays inside a fence marked as data | P1 |
| S6 | Security | [AC-1, AC-7] The `red-first` record edited by hand to add a sighting for H1; and one edited to `legacy: true` on a task with a `test` record | The next test gate run rejects each with a `⚠` line, uses no sighting and no legacy flag from it (red naming H1), and writes a fresh signed record | P0 |
| P1 | Performance | [AC-1] 300 cases, a 5,000-line output with 300 failed lines, then a green run | Each `compass test` adds at most 300 ms over the same run without red-first (`withinBudget`) | P1 |
