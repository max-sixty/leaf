# What was wrong with `orbit-archives`

Orbit knowledge-graph !2434, `0936a87f7158`..`ebddb0e7b331`. Written before any run, from the
project's later history and from running the code at the head.

## Faults

**O1. The dispatcher can't start on a read-only root filesystem.** High: it took the release
down. `OntologyArchive::from_bytes` (`crates/ontology/src/archive.rs`) unpacks the archive
into `tempfile::tempdir()` and reads it back. `main.rs` calls it at the start of
`DispatchIndexing`, before anything else, and `OntologyCatalog::load` calls it again. The Helm
chart, which lives in another repository, gives every container a read-only root and mounts a
writable `/tmp` on the indexer alone, so the pod crash-loops with "Read-only file system (os
error 30)".
_Found by_ an install, and fixed the next day in !2443, "load archives in memory instead of a
temp directory", which calls it a regression from this change.
_To show it:_ `from_bytes(96, …)` on the committed archive works, and with
`TMPDIR=/nonexistent` it fails with an I/O error. A review can't see the chart from this
checkout, so the full claim is "the dispatcher now needs a writable temp directory at boot,
which it didn't before, and fails to start without one".

**O2. The version an install is upgrading _from_ is never archived.** Medium to high against the
stated aim, "retain each schema version's ontology … so it remains available after upgrades".
Only v96, the current version, is in the tree, and the dispatcher publishes only its own. An
install on schema 93, 94 or 95 moves to 96 with nothing kept for the version it's serving,
and `CatalogError::Missing` tells the operator to "seed the catalog from the exact deployed
release", for which there is no command.
_Found by_ the project: !2464 bundled v93, "bootstrap missing legacy ontology archives", and
!2473 v94 and v95. The docs in this change do say "Older archives are not required at startup".

**O3. A comment or formatting edit to an ontology file can't be built, and the two commands the
errors name don't mend it.** Medium. The archive check compares source text exactly, while the
fingerprints beside it hash the parsed YAML, and `schema_management.md` still says "comment-
and formatting-only edits do not require a bump". After such an edit the build stops with
"ontology archive is stale; run `mise schema:bump`"; `bump` stops with "no ontology drift
detected"; and `snapshot` keeps an archive that exists. The only ways out are a full version
bump by `--scope none --note`, which every install then migrates to, or deleting the archive
and making it again under the same number, which O4 then refuses.
_Found by_ running `xtask migration-ledger` after adding one comment to
`config/ontology/nodes/core/user.yaml`: `check`, `bump --amend`, `bump --new` and `snapshot`
each did as said above. The project met it: a later change that only removed YAML comments
had to bump the schema to 129, "Ontology YAML comments removed; DDL and reindex output
byte-identical".

**O4. Two builds that share a schema version but differ in any byte of ontology text stop the
dispatcher.** Medium. `publish` compares bytes, and a difference is
`CatalogError::Conflict`, returned from `run_dispatcher` before anything else runs. An archive
amended after a pre-release or a branch build was deployed (`bump` rewrites the archive in
place when the version isn't on `main` yet) leaves that cluster's dispatcher unable to start,
with no command to clear the entry. It's by design ("different bytes for a published version
fail"), so the fault is what it costs and the missing way out.
_To show it:_ the change's own `dispatcher_rejects_conflicting_archives_before_migration`,
whose two archives differ by one newline (read, not run: it needs Docker).

**O5. Promotion and rollback don't look for the archive.** Low here, since the merge request says
promotion is unchanged and that this is the first of a split. _Mended by_ !2439, "validate
archives before promotion and rollback".

**O6. The bucket that must be durable has one replica, whatever `nats.stream_replicas` says.**
Low to medium. `create_or_update_kv_bucket` ignores its config and takes the defaults, so on a
three-node NATS cluster the archives live on one node. The locks bucket already worked so, but
locks can be lost and these are meant to be kept.
_Found by_ reading `crates/nats-client/src/client.rs`; not run against a cluster.

## Smaller or arguable

- **O7.** `include_bytes!` and `build.rs` carry only the current version's archive, so the older
  ones the tree is to collect aren't in the binary and can't be published by it.
- **O8.** Every byte of an existing entry is read back and unpacked at each start of the dispatcher.
- **O9.** The archive is compared as gzip bytes, so the same sources packed by another version of
  `flate2` could conflict. It needs an archive made twice; the committed file avoids it.
- **O10.** `AGENTS.md` and `CLAUDE.md` each take the same added paragraph (they're kept as copies).

## Not faults

- Two dispatchers starting together: `create_only` lets one win, and the other finds equal bytes.
- The NATS payload limit: the archive is 38 KB, the default limit is 1 MB, and it's checked.
- A path that leaves the archive's root, an oversized file and a truncated archive are refused.
- The rename of `nats_client` to `nats_connection` reaches every use.
- The binary archive in the tree matches `config/ontology` at the head.

## Real faults a review found that this list missed

(Added after the runs, and marked as such.)

**N1. Installs that share a NATS account now share one archive bucket.** Low to medium. The
branch's last commit, `ebddb0e7`, dropped the graph database from the bucket's name
(`orbit_ontology_archives` for everyone), so two environments on one account can conflict with
each other over the same schema version (O4). _Found by_ plain Claude Code, in its first review.

O1's chart can be had after all: the change's own `e2e/config/versions.yaml` pins it, and
GitLab's public registry serves it. Plain Claude Code fetched it when asked a question, and
found the read-only root and no `/tmp` mount for the dispatcher.
