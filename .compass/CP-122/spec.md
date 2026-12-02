# CP-122: the secrets gate scans a diff of any size instead of applying the review's 2 MB reading limit
Loại: bug
Gốc soi: e8569d6
Phạm vi: lib/review-brief.mjs, lib/workspace-git.mjs, commands/secrets.mjs, skills/compass/SKILL.md, test/

## Mục tiêu

Issue #10, item 4. A merge commit in a multi-repo workspace's root git, made after a task's `Gốc soi` and
holding other work (453 files, 6.5 MB), turned the secrets gate of a finished task red: "Diff quá lớn để
soi: … giới hạn 2MB". Reproduced on 3.5.2 with a 3.2 MB file committed after `Gốc soi`. The limit belongs
to `review`: no person or agent reads 2 MB, so a green review over such a diff would be a lie. The secrets
gate is a machine scan of every line, so the limit only stops it from working.

The issue proposes narrowing the root's diff to the task's paths. This spec does not: the secrets gate
deliberately ignores Phạm vi and `Soi đến` (a task that commits a key outside what it declared is the case
the gate exists for, see the comment in `commands/secrets.mjs`). Removing the size limit fixes the
reported failure without letting a task choose what the gate sees.

Done means:

- The secrets gate scans the whole diff whatever its size, in single-repo and multi-repo projects, and
  reports `.env` files and `.env` reads in it as today.
- `review`, `preflight`, `mutation` and `compass pr` keep the 2 MB limit and its message, unchanged.
- A diff that git cannot produce (output too large for the buffer, broken ref) keeps the secrets gate red
  with "Không đọc được diff để quét", as today.
- The skill's sentence on the 2 MB limit says it applies to the diffs people and agents read, not to the
  secrets gate.

## Ràng buộc

- The secrets gate never opens `.env` files; output names files, never lines.
- No change to which commits or paths the secrets gate looks at.

## Rủi ro hồi quy

- `review` must still refuse a diff over 2 MB, on the single-repo path and the multi-repo path in `collectUnits`.
- `collectDiff` is shared by review, preflight, mutation and secrets; the option must default to the limit.
- An empty diff keeps meaning "nothing to scan" for secrets and "wrong base" for review.

## Test cases

| ID | Lớp | Mô tả | Kỳ vọng | Ưu tiên |
|----|-----|-------|---------|---------|
| H1 | Happy | Single repo, a 3.2 MB data file committed after Gốc soi | `compass secrets` exits 0 and does not mention the 2 MB limit | P0 |
| H2 | Happy | Same repo plus a committed `.env` file in the same range | `compass secrets` exits 1 naming that `.env` file | P0 |
| V1 | Validation | Same 3.2 MB commit, `compass review` on a feature-s task | review refuses with "Diff quá lớn để soi" and the 2 MB limit, as today | P0 |
| E1 | Error | Gốc soi names a commit that does not exist | `compass secrets` exits 1 with "Không đọc được diff để quét" | P1 |
| EC1 | Edge | Multi-repo: root git holds a 3.2 MB commit after Gốc soi, nested repo a is in Phạm vi | `compass secrets` exits 0; a new line `readFileSync('.env')` in a turns it red | P0 |
| EC2 | Edge | A large diff where the `.env` read sits after the first 2 MB | `compass secrets` exits 1 naming that file and line | P1 |
