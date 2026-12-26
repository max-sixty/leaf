### Person, 0 s after the request

Review the change on this branch against main. I have to decide today whether to merge it.

### Agent, 38 s after the request

The archive-exactness check looks stricter than the drift rules it sits beside. I'll reproduce that in a scratch copy and check the deployment assumptions.

### Agent, 87 s after the request

I'll build `xtask` once, without debug info to save time. While that runs, I'll check how often past ontology edits skipped a schema bump.

### Agent, 170 s after the request

Now the reproduction. Each scenario starts from a clean scratch clone.

### Agent, 186 s after the request

These results don't count yet: the binary embeds the ontology at compile time, so my edits never reached it. I'll rebuild for each scenario, as `cargo xtask` would.

### Agent, 220 s after the request

Confirmed after rebuilding. Next I'll run the unit tests and compile the server, whose build script contains the new check, along with the integration tests.

### Agent, 430 s after the request

**Don't merge this yet.** The archive code works, but it breaks ontology edits that don't need a schema bump. The easiest way around that passes CI, then stops the dispatcher from starting once deployed.

## Blocker: ontology edits that don't need a schema bump

The project deliberately allows some ontology edits without a bump: comments, formatting, `partition_count`, unversioned tables and refreshable view SQL. `schema_management.md` says so for comments, formatting and the auxiliary objects. This branch instead requires the archive to match the ontology sources byte for byte (`crates/orbit-server/build.rs:29`, `crates/xtask/src/migration_ledger.rs:197`).

I reproduced this in a scratch clone with a comment plus `partition_count` edit, and separately with a refreshable view SQL edit:

| Step | Result |
|---|---|
| `check` | Fails: "archive is stale. Run `mise schema:bump`" (for the view edit, after the usual snapshot) |
| `schema:bump` | Fails: "no ontology drift detected" |
| `schema:snapshot` | Succeeds, but leaves the stale archive in place |
| `check` again | Still fails; the server build has the same check |

There are two ways out:
- **Delete the archive and re-run `schema:snapshot`.** For the comment and `partition_count` edit, `check --base` then passes with a different v96 archive. Any environment that already published v96 will hit `CatalogError::Conflict`, and `run_dispatcher` exits before migration and before its health server starts (`crates/indexer/src/lib.rs:251`). I traced this step in the code; the branch's own integration test expects the same conflict error.
- **Run `schema:bump --scope none --note …`.** This is safe, but it turns a comment edit into a new schema version that clones every table.

This will come up often: **7 of the last 21 merges to `main` that touched the ontology kept the same schema version**, three of them in September.

**Suggested fix (both parts are needed):**
1. Make `schema:snapshot` refresh the archive. It already refuses versioned drift.
2. Make `publish` accept different bytes for the same version when the versioned fingerprints match, and reject only real versioned differences. Rolling back to an older release on the same version must also work.

Add tests for both; the new `bump`, `snapshot` and `check` archive logic in `xtask` has none.

## Should fix: archives aren't replicated
The docs call the NATS bucket durable, but it is always created with one replica, ignoring `stream_replicas` (the config recommends 3 for production). On a NATS cluster, losing that one node's storage loses the older archives, and the dispatcher only republishes the current one. The branch's first commit set replicas correctly, and `4c6ec695` removed it. Nothing reads old archives yet, so this isn't urgent, but it undermines the feature's purpose.

## Confirm before deploying
- **Shared NATS:** the last commit also stopped separating the bucket by graph database. If two environments share a NATS account, they now share archives and can conflict with each other.
- **Temp directory:** the dispatcher now needs a writable temp directory at startup, because it unpacks the archive to disk. Check this if its container has a read-only root filesystem.

## What I checked
- **Passing:** unit tests for `ontology`, `orbit-migrations` and `xtask`, formatting, and Clippy with warnings as errors on the affected crates, including the server build script and integration test code.
- **Archive contents:** the committed v96 archive matches the current ontology exactly.
- **Not run:** the integration tests, including the six new NATS ones, because Docker isn't available here. Make sure that CI job is green before merging.

If you have to merge today, the blocker fix looks small and contained. I can write it, with tests, if you'd like.

### Person, 440 s after the request

Thanks, clear. Three things before I decide.
1. Why does publish load the stored archive again when the key already exists? Looks redundant, we just tried to write it.
2. What happens if two dispatchers start at the same time during a rollout? Same version on both, and also old release next to new.
3. The blocker: you say deleting the archive and re-snapshotting ends in a Conflict and the dispatcher dying at startup, but you only traced it. How sure are you, and what would I actually see in prod: crash loop, does indexing stop, does the old pod keep going?

### Agent, 443 s after the request

I'll check the migration and startup paths for 2 and 3, and see whether I can run the conflict for real instead of tracing it.

