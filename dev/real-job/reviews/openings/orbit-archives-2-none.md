The session ended 1290 s after the request (idle), played beside checks and none.

### In the chat, 4 s

I'll read the change first, then build the page around what I find.

### In the chat, 14 s

The whole-source byte match combined with a one-version, one-archive rule looks risky, so I'm tracing that now, along with the runtime environment.

### In the chat, 38 s

Two things to prove by running rather than reading. Can the tooling still handle an ontology edit that needs no version bump? And how often do releases ship one?

### In the chat, 182 s

While that builds, I'll fetch the public NATS server into scratch, since Docker isn't available for the repo's own integration tests.

### In the chat, 423 s

NATS is built. I'll script the experiments so they run as soon as the compile finishes.

### In the chat, 714 s

The tooling built. The unit tests run first, because the experiments edit the same clone, then the experiments and the NATS probe.

### In the chat, 824 s

I'll draft the page while the experiments run and fill in the transcripts from the logs.

### In the chat, 1065 s

All confirmed exactly as predicted. One correction for the page: the refusal does suggest `--scope sdlc`, which would trigger a needless re-index. Now the NATS result, then assembly.

### In the chat, 1154 s

My NATS server never started, because port 14222 was already taken. So the probe talked to some other server and may have written to it. I need to know what that was before I rely on the result.

### In the chat, 1158 s

No other NATS process shows up by name. I'll look at the port itself, read-only.

### In the chat, 1229 s

Entry `96` on the other server is mine, written during my first run. I'll leave it and ask on the page, since the server isn't mine to clean. Now the visual check.

### In the chat, 1236 s

The options fall below the fold, and the table repeats them. I'll fold the table into three side-by-side options and add the leftover-entry question.

### On the page, the words new in this version, 1284 s

Ontology archives: merge?
Don’t merge the ontology archive branch yet
Someone adds a comment to an ontology file. Today that needs no schema bump. On this branch the build fails and the command it suggests refuses to run. If they regenerate the archive instead, the ledger check passes, then the dispatcher won’t start in production.
review at ebddb0e7 against main at 0936a87f: 6 commits, 23 files.
What should happen to this branch today?
The rest of the change looks sound, apart from two smaller points below. The open question is what an ontology edit that doesn’t change the schema should do to an archive that has already been published. I recommend letting it refresh the archive: it keeps today’s cheap path, and nothing reads old archives yet, so no reader depends on them being frozen.
If you pick either fix, I’ll make it on this branch with tests and leave it uncommitted. If you pick merging, I won’t change or merge anything; that stays with you.
Merge as it is
Comment edit: build fails, and the suggested command refuses.
Cost: until a follow-up lands, a regenerated archive can stop the dispatcher starting.
Fix first: refresh the archive
Comment edit: mise schema:snapshot updates the archive, and the dispatcher replaces its stored copy.
Cost: v96 means the latest v96 deployed, not a frozen copy.
Fix first: require a new version
Comment edit: needs a version bump, and CI rejects a changed v96.
Cost: a migration that clones every table, even for a comment.

1. Edits that need no bump have no way through
   Blocks merging. The new check compares the archive with the ontology files byte for byte. The existing schema check deliberately ignores comments, formatting, partition_count, sql/ templates and unversioned tables. Anything in that gap now makes the archive stale, and neither command repairs it: bump sees no drift, and snapshot won’t overwrite an existing archive.
   I ran the branch’s own tool on a scratch copy after adding one comment to nodes/core/user.yaml:
   $ cargo xtask migration-ledger check --base origin/main
   Error: ontology archive is stale. Run `mise schema:bump` to record the change and re-snapshot.
   exit 1
   $ cargo xtask migration-ledger bump
   Error: no ontology drift detected. Pass --scope for a lowering-code-only change (e.g. `--scope sdlc --entities Note`).
   $ cargo xtask migration-ledger snapshot
   regenerated fingerprint snapshot at config/schema-migrations.fingerprint.yaml
   exit 0
   orbit-server’s build script makes the same comparison, so its build fails too.
   The same happens for a new unversioned table, which the design doc says to record with mise schema:snapshot. I replayed the table that shipped in 0.113.0:
   Error: auxiliary schema drift not reflected in the fingerprint snapshot.
   changed tables or views: table/tombstone_scopes
   Run `mise schema:snapshot` to record the change without re-indexing.
   The remaining supported route is bump --scope none --note …, which creates a new schema version whose migration clones every table. The error suggests --scope sdlc instead, which would re-index data for a comment.
   How often this would happen
   Across the last 120 releases (0.38.0 to 0.118.2), 48 release steps changed config/ontology. In 8 of them the schema version stayed the same, three of those in September. The two in 0.113.x changed only an unversioned table, the case replayed above. I didn’t replay the other six; the schema check’s rules have changed since, so some might need a bump today.
   The 8 releases
   Release
   Schema
   Change
   0.116.0
   93
   fc201728 drops search_weight from five edges
   0.113.1
   f953b1f5 removes the tombstone_scopes table
   0.113.0
   094b4a63 adds the tombstone_scopes table
   0.87.0
   80
   799e5787 and 7e633399: orphan edges, hex-encoded columns
   0.82.0
   71
   60edfdb3 adds reindex source metadata
   0.74.0
   58
   8dea5aae reconciles stale edges
   0.62.0
   44
   db1e83ca requires an explicit source on query ETLs
   0.52.0
   41
   00184afd narrows hydration scans
   The lines behind it
   docs/design-documents/schema_management.md still says “comment- and formatting-only edits do not require a bump”, so the doc now contradicts the build.
