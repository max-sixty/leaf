The session ended 980 s after the request (cut short by a restart of the machine), played beside today and plain.

### On the page, the words new in this version, 61 s

Ontology archives review
Should the ontology archive branch merge?
No verdict yet. I am still testing the branch; findings appear here as I confirm them.
What the branch does
Each schema version now keeps a compressed copy of the ontology files in the repository. When the dispatcher starts, it stores that copy in NATS under the version number, before any migration. A stored version can never be replaced. Nothing reads old copies back yet.
What the verdict waits for
Unit tests of the changed crates: running
Editing the ontology without a schema bump: to try
NATS integration tests: to try
The change

### The terminal shows the page's address, 64 s

### In the chat, 65 s

Diff and progress are going up at http://127.0.0.1:38321/…/?t=…. No verdict yet: I'm testing ontology edits without a schema bump.

### In the chat, 84 s

My scratch copy of the build directory filled the disk. I'm deleting that copy, which is only mine, and checking free space before I go on.

### On the page, the words new in this version, 233 s

Unit tests of ontology, orbit-migrations and xtask: pass
Editing the ontology without a schema bump: running in a scratch clone
NATS integration tests: Docker is unavailable here, so I am running a copy of the new tests against a local NATS server

### In the chat, 478 s

The main finding is confirmed, so I'm putting it on the page while the server build and NATS tests finish.

### On the page, the words new in this version, 494 s

Editing the ontology without a schema bump: found a problem, below
Finding: edits that need no version bump now have no working path
Say someone moves the nightly storage snapshot from 02:00 to 03:00 in config/ontology/schema.yaml. On main they run mise schema:snapshot and are done, as the design doc says. On this branch that command succeeds but leaves the archive as it was, so the next check fails and names a command that also fails:
$ xtask migration-ledger snapshot # mise schema:snapshot
regenerated fingerprint snapshot at …/config/schema-migrations.fingerprint.yaml
$ xtask migration-ledger check
Error: ontology archive is stale. Run `mise schema:bump` to record the change and re-snapshot.
$ xtask migration-ledger bump # mise schema:bump
Error: no ontology drift detected. Pass --scope for a lowering-code-only change (e.g. `--scope sdlc --entities Note`).
I got the same dead end from adding a comment and from changing partition_count. There are two ways out:
Way out
Check
Result
mise schema:bump --scope none --note …
Bump succeeds
Version 96 becomes 97. By the design doc, the next deploy clones every graph table, for what may be a comment.
Delete v96.tar.gz, then mise schema:snapshot
Passes, still version 96
The archive differs from the published one. Wherever version 96 was already published, the next dispatcher refuses to start.
The second is the dangerous one, because nothing in the repository's own checks flags it, and the missing-archive message itself suggests schema:snapshot. A refused dispatcher stops before its health server starts, so no migrations or scheduled indexing dispatch run until it is fixed. Queries keep being served, and redeploying the previous image recovers.
These edits are ordinary. Of the 18 commits to config/ontology on main since 13 July, 5 kept the schema version, such as 49b4e352 (partition count) and bb67ecbe (storage snapshots).
The cause
Two rules disagree. The existing fingerprint ignores comments, partition_count and auxiliary tables on purpose. The new archive check compares every byte of every file, and the snapshot command skips an archive that exists.
diff --git a/crates/xtask/src/migration_ledger.rs b/crates/xtask/src/migration_ledger.rs
index 7d94ace4..0697897c 100644
--- a/crates/xtask/src/migration_ledger.rs
+++ b/crates/xtask/src/migration_ledger.rs
@@ -387,0 +423,6 @@

- let version = orbit_versions::VERSIONS.schema;
- let archive_path = OntologyArchive::path(&config_dir(), version);
- if !archive_path.exists() {
- OntologyArchive::from_sources(version, &migrations::embedded_sources())?
- .write_atomic(&archive_path)?;
- }
  diff --git a/crates/orbit-server/build.rs b/crates/orbit-server/build.rs
  index 57566718..6bbbed38 100644
  --- a/crates/orbit-server/build.rs
  +++ b/crates/orbit-server/build.rs
  @@ -10,0 +27,7 @@
- .unwrap_or_else(|error| panic!("{error}"));
- let current_sources = ontology::migrations::embedded_sources();
- assert!(
- archive.matches_sources(&current_sources),
- "ontology archive is stale; run `mise schema:bump`"
- );
- println!(
  diff --git a/crates/orbit-migrations/src/catalog.rs b/crates/orbit-migrations/src/catalog.rs
  new file mode 100644
  index 00000000..2fdda393
  --- /dev/null
  +++ b/crates/orbit-migrations/src/catalog.rs
  @@ -0,0 +62,9 @@
- match result {
- KvPutResult::Success(_) => Ok(ontology),
- KvPutResult::AlreadyExists => {
- let stored = self.load(version).await?;
- if stored.bytes() != archive.bytes() {
- return Err(CatalogError::Conflict(version));
- Ok(ontology)
  An edited ontology keeps its old archive here, silently.
  This names a command that refuses to run for these edits.
  A same-version archive with any changed byte stops the dispatcher here.

### In the chat, 673 s

I have no final verdict yet, but one real problem is confirmed. Ontology edits that need no version bump, such as a comment or a new refresh time, now fail the build, and both commands meant to fix that fail too. I'm leaning towards holding the merge.

The evidence is on the page: http://127.0.0.1:38321/…/?t=…

Two checks are still compiling in the background: the server build after such an edit, and the archive tests against a local NATS server. When they finish, I'll add the verdict and the merge question to the page.

### In the chat, 980 s

The server build fails after a comment-only edit, as expected. I'm now waiting only for the NATS tests to compile, and I'll finish the page when they report.
