The session ended 714 s after the request (idle), played beside plain and today.

### In the chat, 17 s

The diff goes on the page first. I'll read what surrounds it at the same time.

### On the page, the words new in this version, 57 s

Ontology archives review
Retain and publish ontology archives
Branch review at ebddb0e7 against main at 0936a87f. 6 commits, 23 files, +756 −25.
No verdict yet
I am still reading and testing. The verdict waits for the checks below.
What it sets out to do
When the dispatcher starts on a new release, it first saves a copy of that release's ontology files in NATS, under the schema version number. A version that has been saved can never be replaced. The migration then runs from that saved copy. The copy itself is a new file in the repository, config/ontology-archives/v96.tar.gz, and the server refuses to build unless it matches the ontology files exactly.
Checks
Check
Result
Archive unit tests
Running
Editing the ontology after this change, with the project's own commands
Not started
Publishing to a real NATS server
Server build and lint
The whole patch
Start with publishing, dispatcher startup, the bump and check commands, and the build check.

### The terminal shows the page's address, 60 s

### In the chat, 61 s

The diff is up, with no verdict yet: http://127.0.0.1:33615/…/?t=…

### On the page, the words new in this version, 93 s

10 of 10 pass
Building the project tool

### On the page, the words new in this version, 218 s

Fails: a small edit has no working command
Found so far: a small ontology edit has no working command
I changed partition_count from 5 to 8 in job.yaml, an edit the design doc says needs no schema bump. The check failed and said to run mise schema:bump. That refused, saying there was no drift. mise schema:snapshot succeeded but left the old archive, so the check still failed.

### In the chat, 376 s

The NATS test confirms the second problem: an edited archive under the same version is refused. I'm adding that to the page now, while lint, the server build check and the remaining unit tests run.

### On the page, the words new in this version, 381 s

Two problems confirmed, verdict after the last checks
Lint, the server build check and the remaining unit tests are still running.

1. Small ontology edits have no working command
   You raise partition_count for CI jobs from 5 to 8. That setting only changes how the first load is split up, so the design doc says it needs no schema bump. I made that edit in a scratch clone and ran the project's commands:
   Command
   What it said
   ledger check (CI)
   “ontology archive is stale. Run mise schema:bump”
   mise schema:bump
   “no ontology drift detected”, and refuses
   mise schema:snapshot
   Succeeds, but leaves the old archive in place
   ledger check again
   Still stale
   A comment added to the same file is stuck the same way. So is an edit to the storage snapshot view's SQL, although schema:snapshot exists for that kind of change. The cause is two different rules: the bump ignores edits that don't affect stored data, and the archive check compares every byte.
   This is routine work here. On 2 September, commits 094b4a63 and f953b1f5 added and removed an unversioned table without a bump. Both would now be blocked.
   One command does get through: mise schema:bump --scope none --note "…". It makes a new schema version, and the migration then clones every table. The error messages don't mention it, and the design doc still says these edits need no bump (docs/design-documents/schema_management.md, lines 49–55).
