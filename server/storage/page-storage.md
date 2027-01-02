# Page storage

A page is a directory. The author writes `index.html` and what is under `page/`, and
Leaf owns every other file named below. Leaf makes none of its own files or directories
there a symbolic link, and refuses a page where one is (`strayLink`), since it would
write wherever the link leads. What Leaf keeps outside the page, about a page or a
session, is in the state home, `$XDG_STATE_HOME/leaf` or `~/.local/state/leaf`
(`state-home.ts`), where a record about one page is named by a key made from the page's
resolved path.

## Files

In the page directory:

- `index.html` — the saved source, which the author edits. Leaf validates a save before
  activating it and never serves this file. A save that doesn't validate makes no
  revision and leaves the last good one live, and page state and the browser show what
  is wrong with it.

- `page/` — the page's own modules, styles, assets, `page/registry.json` and
  `page/widgets/`. Each revision captures the non-hidden files under `page/`, except
  `.d.ts` files under `page/widgets/`. Leaf captures TypeScript modules there as `.js`,
  and delivery reads the captured copies. A script's request for `/page/…`
  answers from the revision its document's address names, or from the active one for the
  document at the page root. A request for any other address that isn't one of Leaf's
  own (`PAGE_RESOURCE_RE`) finds the file of that path here.

- `revisions/` — what the author of each revision wrote (`source/revisions.ts`): one
  file per distinct content, named by the SHA-256 of its bytes, and one manifest per
  revision, `H.json`, which names the document, the file at each path and the packages
  the page selected. The log says which revisions there are: an event puts one live by
  naming it `rN-H` ([events.md](../records/events.md), "Revisions"). Its files are
  durable before that event, and nothing changes or removes one. A file no event leads
  to is left from an activation that never landed and means nothing. The page's history
  (`source/page-history.ts`) reads every one of them back. A save that changes
  nothing makes no new revision. The Leaf serving the page supplies the runtime and the
  layer.

- `events.jsonl` — the append-only log ([events.md](../records/events.md)). An event's
  seq is its line number from 1. A stored line also holds `context`, the harness's own
  details of the session that wrote it, which every reader but the page's diagnostics
  gets without.

- `media/` — media shared by all revisions, each named by its content, in the form
  `SERVED_MEDIA_RE` gives (`source/urls.ts`). `page check` and the message commands
  refuse any other name. Every host serves media at the page root.

- `data/` — one file per data source, `<source>.json`, which `leaf data set` replaces
  and `leaf data clear` removes. The page holds a source exactly while its file exists.

- `earlier-data/` — each value of a data source that stood while the user did something
  on the page, such as a pick or a comment, kept as it was replaced or removed. It is
  the source's file, compressed and named `<source>@<seq>.json.gz` by the last event of
  the log then. So what the user saw as they wrote event N is the file with the lowest
  `seq` from N up, or the current value where there is none. Nothing removes one, and
  no reading of the page rests on them.

- `files.json` — which local files the page may show, save and let the user download, as `leaf file bind`
  granted them (`source/file-bindings.ts`). The files themselves stay where they are,
  outside revisions and the log. A grant on a file inside the page directory, links
  followed, is kept relative to it, so it moves with the page; one on any other file
  stands only while this machine's own record holds it too.

- `layer.json` — the packages the page selects, and the page protocol it was written at
  ([layer-registry.md](../source/layer-registry.md)).

- `package-copies/<name>/` — the page's copy of each package it selects by path. No
  later reader could find the original, since the path is relative to where `page init`
  ran. The next `page init --package` replaces the copy.

- `drafts.json` — the user's unsent messages, which every tab and device showing the
  page reads and writes (`serving/drafts.ts`). Drafts aren't events or state: no reading
  of the page counts them, and the agent never sees them. The store has an identity,
  minted with the file, and a version that only rises while that identity lasts, so
  versions compare only within one identity.

- `drafts.lock` — serializes writes to `drafts.json`.

- `reader.json` — the browser that last showed the page to a person: when, its window,
  color scheme and engine. Leaf's checks draw the page as that browser does, and
  `leaf page state` gives its time as `viewed`. No question, task or widget state rests
  on it.

- `observations.jsonl` — the page's private diagnostic trace ("Recording outcomes"). It
  never enters page state. The page's own server answers a browser holding the page's
  key with three types of its rows, `on_screen`, `activity` and `server_exit`, and only
  the fields a view reads (`GET /api/trace`, `serving/trace.ts`). Every other row is
  never served, and a sample, a snapshot and leaf.page serve none. A browser row says which kind of control
  was used and when, and holds what the user typed, pasted or selected only where their
  settings set `full_trace = true`.

- `observations/` — that trace's earlier days, compressed. Read both through
  `readObservations` (`records/observations.ts`). As any page's server starts, Leaf
  deletes from every page the state home knows each trace file last written over 14 days
  ago, unless the user set `full_trace`. It first moves to an archive of its own
  (`….kept.jsonl.gz`), which stays, each row that says what happened around the page and
  that nothing else records (`KEPT_TYPES`): what was on the user's screen and for how
  long (`on_screen`, `browser/runtime/host/on-screen.ts`), and each move of the agent's
  activity and the code each revision was written against (`activity` and `code`,
  `serving/surroundings.ts`).

