# CP-127: the spec template asks for the test command, the known pitfalls, the real-world checklist and the design scale, and the spec gate checks them
Loại: feature-m
Gốc soi: adbbf07
Phạm vi: templates/spec.md, commands/init.mjs, commands/spec.mjs, lib/spec-parser.mjs, lib/spec-validator.mjs, lib/spec-sections.mjs (mới), lib/task-hash.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, AGENTS.md, templates/AGENTS.md, test/

## Mục tiêu

Issue #16, item 1. Findings repeat across tasks because lessons stay in trial logs instead of the spec: a
popup covering the Robot CI suite came back in a later task, and a missing `Lệnh test:` line forced a spec
change after approval. The template now carries four things the writer must settle before asking for
approval, and `compass spec` checks each one.

Done means:

- **`Lệnh test:` is settled before approval.** The template's header has a `Lệnh test:` line whose
  placeholder says to delete the line when the config's command applies. A `Lệnh test:` value still in
  template form (`<…>`) makes the spec gate red. When the spec gate passes it prints the command the test
  gate will run and the folder it runs in, chosen exactly as the test gate chooses (spec line, then config;
  with `repos`, one line per repo in `Phạm vi`). The spec gate never runs the command.
- **`## Bẫy đã gặp` lists the known pitfalls that touch the scope.** The gate reads
  `.knowledge/decided/pitfalls.md`; a pitfall matches when a path in its `**Vùng ảnh hưởng:**` line and a
  path in `Phạm vi` are equal or one is a folder of the other. Each matching pitfall needs a line
  `- <title> — đã xử lý: <how>` or `- <title> — không áp dụng: <why>` in `## Bẫy đã gặp`, with the title
  copied verbatim from its `## ` heading. Missing lines make the gate red, and the gate prints them ready to
  paste. Without a pitfalls file, or with no match, the section is not required.
