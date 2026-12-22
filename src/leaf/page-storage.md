# Page storage

A page is a directory. The author writes `index.html` and what is under `page/`, and
Leaf owns every other file named below. Leaf makes none of its own files or directories
there a symbolic link, and refuses a page where one is (`files.stray_link`), since
it would write wherever the link leads. What Leaf keeps outside the page, about a page
or a session, is in the state home, `$XDG_STATE_HOME/leaf` or `~/.local/state/leaf`
(`state.state_home`). A record about one page is named by a key made from the page's
resolved path (`state.page_key`). The module that owns each file is named beside it, and
its header holds the rest.

## Files

In the page directory:

- `index.html` — the saved source, which the author edits. Leaf validates a save before
  activating it and never serves this file. A save that doesn't validate makes no
  revision and leaves the last good one live, and page state and the browser show what
  is wrong with it.

- `page/` — the page's own modules, styles, assets, `page/registry.json` and
  `page/widgets/`. Each revision captures every file here but hidden ones
  (`revision_artifact.page_files`), and delivery reads the captured copies. A script's
  request for `/page/…` answers from the revision its document's address names, or from
  the active one for the document at the page root (`http_routes._serve_page_file`).

- `revisions/rN-H.html` — the marker of one revision, where N is the order of activation
  and H the start of its manifest's digest. `revisions/rN-H/` beside it holds what the
  author owns in that revision, and is complete on disk before the marker appears, so
  nobody finds half a revision. It holds neither the runtime nor the layer that the
  selected packages make: the Leaf serving the page supplies both
  ([layer-registry.md](layer-registry.md)). Nothing under `revisions/` is ever written
  in place, because these bundles share files by hard link. On a filesystem without hard
  links, each has its own copy (`revision_artifact.py`). A save that changes nothing
  makes no new revision.

- `events.jsonl` — the append-only log (`events.md`). An event's seq is its line number
  from 1. A stored line also holds `context`, the harness's own details of the session
  that wrote it, which `event_log.py` takes off for every reader but the page's
  diagnostics. The agent's acknowledgements are events in the log too, so the record of
  how far it has read lasts exactly as long as the log does.

- `media/` — media shared by all revisions, each named by its content
  (`media.media_name`). `page check` and the message commands refuse any other name.
  Every host serves media at the page root.

- `data/` — one file per data source, `<source>.json`, which `leaf data set` replaces
  and `leaf data clear` removes (`data.py`). The page holds a source exactly while its
  file exists, and nothing keeps an earlier value.

- `files.json` — which local text files the page may show and save, as `leaf file bind`
  granted them (`file_bindings.py`). The files themselves stay where they are, outside
  revisions and the log. A grant on a file inside the page directory is kept relative to
  it, so it moves with the page; one on any other file stands only while this machine's
  own record holds it too.

- `layer.json` — the packages the page selects, and the page protocol it was written at
  ([layer-registry.md](layer-registry.md)). The layer they make is stored nowhere.

- `package-copies/<name>/` — the page's copy of each package it selects by path. Leaf copies
  it because the path is relative to where `page init` ran, so no later reader could
  find the original. The next `page init --package` replaces the copy (`vendoring.py`).

- `drafts.json` — the user's unsent messages, which every tab and device showing the
  page reads and writes (`drafts.py`). Drafts aren't events or state: no reading of the
  page counts them, and the agent never sees them. The store has an identity, minted
  with the file, and a version that only rises while that identity lasts. A file that is
  lost and made again is another store, whose versions say nothing of the first one's.

- `drafts.lock` — serializes writes to `drafts.json`.

- `reader.json` — the browser that last showed the page to a person: when, its window,
  color scheme and engine (`reader.py`). `page check --render` reads the page as that
  browser draws it. It is a snapshot, so it can't say what was true earlier, and nothing
  about the page depends on it.

- `observations.jsonl` — the page's private diagnostic trace ("Recording outcomes"). It
  is never served and never enters page state. A browser row says which kind of control
  was used and when, and holds what the user typed, pasted or selected only where their
  settings set `full_trace = true`.

- `observations/` — that trace's earlier days, compressed. Read both through
  `observation_log.read_observations`. As any page's server starts, Leaf deletes from
  every page the state home knows each trace file last written over 14 days ago, unless
  the user set `full_trace`.

