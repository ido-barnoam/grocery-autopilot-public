# Vendored from shufersal-cart

Source: https://github.com/digitalbastard103/shufersal-cart
Commit: ff23409f9d49cc4ec53f46a9873cb86067d435d9 (MIT, see LICENSE)

Copied: only the library files this project needs. The CLI and MCP server were left out.

Changed: all delivery-slot code was removed from `src/shufersal/client.ts` and
`src/shufersal/types.ts`, because this project must never touch delivery slots.
Upstream has `selectSlot` and a `delivery-slot` CLI; neither is here.
`test/cookies.test.ts` uses the current time instead of a fixed date, because the
fixed date made one test fail once that date had passed.
`src/shufersal/session.ts` has one added method, `openHiddenIfSignedIn`, for the
unattended weekly run: it starts Chrome hidden and, if the profile is signed out,
closes it instead of opening a window (DESIGN.md D11).
`src/list/choices.ts` has one added method, `Choices.fromRecord`, which builds the
choices in memory instead of from a file, because this project keeps them in its
database (DESIGN.md 4.3).
Nothing else was changed.
