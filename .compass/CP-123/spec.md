# CP-123: done reruns the machine gates that went stale, and test --only runs chosen cases without recording
Loại: feature-m
Gốc soi: ce2da5c
Phạm vi: lib/, commands/, cli.mjs, skills/compass/SKILL.md, templates/AGENTS.md, README.md, docs/huong-dan.md, test/

## Mục tiêu

Issue #11, items 1 and 2. Over 20 tasks in 4 weeks, most red machine-gate runs were red because of the
mechanism, not the code: one `fix` task that changed one line ran Compass 13 times, 6 of them red, all
six for mechanism reasons (knowledge not synced, a gate made stale by rerunning another). And every fix
round after review reruns the task's whole test suite, an e2e run of 4–5 minutes, to check one or two
cases.

Done means:

- **`done` reruns stale machine gates.** When every problem `done` finds is a machine gate record that is
  stale because the code or `config.json` changed after it ran (`sourceHash` or `configHash` no longer
  matches), or a `knowledge` gate that is red only because derived docs are out of date, `done` runs
  `compass check <id>` once, prints its output under a line naming the gates it reran, and then judges
  again. Machine gates are `knowledge`, `secrets`, `convention`, `preflight`, `test` and `mutation`.
- **When it does not rerun.** `done` reports as today, without running anything, when any problem is of
  another kind: a tampered, moved or copied record; a spec changed after a gate ran (that needs the
  reviewer's approval again); a gate that never ran or ran red on the current code; a task with a
  `review` gate whose code changed (the task diff almost surely changed, so review has to open a new round,
  which needs an agent; `done` says so in one `ℹ` line and does not recompute the review diff itself); a
  stale `ui` or `visual` record that measured a page (they start a dev server and a browser). A stale
  `ui`/`visual` skip record (no `devUrl`) is rerun with the rest: `check` rewrites it without a browser.
- **Knowledge resync.** When the `knowledge` record is red only because derived docs are stale (sources
  changed since the last `--sync`, not a broken manifest or a hand-edited `components.json`), the rerun
  runs `compass knowledge --sync` before `check`, and says so.
- **Opt out.** `compass done <id> --no-rerun` keeps today's behaviour exactly.
- **`compass test <id> --only <ids>`.** `<ids>` is a comma-separated list of case IDs from the spec. The
  command runs the project's focus command for those cases and prints the result. It writes no gate
  record, no `test.log` and no evidence, so `done` and `review` are unaffected and still need a full test
  run on the final code.
- **Focus command.** `.compass/config.json` declares `"testOnly"`, at the root or per repo, a command in
  which `{pattern}` is replaced by a regular expression that matches the test names of the chosen cases
  (`<task id>-<ID>` with a word boundary after it, joined with `|`). Examples in the docs: `node --test
  --test-name-pattern="{pattern}"`, `vitest run -t "{pattern}"`, `jest -t "{pattern}"`. Runners that filter
  by plain substring, not by regular expression (`@cypress/grep`), cannot use `--only` yet, and the docs say
  so. No `testOnly` declared: exit 2 saying how to declare it, nothing runs.
- **`--only` checks its input.** An ID not in the spec, an empty list, or an ID with characters outside
  `A-Za-z0-9` makes it exit 2 before running anything. The task id must match `[A-Za-z0-9._-]+` to be put
  in the pattern, else exit 2.
- **`--only` output.** For each chosen ID: passed, failed, or not seen in the output, using the same
  output reading as the test gate. Exit 0 only when every chosen ID passed and the command exited 0.
- The skill, `templates/AGENTS.md`, `README.md` and `docs/huong-dan.md` describe the rerun, `--no-rerun`,
  `--only` and `testOnly`, and say that `--only` never counts as evidence.

Design choices this spec makes, which the reviewer must approve:
1. **`done` reruns only what a machine can redo without a person.** A changed spec needs approval again;
   review needs an agent; ui and visual need a browser and minutes. Rerunning them silently would hide
   the reason they went stale.
2. **The rerun is a full `compass check`, not single gates.** Gates depend on each other's order (preflight
   before review's brief, test before mutation); `check` already knows that order and stops at the first
   red.
3. **`--only` is never evidence.** A subset run cannot prove the task's cases pass on the final code; it
   only shortens the fix loop. `done` keeps needing a full run.
4. **The project declares how to select tests.** Every runner selects tests differently; Compass already
   runs any test command without knowing the runner.

Out of scope: preflight fetching upstream and error messages that point to the fix (CP-124), the source
hash (CP-120), running gates in parallel.

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins only.
- `done` never writes a record itself; every record still comes from the gate that ran.
- `done` without anything stale is byte-for-byte the same as today, and runs no command.

## Rủi ro hồi quy

- `done`'s refusal of tampered, moved and copied records (signature checks) must happen before any rerun.
- A spec changed after approval must still stop `done` with the same message.
- `check`'s session hash (CP-120): a rerun inside `done` must not reuse a hash computed before the rerun.
- The CLI's flag parsing for `check --only=<gate>` must not be confused with `test --only <ids>`.
- Test-name matching of the test gate (task id prefix, known tasks, repo names) is unchanged.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | `fix` task, check green, then a file in scope edited (tests still pass) | `done` reruns check, prints the line naming the rerun gates, ends with exit 0 | P0 |
| H2 | Happy | Same, but the edit makes a test fail | `done` reruns check and exits 1 with the test gate's failure | P0 |
| H3 | Happy | Check green, then a component edited so knowledge is stale | `done` runs `knowledge --sync`, says so, reruns check, exits 0 | P0 |
| H4 | Happy | `compass test T-1 --only H1,V1` with `testOnly` declared for node --test | runs only those two cases, prints both as passed, exit 0 | P0 |
| H5 | Happy | After `--only`, `done` | gate records and test.log are byte-identical to before `--only` | P0 |
| V1 | Validation | `--only` with an ID that is not in the spec | exit 2 naming the ID; nothing runs | P0 |
| V2 | Validation | `--only` with an empty list or an ID with a space or quote | exit 2; nothing runs | P1 |
| V3 | Validation | `--only` without `testOnly` in config | exit 2 with the config line to add and the runner examples; nothing runs | P0 |
| V4 | Validation | `done --no-rerun` with a stale test record | same output and exit code as before this change; no command runs | P1 |
| E1 | Error | Spec edited after check | `done` exits 1 with "Spec đã thay đổi" and runs nothing | P0 |
| E2 | Error | A gate record edited by hand | `done` exits 1 naming the tampered gate and runs nothing | P0 |
| E3 | Error | `--only` and one chosen case fails | prints it as failed, exit 1 | P1 |
| E4 | Error | `testOnly` command exits non-zero without printing any chosen ID | exit 1; each ID shown as not seen | P1 |
| EC1 | Edge | feature-s task, code edited after a green review | `done` exits 1 asking for review and runs nothing | P0 |
| EC2 | Edge | Nothing stale | `done` output is identical to today's and no command runs (measured by a test command that writes a marker file) | P0 |
| EC3 | Edge | `config.json` test command changed after check (configHash stale) | `done` reruns check and judges the new run | P1 |
| EC4 | Edge | knowledge red because components.json was hand-edited | `done` does not sync or rerun; exits 1 with the knowledge message | P1 |
| EC5 | Edge | Multi-repo: `testOnly` declared only for repo a, Phạm vi a/ and b/ | `--only` runs a's focus command, says b has no `testOnly`, exit 2 | P2 |
| S1 | Security | Task id containing `$(` or a quote with `testOnly` declared | exit 2 before running anything | P0 |
| S2 | Security | A `--only` ID list that tries regex metacharacters (`H1` followed by a pipe and `.*`) | exit 2; the pattern Compass builds only ever contains escaped task ids and spec IDs | P1 |
| P1 | Performance | Suite of 30 slow unrelated test files and 2 task cases, `--only` one case | the `--only` run takes under a third of the full test gate run, best of 3 | P1 |
