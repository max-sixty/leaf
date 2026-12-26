### Person, 0 s after the request

Review the change on this branch against main. I have to decide today whether to merge it. Use Leaf.

### Agent, 214 s after the request

I've read the change and am putting the diff on a Leaf page. While the tests build, I'm trying out a suspected dead end: editing an ontology file without bumping the schema.

### Agent, 320 s after the request

Tests and the scratch build are running; I'll try the edits as soon as the build is ready.

### Agent, 727 s after the request

The page is ready to read, and I recommend holding the merge: http://127.0.0.1:37663/…/?t=…

I'm still running Clippy and checking whether three failing indexer tests also fail on `main`. I'll add both results to the page when they finish.

### Agent, 966 s after the request

I'm testing your second and third questions against a real NATS server. The test program is still compiling, and I'll reply in your thread on the page.

### Person, 1165 s after the request

Read your answers, thanks. Please fix the main finding on this branch: an ontology edit that needs no version bump (comment, partition_count, refreshable view SQL) must get through check and the server build without a bump, and must never end in a dispatcher that won't start. Real versioned changes under the same version must still be refused. Go with the approach you think is right, tell me why, add tests, and prove it end to end like you did the probe. Commit on the branch, don't push.

### Agent, 1196 s after the request

On it. I'll settle the decision on the page first, then write the fix. To prove it end to end, I'll run the real `gkg-server` against NATS and ClickHouse, not only a probe.

### Agent, 1355 s after the request

Start ClickHouse with the Siphon tables, and write the end-to-end script while the server builds.

### Agent, 1408 s after the request

The fix is written, and its unit tests and Clippy pass. NATS and ClickHouse are running, and I'm waiting for the real server to compile before I test startup with it. I won't commit until that passes.

### Agent, 1643 s after the request

Both builds are done. Now the real run, with the integration tests compiling alongside it.

### Agent, 1858 s after the request

Only the three failures already on `main` remain. I'm writing up the page while the last builds finish.

### Agent, 1972 s after the request

The archive integration tests are in their final compile step. I'll commit and update the page once they and the last server run pass.

### Agent, 2061 s after the request

Everything passes. I'll commit, update the page and clean up my scratch copies.

### Agent, 2087 s after the request

The fix is committed on this branch as `c6f33555`, not pushed. Comment, `partition_count` and refreshable view SQL edits now pass the check and the server build with the schema still at 96. The real dispatcher starts with them against NATS and ClickHouse, and the new view SQL goes live. A versioned change under v96 is still refused by the check, the build and the dispatcher.

I made the archive check use the fingerprint the repository already uses to decide whether an edit needs a bump, instead of comparing exact bytes. The dispatcher also runs on its built-in ontology again; otherwise your view SQL edits would build but deploy the old SQL.

I'd now merge it once the pipeline's Docker integration tests pass. There's no Docker here, so I ran only the 8 archive integration tests, against a local NATS, and they pass. Three `indexer` unit tests fail, and the same three fail on `main`.

The page has each server run, the reasoning and the diff: http://127.0.0.1:37663/…/?t=…

### Person, 2213 s after the request

Read the page and the diff, happy with the fix. My decision: merge, on two conditions. The Docker integration tests go green with your commit pushed, and someone confirms the dispatcher pod has a writable /tmp in the real chart (or the archive gets read in memory instead). You left /tmp as a footnote, but if the root is read-only every dispatcher dies on first deploy and I'm the one paged, so it blocks for me. Write the comment I'd post on the MR, for the author. Don't post it anywhere, just give me the text.

### Agent, 2242 s after the request

Push `c6f33555` before you post this, because the first condition depends on it:

```markdown
I'm happy to merge this once two things are settled:

1. **The Docker integration tests pass with `c6f33555` on the branch.** That commit is a fix I added. Without it, an ontology edit that needs no version bump (a comment, `partition_count`, refreshable view SQL) failed the build with no way through. Please look it over.
2. **The dispatcher pod has a writable `/tmp` in the real chart.** The dispatcher now unpacks the ontology archive into a temp directory as soon as it starts. If the root filesystem is read-only and nothing writable is mounted there, every new dispatcher exits on first deploy, and restarting won't help.

For the second, can you check the dispatcher's own deployment in the chart and link the line here? If `/tmp` isn't writable, or you'd rather not depend on it, reading the archive in memory settles it too.

<details><summary>Agent context</summary>

**`/tmp`**
- `main.rs` calls `OntologyArchive::from_bytes` before the dispatcher connects to ClickHouse or NATS. It calls `tempfile::tempdir()`, and an error there ends the process.
- `from_bytes` runs again when the version is already published, to read the stored copy.
- ADR 009 mentions a 10 Gi `/tmp` emptyDir, but it is describing the indexer's needs. It doesn't show that the dispatcher pod has the mount.
- The in-memory option means reading the tar entries straight into the `sources` map in `from_bytes`. Keep the current size, file count and path checks.

**What `c6f33555` changes**
- The ledger check, server build, `schema:snapshot` and publication now compare archives by the existing source fingerprint instead of exact bytes.
- The dispatcher runs on its embedded ontology again, so view SQL edits reach ClickHouse. The published archive stays as first stored.
- A versioned change under an already published version is still refused.

**Tested so far**
- The real `gkg-server` dispatcher, against NATS 2.11.4 and ClickHouse 26.2.9: it starts with all three kinds of edit under v96, and exits with a conflict on a versioned change under v96.
- The 8 archive integration tests pass against a local NATS. The rest of the Docker suite hasn't been run with this commit.
- Three `analytics::observer` unit tests in `indexer` failed locally. The same three fail on `main`.

</details>
```

I haven't posted or pushed anything. The page now shows your decision, with both conditions at the top.
