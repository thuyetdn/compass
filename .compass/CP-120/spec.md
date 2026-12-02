# CP-120: the source hash covers the task's repos, reads git's index instead of every file, and runs twice per check
Loại: feature-m
Gốc soi: 8d2814b
Phạm vi: lib/, commands/, skills/compass/SKILL.md, templates/AGENTS.md, AGENTS.md, README.md, docs/huong-dan.md, test/

## Mục tiêu

Issue #10, items 1 to 3. Measured on a multi-repo workspace with 15 repos and about 11,900 source files
(Compass 3.5.2, Windows): one `hashSource(root)` takes 26 s cold and 5 s warm, and one `compass check`
calls it more than 10 times (knowledge twice, convention four times, test twice, ui three times). The
hash covers every file under the root, so an edit in a repo the task does not touch, even one made by
another session, makes every source-dependent record stale and `done` asks for a full rerun, tests
included. And the hash skips `.compass/`, so when `Lệnh test:` runs a script in `.compass/scripts/`,
weakening that script after a green test gate leaves `done` green on the old evidence.

Done means:

- **Hash per task.** A file belongs to the deepest declared repo whose folder contains it. The source hash
  of a task covers the files of the repos in its Phạm vi and the files that belong to no declared repo
  (root scripts, shared config). Files of declared repos outside Phạm vi are left out. A Phạm vi entry
  names a repo when it equals the repo name or starts with `<repo>/`, as `reposForScope` matches today, so the
  hash covers exactly the repos the test gate runs.
- **Never narrower by accident.** The hash covers the whole root whenever the scope cannot be resolved
  safely: no repos declared, spec unreadable or without Phạm vi, `.compass/config.json` unreadable, Phạm vi
  naming no declared repo, or a Phạm vi entry that is absolute or has a `..` segment.
- **Test scripts under `.compass/` count.** The task's test commands are the commands the test gate runs,
  resolved the same way: in a single-repo project the spec's `Lệnh test:` if any, else the config `test`,
  run from the root; in a multi-repo project, for each in-scope repo, that repo's own `test` if declared,
  else the spec's `Lệnh test:`, else the shared `test`, run from the repo's folder. Every whitespace-separated token of those
  commands (quotes stripped) that resolves, from the folder the command runs in, to an existing file or
  folder under `<root>/.compass/` is added to the hash, folders recursively. Compass state is never added:
  anything under an `evidence/`, `review/` or `data/` folder, `review-brief.md`, `.salt`. Tokens that
  resolve outside the root are ignored and never read.
