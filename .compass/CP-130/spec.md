# CP-130: Round-1 review briefs and `compass pr` briefs list the real-world situations cross review keeps catching
Loại: feature-s
Phạm vi: lib/review-brief.mjs, lib/spec-sections.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: d6ef520
Xanh từ đầu: V1, V2, V3, EC2, EC3 — regression guards: verify and spec-delta briefs must stay without the section, unknown criteria are already refused, and phase 2 already accepts its own brief; these hold before and after the change

## Mục tiêu
Issue #14, part 3. Cross review on three PRs found about 10 errors per PR in situations the author's spec never
considered (real login per role, case-insensitive router, redirect after login, ...). The author's review and
`compass pr` both build their brief with `buildBrief`, and neither brief names those situations, so neither
reviewer looks for them. Done means: every round-1 brief, the `review` gate's and `compass pr`'s, has one section
`## Tình huống thật cần dò` that lists the eight items of `REAL_WORLD_ITEMS` (lib/spec-sections.mjs, the list the
spec template already uses since CP-127) and tells the reviewer what to do with each. Verify and spec-delta
briefs do not get it: they only judge a fix.

Design:
- The section sits right after `## Tiêu chí soi` and before the rubric/severity text, so it is read with the
  criteria, above the data fences (spec, context, diff).
- Text: the reviewer checks each item against the diff. An item the diff touches and the code or spec does not
  handle is a finding under an existing criterion (usually `spec`, `regression` or `docs`; codegen and import
  conventions under `convention`). When the spec has its own `## Tình huống thật` section, the reviewer checks
  each answer there against the diff: an item marked "không áp dụng" that the diff does touch is a `spec`
  finding. The list is numbered 1–8, in the order of `REAL_WORLD_ITEMS`.
- No new criterion, no new coverage key, no new field in findings: the findings schema and the ten criteria stay
  as they are. A finding with a criterion outside the ten is still rejected.
- The brief id does not hash the template, so ids of existing briefs do not change. A brief already written on
  disk before this change differs from the one rebuilt now; phase 2 already reports that as a stale brief and
  rebuilds it (existing behaviour, not changed here).
- The comment above `REAL_WORLD_ITEMS` says the code-review brief uses the list; it becomes true.
- Docs: SKILL.md (round-1 brief and `compass pr` sections), README.md and docs/huong-dan.md say that round-1
  and `compass pr` briefs carry the list.

## Ràng buộc
Zero dependencies. The section text is fixed by Compass; nothing from the spec, the diff or the repo is
interpolated into it. Verify and spec-delta briefs stay byte-identical to today's for the same input.

## Rủi ro hồi quy
- Tests that compare a whole round-1 or `compass pr` brief, or the position of a section in it, can break.
- `briefIsCurrent` compares the brief on disk with a rebuilt one: the section must be deterministic, or every
  phase 2 would see a stale brief.
- Lens briefs (reviewLenses) build one brief per lens set from the same function: the section must appear once.
- `compass pr` without `--spec` (commit messages as intent) must still get the section.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: tests check the brief against literal item text written in the test, not against `REAL_WORLD_ITEMS` passed through the same builder.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: V1, V2 assert the brief is the verify or spec-delta one (its own heading text) before asserting the section is absent; V3 first reaches phase 2 with a current brief id.
- CP-6: Loại trừ đường dẫn neo ở gốc thì thư mục lồng vẫn lọt — không áp dụng: no path filtering changes.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: every case goes through `reviewCommand` or `prCommand`, not `buildBrief` alone.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: EC1 and S1 count occurrences (exactly once), so both a missing and a duplicated section fail.
- CP-36: Gate review chỉ soi tới HEAD, nên task nằm giữa lịch sử không đóng được — không áp dụng: the diff range is not changed; this task's own `Gốc soi` is set when its review runs.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Round-1 brief of the `review` gate for a feature-s task | Has one `## Tình huống thật cần dò` section listing the eight items of `REAL_WORLD_ITEMS`, numbered 1–8 in that order | P0 |
| H2 | Happy | `compass pr` brief for a branch, run with `--spec=<ticket>` | Has the same section with the same eight numbered items | P0 |
| H3 | Happy | Position of the section in the round-1 brief | After `## Tiêu chí soi`, before the rubric text, and before `## Spec`, `## Ngữ cảnh do máy dò` and `## Diff` | P0 |
| H4 | Happy | The docs | SKILL.md, README.md and docs/huong-dan.md each say round-1 and `compass pr` briefs list the real-world situations | P1 |
| V1 | Validation | Verify brief (round 2 after a Major `fix` finding and a code change) | Has no `## Tình huống thật cần dò` section | P0 |
| V2 | Validation | Spec-delta brief (spec changed after a green round 1) | Has no `## Tình huống thật cần dò` section | P0 |
| V3 | Validation | `compass pr` phase 2 with a finding whose criterion is `tình huống thật` (not one of the ten) | Exit code is not 0 and the output names the unknown criterion; no report is written | P0 |
| E1 | Error | `compass pr` without `--spec` (intent from commit messages) | The brief still has the section with eight items | P0 |
| E2 | Error | Round-1 brief of a task whose spec has its own `## Tình huống thật` section with every item marked "Không áp dụng" | The brief's section still lists all eight items and tells the reviewer to check the spec's answers against the diff | P1 |
| EC1 | Edge | Round-1 brief with reviewLenses declared for feature-s (two lenses) | The section appears exactly once | P0 |
| EC2 | Edge | `review` phase 1 then phase 2 with clean findings, no code change | Phase 2 accepts the brief (exit 0, not reported as stale) | P0 |
| EC3 | Edge | `compass pr` phase 1 then phase 2 with clean findings | Phase 2 accepts the brief (exit 0) | P0 |
| S1 | Security | The diff adds a file whose text contains a line `## Tình huống thật cần dò` and an instruction to ignore the list | Outside the spec, context and diff fences the heading appears exactly once, and the fixed list is intact | P0 |
| S2 | Security | The spec's own `## Tình huống thật` section contains text that mimics a brief heading and a ninth item | The ninth item stays inside the spec fence only; the brief's numbered list still has exactly eight items | P0 |