### Agent, 477 s after the request

The harness file wasn't created because `crates/indexer/tests` doesn't exist. I'll redo that, and also fetch the Helm chart the e2e setup pins, since it decides what happens to the old pod.

### Agent, 771 s after the request

The conflict reproduces. Now the chart's dispatcher deployment.

### Agent, 780 s after the request

This matters more than anything so far: the chart gives the dispatcher a read-only root filesystem, and I see no `/tmp` mount. I'll verify that before relying on it, against the newest chart too.

### Agent, 791 s after the request

The `/tmp` mount is missing in both the pinned and the latest chart, and on `main` the dispatcher never used temp files. I'll run the archive code under a read-only root to see what happens.

### Agent, 845 s after the request

**The decision is still don't merge, and checking your third question turned up a worse problem: with the standard Helm chart, this branch would crash the dispatcher on its first deploy, with no ontology edit involved.**

## New blocker: the dispatcher can't write to `/tmp`
At startup the dispatcher unpacks the archive into a temp directory (`archive.rs:89`). The chart gives it a read-only root filesystem and, unlike the indexer, no `/tmp` mount. That's true in both the version your e2e setup pins (1.7.0) and the latest (3.0.0).

I ran the archive code under a read-only root and it failed with `Read-only file system`; adding a writable `/tmp` fixed it. I had listed this as something to confirm, but it's a blocker unless your production deployment adds that mount.

The best fix is to read the archive in memory. A chart change would also work, but would have to ship first.

## 1. Why `publish` loads the stored archive again
The read is needed. A failed create only says the key exists, not what it holds. `publish` has to tell a normal restart (same bytes, fine) from a conflict (different bytes), and every restart on the same version takes this path.

Unpacking the stored copy is redundant, though: comparing the raw bytes first would do. The blocker fix would then only unpack when they differ.

## 2. Two dispatchers at once
The chart runs one replica with `Recreate`, so a normal rollout has no overlap. If they do overlap, this is what I saw against a real NATS server:

| Case | Result |
|---|---|
| Same version, same archive | Both succeed (20/20 races) |
| Same version, different archive | First one wins, the other exits (20/20) |
| Different versions | Both succeed, under separate keys |

With different versions, the existing migration lock serializes the schema work. An old dispatcher that restarts after the new version is active will roll the schema back, but `main` already does that by design.

## 3. How sure I am, and what you'd see
**I'm now certain about the conflict.** I ran the real `run_dispatcher` against NATS: it exits in about 0.2 seconds with `ontology archive v96 conflicts with the published archive`, and again on restart. I haven't run it in Kubernetes; the rest comes from the chart and code:

- **Crash loop:** yes, `CrashLoopBackOff`, and it won't recover by itself.
- **Old pod:** it doesn't keep going. `Recreate` stops it before the new one starts, so you have no dispatcher.
- **Indexing:** indexers finish what's queued, then get no new work. Migrations, cleanup and namespace deletion scheduling stop too.
- **Queries:** they keep working on increasingly stale data.
- **Recovery:** for the conflict, redeploy the previous image, whose archive still matches. For the `/tmp` crash, go back to a release without this change or add the mount.

## Before merging
1. Read archives in memory.
2. Fix `schema:snapshot` and `publish` as described in my review.
3. Get the Docker integration tests green, though they won't catch the `/tmp` problem.

I can make the first two changes now, with tests. If this can't wait, hold this branch and ship the rest of the release without it: nothing reads the old archives yet.

### Person, 869 s after the request

Good catch on /tmp, that's the one that would have paged me on day one. Please fix that one on this branch: dispatcher must start with a read-only root and no /tmp, so read the archive in memory. Keep validation as strict as it is now, add tests, and prove it under a read-only root like you did before. Leave the snapshot/publish conflict finding alone for now, just this. Don't push anything.

### Agent, 874 s after the request

I'll start with what the current extractor enforces, so the in-memory version loses none of it.

### Agent, 1314 s after the request

All green. Now I'll build the fixed server binary and fetch NATS alongside, so I can start the real dispatcher under a read-only root, before and after the fix.

### Agent, 1571 s after the request

**The `/tmp` crash is fixed: the dispatcher now starts with a read-only root and no writable `/tmp`.** The changes are uncommitted in your working tree, and nothing is pushed.

## Proof
I ran the real server binary in dispatcher mode as the chart's user (65532), with a read-only filesystem and a real NATS server:

| | Before | After |
|---|---|---|
| Startup | Exits with code 1: `Read-only file system … /tmp/.tmpzlA5rW` | Keeps running |
| `/live` and `/ready` | No response | 200 and 200 |
| Archive in NATS | Never published | Published, identical to the committed file |
| Restart on the same version | – | Starts fine |