- **Git state instead of file content.** Inside a git work tree, each git (the root's and each nested
  repo's, as CP-117 lists them) gives the same set of files as today. A file whose working copy matches
  the index contributes its index blob id (`git ls-files -s`); a file that differs from the index or is
  untracked contributes `git hash-object` of its working copy. Files whose content Compass never reads
  keep their rule: any `.env` file contributes its size only, tracked or not (CP-40), and a changed or
  untracked file over 5 MB contributes its size. Git runs with optional locks off, so the user's index is
  never written. Outside git, or when a git listing fails, the hash walks and reads the tree exactly as
  3.5.2 does.
- **Twice per check, not ten times.** `compass check` computes the task hash once before its first gate and
  every record of that run stores that value. After its last gate it computes the hash again; if the two
  differ, `check` exits 1 saying the code changed while check was running, and to run it again. A gate
  run on its own (`compass test <id>`, `compass secrets <id>`) computes the hash itself.
- **One definition everywhere.** Every gate record, `done`, the review gate's freshness check and
  preflight's stale-gate check use the task hash.
- **Old records.** The digest changes, so a record written by 3.5.2 or earlier inside a git work tree no
  longer matches, and `done` asks for one more `compass check`. Outside git the value is unchanged.
- The skill, `templates/AGENTS.md`, this repo's `AGENTS.md`, `README.md` and `docs/huong-dan.md` say that
  evidence follows the repos in Phạm vi plus the test scripts the task runs, that two tasks in the same
  repo still share a hash, and that upgrading needs one more `compass check` per task in progress.

Design choices this spec makes, which the reviewer must approve:
1. **Scope by repo, not by file.** Inside a repo the whole repo is hashed: a test's result depends on the
   whole tree it runs in, not only on the files the task changed.
2. **The repos in scope are the repos the test gate runs; the deepest declared repo owns a file.**
   `store/backend` and `store/frontend` are separate repos. Phạm vi `tools/pm/` makes `reposForScope` pick
   both `tools` and `tools/pm` (the test gate runs both), so both are hashed. Phạm vi `tools/` picks only
   `tools`, and the files of a declared `tools/pm` inside it belong to `tools/pm`, which stays out.
3. **Doubt widens the hash.** Too wide costs a rerun; too narrow hides a change.
4. **`config.json` stays out of the source hash.** Issue #10 proposes adding it, but the test, secrets,
   preflight and mutation records already carry a `configHash`. Adding it to every record would make an
   edit to another repo's `devUrl` invalidate every gate, which is the cost this task removes.
5. **Test scripts found from the command text.** Compass cannot know what a command imports. Hashing all
   of `.compass/scripts/` would let one task's script edits invalidate every other task. Tokens that name
   a path are what the issue describes; a script that is only imported by another script still needs
   the importing script, or its folder, to appear in the command.
6. **Second hash at the end of check.** One hash per check would record code that changed while the test
   suite ran as tested.

Out of scope: the knowledge gate (CP-121), the secrets diff limit (CP-122), two tasks in the same repo
(separate worktrees, a later task), `done` rerunning stale gates (#11).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins and git only.
- Gates never open `.env` files, and no value derived from a `.env` file's content enters a record.
- Linked worktrees inside the tree stay skipped (CP-60). The eight skipped folder names stay skipped.
- The user's index, HEAD and branch are never written.

## Rủi ro hồi quy

- All callers move together: a caller left on `hashSource(root)` makes `done` report changed code right
  after a green check. 19 call sites today, in `lib/gate-store.mjs`, `lib/preflight.mjs` and nine commands.
- CP-117: ignored folders stay unread; nested repos and repos the root's git ignores are still listed.
- CP-40: `.env` by size only, including tracked `.env` files, whose blob id is a function of content.
- CP-56 per-repo slots in `done`; CP-103 declared repos missing on disk.
- CRLF checkouts (`core.autocrlf=true`): the index holds normalised content, `hash-object` must apply the
  same filter, or every clean file reads as changed.
- `review`'s freshness check against the test record (CP-107) and preflight's stale-gate check (CP-108).

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Multi-repo fixture with repos a and b, task Phạm vi a/, check green, then edit a file in b | `compass done` exits 0 | P0 |
| H2 | Happy | Same fixture, edit a file in a after a green check | `compass done` exits 1 and says the code changed after the test gate | P0 |
| H3 | Happy | Same fixture, edit a root file that belongs to no declared repo | `compass done` exits 1 | P0 |
| H4 | Happy | Single repo, `Lệnh test: node --test .compass/scripts/t.test.mjs`, check green, then edit that script | `compass done` exits 1 naming the test gate | P0 |
| H5 | Happy | The task's test command itself edits a source file while check runs | `check` exits 1 saying the code changed while check was running | P0 |
| H6 | Happy | Test gate green, then a file in b edited, then `compass review` | review writes the brief instead of refusing because code changed after the test gate | P0 |
| V1 | Validation | Declared store/backend and store/frontend, Phạm vi store/backend | editing store/frontend leaves the hash unchanged; editing store/backend changes it | P0 |
| V2 | Validation | Declared tools and tools/pm | Phạm vi tools/pm: editing tools/pm/x and editing tools/x both change the hash. Phạm vi tools/: editing tools/x changes it, editing tools/pm/x does not | P1 |
| V3 | Validation | Phạm vi lists files inside a repo (a/src/x.js, a/test/) | editing a changes the hash, editing b does not | P1 |
| E1 | Error | Multi-repo spec without a Phạm vi line | editing b changes the hash | P0 |
| E2 | Error | Phạm vi names a path that matches no declared repo | editing b changes the hash | P1 |
| E3 | Error | Tree that is not a git work tree | the task hash equals the value 3.5.2's `hashSource` gives for the same tree | P0 |
| E4 | Error | A `.git` file pointing at a missing git folder | the hash falls back to the walk, does not throw, and changes when a file changes | P1 |
| EC1 | Edge | A tracked file edited and then restored to its committed content | the hash equals the hash before the edit | P0 |
| EC2 | Edge | A staged change, then a further unstaged change to the same file | changing the unstaged part changes the hash; restoring the staged content gives the staged-state hash again | P1 |
| EC3 | Edge | A declared repo outside Phạm vi missing on disk | hashing does not throw and the hash ignores it | P1 |
| EC4 | Edge | A file moved from b into a | the hash changes | P1 |
| EC5 | Edge | Git repo with a 3.5.2 test record, nothing edited | `done` exits 1 asking for check; after one check it exits 0 | P1 |
| EC6 | Edge | `core.autocrlf=true` checkout with CRLF files, only mtimes touched | two hashes are equal and equal the hash before the touch | P1 |
| S1 | Security | Phạm vi entry a/../b | the hash covers the whole root, so editing b changes it | P0 |
| S2 | Security | A tracked `.env` and an ignored `.env`, content changed with the same length | the hash is unchanged; a length change changes it | P0 |
| S3 | Security | Test command tokens `../outside.js` and `.compass/T-1/evidence/gate.json` | editing either leaves the hash unchanged, and the outside file is never opened | P1 |
| S4 | Security | Hashing a git repo, then reading `git status` and the index file's mtime | the index file is not modified by hashing | P1 |
| P1 | Performance | 20 out-of-scope repos of 500 files each and an in-scope repo of 50 files | the task hash takes at most half the time of 3.5.2's whole-root hash, best of 3 | P1 |
| P2 | Performance | Git repo with 3,000 tracked files of 4 KB, 5 modified | the task hash takes at most a third of the time of 3.5.2's hash on the same tree, best of 3 | P1 |
