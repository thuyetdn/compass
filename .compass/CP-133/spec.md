# CP-133: `compass design-scale` computes a design image's scale from sizes the person measured
Loại: feature-s
Phạm vi: commands/design-scale.mjs, cli.mjs, skills/compass/SKILL.md, README.md, docs/huong-dan.md, test/
Lệnh test: node --test "test/**/*.test.mjs"
Gốc soi: 460f303

## Mục tiêu
Issue #15, part 2. A design image captured on a screen scaled 125–133% made a popup 1.25× too big, because its
pixels were copied into CSS. The person decided (2026-12-03): the person measures details whose real size is
known (menu bar, border, a known gap) on the image, and the machine computes the scale. Done means
`compass design-scale <thật>:<đo> [<thật>:<đo> …] [--to-css=<số đo>,…]` prints the scale, checks the pairs agree,
prints a `Hệ số scale:` line ready to paste into the spec (the CP-127 format the spec gate reads), and converts
other image measurements to CSS px.

Design:
1. **Input.** Each positional argument is `<real CSS px>:<px measured on the image>`, both positive decimal
   numbers with `.` as decimal point (`60:75`, `60.5:75.6`). Anything else, a zero or negative number, or no
   pair at all → exit 2 naming the argument (shown with `JSON.stringify`, so control characters cannot reach the
   terminal raw) and the usage line.
2. **Scale.** Per pair `measured / real`. The scale is their mean rounded to 2 decimals. With two pairs or more,
   the spread `(max − min) / mean` must be at most 5 %; above that → exit 1 listing each pair's ratio and the
   spread, and no `Hệ số scale:` line is printed (a wrong number must not be pasted). One pair → exit 0 with an
   `ℹ` line saying one detail cannot be cross-checked. A rounded scale outside the range the spec gate accepts,
   (0, 8], is handled like disagreeing pairs: exit 1 naming the value, no `Hệ số scale:` line, no conversion.
3. **Output.** One line per pair (`60px → 75px: 1.25`), then the line to paste:
   `Hệ số scale: 1.25 — <n> chi tiết đã biết: 60px thật đo được 75px; 40px thật đo được 50px`, and a hint that
   image measurements divided by the scale give CSS px.
4. **`--to-css=<a>,<b>,…`.** Each value is a measurement on the image; the output adds `773px trên ảnh → 618.4px
   CSS` per value, divided by the printed (rounded) scale and rounded to 1 decimal. Bad values → exit 2 naming
   them. Not printed when the pairs disagree (exit 1).
5. **No files.** The command reads and writes nothing and runs outside a Compass project; it never edits a spec
   (a spec change needs the reviewer's approval).
6. **Docs.** SKILL.md, README.md, docs/huong-dan.md and the usage text in cli.mjs describe the command where the
   `Ảnh thiết kế:` / `Hệ số scale:` lines are described.

## Ràng buộc
Zero dependencies. No other command changes.

## Rủi ro hồi quy
- cli.mjs dispatch: a new `case` must not change how other commands parse their positional arguments.
- The printed `Hệ số scale:` line must pass the spec gate's existing check (CP-127); otherwise pasting it breaks
  `compass spec`.

## Bẫy đã gặp
- CP-15: Test so hai vế cùng đi qua một hàm là phép kiểm tra rỗng — đã xử lý: every expected number and line (1.25, 618.4, 96, the full `Hệ số scale:` line) is written literally in the test, not computed by the code under test.
- CP-11: Fixture phải đi tới được chỗ cần kiểm tra — đã xử lý: V1–V4 and S1 assert the message naming the argument or the usage line, not only the exit code.
- CP-13: Một lệnh có hai đường vào thì cả hai phải hiểu như nhau — đã xử lý: the CLI only forwards its positional arguments and `--to-css` to `designScaleCommand`; H5 runs the real `cli.mjs` once so the dispatch is covered.
- CP-32: Test gọi thẳng hàm thư viện thì không canh được cách gate dùng nó — đã xử lý: tests call `designScaleCommand`, the entry point the CLI uses, and H4 pastes its output into a spec checked by `specCommand`.
- CP-32: Fixture một-kết-quả không phân biệt được hai chiều lỗi — đã xử lý: EC1 has one pair set on each side of the 5 % limit, and H1/E1 one agreeing and one disagreeing set.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | `design-scale 60:75 40:50` | Exit 0; output has `60px → 75px: 1.25`, `40px → 50px: 1.25` and the line `Hệ số scale: 1.25 — 2 chi tiết đã biết: 60px thật đo được 75px; 40px thật đo được 50px` | P0 |
| H2 | Happy | `design-scale 60:75 --to-css=773,120` | Output has `773px trên ảnh → 618.4px CSS` and `120px trên ảnh → 96px CSS` | P0 |
| H3 | Happy | One pair `60:75` | Exit 0; the `Hệ số scale: 1.25` line and an `ℹ` line saying one detail cannot be cross-checked | P1 |
| H4 | Happy | The printed `Hệ số scale:` line pasted into a feature-s spec with an existing `Ảnh thiết kế:` image | `compass spec` reports no error about the `Hệ số scale:` line | P0 |
| H5 | Happy | The docs and the usage text | README.md, docs/huong-dan.md and SKILL.md mention `compass design-scale`; the `compass` usage text lists it | P1 |
| V1 | Validation | No pair | Exit 2 with the usage line | P0 |
| V2 | Validation | `60-75`, `60:`, `a:b`, `60,5:75` | Each exits 2 naming the argument | P0 |
| V3 | Validation | `0:75`, `60:-1` | Exit 2 naming the argument and saying sizes must be positive | P0 |
| V4 | Validation | `--to-css=abc` and `--to-css=` | Exit 2 naming the bad value | P1 |
| E1 | Error | `60:75 40:60` (ratios 1.25 and 1.5, spread above 5 %) | Exit 1; each pair's ratio and the spread are printed; no `Hệ số scale:` line | P0 |
| E2 | Error | `60:75 40:60 --to-css=773` | Exit 1; no conversion line | P1 |
| E3 | Error | `1000:1 --to-css=773` (scale rounds to 0) and `1:10` (scale 10) | Each exits 1 naming the scale (`0`, `10`) and the range (0, 8]; no `Hệ số scale:` line, no conversion line, no `Infinity` | P1 |
| EC1 | Edge | Ratios whose spread is just under 5 % (`100:100 100:105`, mean 1.025, spread 4.88 %) and just above (`100:100 100:106`, 5.83 %) | The first exits 0, the second exits 1 | P1 |
| EC2 | Edge | Decimal sizes `60.5:75.6` and a scale below 1 (`100:50`) | `1.25` and `0.5` scales printed | P1 |
| EC3 | Edge | Run in an empty temp folder with no `.compass/` | Exit 0; the folder is still empty afterwards | P1 |
| S1 | Security | An argument holding a newline and an ESC character | Exit 2; the output shows the argument escaped (`\n`, `\u001b`), never the raw control characters | P0 |
| S2 | Security | Run inside a project with a task spec | The spec file is byte-identical afterwards | P1 |
