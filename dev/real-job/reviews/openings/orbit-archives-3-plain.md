The session ended 1273 s after the request (idle), played beside plain and today.

### In the chat, 713 s

Overlays aren't supported here, and there's enough disk for a copy. I'll copy the tree, mount it at the same path in a private namespace so the build cache still works, and restart lint afterwards.

### In the chat, 839 s

Confirmed, with an unedited control passing. Next I'm checking the two possible workarounds: `--scope none`, and deleting then reseeding the archive.

### In the chat, 957 s

Lint is clean. Three `indexer` analytics tests failed, so I'm checking whether this branch caused that by running the same tests on `main`, and compiling the integration tests at the same time.

### In the chat, 1077 s

Those three failures are on `main` too, so they aren't from this branch. The integration test target is called `containers`, so I'm rerunning that compile and cleaning up my scratch files.

### In the chat, 1271 s

**Don't merge this today.** The branch blocks ontology edits that your docs say need no version bump. I found one design problem, with a build-time and a deploy-time effect, plus a smaller CI gap.

### 1. Edits that need no bump now fail the build, and the suggested fix doesn't work (blocker)

The new check compares the archive to the ontology files byte for byte (`crates/ontology/src/archive.rs:139`, used in `crates/orbit-server/build.rs` and `crates/xtask/src/migration_ledger.rs:186`). The existing drift check deliberately ignores comments, formatting, `partition_count` and auxiliary tables.

I tried three such edits in a scratch copy, and an unedited control passed:

| Edit                    | `check`                    | `schema:bump`                         | `schema:snapshot`, then `check` |
| ----------------------- | -------------------------- | ------------------------------------- | ------------------------------- |
| Comment in `calls.yaml` | stale, "run `schema:bump`" | refuses: "no ontology drift detected" | still stale                     |
| `partition_count` 5 → 7 | stale, "run `schema:bump`" | refuses                               | still stale                     |
| Auxiliary table TTL     | asks for `schema:snapshot` | refuses                               | still stale                     |

- **Docs:** `schema_management.md` still says these edits don't need a bump.
- **Frequency:** `main` has had several edits like this, such as `49b4e352`, `094b4a63` and `f953b1f5`.
- **Workaround:** `bump --scope none --note …` works, but it uses up a schema version and triggers a table-cloning migration, even for a comment.

### 2. Working around it can stop the dispatcher from starting (blocker)

The other way out is to delete `v96.tar.gz` and run `schema:snapshot`. That passes `check --base main`, but v96 now has different bytes. Any environment that already published v96 will then return `Conflict` (`crates/orbit-migrations/src/catalog.rs:62`), and the dispatcher exits before migrating. I read this from the code, and the branch's own integration test expects that conflict. I didn't run it.

### 3. CI doesn't protect retained archives (smaller)

The same test shows that CI accepts a rewritten archive for an existing version. Nothing checks older archives either, although the docs call published archives immutable.

### Suggested fix

- **Compare versioned content only:** use the existing versioned fingerprints for both the stale check and the publish conflict.
- **Run the dispatcher from the embedded ontology:** it currently runs from the archive, so loosening the check alone would make it ignore new `partition_count` or auxiliary table values.
- **Test it:** add a case where an edit that needs no bump is made after its version has been published.

The alternative is to require a bump for every byte change. That needs `schema:bump` and the docs changed to match, and makes small edits expensive.

### What I checked

- **Archive contents:** the committed v96 archive matches the current ontology exactly.
- **Passing:** unit tests for `ontology`, `orbit-migrations` and `xtask`, plus formatting. Clippy is clean on the changed crates, though I didn't run it with all features as CI does.
- **Failing, but not from this branch:** three `indexer` analytics tests fail the same way on `main`; the other 434 pass.
- **Not run:** the new NATS integration tests compile, but there is no Docker daemon here. Make sure they pass in CI before you merge.
