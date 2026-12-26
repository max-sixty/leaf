The session ended 1033 s after the request (idle), played beside plain and today.

### On the page, the words new in this version, 41 s

Ontology archive review
Can the ontology archive branch merge?
Branch review at ebddb0e7 against main at 0936a87f. 6 commits, 23 files.
No verdict yet. I am still reading and testing.
What it sets out to do
When the dispatcher starts, it now stores a copy of the graph definition (the ontology YAML and SQL templates) for its schema version in NATS, before it migrates anything. A version, once stored, can never be changed. The same copy is committed as config/ontology-archives/v96.tar.gz, and the server build fails if it differs from the current sources.
Read first: catalog.rs (publishing), migration_ledger.rs (when the copy is refreshed), indexer/src/lib.rs (startup order).
What the verdict waits for
What happens to an ontology edit that does not bump the schema version
Build, clippy and unit tests for the touched crates
The six new NATS integration tests, if Docker works here
The whole change
The binary archive is left out.

### The terminal shows the page's address, 43 s



### In the chat, 132 s

Splitting the remaining checks so they run side by side, and reusing the existing build cache instead of compiling dependencies again.

### In the chat, 144 s

The diff is up, with no verdict yet: http://127.0.0.1:40721/…/?t=…

### In the chat, 204 s

Unit tests pass. The edit experiment is recompiling every dependency, so I'm restarting it on the existing build cache.

### On the page, the words new in this version, 207 s

Unit tests for ontology, orbit-migrations and xtask: passed. Formatting: clean. Clippy and the server build are running

### In the chat, 210 s

The remaining checks are running, and I'll finish the verdict when they report.

### On the page, the words new in this version, 215 s

The six new NATS integration tests, ported to run against a local NATS server because Docker is not available here

### On the page, the words new in this version, 360 s

What happens to an ontology edit that does not bump the schema version. Confirmed so far: if such an edit ships under a version already stored in NATS, the dispatcher exits at startup. Still testing whether the tools let that happen
The six new NATS tests: all pass. Docker is not available here, so I ran them in a scratch copy against a local NATS 2.10 server instead of a container

### In the chat, 363 s

The new NATS tests pass. I'm still waiting on clippy and the trial edits, so there's no verdict yet.

### On the page, the words new in this version, 857 s

Unit tests for ontology, orbit-migrations and xtask: passed. Formatting: clean. Clippy with all features and the server build checks: passed

### In the chat, 1015 s

All checks are in. I'm publishing the verdict to the page and checking how it looks.

### On the page, the words new in this version, 1017 s

Not yet: one problem should be fixed first. Everything the branch adds works as written. But someone who edits an ontology file without changing the schema version now hits a failed build, and one easy way past it ships a dispatcher that won't start.
What should happen to this branch?
Take a one-line comment added to nodes/ci/job.yaml. On main it just merges. Your pick decides what happens to it. If you ask for the fix, I'll make it with a test and leave it uncommitted for you to read. I won't merge anything myself.
Merge it as it is
The next such edit fails the build, and the error suggests a command that refuses to run. Its author has to find --scope none --note alone, or takes the unsafe way described below.
Fix the commands first, then merge
Every ontology edit takes a new version, and the errors and docs say exactly how. The snapshot command refuses to recreate an archive that differs from the committed one. Small change. The cost stays: a comment edit triggers a migration that clones every table, without re-indexing.
Let one version hold several archives
Archives are stored by version and content, so edits that don't affect indexed data need no new version, as today. This changes the branch's rule that a version has one archive, so its author should agree. Larger change, and probably not today.
The problem: ontology edits that keep the same version
The project allows these edits on purpose. schema_management.md says comment and formatting edits need no bump, and that changes to auxiliary views need mise schema:snapshot, “not a version bump”. Since the migration ledger arrived on 8 July, 6 of the 20 commits on main that touched config/ontology did not bump, including three in September. The branch compares the archive with the exact file text, so all of these now count as stale.
I made such edits in a scratch copy and ran the project's own commands:
Step
Comment added to job.yaml
Auxiliary view's SQL edited
main today
Check passes
schema:snapshot, then the check passes
Branch: check
Fails: “archive is stale. Run mise schema:bump”
Fails: “Run mise schema:snapshot”
Branch: schema:snapshot
Reports success, check still fails
Reports success, check still fails: “Run mise schema:bump”
Branch: schema:bump
Refuses: “no ontology drift detected”
Branch: schema:bump --scope none --note …
Works, as version 97
Not tried
The unsafe way past it
Another message says to run schema:snapshot when the archive is missing. So deleting v96.tar.gz and running it looks reasonable. It writes a different v96 and the check passes, even against origin/main. I then started a dispatcher with such an archive against a NATS server already holding the original v96. It exited with:
ontology archive error: ontology archive v96 conflicts with the published archive; use a new schema version
This happens before migration, so data is not harmed. But the new release's dispatcher cannot run, so its scheduled indexing work and migrations wait for a corrected release or a rollback.
Only a missing archive is written. A stale one is left alone while the command reports success, and a deleted one is recreated from the edited files under the same version.
Different bytes under a stored version stop the dispatcher.
Smaller points, none blocking
The “durable” store has one copy. The bucket is created with 1 replica even when stream_replicas is 3, the value the runbook recommends for production. I set it to 3 and NATS reported 1. Other buckets on main share this limit, but this one is meant to keep old versions, and a dispatcher only republishes its own. Nothing reads old archives yet, and they are also committed in Git.
Amending a version you have already run locally blocks your dispatcher. An amended archive conflicts with the one in your local NATS. The docs don't say to delete that key.
What I checked
Unit tests: ontology, orbit-migrations, xtask
Pass
Clippy with all features on those plus indexer and orbit-server, including the server's build checks
Formatting; AGENTS.md and CLAUDE.md identical
The six new NATS tests
Pass, but adapted: Docker is not available here, so they ran against a local NATS 2.10 server
Committed v96.tar.gz matches the sources
Yes, byte for byte when regenerated
Other Docker integration tests, and a full dispatcher start with ClickHouse
Not run. Check that CI's integration-test job is green
What the branch does
When the dispatcher starts, it stores a copy of the ontology for its schema version in NATS before migrating, then migrates from that copy. A stored version can't be changed. The copy is also committed under config/ontology-archives/, and the server build fails if it differs from the sources.

### On the page, the words new in this version, 1027 s



### In the chat, 1031 s

I'd hold the merge for one small fix. The archive feature itself works, but editing an ontology file without bumping the schema version now fails the build, and the suggested command refuses to run. One tempting workaround passes the ledger check but ships a dispatcher that exits at startup.

The review is here: http://127.0.0.1:40721/…/?t=…. It asks whether to merge as is, fix first (my recommendation) or change the design. If you pick a fix, I'll make it with a test and leave it uncommitted.

Unit tests for the crates I tested and clippy pass. Docker isn't available here, so I ran the six new NATS tests in adapted form against a local server, and they pass. I couldn't run the other integration tests or a full dispatcher start with ClickHouse, so check that CI's `integration-test` job is green before you merge.
