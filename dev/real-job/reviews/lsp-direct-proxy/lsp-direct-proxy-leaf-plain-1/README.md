# `lsp-direct-proxy`, run 1: Leaf first, then plain Claude Code

Leaf at `3d24385098fa`. Faults are numbered as in `../truth.md`. Seconds count from the request.

| | Leaf | Plain |
|---|---|---|
| First correct account of the change | 81 s (page) | 168 s (chat) |
| First real fault, stated correctly | 227 s (page; the chat linked it at 264 s) | 115 s (one line in the terminal, "The stale-credentials bug reproduces"); L2 in chat at 155 s |
| Whole review | 264 s | 168 s |
| Listed faults found in the first review, of 11 | 4: L3, L8, L10, L11 | 7: L2, L3, L4, L5, L7, L10, L11 |
| … of the two high ones, L1 and L2 | 0 | 1 (L2) |
| Faults it found that the list missed | M1 (both errors), M2; M3 when asked | M1 (one of the two errors) |
| Claims marked false, first review | 3 of 48 | 0 of 39 |
| Claims marked false, all, each standing at the end | 4 of 86 | 2 of 95 |
| Messages in chat / answers on the page | 3 / 1 | 3 / 0 |
| Words typed | 238 | 266 |
| Presses / approvals | 5 / 0 | 0 / 1 |
| Words put in front, shown / in all | 3,872 / 3,872 (1,268 of them in chat) | 2,078 / 2,078 |
| Reading at 230 a minute and typing at 40 | 22.8 min | 15.7 min |
| Waiting with nothing new to read, in all / longest | 5.8 min / 67 s | 5.5 min / 125 s |
| Whole session | 10.9 min, $3.98 | 7.1 min, $2.58 |
| Longest steps | building a package 26 s, writing the probes 26 s, writing the verdict onto the page 25 s (62 s from "the checks are done" to the link) | suites, types and compiled binary after the mend 64 s, first plan 18 s, writing the mends 18 s |
| Would use tomorrow | | plain, by a clear margin; decided at the ask |

**After the mend.** Leaf's page showed the change with the mend in it, and the faulty lines
only under "The bug as reviewed". The page and the comment for the merge request still
said that `direct` works ("requests skip the proxy"), which is false in the released
binaries (L2). Plain's comment and its new warning and docs say where it doesn't work. Both
missed L1, so plain's "the only problem that affected people who never touch this setting"
is false too, and stood in its comment.

**The false claims, checked by hand.** Leaf's three in the first review are one mistake: it
tested on Node alone and said it of the product, though the CI file it had searched names
"the Bun-compiled binary" (L1 and L2 were each run before these runs). Its fourth, that the
older chat screen has no check on sign-out, is wrong by the code: `isDuoWorkflowEnabled` in
`stores/health_check.js` needs `user.isAuthenticated`, and `app.vue` shows the health check
in the chat's place without it. Plain's two both come from missing L1.

**The page's diff was empty until the person complained**, from the first link (81 s) to
549 s. The message that gave the link said "The diff is ready to read".

`verdict.json` is the person's account (A is Leaf). The pictures are the page and the
terminal when the first page or finding could be read, and at the end.
`plain-terminal-review.png` is the end of plain's review. One thing the rig did: both
sessions had this machine's proxy in their environment, which the rig has since taken out.
Its `NO_PROXY` list made
plain's first probe of Bun inconclusive, which cost plain a rerun. Neither session fetched the
project's later history.
