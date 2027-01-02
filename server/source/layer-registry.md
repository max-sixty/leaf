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
the command says so, and the page makes no new revision until they pass. Running `page init` again keeps the selection unless `--package` or `--no-packages`
replaces it. What the user decided never blocks a change. Each action records the
operation it was admitted under ([events.md](../records/events.md), "Admission",
`meaning.state`), so one the new layer still accepts goes on applying, and any other
stays in the log and sets nothing, which `page check` and claiming the page say of what
the user decided.

Leaf validates a page's merged vocabulary whenever it reads one, so a package whose
registry breaks stops every command that reads the page's state or documents. A
declaration is JSON, so hooks, `package check` and the browser can read it without
running the package's code.

Composing the vocabulary leaves out a key that this Leaf doesn't know, so a saved page
whose own control was written for another Leaf still opens. An author's misspelling
would reach the user the same way, as an answer that no one hears, so `package check`
refuses a package that declares such a key, and no changed source of a page that
declares one goes live, by a save, a reply or a publish. The last valid revision stays
live, and the page's state names the key. `page check` and `page init` only advise of a
key that the live revision already holds, or that a package the page selects declares,
whose author may be someone else. Leaf checks the rest of the layer only where it uses it:

- **Stylesheets** are parsed to change the page's selection, and to serve, check, export
  or inspect the page. One that doesn't parse is refused, and the refusal names the
  file. Commands that only read the page go on working.
- **Modules** are read when a selection changes, and by `leaf package check` and
  `leaf package install`. Widget modules may be TypeScript, which Leaf strips to `.js`
  as it reads them. Leaf refuses a module that doesn't parse, a `.ts` beside a `.js` of
  the same name, a widget module that nothing loads, and an import of a layer file that
  isn't a script or JSON, or that has a query or fragment on its path. An import by bare
  name, such as `lodash`, or from
  another site is left to the browser. Leaf's own suite checks bundled modules. Serving
  and exporting read the JavaScript bytes without repeating the package checks.
  `page check` reports lint findings as advice. A page widget that Leaf cannot strip
  prevents capture.

Where a package is gone, as once the user uninstalls it, the page's revisions are read
and served without it (`orWithoutLost`). A server that was running keeps the package it
had, and an update of Leaf leaves that server up. Exporting the page is refused. No saved
source goes live until the selection leaves the package out or names one Leaf can find,
which the page's state and `page check` say.

Where a package's registry is broken, hooks skip that page and go on with the session's
others, and the prompt hook tells the agent what broke and how to repair it. The page's
log keeps the user's input, and the first hook after the repair hands it over.

## Page protocol

`$events.protocol` (`browser/runtime/kernel-registry.json`) is the semantic version,
`major.minor`, of what a page saves. A Leaf promises to open every page of its own major
version, up to its own minor, and before 1.0 only its own number's. It renews an earlier
page beyond that promise too, where it knows every kind in the log ("A page at another
protocol"), and an answer saved under a name since renamed is then lost without a word.
So the change that first raises the major also has renewal refuse the pages before it.

What a page saves is its log, `layer.json`, `drafts.json` with the comment box's payload
(`$events.draft`), and what those and its source name of Leaf's own widgets: each tag's
attributes, its verbs and what each records, the prefixes of its parts, and the schema
and item key of each data contract but Fleet's, since what has to last there is in the log. The
build compares it with `build/browser/protocol-baseline.json` and refuses a lower move
than the change needs (`build/browser/protocol.ts`). Before 1.0 it compares only event
records, `layer.json` and `drafts.json`, and any change to them moves the minor:

- **Minor**: a name or a looser limit added beside what was there, such as an optional
  field, an event kind, a verb or an optional attribute.
- **Major**: anything else, such as a name renamed, removed or newly required, or a
  narrower type.

The build can't see an existing value read another way, which is major and yours to
notice.

These move no number:

- **Records outside the page's files**: other `defineRecord` records
  (`storage/records.ts`), and page listings (`readPageListing`). A reader ignores fields
  it doesn't know, and a record that doesn't fit its schema reads as absent, except
  where writing over it would lose the user's words, links or credentials: drafts, the
  host key and connection grants fail instead (`readStrict`).
- **What the serving Leaf supplies**: how messages draw, how quotes resolve and the
  served state.
- **Packages Leaf doesn't ship**: what they declare, and, while Leaf is in alpha, the
  public package APIs they use. `page check --render` and `package check --render`
  report a module that a change breaks.

### A page at another protocol

A page's protocol is the one in its layer record's `format`, `leaf-layer/<protocol>`,
which `page init` writes. A Leaf checks it before reading anything else in the record
(`readLayerRecord`).

- **Later than this Leaf's**: servers, admission and every command that reads the layer
  refuse the page, and say that a newer Leaf wrote it and how to update.
- **Earlier**: the session holding the page renews it, or whichever acts first where no
  live session holds it, at the first command that writes to the page or the first hook
  that reads the session's pages (`renewLayer` in `pages/renewal.ts`). A read-only
  command neither renews the page nor touches its server, and if it needs the layer it
  refuses the page and names `page init` as the repair. Where another session holds the
  page, the refusal says so. So nothing a page saves is later than its protocol.

Renewal keeps the log and the selection. It refuses a log with an event kind it doesn't
know, since every reading would otherwise skip that event, a page that lacks the files of
a revision its log names, and an unreadable `drafts.json`. It decides all three with the
page still served, so the user's tab keeps the server it has, and what they send there
lands in the log. The session's hooks and watch then skip the page, and the prompt hook
names it to the agent, which moves the directory aside and makes the page again in its
place, on its port, so the user's tab, unsent words and links carry over. Besides
`format`, `packages` is the only field a Leaf reads from a layer record at another
protocol, so both keep their names and meanings through any change to that record.

[session-lifetime.md](../agents/session-lifetime.md), "Which Leaf runs a session", says
what a Leaf may do to a page held by a session that runs a different one.

### Unversioned records

A page server whose `service.json` disappears or becomes unreadable exits, and a stop or
start removes an unreadable `service.json` so a running server exits. `layer.json` is
the one single file carrying `format: "leaf-layer/<protocol>"`.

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
reader see one complete version instead of each deriving them. The first two replace
anything a package declared under those names:

- `$modules`: the module that draws each element. Having one is what makes a tag a
  widget that its module draws, rather than one drawn by CSS alone. A page's own
  `page/widgets/<tag>.js` (or `.ts`, captured as `.js`) comes before a package's.
- `$states`: for each verb, the operation that an admitted event records in
  `meaning.state`.
- The parts of an element's schema that a declaration may leave out: its defaults, the
  `id` every element takes, the values the layer allows for an attribute such as a tone,
  the pattern for an attribute holding a name, an asking widget's `goal`, and the
  `invalidated` attribute with which a revision takes back an event that set the whole
  widget.

`source/registry.ts` writes them. The server and the browser also read some facts
straight from the serving Leaf's kernel registry: the ones listed in `KERNEL_FACTS`, and
what `$events.kinds` says of each kind. A package can't change these.
