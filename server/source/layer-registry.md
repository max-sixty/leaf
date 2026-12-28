# Layer composition and registry contract

A page records which packages it selects, in `layer.json`, and never the layer they
make. Every Leaf that serves, checks or exports the page composes the layer itself: its
own kernel and default package first, then the listed packages in order, each one
bundled with Leaf, installed on the machine, or copied into the page (`source/layer.ts`,
`source/layer-sheets.ts`). `../../skills/leaf/references/extending-leaf.md`, "Layout and
commands", says how two packages merge. The browser runtime comes from the same Leaf
(`serving/runtime.ts`), so a page's widgets, theme, vocabulary and runtime always match
each other. A page's look is one of the listed packages, and Leaf adds none, so a page
that lists no look is drawn in the browser's own defaults.

The files a page keeps or an install publishes are the ones Leaf checked, whatever an
editor writes meanwhile. A page server reads every package its Leaf ships as it starts,
so it keeps answering from those bytes when an update replaces that Leaf, for every
version of the page.

A revision captures the page's content, its own declarations and modules, and the
selection. So an approved revision keeps what the user wrote and decided, and its look
comes from the Leaf serving it and may change with that Leaf.

`page init` writes the selection. A new one must be one Leaf can compose, which is
settled before anything is written, so a refused change, like one that changes nothing,
leaves the page and its server as they were. A change that goes through restarts the
server. If the page's own declarations or source fail the checks under the new layer,
the command says so, and the page makes no new revision until they pass. Running `page
init` again keeps the selection unless `--package` or `--no-packages` replaces it. What
the user decided and the agent reported never blocks a change. Each records the
operation it was admitted under ([events.md](../records/events.md), "Admission",
`meaning.state`), so one the new layer still accepts goes on applying, and any other
stays in the log and sets nothing, which `page check` and claiming the page say of what
the user decided.

Leaf validates a page's merged vocabulary whenever it reads one, so a package whose
registry breaks stops every command that reads the page's state or documents. It checks
the rest of the layer only where it uses it:

- **Stylesheets** are parsed to change the page's selection, and to serve, check, export
  or inspect the page. One that doesn't parse is refused, and the refusal names the
  file. Commands that only read the page go on working.
- **Modules** are read when a selection changes, and by `leaf package check` and
  `leaf package install`. One that doesn't parse is refused. So are a widget module that
  nothing loads, and an import of a layer file that isn't a script or JSON, or that has
  a query or fragment on its path. An import by bare name, such as `lodash`, or from
  another site is left to the browser. Leaf's own suite checks the modules of the
  packages it ships, so no page command reads those. Serving and exporting don't check a
  module's code. `page check` reports what is wrong in the packages copied into the page
  and in the page's own widgets, and that alone doesn't fail the check.

Where a package is gone or its registry is broken, hooks skip that page and go on with
the session's others, and the prompt hook tells the agent what broke and how to repair
it. The page's log keeps the user's input, and the first hook after the repair hands it
over.

## Page protocol

Leaf stores two kinds of thing that another Leaf may read later: events in a page's log,
and records beside it. When you change the shape or the meaning of one, a number moves
so that a Leaf which would misread it doesn't try.

- **An event.** Raise `$events.protocol` (`browser/runtime/kernel-registry.json`) when
  you change a logged event's schema, add or drop an event kind, or read an existing
  logged value another way, such as whether a reaction is owed an answer, even though no
  schema moved. A new kind counts because a reader silently skips any kind it doesn't
  know. So does a field that Leaf adds to the `detail` of a record kind
  (`detailSchema`), which the build doesn't compare: a reader sets aside an action whose
  detail its own schema refuses, and the user's edit with it.
- **A record outside the log**, which is a `defineRecord` record (`storage/records.ts`),
  `layer.json`, or the comment box's draft (`$events.draft`). Raise that record's own
  `since` by one when its schema changes or a value in it takes another meaning. A new
  kind of record starts at `1`. Raising the protocol moves no `since` but
  `layer.json`'s, which is the protocol.
- **A page's listing** (`readPageListing`), which every Leaf writes to the same file. No
  number moves, because a reader takes the fields it can and shows a default for each
  other one.
- **What the serving Leaf supplies**: how messages draw, how quotes resolve, the served
  state, the verbs a package declares. Neither number moves, because no older reader
  meets it. Public package APIs don't move one either while Leaf is in alpha, even where
  a change breaks a package's modules (`page check --render` and
  `package check --render` report that). Once Leaf is released, only a protocol bump may
  break an existing page.

The build compares every schema with `build/browser/protocol-baseline.json` and refuses
a change that moved no number, unless it touches only words such as a `description`
(`build/browser/protocol.mjs`). It can't see a change of meaning, so that one is yours
to notice.

### A page at another protocol

A page's protocol is the number in its layer record's `format`, `leaf-layer/<protocol>`,
which `page init` writes. A Leaf serves and writes only pages at its own number, and
checks it before reading anything else in the record (`readLayerRecord`).

- **Higher than this Leaf's**: servers, admission and every command that reads the layer
  refuse the page and say to upgrade Leaf. No Leaf takes a page to a lower number.
