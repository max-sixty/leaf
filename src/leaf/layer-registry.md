# Layer composition and registry contract

A page records which packages it selects, in `layer.json` (`registry.storage.LAYER`),
and never the layer they make. Every Leaf that serves, checks or exports the page
composes the layer itself: its own kernel and default package first, then the listed
packages in order, each one bundled with Leaf, installed on the machine, or copied into
the page (`layer.selected_layer`). `../../skills/leaf/references/extending-leaf.md`,
"Layout and commands", says how two packages merge. The browser runtime comes from the
same Leaf (`runtime_selection.py`), so a page's widgets, theme, vocabulary and runtime
always match each other. A page's look is one of the listed packages, and Leaf adds
none, so a page that lists no look is drawn in the browser's own defaults.

A revision captures the page's content, its own declarations and modules, and the
selection. So an approved revision keeps what the user wrote and decided, and its look
comes from the Leaf serving it and may change with that Leaf.

`page init` writes the selection. A new one must compose, and the page's own
declarations must validate against it, before anything is written, so a refused change,
like one that changes nothing, leaves the page and its server as they were. A change
that goes through restarts the server. Running `page init` again keeps the selection
unless `--package` or `--no-packages` replaces it. What the user decided and the agent
reported never blocks a change. Each records the operation it was admitted under
(`events.md`, "Admission", `meaning.state`), so one the new layer still accepts goes on
applying, and any other stays in the log and sets nothing.

To read a page's documents, state or instructions, Leaf takes the merged vocabulary
without validating it. It validates the vocabulary, and parses the layer's stylesheets
and modules, only where it uses the whole layer: to serve, check, export or inspect the
page, or to capture a revision that names one of the layer's files. So a package that
breaks after `page init` is refused by `page check` and `server start`, which name the
repair, and hooks and read-only commands go on working.

## Page protocol

Leaf stores two kinds of thing that another Leaf may read later: events in a page's log,
and records beside it. When you change the shape or the meaning of one, a number moves
so that a Leaf which would misread it doesn't try.

- **An event.** Raise `$events.protocol` (`browser/runtime/kernel-registry.json`) when
  you change a logged event's schema, add or drop an event kind, or read an existing
  logged value another way, such as whether a reaction is owed an answer, even though no
  schema moved. A new kind counts because a reader silently skips any kind it doesn't
  know.
- **A record outside the log**, which is a `state.Record` or the comment box's draft
  (`$events.draft`). Raise that record's own `since` by one when its schema changes or a
  value in it takes another meaning. A new kind of record starts at `1`. Raising the
  protocol moves no `since` but `layer.json`'s, which is the protocol.
- **What the serving Leaf supplies**: how messages draw, how quotes resolve, the served
  state, the verbs a package declares. Neither number moves, because no older reader
  meets it. Public package APIs don't move one either while Leaf is in alpha, even where
  a change breaks a package's modules (`page check --render` and
  `package check --render` report those). Once Leaf is released, only a protocol bump
  may break an existing page.

The build compares every schema with `build/browser/protocol-baseline.json` and refuses
a change that moved no number, unless it touches only words such as a `description`
(`build/browser/protocol.mjs`). It can't see a change of meaning, so that one is yours
to notice.

### A page at another protocol

A page's protocol is the number in its layer record's `format`, `leaf-layer/<protocol>`,
which `page init` writes. A Leaf serves and writes only pages at its own number, and
checks it before reading anything else in the record (`registry.storage.layer_record`).

- **Higher than this Leaf's**: servers, admission and every command that reads the layer
  refuse the page and say to upgrade Leaf. No Leaf takes a page to a lower number.
- **Lower**: the session holding the page renews it, at its first command that writes to
  the page or its first hook that reads the session's pages (`vendoring.renew_layer`). A
  read-only command neither renews the page nor touches its server, and if it needs the
  layer it refuses the page and names `page init` as the repair.

