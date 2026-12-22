feat!: make a save live with one event on the page's log, and let the user's own updates through while Leaf checks it

A saved page becomes a live version when its event lands on the page's log, and
nothing else says what is live. Until now two things had to agree: the event and
a file in `revisions/`. Much of the code found, finished or repaired the gap
between them, and every reader and writer of a page ran that repair first.

**What a version is now.** Its files are written first, one per distinct content,
named by the digest of their bytes. Then one event names them: the reply or stamp
that brings the version, or an `activation` where a read finds the source changed.
The same event says where the version leaves each thread whose words it dropped,
in a new `moved` field, so no reader sees a version without its moves. A page's
first version is recorded like any other. The version's date is the event's, so it
survives a copy.

**What goes.**

- the marker file, the per-version folder, its hard links and its temporary
  capture folder;
- the unfinished version the log names and the disk doesn't, and the recovery
  every transaction ran for it;
- the `reanchor` event kind, its admission check and its two refusals;
- MIME types, entry files and the executable digest in a version's identity.
  Two Leaves that typed a file differently made a new version on every read;
- the special case for a sample's versions, and the stamp's own copy of the loop
  that checks outside the transaction;
- the watch each page held on `revisions/`.

**The user's updates while a save is checked.** A read checks a changed source
before it opens the page's transaction, and keeps the check under the source and
log readings it was made at. Under the transaction the same call finds it again if
nothing moved, so there is no second lock. A stamp, a reply and the task commands
use the same call.

How long another process waited to open the page's transaction while a tab's read
took a save live, on a GitHub runner, the middle of five saves and the worst:

| Page   | Before            | After         |
| ------ | ----------------- | ------------- |
| 15 KB  | 17 ms, worst 22   | 3 ms, worst 4 |
| 70 KB  | 35 ms, worst 49   | 3 ms, worst 4 |
| 285 KB | 105 ms, worst 131 | 5 ms, worst 6 |

A new process lists a page's versions by reading its log, which it did from a
folder before: 7.5 ms against 0.7 ms on a page of 400 versions and 4,400 events.
A command that reads the page reads that log anyway.

**Behavior that changes.**

- A save Leaf can't write, because the disk is full or `revisions/` is read-only,
  leaves the last version live and served, with the reason where a refused save
  shows its own. It goes live on the next read once there is room. Reading the
  page answered 500 before.
- A page whose log names a version whose files are missing is refused as
  unreadable, naming the version, rather than skipped as a page that has gone.
- In a live sample that copies threads, a thread stands where its messages say
  rather than where a version of the page had moved it.
- `leaf session-review` reports `detached_threads` where it said
  `detached_reanchors`.

**Pages at protocol 90 can't be read.** The page protocol goes to 91. Renewing a
90 page refuses it, since its log holds `reanchor` events or names versions whose
files are in the old layout, and tells the agent to write the page into a new
directory. A renewal now decides that before it stops the page's server. It used
to stop the server first and leave it down, so a comment half typed in the
user's tab waited for a server that never came back. The tab now keeps the Leaf
it has, and what the user sends lands in the log the agent is told to read.

TESTS

> _This was written by Claude Code on behalf of max-sixty_
