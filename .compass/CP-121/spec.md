# CP-121: the knowledge gate compares git blob ids, lists files through git, and judges only the task's repos
Loại: feature-m
Gốc soi: 0f9f3bf
Phạm vi: lib/, commands/, skills/compass/SKILL.md, templates/AGENTS.md, AGENTS.md, README.md, docs/huong-dan.md, test/

## Mục tiêu

Issue #10, item 3 and the knowledge half of item 1. On a multi-repo workspace with about 11,900 source
files, `compass knowledge` (check only) takes 180 s and `--sync` 166 s. The check scans every component
again (reads and parses every file) to compare `components.json`, then reads every file a second time to
compare sha256 values with the manifest. It finds files with its own directory walk, which ignores
`.gitignore`, so an ignored `.venv` or `vendor` folder is walked too. And in a multi-repo project it turns
red when any repo changed since the last sync, including repos the task does not touch.

Done means:

- **Files come from git.** Inside a git work tree the gate's file list is the source files (same
  extensions as today) that git lists as tracked, or untracked and not ignored, using the same listing
  as the source hash (CP-117, CP-120): nested repos with their own git, repos the root's git ignores, the
  skipped folder names, linked worktrees. Outside git the walk stays as it is.
- **The manifest stores blob ids.** `--sync` writes, for each file, its git blob id (`git:<id>`), computed
  as the source hash computes it: the index blob id when the working copy matches the index, else
  `git hash-object`. It also writes the sha256 of the `components.json` it wrote and the Compass version.
  Outside git, entries stay `sha256:` of the content, as today.
- **The check reads no clean file.** Without `--sync`, the gate lists current blob ids and compares them
  with the manifest. It reads `components.json` once and compares its sha256 with the recorded one,
  instead of scanning every component again. A manifest written by another Compass version reads as
  stale, with a line saying the scanner changed and to run `--sync`.
- **Old manifests keep working.** A manifest whose entries are `sha256:` (written by 3.5.2 or earlier, or
  outside git) is compared the old way, reading files and rescanning, and the gate prints one `ℹ` line
  saying a `--sync` makes the next checks fast.
- **Multi-repo: only the task's repos.** With repos declared and a resolvable Phạm vi (the rules of
  CP-120), the gate turns red only for added, changed or removed files that belong to an in-scope repo or
  to no declared repo, or for a `components.json` that no longer matches its recorded hash. The files of
  declared repos outside Phạm vi are not listed or read at all, and their manifest entries are not
  compared: the gate prints one `ℹ` line saying how many repos it skipped and the command to resync.
  Listing every repo costs about three git calls per repo (about 27 ms each on Windows), which made the
  check slower than 3.5.2 on a workspace of 11 small repos. When the scope cannot be resolved, every file
  counts, as today. `--sync` still lists and writes every repo.
- **Same messages.** The red output keeps today's three lists (changed, added, removed) and the hint
  `compass knowledge --sync`.
- The skill, `README.md` and `docs/huong-dan.md` say the gate compares blob ids, follows `.gitignore`,
  and in a multi-repo project judges only the repos in Phạm vi.

Design choices this spec makes, which the reviewer must approve:
1. **A recorded hash of `components.json` replaces the rescan.** The rescan caught two things: a
   hand-edited or deleted `components.json`, which the recorded hash still catches, and a document
   written by an older scanner, which the recorded Compass version now catches.
2. **Version change means resync.** Any Compass version change makes the manifest stale once, even when
   the scanner did not change. Comparing scanner versions separately would be one more thing to forget
   to bump.
3. **`--sync` still scans every file.** It is run by a person when the gate asks; making it incremental
   is a separate task.

Out of scope: incremental `--sync`, the source hash itself (CP-120), the secrets gate (CP-122).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins and git only; the user's index is never written.
- `components.json` keeps its exact format, so `--page` and existing readers are unaffected.
- Depends on CP-120's file ownership and blob-id listing; reuses them, no second implementation.

## Rủi ro hồi quy

- The knowledge gate's JSON check: a deleted or hand-edited `components.json` must stay red.
- CP-60 linked worktrees, `.knowledge/` itself never scanned.
- `--page` reads `components.json` and must not change.
- A broken manifest stays red, never green.
- Projects without `.knowledge/` keep passing with the same message.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Git repo with two components, `--sync`, then check | exit 0; manifest entries start with `git:` and the manifest records the components.json hash and the Compass version | P0 |
| H2 | Happy | After sync, edit a component file | exit 1, the file is listed under changed, hint `compass knowledge --sync` | P0 |
| H3 | Happy | After sync, add a new .jsx file and delete another | exit 1 listing one added and one removed file | P0 |
| H4 | Happy | Multi-repo a and b, Phạm vi a/, a component in b edited after sync | exit 0 and one ℹ line saying 1 repo was skipped and naming `compass knowledge --sync` | P0 |
| H5 | Happy | Same fixture, a component in a edited | exit 1 naming that file | P0 |
| H6 | Happy | Git repo whose .gitignore lists vendor/ holding 50 .js files | `--sync` lists none of them; editing one leaves check green | P0 |
| V1 | Validation | Manifest written by 3.5.2 (sha256 entries), nothing changed | exit 0 and one ℹ line suggesting `--sync` | P0 |
| V2 | Validation | Manifest whose recorded Compass version differs from the running one | exit 1 saying the scanner changed and to run `--sync` | P1 |
| V3 | Validation | Not a git work tree | entries are `sha256:`; editing a file turns the check red as today | P1 |
| E1 | Error | Manifest is not valid JSON | exit 1, manifest broken, in single and multi-repo projects | P0 |
| E2 | Error | components.json deleted after sync | exit 1 saying the document is gone | P0 |
| E3 | Error | Git listing fails (.git file pointing at a missing folder) | falls back to the walk and sha256, does not throw | P1 |
| EC1 | Edge | A component file edited and restored to its synced content | exit 0 | P1 |
| EC2 | Edge | `core.autocrlf=true` checkout, only mtimes touched | exit 0 | P1 |
| EC3 | Edge | Multi-repo spec without Phạm vi, a file in b edited | exit 1 (every file counts) | P1 |
| EC4 | Edge | components.json hand-edited for a component in b only, Phạm vi a/ | exit 1: the document no longer matches its recorded hash | P1 |
| EC5 | Edge | Knowledge run without a task id in a multi-repo project, a file in b edited | exit 1 (no task, no scope) | P2 |
| S1 | Security | A file named like a component inside a linked worktree in the repo | not listed by `--sync`; editing it leaves check green | P1 |
| S2 | Security | A symlink `Evil.jsx` to a file outside the root, or, where the machine cannot create file symlinks, a junction `src/ext` to an outside folder holding `Evil.jsx` | `--sync` does not list the outside file and never reads it; changing it leaves check green | P1 |
| S3 | Security | Phạm vi entry a/../b in a multi-repo project, a file in b edited | exit 1 (scope unresolved, every file counts) | P1 |
| P1 | Performance | Git repo with 3,000 .js files, nothing changed since sync, gate run as `compass check` runs it (task hash already computed for the run) | check takes at most a fifth of the 3.5.2 check on the same tree, best of 3 | P0 |
| P2 | Performance | Multi-repo with 10 out-of-scope repos of 300 files each, one edited, gate run as `compass check` runs it | check finishes with exit 0 and reads no file of those repos (measured by time: at most a third of 3.5.2's check) | P1 |
