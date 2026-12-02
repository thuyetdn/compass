# CP-124: preflight fetches upstream (never pulls), and red test gates point at the fix
Loại: feature-m
Gốc soi: 11d4a62
Phạm vi: lib/, commands/, skills/compass/SKILL.md, README.md, docs/huong-dan.md, test/

## Mục tiêu

Issue #11, items 3 and 4. Two mechanism failures cost whole runs:

- `Lệnh test:` named a path from the workspace root while the command ran in another folder; the runner
  printed "Could not find …" and the gate only said the suite exited 1.
- A Cypress reporter printed the `describe` title before the test title (`Login page CP-12-H1 adds an
  item`), so the gate did not count CP-12-H1 as the task's test and said the case was missing.

And preflight's "behind upstream by N commits" line reads the local ref, which can be days old: the task
learns about a conflicting upstream change only at review or merge.

Done means:

- **Wrong folder in the test command.** When the test gate's command exits non-zero, Compass looks at the
  command's whitespace-separated tokens (quotes stripped) that look like paths (contain `/` or a file
  extension). For each one that does not exist from the folder the command ran in but does exist from
  the Compass root or from another declared repo's folder, the red output adds one line: the folder the
  command ran in, the token, and the path that would work from there. Nothing is added when every token
  resolves or none resolves anywhere.
- **Titles prefixed by a describe title.** A passing test whose title contains `<task id>-<ID>` as a
  whole token anywhere (after start of line, whitespace, `>`, `›`, `»`, `:`, or an opening bracket, and
  followed by a non-alphanumeric character or the end) counts as that task's test for that ID. Today the
  token has to start the title or follow `>`, `›` or `»`. Exception (INV-2, test CP-15-EC21): when the
  token sits after whitespace or `:` and a bare case ID such as `H1` appears earlier in the title
  (`H1 warns: CP-15-H1 was renamed`), the title is another test that mentions the task, not a claim.
- **Preflight fetches.** For each folder preflight runs in (the root in a single-repo project, each
  in-scope repo in a multi-repo one) whose current branch has an upstream (`branch.<name>.remote` and
  `.merge` set), preflight runs `git fetch <remote> <branch>` with a
  20-second limit, unless `.compass/config.json` declares `"preflightFetch": false`. A failed or timed-out
  fetch is one `ℹ` line and never turns the gate red. Preflight never pulls, merges, rebases or checks out
  anything: the working tree, index, HEAD and branch stay as they were.
- **Upstream overlap.** After the fetch, the existing upstream line also lists the files changed upstream
  (between the merge base and the upstream tip) that are also in the task's diff, at most 10 with a
  count of the rest, or says there are none. The line stays informational and stays out of the brief.
- The skill, `README.md` and `docs/huong-dan.md` describe the fetch, `preflightFetch`, the overlap list,
  the folder hint and the wider title matching.

Design choices this spec makes, which the reviewer must approve:
1. **Fetch, never pull.** A pull in the middle of a task makes every gate stale, can conflict, and changes
   the code while review reads it. Knowing is cheap; changing is the person's call.
2. **The folder hint only fires on a red run with a token that resolves elsewhere.** Guessing what a
   runner's error message means would be wrong for some runner; a path that exists from another folder
   is a fact.
3. **Wider title matching accepts the token anywhere.** A title that merely mentions another task's id as
   a whole token (`regression of CP-12-H1`) is then counted for that task. Titles that cite another case
   that way are rare; titles that start with a describe name are common in Cypress and Mocha output.

Out of scope: `done` rerunning stale gates and `test --only` (CP-123).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins and git only.
- Fetch runs only `git fetch` with an explicit remote and branch, never with `--prune` or a refspec that
  rewrites local branches.
- Gate output never prints a file's content.

## Rủi ro hồi quy

- CP-108: the upstream line never enters the brief and never turns preflight red.
- Test-name ownership (task id prefix, known tasks, repo names, bare names ignored once the task uses
  prefixes) must not count a passing test of another task for this one.
- Offline machines and repos without upstream must keep preflight green with one `ℹ` line.
- Multi-repo preflight slots per repo (`preflight@<repo>`).

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Multi-repo, repo `a` test command `node --test a/test/x.test.mjs` run from a's folder, suite fails | red output names a's folder, the token, and `test/x.test.mjs` | P0 |
| H2 | Happy | Output line `✔ Login page T-1-H1 adds an item` | H1 counts as passed for T-1 | P0 |
| H3 | Happy | Repo with a local bare remote one commit ahead; preflight | the fetch runs; the line says behind 1 commit with the fetch time of this run | P0 |
| H4 | Happy | Upstream changed `src/a.js`, which the task also changed | the line lists `src/a.js` as changed on both sides | P0 |
| H5 | Happy | Output line `✓ Suite: T-1-V1 rejects empty` | V1 counts for T-1 | P1 |
| V1 | Validation | `"preflightFetch": false` | no fetch runs (remote ref unchanged); the line still prints from the local ref | P0 |
| V2 | Validation | `"preflightFetch": "yes"` | config error naming the key, exit 2 | P1 |
| V3 | Validation | Upstream changed 15 files that the task also changed | lists 10 and says 5 more | P2 |
| E1 | Error | Remote unreachable (bad URL) | one ℹ line says the fetch failed; preflight green | P0 |
| E2 | Error | Branch without upstream | no fetch; existing "no upstream" line; preflight green | P1 |
| E3 | Error | Fetch that hangs past the limit (remote is a script that sleeps) | stopped after the limit, ℹ line says it timed out; preflight green | P1 |
| EC1 | Edge | Red suite whose tokens all exist from the command's folder | no folder hint line | P1 |
| EC2 | Edge | Red suite whose path token exists nowhere | no folder hint line | P1 |
| EC3 | Edge | Output `✔ helper for T-12-H1 cases` while the task is T-1 and T-12 is a known task | the line is not counted for T-1 | P0 |
| EC4 | Edge | Output `✔ T-1-H10 x` with spec IDs H1 and H10 | counts H10, not H1 | P1 |
| S1 | Security | After preflight with a fetch, the working tree, index, HEAD and local branch | all unchanged (compared before and after) | P0 |
| S2 | Security | A test command token like `../../outside/x.js` | the hint never names a path outside the root | P1 |
| S3 | Security | Remote name or branch name starting with `-` | no fetch runs; ℹ line says why | P1 |
| P1 | Performance | Preflight on a repo whose fetch has nothing new | the fetch adds under 3 s over preflight without fetch, best of 3 | P2 |
| P2 | Performance | Test output of 20,000 lines | ID extraction with the wider matching takes under 2 s | P2 |
| P3 | Performance | 10 in-scope repos, all fetches failing fast | the fetches add under 10 s (1 s per repo, each fetch runs under a supervisor that can stop its whole process tree) over the same preflight with `preflightFetch: false` (preflight of 10 repos already takes about 15 s for claims and diffs) | P2 |
