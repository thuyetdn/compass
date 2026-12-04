# CP-135: a multi-repo root without git lists each declared repo with that repo's own git
Loại: feature-s
Phạm vi: lib/task-hash.mjs, lib/source-hash.mjs, skills/compass/SKILL.md, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: 1aded16

## Mục tiêu
Follow-up F6 from the CP-121 review. A multi-repo workspace whose root folder is not a git repo (each declared
repo has its own `.git`, the root has none) is the usual layout, yet `sourceHash` and the knowledge gate then
fall back to walking the whole tree: they read every file, ignored folders included (`vendor`, `.venv`, build
output not in the skip list), and the knowledge manifest gets `sha256:` entries, so the fast blob-id check of
CP-121 never applies. Done means: when the root is not in git, each declared repo that has its own `.git` is
listed with that repo's git (tracked, or untracked and not ignored, blob ids), exactly as declared repos are
listed today when the root's git ignores them (CP-117); everything else under the root is walked as today.

Design:
1. **One change in `listEntries` (lib/task-hash.mjs).** When the root's git listing fails, collect the declared
   repos that `declaredIds` would list today (own `.git`, inside the root, not a skipped folder name, not
   outside the task's scope), walk the root while pruning those folders, then list each of them with
   `nestedIds` (its own git; a broken git falls back to walking that folder, as today).
2. **`walk` takes an optional set of folders to prune** (lib/source-hash.mjs). Without it the walk is unchanged,
   so `hashSource` and every other caller behave as today.
3. **Scope rules stay.** With a task id and a resolvable Phạm vi (CP-120) the declared repos outside Phạm vi are
   neither walked nor listed, as with a git root. Without git anywhere, or with no repo declared, or with a
   config that does not parse, the walk is exactly today's.
4. **Docs.** SKILL.md's two sentences "Ngoài git … đi cây như trước" say that a root without git still lists
   each declared repo with its own git.

## Ràng buộc
Zero dependencies. No change for a root inside git, or a root without git and without declared git repos.
`sourceHash` values change for multi-repo roots without git, so tasks open there need one more `compass check`
(the AGENTS.md rule for a Compass upgrade that changes hashing).

## Rủi ro hồi quy
- `taskSourceHash` and `listSourceIds` for git roots (CP-117, CP-120, CP-121): same entries, same order.
- `hashSource(root)` and the other `walk` callers: byte-identical results.
- Knowledge manifests written before this change on such a workspace hold `sha256:` entries: they keep working
  through the old comparison path (CP-121), and a `--sync` moves them to blob ids.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: tests name the expected files literally (`be/a.js`, `shared/x.js`, `be/vendor/v.js`) and check the `git:` prefix; they never compare `listSourceIds` with itself.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: every fixture asserts first that the root has no `.git` and that the repo's git lists files (`git -C be ls-files`), so the new branch is the one reached.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: H3 runs `knowledgeCommand` end to end and H4 runs `taskSourceHash`, the value every gate records.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H4 changes a tracked file (hash moves) and an ignored file (hash stays) on the same fixture; E1 has one broken and one working repo side by side.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Root without `.git`, repos `be` and `fe` each with their own git; `be/vendor/` ignored by `be/.gitignore` | `listSourceIds(root)` lists `be/` and `fe/` files with `git:` ids, and no `be/vendor/` file | P0 |
| H2 | Happy | Same workspace plus `shared/x.js` at the root, outside every repo | `shared/x.js` is listed with no id (walked), as today | P0 |
| H3 | Happy | `compass knowledge --sync` then a check on that workspace; then a tracked file in `be` changes | The manifest holds `git:` entries for repo files; the check passes, then turns red naming the changed file | P0 |
| H4 | Happy | `taskSourceHash` on that workspace | Changes when a tracked `be` file changes; stays the same when a file in the ignored `be/vendor/` changes | P0 |
| H5 | Happy | SKILL.md | Says a root without git still lists each declared repo with its own git | P1 |
| V1 | Validation | A declared repo folder with no `.git` | Its files are walked and listed with no id, as today | P1 |
| V2 | Validation | `config.json` that does not parse, or `repos` not an object | The whole root is walked as today; no throw | P1 |
| E1 | Error | A declared repo whose `.git` is a file pointing at a missing folder | That repo is walked (files listed with no id); the other repo is still listed with git; no throw | P0 |
| E2 | Error | A declared repo path that does not exist | Skipped; the rest is listed; no throw | P1 |
| EC1 | Edge | Task with Phạm vi `be/` only | `fe` files are neither listed nor read, and `skipped` is 1, as with a git root | P0 |
| EC2 | Edge | A repo declared at `.` (the root itself) | The walk is exactly today's | P2 |
| S1 | Security | A repo declared at `../outside` (a git repo next to the root) | None of its files are listed | P0 |
| S2 | Security | A repo declared under a skipped folder name (`node_modules/pkg` with its own `.git`) | Not listed, as for a git root | P1 |