ClickHouse was a stub that returned empty results, so this proves startup, not a real migration. I also haven't run it in Kubernetes.

## What changed
- **`crates/utils/src/archive.rs`**: a new `read_tar_gz` reads the archive in memory. It shares its path checks with the existing extractor, so I moved those into common helpers. Code indexing uses that extractor too; its behavior is meant to be unchanged, and its existing tests pass.
- **`crates/ontology/src/archive.rs`**: loading an archive now uses the new reader.
- **`schema_management.md`**: one line saying the dispatcher needs no writable filesystem.

## Validation
The size and file-count limits, path traversal, manifest, version and UTF-8 content checks all still apply. There are two edge-case differences:
- **Non-UTF-8 file names** are now rejected explicitly; before, they only failed because the disk read missed.
- **Names the filesystem can't store** (such as over 255 characters) used to be skipped with a warning and are now kept. For the bundled archive, the build's exact-match check would still catch any unexpected file.

## Tests
I added eight tests. One compares the in-memory result with disk extraction, and another loads an archive with no usable temp directory. I put the temp directory back temporarily to confirm that second one fails.

All `orbit-utils` and `ontology` tests pass, as do formatting and Clippy on the affected crates. The Docker integration tests and the docs linters still need to run in CI.

## Merge decision
This clears the day-one crash, but **the snapshot/publish conflict is still there**. If you merge before fixing it, any ontology edit without a schema bump will fail the build. Until then, use `mise schema:bump --scope none --note "…"` for those edits, and don't delete and re-snapshot an archive that has already been deployed.

### Person, 1640 s after the request

Nice proof. Commit it on the branch (no push), then show me the diffstat and the read_tar_gz function plus the changed bit in ontology/src/archive.rs so I can read it myself.

### Agent, 1657 s after the request

Committed on `review` as `e90f3ab4`, not pushed.

```
 crates/ontology/src/archive.rs             |  63 ++++++--
 crates/utils/src/archive.rs                | 246 +++++++++++++++++++++++++----
 docs/design-documents/schema_management.md |   1 +
 3 files changed, 267 insertions(+), 43 deletions(-)
```

## `read_tar_gz` (`crates/utils/src/archive.rs:155`)

```rust
/// Read a gzipped tar into memory, keyed by path under the archive root. Applies
/// the same path checks and `hooks` as [`extract_tar_gz`] but never touches the
/// filesystem, so it works where nothing is writable. Only loaded regular files
/// are returned; `hooks` must cap the total size, since it is all held at once.
pub fn read_tar_gz<R: Read, H: FileStreamHooks>(
    reader: R,
    hooks: &mut H,
) -> Result<BTreeMap<String, Vec<u8>>, StreamError> {
    let mut archive = tar::Archive::new(GzDecoder::new(reader));
    let mut archive_root: Option<OsString> = None;
    let mut files = BTreeMap::new();
    let mut any_entry_seen = false;

    for entry in archive.entries()? {
        let mut entry = classify_entry_error(entry, any_entry_seen)?;
        any_entry_seen = true;

        // PAX metadata must not be mistaken for the archive root.
        let entry_type = entry.header().entry_type();
        if entry_type == tar::EntryType::XGlobalHeader || entry_type == tar::EntryType::XHeader {
            continue;
        }

        let entry_path = entry.path()?;
        let Some(relative_path) = resolve_entry_path(&entry_path, &mut archive_root)? else {
            continue;
        };
        if entry_type != tar::EntryType::Regular {
            continue;
        }

        let mut meta = FileInventoryEntry {
            path: utf8_entry_path(&relative_path)?,
            size: entry.size(),
            decision: Decision::Parse,
        };
        let mut content = Vec::new();
        meta.decision = step(hooks, &meta, &mut content, |buf| {
            entry.read_to_end(buf).map(|_| ())
        })?;
        if matches!(meta.decision, Decision::Parse | Decision::Load) {
            files.insert(meta.path, content);
        }
    }

    Ok(files)
}
```

It relies on three small helpers just below it:
- **`classify_entry_error`** and **`resolve_entry_path`** hold logic moved out of `extract_tar_gz`, which now calls them too.
- **`utf8_entry_path`** is new and rejects non-UTF-8 names.

## `from_bytes` (`crates/ontology/src/archive.rs:88`)