- `service.json` — whether the page should be served, at what address, for how long, by
  which Leaf and in which session's process, and the identity of the server now running
  (`SERVICE`;
  [session-lifetime.md](../agents/session-lifetime.md#lifetime)). It names the page's
  directory, so a copy of the directory is a page never served. The access key in the
  page's URL belongs to the machine, not to the page (`hostKey`).

- `server.lock` — the running server's lease, whose bytes name that server. A server is
  running only while something holds the kernel lock on this file, `service.json` is
  enabled, and the bytes match the server it names. The file stays after release.

- `viewer.lock` — the running server's lease while a tab shows the page. A tab holds the
  server's stream open only while it is visible, and the lease stands while any tab's
  stream does. A page in a frame its host has hidden still counts as shown.

- `waiter.lock` — the lease of a `leaf wait` run from a bare shell. A harness session's
  is in the state home.

- `preview.json` — marks a developer preview (`isPreview`). Hooks neither serve it again
  nor renew it to a newer page protocol. What waits on the user there is left out of the
  band above Claude Code's prompt, and a list of the machine's other live pages, such as
  Fleet's, leaves the page out.

`/versions/vN.html` is an address and not a file. Each `version` event gives one
revision a version number, and the address for that number keeps showing that revision
as later saves go live.

In the state home:

- `<state-home>/claims/<page-key>.json` — the page's claim, which names the one session
  that holds the page (`agents/claims.ts`). Each session also has a directory of links
  to the pages it holds, each named as the page's claim is. The claim decides: a stale
  link can't take a page back.

- `<state-home>/http-connections/<page-key>.json` — the authenticated HTTPS reads that
  `leaf connection bind` has let the page make, with the credential for each
  (`serving/connections.ts`). It is outside the page so that copying or publishing a
  page confers no access.

- `<state-home>/file-bindings/<page-key>.json` — which files outside the page
  directory `leaf file bind` gave the page on this machine (`source/file-bindings.ts`).
  Copying or publishing a page confers none of them.

- `<state-home>/page-listings/<page-key>.json` — what a served page tells its neighbors
  and `leaf page list` about itself (`serving/listing-publisher.ts`), whichever Leaf
  each runs.

- `<state-home>/render-readings/<page-key>.json` — the latest render check's reading.
  The check that follows a handoff compares the next one with it
  (`serving/handoff.ts`), and `leaf page state` and `--part` take from it the parts
  and data items that each widget drew.

- `<state-home>/answering-leaf/<page-key>.json` — which Leaf last answered on the page, so
  that the first answer from another hears the page's faults again
  (`agents/warnings.ts`).

- `<state-home>/drawn-visuals/<page-key>.json` — which parts and data items a widget drew
  when `leaf page state <page> <id>` asked, which `--part` reads too. It is kept apart
  from the reading above so that drawing one never marks a revision as checked.

- `<state-home>/deliveries/<id>.json` — the events one delivery handed an agent, by id
  (`agents/delivery.ts`). It is outside pages because one can carry input from several.
  It never changes. `leaf delivery read` gives the events, with their threads, as the
  page's log now has them, and any update since that owes the answer in their place.

- `<state-home>/README.md` — how to save the pages before removing Leaf, which each page
  server keeps current as it starts (`pages/state-home-readme.ts`). One that the user
  edited, or put there, stays as it is.

The page listings, render readings and drawn visuals are disposable: no question, task
or widget state rests on them. `<state-home>/sessions/` holds each session's own files
([session-lifetime.md](../agents/session-lifetime.md), "A session's files").

`page init` on a new page removes any claim, connection grant, file grant, render
reading and drawn visual that an earlier page at the same path left behind. A claim or
delivery whose pages are all gone is removed by the next Leaf that lists it.

Each JSON record except a revision's manifest, the page listing and `layer.json` is
declared with `defineRecord` in the module that owns it, and only that module's
functions write it. Each record lives at the one path named above, and its reader
ignores fields it doesn't know ([layer-registry.md](../source/layer-registry.md), "Page
protocol").

## Revision delivery

The page's root serves the active revision. Revision and version addresses are delivered
the same way, and all name the root as canonical. When a new revision goes live, an open
tab patches its document if the revision's `executable` digest is unchanged. It reloads
if the digest differs, as it does after a change to a script, to data a script reads, or
to the layer selection. `browser/runtime/features/version.ts` decides which widgets a
patch keeps.

## Page state

`leaf page state` folds the log with the functions that `/api/state` uses (`workState`)
and arranges the result for an agent in `commands/page-state.ts`, so a change to
`serving/served-page.ts` doesn't reach it. It doesn't repeat the document, which an
agent reads at `active.file`. `event_seq` is the last event the reading took in, which
is what `leaf page events --after` takes, and it isn't the acknowledgement cursor.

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
- The trace stores what was observed. A time, distribution or total worked out from
  those values belongs in the query that needs it.

`records/observations.ts` writes and reads the trace, `leaf page observations` prints
one page's, and `leaf-dev logs` answers questions of timing and usage. What leaf.page
records is separate ([Worker diagnostics](../../worker/README.md#diagnostics)).
