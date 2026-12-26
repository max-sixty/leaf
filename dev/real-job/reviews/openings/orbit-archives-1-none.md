The session ended 1373 s after the request (idle), played beside none and checks.

### In the chat, 774 s

The page is drafted and checked in a browser. I'm correcting one overstated sentence while lint and the server build finish; both results go on the page.

### On the page, the words new in this version, 838 s

Ontology archives review
Branch review at ebddb0e7, 6 commits, against main at 0936a87f
Hold the merge: small ontology edits get stuck
The branch saves a copy of the ontology for each schema version and publishes it to NATS before migrating. That part works. The problem comes with the next ontology edit that needs no version bump: the documented commands can’t record it, and the obvious workaround stops the dispatcher from starting.
Merge this branch today?
Say someone adds a comment to note.yaml after this merges. The design doc says that needs no version bump, but the build now fails until the saved archive matches.
They run
What happens on this branch
mise schema:snapshot
Reports success, but leaves the old archive in place
mise schema:bump, as the error advises
Refuses: “no ontology drift detected”
Delete the archive, then snapshot
The ledger check passes. Once deployed, the dispatcher exits at startup wherever the old archive was already published
mise schema:bump --scope none --note …
Works, but takes a new version and clones every graph table
Merging breaks nothing by itself, because the committed v96 archive matches today’s ontology. But 7 of the 21 ontology merges to main since 4 July kept their version, so expect someone to hit this soon. I’d refresh the archive within a version, since that keeps the rule your docs already state.
If you pick a fix, I’ll make it with tests and leave it uncommitted for you to read. If you pick merging, I won’t merge it myself; I’ll draft the follow-up issue.
Merge today, fix in a follow-up
Archives start being saved now. Until the fix lands, anyone making a version-neutral edit must know to use --scope none, and never to delete and recreate an archive.
Hold, and let small edits refresh the archive
schema:snapshot rewrites the archive when nothing versioned changed, and NATS stores each archive under its version plus a content hash. The comment edit then needs one command and no migration. The cost: a version can have several archives, so whatever reads them later must know which one it wants.
Hold, and require a bump for every ontology edit
One archive per version stays true. schema:bump accepts these edits, schema:snapshot refuses them, and the docs change. The cost: a typo fix in a description becomes a version that clones every graph table.
Why it happens
Two checks disagree about what counts as a change. The existing fingerprint ignores comments, formatting and a few runtime settings, and tracks auxiliary tables separately. The new archive check compares every file byte for byte. An edit that only the second one sees falls between the two commands.
crates/xtask/src/migration_ledger.rs: snapshot skips an archive that exists, even a stale one.
The dispatcher then refuses any archive whose bytes differ from the one already published for that version (crates/orbit-migrations/src/catalog.rs:64-69). CI doesn’t compare the archive with the one on main, so nothing warns before deployment.
It also affects auxiliary tables
!2343, which added the tombstone_scopes table on 2 September, followed the documented route: edit, then schema:snapshot. I replayed its table on this branch, and it got stuck the same way.
What I ran, and the output
In a scratch clone, after adding one comment line to config/ontology/nodes/core/note.yaml:
$ migration-ledger check --base origin/main
Error: ontology archive is stale. Run `mise schema:bump` to record the change and re-snapshot.
$ migration-ledger snapshot
regenerated fingerprint snapshot (archive hash unchanged: 2dce674ad6f8)
$ migration-ledger bump
Error: no ontology drift detected. Pass --scope for a lowering-code-only change
$ rm config/ontology-archives/v96.tar.gz
$ migration-ledger snapshot (archive hash now 1a991961e09a)
migration ledger is up to date (version 96, 17 entries)
Then I ran the dispatcher’s own startup function against a real NATS server, first with the committed archive twice, then with the recreated one:
committed v96 accepted, went on to migration (stopped there: no ClickHouse)
committed v96 accepted again
recreated v96 ontology archive error: ontology archive v96 conflicts with the
published archive; use a new schema version
The 7 ontology merges that kept their version
!2395, 4 Sep: search weights removed from five edges
!2375, 2 Sep: tombstone table reverted
!2343, 2 Sep: tombstone table added
!2115, 17 Jul: partition count declared in the pipeline
!2045, 13 Jul: namespace storage snapshots
!2023, 8 Jul: orphan edge declarations removed
!2020, 8 Jul: bytea columns hex-encoded
Counted from first-parent merges on main that touched config/ontology.
Smaller points, none blocking
Amending an unmerged bump can lock a shared environment. If v97 has been deployed to a development or staging cluster and the author then amends v97, the next deploy is refused in the same way. The error says to use a new version, but CI allows only main + 1. The way out is deleting the NATS key, which no doc mentions. The recommended fix covers this too.
The archive bucket always has one replica. It uses the default bucket settings, so nats.stream_replicas (3 is advised for production) doesn’t apply, and each boot asks for one replica again. Losing that node’s storage loses the older archives, though Git still has them. I read this in the code and didn’t test it on a cluster.
The new command behaviour has no tests. The branch tests the archive format and NATS publishing well, but not the archive steps added to bump, snapshot and check, which is where the problem is.
What I checked
Check
Result
Committed v96 archive against config/ontology
Identical
Unit tests for ontology, orbit-migrations, nats-client and xtask
357 passed, 2 ignored
The 6 new NATS integration tests
Not run: they need Docker, which isn’t available here. My run above covers retry and conflict, but not a NATS restart or concurrent publishing
A full migration with ClickHouse
Not run

### The terminal shows the page's address, 891 s



### On the page, the words new in this version, 955 s

Clippy on the changed crates, orbit-server build with its archive check, and compiling the integration tests
Still running; I’ll add the results here

### In the chat, 962 s

I recommend holding the merge. The review is on a Leaf page: http://127.0.0.1:36967/…/?t=…

Publishing the archives works. But after this merges, the documented commands can't record an ontology edit that needs no version bump, such as a comment. Deleting and recreating the archive gets past the ledger check, but the dispatcher then refuses to start wherever the old archive was already published. I reproduced both, the second against a real NATS server. Merging breaks nothing by itself, but 7 of the 21 ontology merges since 4 July kept their version, so someone is likely to hit this soon.

**Your decision:** the page asks whether to merge now and fix it later, or hold for one of two fixes. If you pick a fix, I'll make it with tests and leave it uncommitted.

**Checks so far:** the unit tests for four of the affected crates pass. Clippy, the server build and compiling the integration tests are still running, and I'll add those results to the page. I couldn't run the six new NATS integration tests because Docker isn't available here, and I haven't run a full migration against ClickHouse.

Your repo's tracked files are unchanged. My scratch clone is in `/var/tmp/leafrepro`, and I'll remove it once the builds finish.

### On the page, the words new in this version, 1358 s

Clippy with warnings as errors on ontology, orbit-migrations, xtask and indexer; orbit-server build, including its archive check; compiling the integration tests
All pass

### In the chat, 1372 s

The remaining checks all pass, and I still recommend holding the merge. Clippy is clean on the four main crates the branch changes, the server builds with its new archive check, and the integration tests compile. The results are on the page: http://127.0.0.1:36967/…/?t=…

These checks don't cover the problem I found: the branch has no tests for the new archive steps in `schema:bump`, `schema:snapshot` and the ledger check. I still haven't run the six NATS integration tests, which need Docker, or a full migration against ClickHouse.

The page is waiting for your choice: merge now and fix it later, or hold for one of the two fixes. I've removed my scratch clone.
