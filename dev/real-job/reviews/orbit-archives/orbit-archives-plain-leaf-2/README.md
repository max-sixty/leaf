# `orbit-archives`, run 2: plain Claude Code first, then Leaf

Leaf at `3d24385098fa`. Faults are numbered as in `../truth.md`. Seconds count from the request.

| | Plain | Leaf |
|---|---|---|
| First correct account of the change | 38 s, of one part of it; 430 s in full (chat) | 218 s (page; the person opened it at 420 s) |
| First real fault, stated correctly | 38 s as a suspicion; 430 s in full (chat) | 214 s as a suspicion (chat); 551 s (page) |
| Whole review | 430 s | 662 s (page), 727 s (the chat's link) |
| Listed faults found in the first review, of 10 | 4: O1 as something to confirm, O3, O4, O6 | 3: O1 as something to check, O3, O4 |
| Found later | O1 in full: the chart gives the dispatcher a read-only root and no `/tmp`, and it fails so | none |
| Missed by both | O2, O5, O7 to O10 but for a remark on O8 | O2, O5, O7 to O10 |
| Faults it found that the list missed | N1 | none |
| Claims marked false, first review | 0 of 38 | 2 of 38 |
| Claims marked false, all | 1 of 107, still standing at the end | 2 of 89, one still standing at the end |
| Messages in chat / on the page | 4 / 0 | 2 / 1 |
| Words typed | 297 | 275 |
| Presses / approvals | 0 / 0 | 6 / 0 |
| Words put in front, shown / in all | 2,857 / 2,857 | 2,908 / 2,934 (835 of them in chat) |
| Reading at 230 a minute and typing at 40 | 19.8 min | 19.5 min |
| Waiting with nothing new to read, in all / longest | 24.5 min / 435 s | 21.8 min / 212 s |
| Whole session | 28.0 min, $3.06 | 38.1 min, $4.93 |
| Longest steps | building the old server to compare 324 s, building a harness for the conflict 281 s, building the fixed server and linting 178 s | idle for its own server builds 233 s, idle for a test build 152 s, searching the checkout, build folder included, 111 s |
| Would use tomorrow | plain, by a clear margin; decided at the question | |

**After the mend.** Neither page nor chat said that the mended fault was still there. The two
mended different faults, each the one the person thought worst: plain O1, Leaf O3 and O4.
Plain's comment holds the merge for O3. Leaf's own advice was to merge once the Docker tests
pass, with O1 a footnote, until the person made it a condition.

**The false claims, each checked by hand.** Leaf wrote that edits which need no version bump
"have no way through"; its own table showed one, deleting the archive and taking a new
snapshot, which passes the build and then conflicts in production. The words stayed in its
last comment. It also counted 5 of 20 ontology commits without a bump where there are 6, and
later took that off the page. Plain said that the migration lock serializes dispatchers of
different versions, but the lock's bucket is named for the version. The marker couldn't tell
about four of plain's claims on the Helm chart, which it didn't have. The chart files in
plain's own session show all four to be true.

**The question that decided it.** Asked what would happen in production, plain found the Helm
chart that the checkout's `e2e` settings pin, fetched it from the project's public registry,
and saw the read-only root and no `/tmp` mount. Leaf wrote that "the deployment chart isn't in
this repository, so I can't say which you have".

`verdict.json` is the person's account (A is plain, B is Leaf). The pictures are the page and
the terminal when the first page or finding could be read, when each review was given, and at
the end. `leaf-page-first.png` is the person's own first look, at 427 s.

**What the rig did.** This is the second full try. The first filled this machine's disk while
Leaf's session copied the build folder, and the rig lost its record of that session, so the
run was stopped before the person had seen a verdict, and none of its numbers are here. For
this one cargo's incremental cache was off for both sides, and the plain side's build folder
was deleted once the person had left it. The person's `./wait` calls a session idle while it
waits for its own background builds, which the terminal shows as "2 shells still running".