- `service.json` — whether the page should be served, at what address, for how long and
  by which Leaf, and the identity of the server now running (`server.SERVICE`;
  [session-lifetime.md](session-lifetime.md#lifetime)). The access key in the page's URL
  belongs to the machine, not to the page (`server.host_key`).

- `server.lock` — the running server's lease, whose bytes name that server. A server is
  running only while something holds the kernel lock on this file, `service.json` is
  enabled, and the bytes match the server it names. The file stays after release
  (`leases.py`).

- `serving.lock` — taken by whatever changes which server runs the page or which session
  holds the page ([session-lifetime.md](session-lifetime.md), "Starting a server").

- `waiter.lock` — the lease of a `leaf wait` run from a bare shell. A harness session's
  is in the state home.

- `preview.json` — marks a developer preview (`service.is_preview`). Stop doesn't keep a
  turn going because nothing watches a preview, unless input waits there. Hooks neither
  serve it again nor renew it to a newer page protocol. What waits on the user there is
  left out of the band above Claude Code's prompt and of the counts other pages show.

The page lock writes nothing: it is a lock on the directory itself
(`leases.page_locked`).

`/versions/vN.html` is an address and not a file. Each `version` event gives one
revision a version number, and the address for that number keeps showing that revision
as later saves go live.

In the state home:

- `<state-home>/claims/<page-key>.json` — the page's claim, which names the one session
  that holds the page (`claims.CLAIM`). Each session also has a directory of links to
  the pages it holds, each named as the page's claim is. A link counts only while that
  claim names the session, so a stale one can't take a page back (`claims.held_claims`,
  and `claims.pages_at_another_shape` for a claim of another shape).

- `<state-home>/http-connections/<page-key>.json` — the authenticated HTTPS reads that
  `leaf connection bind` has let the page make, with the credential for each
  (`http_connections.py`). It is outside the page so that copying or publishing a page
  confers no access.

- `<state-home>/file-bindings/<page-key>.json` — which text files outside the page
  directory `leaf file bind` gave the page on this machine (`file_bindings.py`). Copying
  or publishing a page confers none of them.

- `<state-home>/page-listings/<page-key>.json` — what a served page tells its neighbours
  and `leaf page list` about itself (`page_listing_publisher.py`).

- `<state-home>/render-readings/<page-key>.json` — the latest render check's reading
  (`render_reading.py`). `handover_pass.py` compares the next one with it, and
  `leaf page state` and `--part` take from it the parts that each visual drew.

- `<state-home>/drawn-visuals/<page-key>.json` — which parts a chart or diagram drew
  when `leaf page state <page> <id>` or `--part` asked. It is kept apart from the
  reading above so that drawing one never marks a revision as checked.

- `<state-home>/deliveries/<id>.json` — one delivery of the user's input to an agent,
  frozen when it was made (`delivery.py`). It is outside pages because one can carry
  input from several. It never changes. Each input in it that is owed an answer has a
  reference (`answer.ref`), which the agent answers with and Leaf looks up here.

The page listings, render readings and drawn visuals are disposable: no question, task
or widget state rests on them. `<state-home>/sessions/` holds each session's own files
([session-lifetime.md](session-lifetime.md), "A session's files").

`page init` on a new page removes any claim, connection grant and render reading that an
earlier page at the same path left behind. A record whose pages are all gone is removed
by the next Leaf of its shape that lists it (`state.retire_if_gone`).

Each JSON record is a `state.Record` declared in the module that owns it, and only that
module's functions write it. The names above leave out the number of the record's shape.
Every such record but `layer.json` has it before the suffix, as in `drafts@<since>.json`
or `data/<source>@<since>.json`, so two versions of Leaf with different shapes never
read or overwrite each other's files ([layer-registry.md](layer-registry.md), "Page
protocol").

## Revision delivery

The page's root serves the active revision. Revision and version addresses go through
the same delivery, and all name the root as canonical (`revision_delivery.py`). When a
new revision goes live, an open tab patches its document if the manifest's `executable`
digest is unchanged. It reloads if the digest differs, as it does after a change to a
script or to the layer selection (`revision_artifact.py`). `features/version.js` decides
which widgets a patch keeps.

An activation that also changes the log stages its bundle, names the bundle in the first
event it appends, and writes the revision's marker last. If it is interrupted, the next
transaction on the page finishes it before anyone else reads the page
(`revision_activation.py`).

## Page state

`leaf page state` takes the reading that `/api/state` serves and prints it arranged for
an agent (`agent_state.py`). It doesn't repeat the document, which an agent reads at
`active.file`. `event_seq` is the last event the reading took in, which is what
`leaf page events --after` takes, and it isn't the acknowledgement cursor. Element ids
and event ids share one space of names, so `page check` refuses an authored id that an
event already has.

## Recording outcomes

Record a fact where it is learned. If it changes what the page owes, shows or delivers
when the log is read again, it is an event. If it only helps a later review say what
happened, it is an observation in the page's private trace. Put down the result, its
reason codes, the unit of each measurement, and the ids that join it to the work, so
that a query can answer without parsing messages or applying today's rules to an old
run.

A query must allow for this:

- A run over several pages leaves an observation on each. Where they are identical they
  share an `observation` id, and where they differ each keeps the run's id. Count the
  run's cost once.
- A hook drops an observation rather than wait for the trace's lock, so an absent one
  proves nothing. Time or tokens nobody measured are unknown rather than zero.
- What entered the agent's conversation is in the harness's transcript. The trace says
  only what Leaf offered.

`observation_log.py` writes and reads the trace, `leaf page observations` prints one
page's, `leaf-dev logs` answers questions of timing and usage, and `leaf session-review`
surveys the state home. What leaf.page records is separate ([Worker
diagnostics](../../worker/README.md#diagnostics)). A time, distribution or total worked
out from these belongs in the query that needs it.
