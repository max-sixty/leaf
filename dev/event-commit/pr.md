feat!: make a save live with one event on the page's log

A saved page becomes a live version when its event lands on the page's log, and nothing else says what is live. Until now the event and a file in `revisions/` had to agree, and every reader and writer of a page first repaired the gap between them.

**A version now.** Its files are written first, each named by the digest of its bytes. Then one event names them: the reply or stamp that brings the version, or an `activation` where a read finds the source changed. The same event says, in `moved`, where the version leaves each thread whose words it dropped. A page's first version is recorded like any other.

**What goes.** The marker file, the per-version folder and its hard links; the unfinished version and the recovery every transaction ran for it; the `reanchor` event; types, entry files and the executable digest in a version's identity; and the special case for samples.

**The user's messages while a save is checked.** Every command that puts a save live checks it before opening the page's transaction. If only the log moved meanwhile, the check made again reads no document. How long another process waited for the page while a tab's read took a save live (middle of five, worst):

| Page   | Before | After |
| ------ | ------ | ----- |
| 15 KB  | LW15   |
| 70 KB  | LW70   |
| 285 KB | LW285  |

**Behavior that changes**

- With the disk full or `revisions/` read-only, the page opens on its last version and says why the save isn't live. It answered 500 before. The save goes live on the next read once there is room.
- A page missing the files of a version its log names is refused as unreadable.
- In a live sample that copies threads, a thread stands where its messages say.
- `leaf session-review` reports `detached_threads` for `detached_reanchors`.

**Pages at protocol 90 can't be read.** The page protocol goes to 91. Renewing a 90 page with anything on its log refuses it, and the prompt hook tells the agent to write the page into a new directory. The refusal now comes before the page's server is stopped, so the user's tab keeps working, and what they send there lands in the log the agent is told to read.

**Testing.** TESTS

> _This was written by Claude Code on behalf of max-sixty_
