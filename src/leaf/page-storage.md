# Page storage

## Files

The author writes `index.html` and the `page/` candidate inputs. Leaf owns every other
file below, in the page directory or the state home. Each entry names the module that
owns it, whose header holds the rest of its contract.

Each JSON record below is a `state.Record`, declared once beside its owning module,
whose functions are its only writers. Its `format` versions it
([layer-registry.md](layer-registry.md), "Page protocol"), and each shape is kept under
the name below with its `since` before the suffix, as `drafts@51.json`, so a Leaf of
one shape never reads or replaces another's. A state-home record whose pages are gone
is removed by whichever Leaf of its shape next lists it (`state.retire_if_gone`).

- `index.html` — the saved source, the document the author edits. The server
  validates it before activation and never serves it directly. An invalid save
  creates no revision, leaves the previous revision live, and shows its diagnostic in
  page state and the browser.

- `revisions/rN-H.html` — the marker of one revision, a changed valid save once
  activated, where N is the activation order and H the first 16 hex characters of the
  artifact manifest's digest. Its sibling `revisions/rN-H/` holds everything the
  page's author owns in that revision, durable before the marker appears: the document, its own declarations and modules, its
  media references, and the layer selection its manifest names. The serving Leaf
  supplies the runtime and the layer (`runtime_selection.py`). Identical artifacts
  reuse a revision, and a bundle hard-links the resources whose bytes the previous
  revision captured, where the filesystem has hard links, so no file is written in place
  (`revision_artifact.py`).

- `/versions/v1.html…` — virtual addresses. Each `version` event maps a stamped
  version to its immutable revision, which the server renders at the version's URL, so a pinned
  version never moves as later saves go live. A static-site build may write these
  responses out as disposable delivery output, never an authority.

- `layer.json` — the packages the page selects, in a `format` that names its page
  protocol (`registry.storage.LAYER`,
  [layer-registry.md](layer-registry.md)).
  Every Leaf that reads the page composes its registry, theme, instructions, widgets
  and package modules from it; none of them is a file in the page.

- `package-copies/<name>/` — the page's copy of each package it selects by path, which
  `layer.json` names as `./package-copies/<name>` (`vendoring`). A path names a directory
  relative to where `page init` ran, so init copies the package's layer files here,
  and every reader composes the copy. The next `page init --package` replaces it.

- `page/` — the page's own browser-ready modules, styles, assets, `page/registry.json`
  and `page/widgets/`. These are candidate inputs only: each revision captures every
  file here but hidden ones (`revision_artifact.page_files`), and delivery reads the
  revision's captured copies. A page script's request for `/page/…` answers from the
  revision its document's address pins, or from the active one for the document at the
  page root (`http_routes._serve_page_file`).

- `media/` — content-addressed media shared across revisions (`media.py`). A name is
  always the one `media.media_name` mints for its bytes, and `page check` and the
  agent's message commands refuse any other name under `/media/`. Every host serves
  media at the page root, where documents, messages and the runtime address it.

- `events.jsonl` — the append-only event log, where an event's seq is its line number
  from 1. Stored rows keep the native session `context`, which application readers strip
  before admission, projection, delivery or output (`event_log.py`). The log also
  holds the acknowledgement cursor, the greatest `through` among its `ack` events,
  so a cursor lives and ends with its log ([session-lifetime.md](session-lifetime.md)).

