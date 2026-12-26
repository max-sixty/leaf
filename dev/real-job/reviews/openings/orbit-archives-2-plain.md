The session ended 1231 s after the request (idle), played beside today and plain.

### In the chat, 82 s

I'm checking whether comment-only or SQL-only ontology edits get stuck behind the new archive check. I'll test that in a scratch copy and run the affected tests alongside it.

### In the chat, 270 s

Reproduced: both edits get stuck. Next, in parallel: lint, formatting, and compiling the server and integration tests, with the builds in separate directories.

### In the chat, 856 s

Both builds hit my time limit without errors. Their progress is cached, so I'll resume them in the background.

### In the chat, 860 s

My verdict so far is **don't merge yet**. I've reproduced a blocking problem: ontology edits that your docs say need no version bump now fail the build, and the suggested fix commands don't clear it.

Clippy on the changed crates and a compile of the server and integration tests are still running. I'll send the full review when they finish.

### In the chat, 970 s

Clippy finished; I'm checking its output while the compile continues.

### In the chat, 971 s

Clippy is clean on the four changed crates I ran it on. The server and integration-test compile is still running, and I'll send the full review when it finishes.

### In the chat, 1230 s

**Don't merge this yet.** There is one blocker: ontology edits that your docs say need no version bump now fail the build, and the commands the errors suggest don't fix it. The rest of the design looks sound.

## Blocker: edits that need no version bump now get stuck

The new check compares ontology files byte for byte (`crates/orbit-server/build.rs:31`, `crates/xtask/src/migration_ledger.rs:189`). The existing fingerprint check deliberately ignores comments, formatting, `partition_count` and auxiliary SQL.

I reproduced this in a scratch copy with two edits: a comment added to `group.yaml`, and a whitespace change in `namespace_storage_snapshot.sql.j2`.

| Command                  | Result                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `migration-ledger check` | For the SQL edit, first asks for `schema:snapshot`. After that (and straight away for the comment), it says the archive is stale and to run `mise schema:bump` |
| `mise schema:snapshot`   | Reports success but leaves the stale archive in place                                                                                                          |
| `mise schema:bump`       | Fails with "no ontology drift detected"                                                                                                                        |

- **How often it would happen:** at least five recent ontology commits kept the same schema version, including `fc201728`, `f953b1f5` and `49b4e352`.
- **Only supported way out:** `mise schema:bump --scope none --note "..."` works, but it creates a new schema version and a full table-clone migration for a comment change. No error message mentions it.
- **Risky workaround:** deleting the archive and running `schema:snapshot` should satisfy the build. But if that version is already published, the dispatcher gets a `Conflict` and exits at startup, before migration.
- **Docs now contradict themselves:** `schema_management.md` still says comments, formatting, descriptions and `partition_count` need no bump, but the new section requires exact source contents.

**To fix it, choose one:**

1. **Keep those edits bump-free:** compare archives using the same normalised fingerprints, both at build time and when publishing. You'd need to decide what happens to auxiliary SQL changes within a version.
2. **Require a bump for every edit:** make `schema:bump` handle this case, correct the error messages, and update the docs.

## Worth fixing, not blocking

- **Archives have only one NATS replica.** The bucket uses `KvBucketConfig::default()`, which ignores `nats.stream_replicas` (docs recommend 3 in production). Losing that node's storage loses the published history, and the dispatcher only republishes the current version. This matters once something reads old archives; nothing does yet.
- **Publishing is a new startup dependency.** If the archive can't be published, the dispatcher won't start. The archive is 38 KB, so the NATS payload limit isn't a concern.
- **The new `bump` and `snapshot` archive logic has no tests.** A test making a comment-only edit would have caught the blocker.

## What I checked

- **Passed:** tests for `ontology`, `orbit-migrations` and `xtask`; clippy on those plus `indexer`; formatting; and the `AGENTS.md`/`CLAUDE.md` sync. The server and integration tests compile.
- **Archive contents:** the committed v96 archive matches the current ontology files exactly.
- **Not run:** the new NATS integration tests, because Docker isn't available here. Make sure the `integration-test` CI job is green before merging.