- **Lower**: the session holding the page renews it, or whichever acts first where no
  live session holds it, at the first command that writes to the page or the first hook
  that reads the session's pages (`renewLayer` in `pages/renewal.ts`). A read-only
  command neither renews the page nor touches its server, and if it needs the layer it
  refuses the page and names `page init` as the repair.

Renewal keeps the log and the selection. It refuses a log with an event kind it doesn't
know, since every reading would otherwise skip that event, and a page that lacks the
files of a revision its log names. It decides both with the page still served, so the
user's tab keeps the server it has, and what they send there lands in the log. The
session's hooks and watch then skip the page, and the prompt hook names it to the agent,
which moves the directory aside and makes the page again in its place, on its port, so
the user's tab, unsent words and links carry over. Besides `format`, `packages` is the
only field a Leaf reads from a layer record at another protocol, so both keep their
names and meanings through any change to that record.

[session-lifetime.md](../agents/session-lifetime.md), "Which Leaf runs a session", says
what a Leaf may do to a page held by a session that runs a different one.

### A record at another shape

Each shape of a record has a file of its own, with `@<since>` before the suffix, and a
Leaf reads and replaces only the files of its own shapes. So two versions of Leaf can
run side by side. What a file of another shape means depends on the record:

- **A page's service.** A stop or a start removes the page's service record at every
  other shape, which ends the server that wrote it. A start then serves the page at a
  new address.
- **Grants** of local files and authenticated reads (`source/file-bindings.ts`,
  `serving/connections.ts`). Withdrawing one removes the page's grants of that kind at
  every other shape, since this Leaf can't read which of them hold it.
- **Drafts** hold words the user hasn't sent, so `page check` tells the agent about a
  drafts file of another shape.
- **`layer.json`** is a single file, with no `@<since>` in its name. Its `since` is the
  page protocol.
- **Every other record** of another shape is ignored, as if there were none. For a
  page's claim or its session's lifecycle, that leaves the page with no holder
  ([session-lifetime.md](../agents/session-lifetime.md), "When a record's shape moved").

## Layer identity

An open tab has to notice when the layer it runs under has been replaced. The layer's
identity digests the names of the composed packages, in order, with the files a browser
receives of each package that Leaf doesn't ship, which is all but its `instructions/`. A
package Leaf ships adds only its name, because its files change only with Leaf, which
the runtime identity covers. The identity is stored nowhere, so installing a package
again, or replacing a page's copy of one, changes it under a server that is already
running.

A document carries the identity it was served with (`data-lf-layer`). The server
resolves the layer of the tab's revision afresh for each request and names its identity
in the response (`Leaf-Layer`). The tab rejects a response with another identity, and
reloads only when its own request for the registry reports the new one too, so that it
can't loop against a server still running older code.

A revision captures the selection and not the identity. A new selection therefore makes
a new revision, which open tabs load as a fresh document rather than a patch. Another
version of Leaf makes no new revision, even where it composes the same selection
differently.

The runtime has an identity of its own, which covers what a Leaf ships that runs in an
open page, bundled packages included (`serving/runtime.ts`). The server names it with
each document and each answer about the page (`Leaf-Runtime`), except on leaf.page,
where the site's release does that job (`Leaf-Release`). A tab opened before a restart
under another Leaf rejects the new server's state and reloads, rather than read a newer
server's state with older code. A page that failed to start can't compare answers, so
`browser/runtime/bootstrap.ts` asks the server instead, and reloads the page when the
server, its layer or the site's release is a new one. If something the page needs didn't
load, it also reloads once from the same server; if that reload still can't start, it
stops asking and leaves reloading to the user.

The server checks an event from a tab running an older layer or runtime as it checks any
other: against the vocabulary of the event's revision
([events.md](../records/events.md), "Admission"), as the server composes that layer now.
An event that vocabulary can't take is refused, and one whose verb kept its name and
schema while its meaning changed is recorded in the new meaning. The tab reads what the
answer says became of the event but not the state beside it, and reloads once everything
the user did has an answer and they have stopped typing.

## Composition stamps

Composition adds these facts to the vocabulary, so that validation and every later
reader see one complete version instead of each deriving them. The first three replace
anything a package declared under those names:

- `$modules`: the module that draws each element. Having one is what makes a tag a
  widget that its module draws, rather than one drawn by CSS alone. A page's own
  `page/widgets/<tag>.js` comes before a package's.
- `$decisions`: for each widget that asks for a decision, the verb that records it, and
  the tags inside the widget that each outcome takes off the page.
- `$states`: for each verb, whether the user or the agent writes it, and the operation
  that an admitted event records in `meaning.state`.
- The parts of an element's schema that a declaration may leave out: its defaults, the
  `id` every element takes, the values the layer allows for an attribute such as a tone,
  the pattern for an attribute holding a name, an asking widget's `goal`, and the
  attribute (`restated` for the user's verbs, `overruled` for the agent's) with which a
  revision takes back an event that set the whole widget.

`source/registry.ts` writes them. The server and the browser also read some facts
straight from the serving Leaf's kernel registry: the ones listed in `KERNEL_FACTS`, and
what `$events.kinds` says of each kind. A package can't change these.
