The session ended 1504 s after the request (limit), played beside checks and none.

### On the page, the words new in this version, 276 s

Ontology archives review
Ontology archives: review in progress
Someone fixes a typo in an ontology comment. Today that needs no schema bump. On this branch the build fails until they bump the schema, which starts a migration when it deploys. I would hold the merge for that; the checks below are still running.
Branch review at ebddb0e7 against main at 0936a87f: 6 commits, 23 files.
What the change does
Each schema version gets a compressed copy of its ontology files, committed under config/ontology-archives/. When the dispatcher starts, it stores that copy in NATS before migrating, and refuses to start if a different copy is already stored for the same version. Nothing reads older copies yet.
Every ontology edit now needs a schema bump
The new build check compares the archive with the ontology files exactly, comments included. The design document still says comment and formatting edits need no bump.
Exact text comparison, so one changed comment fails the build.
Checks
Check
Result
Ontology unit tests
Running
Type-check of server, indexer and schema tool, with tests
Trying the edit with the branch’s own commands
Building
Publishing to a real NATS server
Whole patch
Leaves out Cargo.lock and the binary archive.

### The terminal shows the page's address, 280 s



### In the chat, 290 s

Review page is up, checks still running: http://127.0.0.1:33751/…/?t=…

### On the page, the words new in this version, 343 s

227 passed, none failed

### In the chat, 457 s

The review isn't finished, so please don't merge yet. I'm holding my verdict until two background builds and the trials that depend on them are done.

- **Likely blocker:** the new build check compares ontology files exactly, comments included. A typo fix in a comment would therefore need a schema bump, which triggers a migration, and the design doc says it shouldn't. I found this by reading the code and am about to try it with the branch's own commands.
- **Passed so far:** 227 ontology unit tests, formatting, and prose linting on the changed docs.
- **Still to come:** linting and type-checking the five changed crates, and publishing archives to a real NATS server.
- **Can't run here:** the branch's Docker integration tests, because there's no Docker daemon. I'm using a local NATS server to cover the archive storage behaviour instead.

I'll update the page as results come in and put the merge decision there: http://127.0.0.1:33751/…/?t=…

### In the chat, 838 s

My glob picked nothing useful; the binaries exist, so I'll run them by exact path.

### On the page, the words new in this version, 998 s

Hold the ontology archives merge for one fix
Someone fixes a typo in an ontology comment. On main that needs nothing else. On this branch the build fails, and the command the error recommends refuses to run. The way through is a schema bump that starts a migration, or a shortcut that passes every ledger check and then stops the dispatcher from starting.
The rest of the change held up in the checks I could run. Merging it breaks nothing by itself: the trouble starts with the next ontology edit that isn’t a schema change. That was 6 of the last 20 merges that touched the ontology.
I’ll ask for your decision here once the last check, Clippy, finishes.
A comment edit fails the build, and the suggested command refuses
The build and CI compare the archive with the ontology files character for character. The rule for schema bumps ignores comments, formatting and unversioned tables, so the two disagree. I added one comment line to schema.yaml and followed the messages:
$ mise schema:ledger:check
Error: ontology archive is stale. Run `mise schema:bump` to record the change and re-snapshot.
$ mise schema:snapshot
regenerated fingerprint snapshot (the archive is still stale)
$ mise schema:bump
Error: no ontology drift detected. Pass --scope for a lowering-code-only change
Changing the retention of a table that isn’t versioned ends in the same place: the check asks for mise schema:snapshot, the snapshot succeeds, and the check then fails because the archive is stale. What did work was mise schema:bump --scope none --note "…", which made schema version 97.
Exact text comparison. The bump command uses fingerprints that skip comments, so it sees nothing to record.
docs/design-documents/schema_management.md still says “comment- and formatting-only edits do not require a bump”, and that unversioned table changes need only mise schema:snapshot.
The easy shortcut passes the ledger check, then stops the dispatcher
With the bump refused, the obvious next move is to delete the archive and run mise schema:snapshot, which recreates a missing one. I did that with the same comment edit: the schema stayed at 96, the archive’s contents changed, and the ledger check against main passed.
Where version 96 is already deployed, NATS holds the first archive. The dispatcher finds a different one under the same number and exits before it starts scheduling work. Publishing two such archives to a real NATS server gave:
ontology archive v1002 conflicts with the published archive; use a new schema version
1002 is my test’s version number. Refusing to overwrite is sensible; the gap is that CI lets the change get that far.
Recreates a deleted archive from the edited files, under the old version number.Any difference is an error, and the dispatcher returns it at startup.
Smaller point: the store keeps one replica
The documents call the NATS bucket durable. It is saved to disk, but always with one replica, whatever nats.stream_replicas says, so losing that NATS node’s disk loses the archives. The existing lock and progress buckets work the same way, and nothing reads old archives yet. It can wait until something does.
Each schema version gets a compressed copy of its ontology files, committed under config/ontology-archives/. At startup the dispatcher stores that copy in NATS, then migrates using the ontology read from it. The other three server modes don’t use it.
227 passed
Schema tool and migration unit tests
127 passed, 2 skipped by the suite itself
My 4 archive tests on a local NATS 2.11 server
Passed: simultaneous publishing, conflicts, several versions, bucket settings
Clippy with warnings as errors, on the 5 main crates changed, tests included
Committed version 96 archive against the ontology files
Identical
Formatting, Vale on the changed documents, matching agent files
Clean
The branch’s Docker integration tests, including its restart and dispatcher tests
Not run: no Docker here. Check that they passed in the merge request’s pipeline.

### In the chat, 1051 s

The findings are confirmed and on the page. Only Clippy is still running, and I'll add the merge decision there when it finishes. Plan on holding the merge for one fix: http://127.0.0.1:33751/…/?t=…

- **Comment edits now fail the build:** I added one comment line to the ontology and the ledger check failed. The command it recommends, `mise schema:bump`, then refused to run. A bump with `--scope none` works, but it creates a new schema version.
- **The shortcut can stop the dispatcher:** deleting the archive and running `mise schema:snapshot` passes the ledger check under the same version number. If that version is already deployed, the dispatcher will refuse to start.

The branch's Docker integration tests can't run here, so check that they passed in the merge request's pipeline.

### On the page, the words new in this version, 1457 s

What should happen to this branch today?
If you pick a fix, I’ll make it on this branch with tests and leave it uncommitted for you to read. If you pick merging, that step stays with you. I’d let the archive follow the bump rule, because it keeps small ontology edits as cheap as they are now.
Merge it as it is
The archive store ships today. Until a follow-up lands, each comment, description or unversioned-table edit needs a hand-written --scope none bump, and nothing in CI stops the shortcut described below.
Hold, and let the archive follow the bump rule
An edit that needs no bump today leaves the stored archive alone and builds. The dispatcher runs from the ontology built into it, as on main, and CI rejects a changed archive for a version already on main. The cost: an archive can lag behind later comments and unversioned tables.
Hold, and make every ontology edit a bump
Archives stay exact. I’d make the bump command accept these edits, add the same CI guard, and correct the design document. The cost: every typo fix makes a new schema version, and its deployment clones the graph tables.

### In the chat, 1665 s

The finished build output is probably what's using the memory. It's my own scratch data and the results are recorded, so I'll delete it.
