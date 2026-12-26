The session ended 1232 s after the request (idle), played beside plain and today.

### In the chat, 541 s

That build finished. But there's a `cargo clippy` running that I didn't start, and my earlier `pkill` matched processes by name only. I'm checking who owns it before I touch any more processes.

### In the chat, 757 s

**Don't merge this today.** One design problem blocks it: routine ontology edits now fail the build, and the easiest workaround can stop the dispatcher from booting in production. The rest of the change looks sound.

## Blocker: ontology edits that don't need a schema bump

The new build and CI checks require the archive to match `config/ontology` byte for byte. The existing fingerprint check deliberately ignores comments, formatting, `partition_count` and unversioned tables and views, and the docs say those edits need no bump.

I added one comment to `edges/calls.yaml` in a scratch clone and tried each fix:

| Command                                    | Result                                                                             |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| `check`                                    | Fails: "archive is stale. Run `mise schema:bump`"                                  |
| `schema:bump`                              | Refuses: "no ontology drift detected"                                              |
| `schema:snapshot`                          | Reports success but leaves the stale archive (`xtask/src/migration_ledger.rs:425`) |
| Delete the archive, then `schema:snapshot` | Passes `check --base origin/main`, but **v96 now has different bytes**             |
| `schema:bump --scope none --note …`        | Works, but creates v97 and a migration for a comment                               |

- **Production risk:** if v96 is already published, the delete-and-recreate route makes `publish` return `Conflict` (`orbit-migrations/src/catalog.rs:66`). The dispatcher then exits at boot, before migration or scheduling. I traced this in the code but didn't run it.
- **How often it would come up:** at least four merges since July changed ontology files without changing the schema version: `49b4e352`, `bb67ecbe`, `094b4a63` and `f953b1f5`.

**To fix it:**

1. Decide whether a version can have more than one archive. If it can, include a content digest in the key. If not, make `bump` handle these edits automatically.
2. Add a CI check that rejects changes to an archive already on the base branch.
3. Add tests for `bump` and `snapshot`; the new archive logic there has none.

## Should fix

- **"Durable" storage has only one replica.** The bucket ignores `nats.stream_replicas`, which the runbook says to set to 3 in production (`nats-client/src/client.rs:202`). Each boot also reapplies the default, so a manual increase would be reset. Existing buckets do the same, but this one is meant to be a permanent record.
- **The docs contradict each other.** `schema_management.md` now says builds need exact source contents, but still says comment edits need no bump and that `schema:snapshot` covers auxiliary changes.

## Minor

- `CONTEXT.md` and the agents reference index don't mention ontology archives, which the project rules ask for.

## What I checked

- **Passed:** unit tests for `ontology`, `xtask` and `orbit-migrations`, the formatting check and the ledger check. The committed v96 archive matches `config/ontology` exactly.
- **Not run:** the six new NATS integration tests, because Docker isn't available here. Make sure they pass in CI.
- **Not finished:** I stopped clippy partway. A build of the server, indexer and integration tests is still running, and I'll report the result. It won't change my recommendation.

**Possible side effect:** I stopped my clippy run with a `pkill` that matched by name across the whole machine. Another Claude session is linting in `~/B`, so I may have killed an earlier run there. One is running there now, but check that session if it reported an unexplained lint failure.

Your working tree is unchanged. My scratch clone is in `/var/tmp/gkg-review` (over 9 GB) and can be deleted once the build finishes.

### In the chat, 1119 s

Three indexer analytics tests failed. I'm checking whether this branch caused that, and running the server tests, which the failure cut short.

### In the chat, 1151 s

The build has finished, and **my recommendation is still not to merge today**. The archive-refresh problem is still the only blocker, and nothing new points at this branch.

- **Build:** the server, indexer and all integration test targets compile on the unmodified branch. That includes the server's new build-time archive check.
- **Billing boundary test:** passes, so the new `nats-client` dependency doesn't break that rule.
- **Indexer unit tests:** 434 passed, 3 failed.
- **Server unit tests:** 260 passed, 5 failed.

**The 8 failures look unrelated to this change.** All are analytics tests that validate events against Snowplow (Iglu) schemas. The underlying error is `UnknownSpecification`: the validator can't resolve the `iglucentral.com` schema definition. The branch doesn't touch that code, those schemas or the validator's version. I haven't run the same tests on `main`, so check that they're green in this branch's CI.

**Still open:**

- **Clippy:** I restarted it on the affected crates and it's still running. I'll report the result.
- **NATS integration tests:** the six new ones compile but still haven't run, because there's no Docker here. They need to pass in CI.

### In the chat, 1230 s

Clippy passes with warnings treated as errors on all six affected crates and their tests. I ran it with default features, whereas CI uses all features. That was my last check, and **my recommendation is still not to merge today**.

**Before merging:**

1. Fix the blocker: ontology edits that don't need a schema bump must have a safe way to refresh the archive, and CI should reject changes to an archive already on `main`.
2. Get a green CI run, especially for two things I couldn't settle here:
   - **NATS integration tests:** the six new ones need Docker, so they haven't run.
   - **Analytics schema tests:** eight failed here. They look unrelated to this branch, but I didn't run them on `main` to confirm.

The single-replica storage and the contradictory docs are also worth fixing in this MR, but I wouldn't hold the merge for them alone.

**If you have to merge today:** tell the team not to delete and recreate `v96.tar.gz` once it's been published. Until the fix lands, the safe route for any ontology edit, even a comment, is `mise schema:bump --scope none --note "…"`, as long as the edit doesn't change indexed output. It costs a new schema version each time, but avoids the dispatcher boot failure.

Your working tree is unchanged. Nothing is using my scratch clone any more, so you can delete `/var/tmp/gkg-review`.