Renewal keeps the log and the selection. It refuses a log with a line it can't read or
an event kind it doesn't know (`refusals.PageUnreadable`), since every reading would
otherwise skip that event. The session's hooks and watch then skip the page, and the
prompt hook names it to the agent, which moves the page's work to a new directory.
Besides `format`, `packages` is the only field a Leaf reads from a layer record at
another protocol, so both keep their names and meanings through any change to that
record.

`session-lifetime.md`, "Which Leaf runs a session", says what a Leaf may do to a page
held by a session that runs a different one.

### A record at another shape

Each shape of a record has a file of its own, with `@<since>` before the suffix
(`state.Record.file`), and a Leaf reads and replaces only the files of its own shapes.
So two versions of Leaf can run side by side. What a file of another shape means depends
on the record:

- **Records that arbitrate between Leaves**: a page's claim and its session's lifecycle,
  a page's service, and a grant of authenticated reads (`http_connections.py`). A file
  of another shape counts as a record in force, whatever it says, so a Leaf refuses to
  act against it and names the repair. What ends the record ends it at every shape: the
  session's end, `server stop`, withdrawing the grant, or taking over the page.
- **Drafts** hold words the user hasn't sent, so `page check` tells the agent about a
  drafts file of another shape.
- **`layer.json`** is a single file, with no `@<since>` in its name. Its `since` is the
  page protocol.
- **Every other record** of another shape is ignored, as if there were none, and may be
  deleted.

## Layer identity

An open tab has to notice when the layer it runs under has been replaced.
`layer.layer_identity` digests the names of the composed packages, in order, with the
browser files of each package that Leaf doesn't ship. A package Leaf ships adds only its
name, because its files change only with Leaf, which the runtime identity covers. The
identity is computed as the layer is composed and stored nowhere, so installing a
package again, or replacing a page's copy of one, changes it under a server that is
already running.

A document carries the identity it was served with (`data-lf-layer`), and the tab sends
it with each event (`Leaf-Layer`). The server resolves the layer of the tab's revision
afresh for each request, names its identity in the same header of the response
(`vocabulary.page_layer`), and doesn't admit an event sent under another. The tab
rejects a response with another identity, and reloads only when its own request for the
registry reports the new one too, so that it can't loop against a server still running
older code.

A revision captures the selection and not the identity. A new selection therefore makes
a new revision, which open tabs load as a fresh document rather than a patch. Another
version of Leaf makes no new revision, even where it composes the same selection
differently.

The runtime has an identity of its own, which covers everything a Leaf ships and which
every response names (`Leaf-Runtime`, `runtime_selection.py`). A tab opened before a
restart under another Leaf rejects the new server's responses and reloads, rather than
read a newer server's state with older code. `runtime/bootstrap.js` also reloads a tab
when its server or its layer has changed, and on leaf.page when the site has a new
release. A page that never finished starting is reloaded once, when it reaches its
server.

## Composition stamps

Composition adds these facts to the vocabulary, so that validation and every later
reader see one complete version instead of each deriving them. The first three replace
anything a package declared under those names:

- `$modules`: the module that draws each element. Having one is what makes a tag a
  widget that its module draws, rather than one drawn by CSS alone. A page's own
  `page/widgets/<tag>.js` comes before a package's.
- `$decisions`: for each widget that asks for a decision, the verb that records it, and
  which of the widget's child elements each outcome takes off the page.
- `$states`: for each verb, whether the user or the agent writes it, and the operation
  that an admitted event records in `meaning.state`.
- The parts of an element's schema that a declaration may leave out: its defaults, the
  `id` every element takes, the values the layer allows for an attribute such as a tone,
  the pattern that an attribute holding a name must match, and the attribute (`restated`
  for the user's verbs, `overruled` for the agent's) with which a revision takes back an
  event that set the whole widget.

`registry.layer.stamp_composition` and `registry.contract.complete_declarations` write
them.

Python and the browser also read some facts straight from the serving Leaf's kernel
registry: the ones listed in `registry.layer.KERNEL_FACTS`, and what `$events.kinds`
says of each kind. A package can't change these, and the check commands tell its author
when it tries.
