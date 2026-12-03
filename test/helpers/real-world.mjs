// CP-130: round-1 and `compass pr` briefs gained the `## Tình huống thật cần dò` section on purpose. Tests that
// prove another change left those briefs byte-identical to the code at their base drop that section from the
// new brief first, so they keep guarding every other byte.
export const noRealWorld = (brief) => brief.replace(/## Tình huống thật cần dò\n[\s\S]*?\n8\. [^\n]*\n\n/, '');
