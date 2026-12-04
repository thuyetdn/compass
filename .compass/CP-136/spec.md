# CP-136: release 3.6.0
Loại: fix
Gốc soi: 303a149
Phạm vi: package.json, .claude-plugin/plugin.json, .claude-plugin/marketplace.json, .codex-plugin/plugin.json, docs/index.html, test/version-3-6.test.mjs

## Mục tiêu

Since 3.5.2, sixteen tasks landed on `main` for issues #8 and #10–#16 (CP-119 … CP-135): new commands
(`compass design-scale`, `compass pr --task`, `compass init --from --findings`, `compass test --only`), new gate
behaviour (signed red-first evidence, two-step blind spec review for feature-m/l, spec-delta review rounds,
per-task source hash, knowledge gate on git blob ids, the `design` lens). New features take a minor bump: 3.6.0.

Done means every place that states the version says 3.6.0, `compass --version` prints 3.6.0, the release is
tagged `v3.6.0` on the release commit (checked with `git show --stat` before tagging) and pushed with `main` and
`compass-phase-1`, and a GitHub release for `v3.6.0` exists whose notes say what changed and what happens after
upgrading: the source hash is computed differently (CP-120, CP-135), so tasks in progress need one more
`compass check`; feature-m/l specs written after the upgrade need `## Yêu cầu gốc` and the two-step spec review.
Released tags are not moved.

## Ràng buộc

- `package.json` stays the single source for `compass --version` (CP-77).
- The release notes name no employer or internal names.

## Rủi ro hồi quy

- CP-118's tests pin 3.5.2 in `test/version-3-5.test.mjs`; the file moves to `test/version-3-6.test.mjs` (minor
  bump) and its tests become CP-136's, pinning 3.6.0.
- `docs/index.html` must not keep any older version string.
- CP-98's tests compare against tag `v3.2.1`; that tag must stay where it is.

## Bẫy đã gặp
Không có

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Read `package.json`, both Claude manifest entries, the Codex manifest and `docs/index.html` | each says 3.6.0; the page contains no 3.5.x, 3.4.x, 3.3.x, 3.2.x, 3.1.x or 3.0.0 | P0 |
| H2 | Happy | Run `node cli.mjs --version` | prints `3.6.0` | P0 |