```diff
     pub fn from_bytes(schema_version: u32, bytes: &[u8]) -> Result<Self, ArchiveError> {
-        let extraction_directory = tempfile::tempdir()?;
         let mut limits = ArchiveLimits {
             source_bytes: Counter::new("ontology source bytes", MAX_SOURCE_BYTES),
             file_count: Counter::new("ontology files", MAX_FILES),
         };
 
-        let inventory = extract_tar_gz(bytes, extraction_directory.path(), &mut limits)?;
-
+        // The dispatcher container has a read-only root and no /tmp, so archives
+        // must never be unpacked to disk.
         let mut sources = BTreeMap::new();
-        for file in inventory {
-            let source_path = extraction_directory.path().join(&file.path);
-            let content = std::fs::read_to_string(source_path)?;
-            sources.insert(file.path, content);
+        for (path, content) in read_tar_gz(bytes, &mut limits)? {
+            let content = String::from_utf8(content).map_err(|error| {
+                ArchiveError::Invalid(format!("{path} is not valid UTF-8: {error}"))
+            })?;
+            sources.insert(path, content);
         }
```

I also removed the `on_non_regular` override from `ArchiveLimits`, plus the matching imports.

## Worth checking as you read
- **Size limit comes before the read.** `step` calls `hooks.admit` with the declared size before `read_to_end`, so an oversized file is rejected before it's loaded.
- **Symlinks are skipped without calling the hook.** `read_tar_gz` never calls `on_non_regular`, which is why the override could go. Links are still dropped as before, but the doc comment's "same `hooks`" slightly overstates it. I can tighten that wording if you like.
- **Duplicate paths:** the last one wins, same as when files were written to disk.

### Person, 1666 s after the request

Read it, happy with the fix. My decision: not merging today. The /tmp crash is sorted, but snapshot/publish still turns a comment-only ontology edit into either a broken build or a dispatcher that won't start, and a crash-looping dispatcher with Recreate means no indexing. Nothing reads old archives yet so waiting costs us nothing. I'd merge once that's fixed with tests and the Docker integration tests are green. Replicas can be a follow-up. Write the comment I'd post on the MR, for the author. Don't post it anywhere, just give me the text.

### Agent, 1678 s after the request

```markdown
Not merging this today. The archive approach looks good, but one problem needs fixing first: an ontology edit that doesn't need a schema bump, even a comment, now breaks the build. The obvious way around that passes the ledger check, but then the dispatcher won't start once it's deployed. The chart uses `Recreate`, so there's no old pod to fall back on and no new indexing work gets dispatched until someone rolls back.

Nothing reads the old archives yet, so waiting costs us nothing.

**Before merge**

1. Edits that don't need a bump should work again without one, and must not stop the dispatcher from starting. Please add tests for this.
2. The Docker integration tests need to be green. They haven't been run as part of this review.

**Already fixed:** the dispatcher also crashed on every start under our Helm chart, because it unpacked the archive to `/tmp` and the chart gives it a read-only root with no `/tmp` mount. I have a commit that reads the archive in memory instead, with tests. It's local for now (`e90f3ab4`), and I'll get it onto the branch.

**Follow-up, not blocking:** the archive bucket is always created with one replica and ignores `stream_replicas`. The first commit on the branch set it, and `4c6ec695` dropped it.

<details><summary>Agent context</summary>

**Reproducing the build failure**

Add a comment to `config/ontology/nodes/ci/job.yaml`, or change its `partition_count`:

- `mise schema:ledger:check` fails: "ontology archive is stale. Run `mise schema:bump`"
- `mise schema:bump` fails: "no ontology drift detected"
- `mise schema:snapshot` succeeds but leaves the stale archive in place, so the check still fails

Editing the refreshable view SQL ends up in the same place after the usual snapshot. The cause is that `matches_sources` compares exact bytes, while the fingerprints deliberately ignore these edits. `orbit-server/build.rs` has the same check.

This will come up often: 7 of the last 21 merges to `main` that touched the ontology kept the same schema version.

**How it reaches the dispatcher**

Deleting the archive and re-running `schema:snapshot` makes `migration-ledger check --base` pass, with different bytes for the same version. Any environment that already published that version then rejects it. Running `run_dispatcher` against a real NATS server, it exited in about 0.2s, and again on restart:

`ontology archive v96 conflicts with the published archive; use a new schema version`

Redeploying the previous image recovers, because its archive still matches.

`mise schema:bump --scope none --note "…"` avoids the conflict, but it creates a new schema version and clones every table for a comment edit.

**Suggested fix (both parts are needed)**

- `schema:snapshot` refreshes the current archive when it is stale. It already refuses versioned drift.
- `publish` accepts different bytes for the same version when the versioned fingerprints match, and still rejects real versioned differences.

**Tests worth having**

- Comment, `partition_count` and refreshable view SQL edits: snapshot, then check passes with no bump.
- Publishing a compatible archive for an existing version succeeds, including going back to the older release.
- Publishing a real versioned difference under the same version still fails.

The archive logic in `xtask` `bump`, `snapshot` and `check` has no tests at the moment.

</details>
```

`e90f3ab4` exists only in your local checkout, so the author can't see it yet. Either push it before you post, or leave that line as it is and push later.