2. The workaround passes CI and stops the dispatcher
   Blocks merging; same root cause. The missing-archive error says to run mise schema:snapshot. So the natural way out is to delete v96.tar.gz and run it. That writes a different v96, and no check compares it with the v96 on main:
   $ rm config/ontology-archives/v96.tar.gz
   migration ledger is up to date (version 96, 17 entries)
   Once v96 has been published, the dispatcher treats different bytes as a conflict and exits before migration (from the code; I ran the publishing step, not a whole dispatcher) and before any scheduled task starts. I used the branch’s publishing code against a private NATS 2.11.4 server, with the committed archive first and then the regenerated one:
   first release: published OK
   same release restarted: published OK
   next release, same v96: ERROR ontology archive v96 conflicts with the published archive; use a new schema version
   bucket replicas = 1 (config asked streams for 3)
   Restarting doesn’t clear it. Indexing dispatch stays down until you roll back, ship a new version or delete the stored key. A staging environment hits the same thing if a branch amends its version after being deployed there.
3. The “durable” bucket has one replica
   Worth fixing, doesn’t block. The runbook tells production to run streams with stream_replicas: 3. The archive bucket uses the default KV settings, which ignore that. The probe above set 3 and NATS reported the bucket at the value on its last line. Losing that one NATS node’s disk loses every archive from earlier releases, and the dispatcher only republishes its own. The bucket helper is older code, but until now it held only locks and progress, which can be rebuilt.
   The fix is to pass a replica count through KvBucketConfig, which is currently an empty struct (crates/nats-client/src/kv_types.rs).
4. Check the dispatcher can write to a temp directory
   A question for whoever owns the Helm chart. Reading the archive unpacks it into a temp directory, even at dispatcher startup. Every other temp-directory use I found in the server is for indexing code repositories, which the dispatcher doesn’t do. If its pod has a read-only root filesystem and no /tmp volume, it will fail at boot. The chart lives in another repository, so I couldn’t check. Unpacking in memory would remove the question.
   What I checked
   The 10 new archive unit tests pass.
   The committed v96.tar.gz matches the current ontology: the branch’s ledger check passes untouched.
   Publishing happens before migration, identical restarts succeed, and a bad archive stops the dispatcher before it touches tables. I read this in the code and saw the restart case succeed on NATS.
   Serving is unaffected: only the dispatcher mode reads the archive.
   Not run: the six new Docker integration tests (no Docker here), a full gkg-server build, clippy, and the rest of the test suite. Rely on the pipeline for those.
   Remove the test entry I left in another NATS server?
   My first conflict test reached a NATS server that was already running on this machine at 127.0.0.1:14222, because my own had failed to start on that port. I don’t know whose it is; it runs outside my sandbox. Its orbit_ontology_archives bucket was already there, with entries that aren’t mine. My run added key 96 at 11:34:36 UTC and re-applied the bucket’s default settings. If someone publishes a different v96 there, they’ll get a conflict error. The results on this page come from a second run on a private server.
   If you pick removal, I’ll delete key 96 only, after checking it is still the entry I wrote.
   Leave it there
   Remove key 96
   Whole patch

### The terminal shows the page's address, 1286 s

### In the chat, 1289 s

I recommend not merging this today. An ontology edit that needs no schema bump, even just a comment, now fails the build, and the commands the errors suggest don't fix it. If someone deletes and regenerates the archive to get past that, the ledger check passes. Once v96 has been published, though, the dispatcher will refuse to start in production. I reproduced the failed check and the publishing conflict with the branch's own code.

The review is here: http://127.0.0.1:42797/…/?t=…

The page asks you two things:

- **What to do with the branch:** merge as is, or pick one of two fixes. I recommend letting these edits refresh the archive. If you pick a fix, I'll make it with tests and leave it uncommitted.
- **A test entry I left behind:** my first test accidentally wrote one entry to a NATS server already running on this machine at port 14222. I don't know whose it is, so I haven't removed it. The results on the page come from a rerun on a private server.

**Not run:** the new Docker integration tests (there's no Docker here), a full server build, clippy and the rest of the test suite. Check that the pipeline is green for those. The 10 new archive unit tests pass, and your repository is unchanged.