- **`## Tình huống thật` is required from `feature-m`.** Eight fixed items from cross-review (#14): each
  item on its own line `- <item>: <case IDs>` or `- <item>: không áp dụng — <why>`, or the whole section is
  one line `Không áp dụng: <why>`. Unknown items, missing items, case IDs not in the table, and a missing
  reason are red. Other task types may omit it; when present it is checked the same way.
- **Design images carry a scale factor.** A header line `Ảnh thiết kế: <path or URL>, …` declares design
  images; it then needs `Hệ số scale: <number> — <how measured>`. A declared local path must exist inside
  the project. A scale line without images, a number outside (0, 8], or a missing method is red.
- **`compass init` writes all of this into the template**: the `Lệnh test:`, `Ảnh thiết kế:` and
  `Hệ số scale:` lines in the header, `## Bẫy đã gặp` for every type, `## Tình huống thật` with the eight
  items for `feature-m` and `feature-l`. Template lines in either section (`<…>`) are red until replaced.
- **Docs** (skill, `README.md`, `docs/huong-dan.md`, both `AGENTS.md`) describe the four additions.

Design choices this spec makes, which the reviewer must approve:
1. **Pitfalls are matched by path overlap, not by repo.** In a one-repo project every pitfall would match a
   repo; matching the `Vùng ảnh hưởng` paths keeps the list to the pitfalls about the files the task
   touches. Words in that line that are not paths (`mọi phép mutation testing`) never match.
2. **The check is live.** A pitfall added to `pitfalls.md` while a task is open turns that task's spec
   gate red at the next `check`; the spec then changes through the spec-delta round (CP-125).
3. **Design images are declared, not detected.** Guessing images from file extensions in the spec would
   also catch fixture names in test cases.
4. **The eight items are fixed in Compass**, the same list the review brief will use in #14.

Out of scope: the independent spec review (#16.2, #8: CP-128), red-first evidence (#16.3: CP-129),
`compass design-scale` (#15).

## Môi trường

Không áp dụng: Compass is a CLI with no deploy stages, no database and no migrations of its own.

## Ràng buộc

- Zero dependencies, Node built-ins only.
- The spec gate never runs the test command and never reads image files, only checks they exist.
- `fix`, `bug` and `feature-s` specs that declare none of the new lines pass as before when no pitfall
  matches their scope.

## Rủi ro hồi quy

- Existing `feature-m`/`feature-l` fixtures in the test suite have no `## Tình huống thật`: they must be
  updated, and the gates they exercise must still behave the same.
- Header parsing (CP-36): only the region above the first `##` counts; a `Lệnh test:` line anywhere is
  still read as today.
- The spec gate's output on a failing spec keeps its existing errors.
- `specHash` and spec-delta rounds (CP-125) treat the new sections as requirement text.

## Bẫy đã gặp

- INV-2: Gate test xanh cho task chưa viết dòng test nào — đã xử lý: case IDs in `## Tình huống thật` are checked against this spec's own table only (V2).
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: tests assert literal expected text, never the helper's own output on both sides.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: P1 builds 500 pitfalls that all reach the matcher.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: cases run `compass spec` and `compass init` through the command.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: H3 has three pitfalls, one matching and two not.

## Tình huống thật

Không áp dụng: Compass is a CLI with no login, router, modal or deploy.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | `init CP-1 --type=feature-m` and `init CP-2 --type=fix` | feature-m spec has header lines `Lệnh test:`, `Ảnh thiết kế:`, `Hệ số scale:`, a `## Bẫy đã gặp` section and a `## Tình huống thật` section listing the eight items; the fix spec has the three header lines and `## Bẫy đã gặp` but no `## Tình huống thật` | P0 |
| H2 | Happy | Valid one-repo spec without `Lệnh test:`, config test `npm test`; then the same spec with `Lệnh test: node --test x.test.mjs` | Gate passes; output has a line naming `npm test`, "config" and the root folder; second run names `node --test x.test.mjs` and "spec" | P0 |
| H3 | Happy | `pitfalls.md` with three pitfalls: Vùng `lib/a.mjs`, `lib/b.mjs`, `docs/x.md`; scope `lib/a.mjs, test/` | Gate red; lists only the `lib/a.mjs` pitfall with a paste-ready line `- <title> — đã xử lý: <cách>` | P0 |
| H4 | Happy | Same as H3 with `## Bẫy đã gặp` acking it once with `đã xử lý: …`, once with `không áp dụng: …` | Gate passes both times | P0 |
| H5 | Happy | feature-m with all eight items mapped to case IDs or `không áp dụng — <why>`; then the section as one line `Không áp dụng: CLI` | Gate passes both times | P0 |
| H6 | Happy | `Ảnh thiết kế: design/a.png` (file exists), `Hệ số scale: 1.25 — menu bar 60px measured 48px`; then an `https://` URL instead of the path | Gate passes both times | P0 |
| H7 | Happy | Config with `repos` `be` (test `yarn test`) and `fe`; scope `be/x.js` | Pass output names `yarn test` and the `be` folder, not `fe` | P1 |
| H8 | Happy | Docs | SKILL.md, README.md, docs/huong-dan.md, AGENTS.md and templates/AGENTS.md each mention `## Bẫy đã gặp`, `## Tình huống thật`, `Ảnh thiết kế:` and `Hệ số scale:` | P1 |
| V1 | Validation | `Lệnh test: <lệnh test>`, `Ảnh thiết kế: <…>` and `Hệ số scale: <…>` left from the template | Gate red with one error per line, each naming its line | P0 |
| V2 | Validation | feature-m: no `## Tình huống thật`; one item missing; an item pointing at `H9` not in the table; `không áp dụng` without a reason; an unknown item label | Five runs, each red with an error naming the section, the missing item, `H9`, the item without reason, the unknown label | P0 |
| V3 | Validation | `Ảnh thiết kế:` with no `Hệ số scale:`; scale `abc`; scale `0`; scale `9`; scale `1.25` without method | Each red with an error naming the problem | P0 |
| V4 | Validation | Pitfall ack `- <title> — đã xử lý:` with nothing after the colon | Gate red, names the pitfall as needing a note | P0 |
| V5 | Validation | `Hệ số scale: 1.25 — x` without `Ảnh thiết kế:` | Gate red: scale declared without images | P1 |
| V6 | Validation | Template lines `<…>` left in `## Bẫy đã gặp` or `## Tình huống thật` | Gate red naming the section | P0 |
| E1 | Error | No `pitfalls.md`; then `pitfalls.md` is a folder | First: gate passes with no pitfall error; second: gate red saying pitfalls.md cannot be read | P0 |
| E2 | Error | `Ảnh thiết kế: design/missing.png` | Gate red naming `design/missing.png` | P0 |
| E3 | Error | `config.json` is not valid JSON, spec otherwise valid | Spec gate still judges the spec (exit 0) and the test-command line says the config cannot be read; no crash | P1 |
| EC1 | Edge | Vùng line `` `lib/a.mjs:12`, lib\b.mjs, và mọi chỗ đọc file `` and a pitfall whose Vùng is only prose | `lib/a.mjs` and `lib/b.mjs` match scope entries `lib/a.mjs`, `lib/b.mjs`; the prose-only pitfall never matches, even with scope `lib/` | P0 |
| EC2 | Edge | Vùng `lib/test` vs scope `lib/test-parser.mjs`; Vùng `lib/x.mjs` vs scope `lib`; Vùng `commands/` vs scope `commands/test.mjs` | First does not match; second and third match | P0 |
| EC3 | Edge | `pitfalls.md` and spec with CRLF line endings | Same results as H3 and H4 | P1 |
| EC4 | Edge | Pitfall title with `(`, `*` and backticks, acked verbatim | Gate passes; acked with one character changed: red | P1 |
| EC5 | Edge | `Ảnh thiết kế: a.png` written under `## Mục tiêu`, not in the header | Not a declaration: no scale required, gate passes | P1 |
| EC6 | Edge | fix spec without `## Tình huống thật`; feature-s spec with a malformed `## Tình huống thật` | fix passes; feature-s red | P1 |
| S1 | Security | `Ảnh thiết kế: ../outside.png` and an absolute path to an existing file outside the project | Both red as outside the project, even though the file exists | P0 |
| S2 | Security | `Lệnh test: node -e "require('fs').writeFileSync('ran.txt','x')"` | Spec gate passes and prints the command; `ran.txt` does not exist afterwards | P0 |
| P1 | Performance | 500 pitfalls, each with three paths, and a scope of 50 entries | `compass spec` judges it in under 1 s, and the result lists exactly the 50 pitfalls built to match | P1 |