- `observations.jsonl` — the page's private, best-effort diagnostic trace
  ([Recording outcomes](#recording-outcomes)). It is never served and never enters
  page state or acknowledgement. A browser row says which kind of control was used and
  when, and holds what the user typed, pasted or selected only where their settings set
  `full_trace = true`.

- `observations/` — gzipped archives of the trace's earlier days, rotated out of
  `observations.jsonl` and read through `read_observations`. As any page's server
  starts, Leaf deletes from every page the state home knows each trace file last
  written over 14 days ago, unless the user set `full_trace` (`observation_log.py`).

- `reader.json` — replaceable snapshot of the last human browser that opened, focused,
  resized, or changed the scheme of the page: that timestamp (`viewed`), its layout
  viewport, color scheme, and user agent (`reader.py`). It is context for
  `page check --render` and `page state` (`viewed`), not history, and page freshness
  and activation ignore it.

- `drafts.json` — the user's unsent message drafts, each draft's latest generation by
  its context (`drafts.py`), which every tab and device showing the page reads and
  writes. A tab hears it through its own store identity and version in its news
  stream (`serving/news.py`), whose watch of this file is the only one, so no reading
  of the page or activation counts it, and the agent never reads it. It outlives the
  process serving it, as the log does. The identity is minted when the file is
  created, so it follows the file: a server restart keeps it,
  and a replaced file starts another store, whose versions say nothing of the first
  one's. Within one identity the version never goes back.

- `drafts.lock` — the lock serializing writes to `drafts.json`.

- `files.json` — local text-file grants written by `leaf file bind PAGE ID PATH`
  (`file_bindings.py`). The bound files remain their own authority, outside revisions
  and the log. A bound file may live in the page directory, as an example's
  `files/` does; its grant names it from there, so it moves with the directory.

- `data/` — one publication per source, `<source>.json`, which `leaf data set` writes
  and `leaf data clear` removes (`data.py`). The page holds a source exactly while its
  file exists.

- `serving.lock` — the lock every change to which server runs the page holds, a
  start, a stop, a restart or a revival, from the reading that decides it until the
  change is complete, so a second one decides after the first; every change to
  which session holds the page holds it too (`leases.serving_locked`).

- `waiter.lock` — the bare-shell wait lease; a harness session uses
  `<state-home>/sessions/<session>.wait` instead
  ([session-lifetime.md](session-lifetime.md)).

- `preview.json` — the preview identity `leaf-dev preview` writes and the browser chrome
  labels (`service.PREVIEW`, `service.is_preview`). Its presence exempts the page from
  the Stop hook's watcher guard, prompt reconnect and hook-driven protocol renewal,
  keeps it off the Claude Code band (`hooks.cmd_pages`), and keeps its On Me out of its
  page listing (`PageStateService.page_listing`), so no session's name or
  `leaf page list` counts it.

- `service.json` — the desired server address, enabled state, lifetime, runtime
  provenance and current serving incarnation (`server_id`) (`server.SERVICE`). `hosting.py`
  owns start, stop and revival, and [session-lifetime.md](session-lifetime.md#lifetime)
  the lifetime rule. The URL's access key is the machine's, not the page's
  (`server.host_key`).

- The page lock is the directory itself (`leases.page_locked`), so it writes nothing and
  ends with the page.

- `server.lock` — the serving incarnation's lease, whose bytes name the server's
  `server_id`. Only an exclusive kernel lock with the enabled service's identity proves
  that service live, and the file stays after release (`leases.py`).

- `<state-home>/claims/<page-key>.json` — the page's one canonical claim
  (`claims.CLAIM`). `<state-home>/claims/<session-key>/<page-key>.json` is a symlink
  locating it for the owning session's discovery, which admits a locator only when the
  claim names that session, so a stale locator cannot take back a transferred page
  (`claims.held_claims`, `claims.retire_claim`). `page init` on a fresh page clears the
  prior claim across shapes and its locator.

- `<state-home>/http-connections/<page-key>.json` — the host's grants of authenticated
  HTTPS reads (`http_connections.CONNECTIONS`), each one origin, one credential header
  and a request allowance that `leaf connection bind` sets and every request, failed
  ones included, debits before network I/O. The 0600 record holds the credential value
  from the binding process's environment. Grants sit outside page resources, revisions
  and exports, so copying or publishing a page confers no access; samples and captured
  previews can't use them. The grant trusts every GET path on its origin, and the
  module header owns what a request may do. `page init` on a fresh page removes every
  stored grant for the path across shapes.

- `<state-home>/page-listings/<page-key>.json` — disposable output of a serving
  page's own activity and counts, for its neighbours and `leaf page list`
  (`page_listing_publisher.py`). No page's fold reads it.

- `<state-home>/render-readings/<page-key>.json` — the page's latest render check
  (`render_reading.py`), for its server (`handover_pass.py`), for the
  parts `leaf page state` lists and for the parts `leaf thread create --part` and
  `leaf thread reply --part` take. No page's fold reads it, and without it a revision is
  read again. `page init` on a fresh page removes the prior reading across shapes.

- `<state-home>/drawn-visuals/<page-key>.json` — disposable single-pass visual-parts
  cache written by on-demand `drawn_anchor.drawn_visuals` (targeted
  `leaf page state <page> <visual-id>` and `thread create`/`reply --part`), kept
  separate from `render-readings` so caching visuals never marks a revision render-checked
  for `handover_pass.py`.

## Revision delivery

The live root serves the active revision, and revision and version addresses go through
the same delivery, all naming the page root as canonical (`revision_delivery.py`). The
revision manifest's `executable` digest decides whether an open tab patches its
document or replaces it (`revision_artifact.py`). The browser compares the two
authored DOM baselines to decide which widgets a patch keeps (`features/version.js`).

An activation that also changes the log stages its bundle, names it in its first
admitted event, and writes the revision marker last, and the next page transaction
finishes one that was interrupted (`revision_activation.py`).

## Page state

`leaf page state` is an on-demand reading of these files, which `agent_state.py`
assembles from the reading `/api/state` serves. It doesn't repeat the document: an
agent reads the HTML at `active.file` beside its `state`, which lists each user action
in force. `event_seq` is the last event the reading folded, which
`leaf page events --after` takes, and is not the acknowledgement cursor. Page ids and
event ids share one address space, so `page check` refuses an authored id that an
event in the log already has.

Deliveries live outside page directories, at `<state-home>/deliveries/<id>.json`,
because one envelope can hold batches from several pages and must resolve the same in
every harness. Once written, a delivery never changes (`delivery.py`); Codex's mutable
delivery records are separate, and archiving them leaves the delivery
`leaf delivery read <id>` addresses in place.

## Recording outcomes

Record a fact at the boundary that learns it. If it changes what the page owes,
shows or delivers on replay, it belongs in the admitted event log. If a later
review needs to know what happened during execution, put a structured observation
in the page's private trace. Keep the producer's result, reason codes, units and
the identifiers needed to join it to the work. A later query can aggregate these
facts without parsing messages or re-running today's decision on yesterday's input.

| Question                                                               | Evidence                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What did the user decide, and when did the agent pick it up or answer? | The admitted events and their references. `page_timings.py` joins the milestones.                                                                                                                               |
| What did the tab do or see?                                            | Browser observations with a tab identity, sequence and monotonic time. The HTTP request row gives the server's status, elapsed time and codes for a final event refusal.                                        |
| What context did Leaf offer the agent?                                 | The frozen delivery holds its contents. The hook records the route and size of each offer. The page-scoped CLI records the bytes it wrote. The harness transcript is evidence of what entered the conversation. |
| What did a background operation accomplish and cost?                   | The component that completes a watch, render pass, title request or fork records its outcome and the timing or usage it measured.                                                                               |
| What did the website collect?                                          | The hosted service has a separate disclosure boundary. [Worker diagnostics](../../worker/README.md#diagnostics) describes its structural logs and aggregate product events.                                     |

A run spanning pages can leave evidence on every participating page. Identical
observations share an `observation` id and timestamp. Where a run has different
effects on each page, keep its run id beside each page's own result. Count the
run once when totaling costs. A hook can drop an observation if another writer
holds the trace lock at its deadline-sensitive handoff. Unobserved output, time
or token usage stays unknown. A time, distribution or total computed from the logs belongs in the
query that needs it.

`observation_log.py` writes and reads the trace. `leaf page observations` reads
one page, `leaf-dev logs` answers timing and usage questions, and
`leaf session-review` surveys the local state home. A snapshot such as
`reader.json` answers what is current. Its latest value cannot establish
what was true at an earlier instant.