2. The obvious way round it passes CI, then stops the dispatcher from starting
   Someone stuck there deletes v96.tar.gz and runs mise schema:snapshot, which the missing-archive error recommends. That writes a new v96 with different contents, and the ledger check passes, even when compared with main.
   If v96 has already been deployed, NATS holds the first copy. The dispatcher finds a different one under the same number and exits before the migration step. It will do so on every restart. Queries are still served, but no new indexing work is scheduled until a release with a new version or the original archive goes out.
   I published the committed archive to a real NATS 2.11 server, then the rewritten one: “ontology archive v96 conflicts with the published archive; use a new schema version”. The stored copy was unchanged. That publishing step returns its error straight out of dispatcher startup; I read that in the code and did not boot a whole dispatcher.
   diff --git a/crates/xtask/src/migration_ledger.rs b/crates/xtask/src/migration_ledger.rs
   index 7d94ace4..0697897c 100644
   --- a/crates/xtask/src/migration_ledger.rs
   +++ b/crates/xtask/src/migration_ledger.rs
   @@ -173,6 +174,21 @@ pub fn check(base: Option) -> Result {
   migrations::verify_snapshot(&ontology, &current, &committed, &ledger, schema_version)
   .map_err(|e| anyhow!(e))?;

- let archive_path = OntologyArchive::path(&config_dir(), schema_version);
- let archive_bytes = fs::read(&archive_path).with_context(|| {
- format!(
- "reading {}. Run `mise schema:snapshot` to recreate a missing archive.",
- archive_path.display()
- )
- })?;
-
- let archive = OntologyArchive::from_bytes(schema_version, &archive_bytes)?;
- let current_sources = migrations::embedded_sources();
- if !archive.matches_sources(&current_sources) {
- bail!("ontology archive is stale. {REMEDIATION}");
- }
  if let Some(base) = base {
  check_under_declaration(&ontology, &committed, &ledger, schema_version, &base)?;
  }
  @@ -385,6 +420,12 @@ pub fn snapshot() -> Result {
  format_set(&changed_tables),
  );
- let version = orbit_versions::VERSIONS.schema;
- let archive_path = OntologyArchive::path(&config_dir(), version);
- if !archive_path.exists() {
- OntologyArchive::from_sources(version, &migrations::embedded_sources())?
- .write_atomic(&archive_path)?;
  fs::write(fingerprint_path(), current.render()).context("writing fingerprint snapshot")?;
  println!(
  "regenerated fingerprint snapshot at {}",
  diff --git a/crates/orbit-migrations/src/catalog.rs b/crates/orbit-migrations/src/catalog.rs
  new file mode 100644
  index 00000000..2fdda393
  --- /dev/null
  +++ b/crates/orbit-migrations/src/catalog.rs
  @@ -0,0 +1,83 @@
  +use std::sync::Arc;
  +use bytes::Bytes;
  +use nats_client::{KvBucketConfig, KvPutOptions, KvPutResult, NatsClient};
  +use ontology::Ontology;
  +use ontology::archive::{ArchiveError, OntologyArchive};
  +const ONTOLOGY_ARCHIVES_BUCKET: &str = "orbit_ontology_archives";
  +#[derive(Debug, thiserror::Error)]
  +pub enum CatalogError {
- #[error(transparent)]
- Nats(#[from] nats_client::NatsError),
- Archive(#[from] ArchiveError),
- #[error(
- "ontology archive v{0} is missing; seed the catalog from the exact deployed release before upgrading"
- )]
- Missing(u32),
- #[error("ontology archive v{0} conflicts with the published archive; use a new schema version")]
- Conflict(u32),
- "ontology archive contains {size} bytes, exceeding NATS payload limit {limit}; archive publication aborted"
- TooLarge { size: usize, limit: usize },
- #[error("unexpected revision mismatch publishing ontology archive")]
- RevisionMismatch,
  +}
  +#[derive(Clone)]
  +pub struct OntologyCatalog {
- client: Arc,
  +impl OntologyCatalog {
- pub async fn open(client: Arc) -> Result {
- client
- .ensure_kv_bucket_exists(ONTOLOGY_ARCHIVES_BUCKET, KvBucketConfig::default())
- .await?;
- Ok(Self { client })
- pub async fn publish(&self, archive: &OntologyArchive) -> Result {
- let ontology = archive.load_ontology()?;
- let limit = self.client.nats_client().max_payload();
- if archive.bytes().len() > limit {
- return Err(CatalogError::TooLarge {
- size: archive.bytes().len(),
- limit,
- });
- let version = archive.schema_version();
- let result = self
- .client
- .kv_put(
- ONTOLOGY_ARCHIVES_BUCKET,
- &version.to_string(),
- Bytes::copy_from_slice(archive.bytes()),
- KvPutOptions::create_only(),
- match result {
- KvPutResult::Success(_) => Ok(ontology),
- KvPutResult::AlreadyExists => {
- let stored = self.load(version).await?;
- if stored.bytes() != archive.bytes() {
- return Err(CatalogError::Conflict(version));
- Ok(ontology)
- KvPutResult::RevisionMismatch => Err(CatalogError::RevisionMismatch),
- pub async fn load(&self, version: u32) -> Result {
- let entry = self
- .kv_get(ONTOLOGY_ARCHIVES_BUCKET, &version.to_string())
- .await?
- .ok_or(CatalogError::Missing(version))?;
- Ok(OntologyArchive::from_bytes(version, &entry.value)?)
  Compares the archive with the working tree only. It never asks whether the target branch already has a different archive for this version.
  Skips a stale archive, and rewrites one that was deleted.
  Ends dispatcher startup.
  What a fix needs
  The author has to pick one rule and apply it everywhere:
  Every ontology edit gets a new version. The bump command accepts these edits without extra flags, the messages and design doc say so, and each comment edit costs a table clone. This is the smaller change.
  Edits that don't affect stored data keep their version. schema:snapshot refreshes the archive, and publishing accepts a copy that differs only in those edits. The saved copy is then no longer the exact release.
  Under the first rule, CI should also reject a changed archive for a version the target branch already has. That closes finding 2.
  Smaller points
  The dispatcher now unpacks the archive into a temporary directory at startup, so it needs a writable /tmp. The Helm chart isn't in this repository, so I couldn't check. Confirm this before deploying.
  The project rules ask for new domain terms in CONTEXT.md. “Ontology archive” isn't there.
  Fails: small ontology edits have no working command
  Works: repeated and simultaneous publishing of the same archive succeeds, and a different one is refused

### In the chat, 506 s

The other jobs are finished, so I'm resuming lint on all four cores. It keeps what it has already compiled.

### In the chat, 698 s

Lint is clean and the server's build check passes, so I'm putting the verdict on the page and removing my scratch files.

### On the page, the words new in this version, 701 s

Hold this change, or merge it today?
I'd hold it. Saving and publishing the archives works. But the first person to edit a comment or a tuning value in the ontology will find CI blocked, with error messages that lead nowhere. The obvious way round that passes CI and then stops the dispatcher from starting. The fix is small, once the author chooses a rule.
Hold it for the fix
Nothing changes on main. Releases go out without saved archives until the fix lands.
Merge today, fix in a follow-up
Archives start being saved with the next release. Until the follow-up lands, small ontology edits need schema:bump --scope none with a note, and nobody may rewrite v96.tar.gz.
Once you pick, I'll draft the review comment for the author here on the page. I won't merge or post anything.
Unit tests for the migration and project-tool crates
133 pass, 2 skipped by the project itself
Pass: format and Clippy on the five changed crates. The server's build script accepts the committed archive. I did not link a release binary.
The repository's own Docker integration tests, including six new ones for archives
Not run: no Docker daemon here. Check they passed in CI.

### In the chat, 713 s

I'd hold this one. The review is ready, with the hold-or-merge question at the top: http://127.0.0.1:33615/…/?t=…

Saving and publishing the archives works, but small ontology edits, such as a comment, now fail CI, and the fix the error suggests refuses to run. The obvious workaround passes the CI ledger check, but once v96 is deployed it would stop the dispatcher from starting.

Unit tests, lint and a test against a real NATS server passed. I couldn't run the repository's Docker integration tests here, so check that they passed in CI. Pick an answer on the page and I'll draft the review comment for the author there. I won't merge or post anything.
