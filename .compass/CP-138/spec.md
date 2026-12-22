# CP-138: the test suite is green on Windows with autocrlf, and generated files never carry CRLF from the templates
Loại: bug
Phạm vi: commands/init.mjs, commands/investigate.mjs, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: 73ecbe9
Xanh từ đầu: V1 — it pins the output for an LF template, which must stay as it is today

## Mục tiêu

On the untouched 3.6.0 code, 4 of 2,421 tests are red on a Windows machine (Node 22.23.4, git 2.39.2,
system `core.autocrlf=true`). Done means these four pass there, for a reason that does not depend on the
machine, and no other test changes its verdict:

1. **CP-132-H1.** Git checks `templates/spec.md` out with CRLF, and `compass init` copies the line endings
   into the spec it writes. `compass investigate` does the same (42 CRLF lines measured). This is a product
   bug: anyone who installs Compass through git on Windows gets it. Fix: both commands turn CRLF into LF
   when they read their template.
2. **CP-77-EC1.** `fs.cpSync(dir, dest, { recursive: true })` in this Node copies into a folder with a
   garbled name when the destination has Vietnamese characters; reproduced outside Compass. Compass itself
   never calls `cpSync`; only the test's set-up does. Fix: a small test helper `copyTree` built on
   `readdirSync`, `mkdirSync` and `copyFileSync`, used by that test file.
3. **CP-120-P2 and CP-121-P2.** Both ask for a speed-up of at least 3x over old code. Measured here: 2.5–2.9x
   and 2.8–3.0x. It is not a regression: the current hash takes 153 ms where the CP-120 commit takes 190 ms.
   The new code's time is mostly starting git (4 calls of about 23 ms for the hash), a cost of the machine.
   Fix: the two tests count what the change removed, instead of timing it: source files opened and git
   processes started. The timed comparison CP-120-P1 (2x) stays as it is; CP-121-P1 is item 5.
4. **CP-117-P1** (added after the first approval). Same kind of test: an ignored folder of 5,000 files must make the
   whole-tree hash at least 5x faster than walking it. It was green in one named full run and red in the next two on
   the same machine, once before and once after the fix above. Fix: the same counting. On the git repo no file of
   the ignored folder is opened and at most 2 git processes start; on the same tree without git all 5,000 are
   opened, which shows the counter would catch a return to walking.
5. **CP-121-P1** (added after the second approval). It asks for a 5x speed-up over the 3.5.2 gate. Measured on
   this machine: 7.0x alone, 4.7x inside the full suite, where files run in parallel. Fix: it keeps timing, with
   the bar at 2.5x, and also counts: the gate opens none of the 3,000 unchanged files.

Design choices the approver should check:
- **CP-120-P2, CP-121-P2 and CP-117-P1 no longer measure time.** A slowdown inside git that opens no file and
  starts no extra process would only be caught by CP-120-P1 and CP-121-P1.
- **No `.gitattributes`.** Fixing the read covers every checkout and does not change how contributors' files
  are checked out.

Out of scope: the other test files that call `cpSync` into a temp folder; they pass here, but would break for
a user whose temp path has non-ASCII characters.

## Ràng buộc
Zero dependencies. With an LF template, `init` and `investigate` write exactly what they write today. No change
in `lib/`.

## Rủi ro hồi quy
- `init` for every task type, including `--from --findings`, which rewrites header lines of the template.
- `investigate` and its `--close` checks, which look for template text left in the file.
- The guard value of CP-120-P2, CP-121-P2 and CP-117-P1: a return to reading every file must still turn them red.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: H3 compares the copy with the source through `readdirSync` and `readFileSync`, never through `copyTree`; V1 compares with literal lines, not with a second `init` run.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: H1, H2 and EC2 first assert that the copied template really contains `\r\n`; H4 and H5 first assert that git sees the edited file.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: H1, H2, V1 and EC2 run `cli.mjs` as a child process; H5 runs `knowledgeCommand`; H4 calls `taskSourceHash`, the value every gate records.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H4 and H5 run at two sizes, and EC1 counts the old way of hashing on the same repo to show the counter can go red.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | A copy of the CLI whose `templates/spec.md` has CRLF runs `init T-1 --type=feature-m` | exit 0; the spec has no `\r` and still has the line `Loại: feature-m` | P0 |
| H2 | Happy | The same copy, `templates/investigation.md` with CRLF, runs `investigate INV-1` | exit 0; `investigation.md` has no `\r` and its first line starts with `# INV-1:` | P0 |
| H3 | Happy | `copyTree` copies a folder with a nested subfolder into `Thư mục có dấu cách/compass` | the same relative file list and the same bytes; the parent holds exactly one entry, named `Thư mục có dấu cách` | P0 |
| H4 | Happy | `taskSourceHash` on git repos of 100 and 300 tracked files, 5 modified | 0 source files opened in both; the number of git processes is the same in both and at most 4 | P0 |
| H5 | Happy | The knowledge gate, task scoped to one repo, with 3 other repos of 5 and of 20 files, one edited | exit 0; 0 files opened in the other repos; the number of git processes is the same at both sizes and lower than in a run without a task id | P0 |
| V1 | Validation | A copy of the CLI with an LF template runs `init T-1 --type=fix` | the spec equals the template with its placeholders filled, no `\r` | P1 |
| E1 | Error | `copyTree` from a folder that does not exist | throws `ENOENT`; the destination is not created | P1 |
| E2 | Error | The function being counted throws | the error comes out unchanged, and `fs.readFileSync` and `child_process.execFileSync` are the originals again | P1 |
| EC1 | Edge | The 3.5.2-style whole-tree hash (`hashSource`) is counted on the 100-file repo of H4 | at least 100 source files opened, so the counter would catch a return to reading every file | P0 |
| EC2 | Edge | A template with mixed line endings (some CRLF, some LF) | the spec has no `\r` and the same number of lines as the template gives with LF only | P2 |
