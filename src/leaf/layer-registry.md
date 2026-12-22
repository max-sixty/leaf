# Layer composition and registry contract

A page records the packages it selects in `layer.json` (`registry.storage.LAYER`), never
the composed layer itself. Every Leaf process that serves, checks, or exports the page
composes the layer from that selection, its own core and bundled packages, and the user's
installed packages, using the order and merge granularity in
`../../skills/leaf/references/extending-leaf.md`, "Layout and commands"
(`source/registry/layer.py` performs the merge and `layer.selected_layer` holds the
result). The browser runtime comes from the same Leaf (`runtime_selection.py`), so a
page's widgets, theme, vocabulary, and runtime always ship together. Each revision
captures its authored content, its own declarations and modules, and the package
selection, so an approved revision keeps what the user wrote and decided while the current
Leaf draws it. `page init` writes the selection; re-running it with a different
selection restarts a served page's server (`../../skills/leaf/references/serving-pages.md`,
"Leaf updates"). `vendoring.cmd_init` decides whether `page init` changes anything, and
`page init --dry-run` reports that result as `changed` without writing or stopping the
server. The page lock serializes `page init` with service changes and contract-bearing
writes (`page-storage.md`).

Before `page init` writes a selection, the selection must compose and the page's own
declarations must validate against the composed layer. Historical actions and reports
never block a layer change. Each admitted state change records its operation and detail
domain in `meaning.state`, so a past decision that the new domain still accepts keeps
painting, while one outside the domain — or whose widget is gone, no longer declares the
operation, or changed writer — stays in history only.

Reading a page's documents, state, or instructions requires only the layer's vocabulary:
the merged registry, the paths of widget modules, and the packages' instructions. Leaf
validates the merged registry and parses the layer's stylesheets and modules only when
serving, exporting, checking, or inspecting the page, or when capturing a revision whose
markup references a file served by the layer. If a package stops composing after
`page init` (for example, after an in-place edit or under a stricter Leaf that rejects a
registry or stylesheet), `page check` and `server start` reject it and name the repair,
while hooks and read-only commands continue to work.

The layer record holds the package selection, and its `format` field names the page
protocol ("Page protocol"):

- **`packages`**: lists the selected packages in the order every Leaf composes them after
  the mandatory layer. A page's theme is one of them, including Leaf's bundled `reading`
  theme: Leaf composes only the packages listed here, so a page with no theme starts from
  browser defaults (`vendoring.py` records this decision). Re-running `page init` keeps
  the existing selection unless `--package` or `--no-packages` replaces it.
  `extending-leaf.md`, "Cascade layers, sheets, and tokens", documents the authoring
  interface.

## Layer identity

An open document speaks the identity of the layer it runs under (`layer.layer_identity`):
a digest of the composed packages' names, in order, and of the files a browser receives
of each package Leaf doesn't ship, an installed package's snapshot or a page's copy; the
packages' agent instructions are left out. A package Leaf ships, the
kernel's or a bundled one, adds only its name, since its bytes change only with Leaf,
which the runtime identity covers. No file stores the identity: every Leaf computes it
from a selection as it composes the layer, so a `package install` of a selected name, or
a `page init` that replaces a page's copy, gives the page a new identity under the server
already running it.

The registry a served document loads includes the identity under `$layer` beside the
selection (`runtime_selection.executing`), the document carries it (`data-lf-layer`),
event requests include the tab's (`Leaf-Layer`), and every response names the identity
of the layer the revision the tab reads runs under, read anew for that response
(`vocabulary.page_layer`). So a tab holding
an older layer rejects a mismatched response instead of letting the server misinterpret
its event. The tab reloads only after its registry probe also reports the new identity,
preventing reload loops against a server still running older code.

A revision's capture keeps the selection, not the identity, and its executable digest
includes the selection: a new selection delivers a fresh document to open tabs rather
than a DOM patch, while two Leaf versions that compose one selection to different
identities still capture one revision (`revision_artifact.py`).

The runtime and layer that a document executes are identified separately by the runtime
identity (`runtime_selection.py`), which hashes every layer input in the serving Leaf's
tree. When no website release names the runtime, each served document carries it in
`data-lf-runtime-identity`, its assets are served under it, and every response carries
the server's identity in `Leaf-Runtime`. A tab opened before a restart under an updated
Leaf therefore rejects mismatched responses and reloads rather than reading newer server
state with older browser code. Served state also names this Leaf as the layer's
`producer` (`layer.running_leaf`), which About this page shows as **Leaf version**.

A served page's bootstrap (`runtime/bootstrap.js`) reloads the tab when the server
incarnation (`Leaf-Server`), the layer identity, or the website release changes. It
also reloads once (marked so it doesn't loop) when an incomplete page (lacking
`data-lf-interactive`) later reaches its own server. A rejected or unchanged `page init`
keeps the existing server and layer, so open tabs don't reload.

## Page protocol

The page protocol (`$events.protocol` in `kernel-registry.json`) decides who serves a
page: a Leaf installation serves and writes only pages at its own number. Bump it for
any logged event change that the build rejects below, or whenever a Leaf at the current
number would misread an event logged by another Leaf at that number (for example, when an
existing logged value takes a new meaning). Records that Leaf keeps outside a page's log
version their own schemas separately (below). Changes to what the serving Leaf supplies —
even changes to how logged messages draw or how comment quotes resolve — don't bump the
protocol. Once Leaf is released, only a protocol bump may break an existing page. While
Leaf is in alpha, public package APIs may change without a bump (`page check --render`
and `package check --render` report broken modules). A page stores its protocol in its
layer record's `format` field (`leaf-layer/<protocol>`), written by `page init`.

Every reader of `layer.json` checks that protocol number before reading any field
(`registry.storage.layer_record`). When the protocol number differs from this Leaf's:

- Page servers, event admission, and commands that read the layer without renewing it
  refuse the page and name the repair: upgrade to a newer Leaf for a higher protocol
  (no Leaf downgrades a page), or run `page init` under this Leaf for a lower protocol.
- A session holding a page at a lower protocol renews it on the first command that writes
  to the page or the first hook that reads its pages (`vendoring.renew_layer` lists which
  ones renew); read-only commands leave the page and its server alone.
- Renewal keeps the page's event log. If this Leaf fails to read a line of that log, or
  finds an event kind it doesn't know, renewal refuses the page as unreadable
  (`refusals.PageUnreadable`), since every reading would otherwise skip that kind without
  a word. It also refuses a page that holds no files for its live version, or whose log
  holds an event made on a revision it never put live. All of this is decided with the
  page still served, so the user's tab keeps the server it has, and what
  they send there lands in the log. Hooks, `watch`, and page followers then skip it and
  report it to the agent, which moves the page to a new directory. A session's hooks and
  watch run the copy of Leaf that its harness loaded; `session-lifetime.md`, "Which Leaf runs a session",
  explains what another Leaf may do to pages held by that session.

Any schema change to the layer record keeps `packages` as the page's selection with the
same meaning. It is the one field a Leaf reads from another Leaf's layer record so
renewal preserves the package selection (`registry.storage.layer_packages`).

Because Leaf's readers skip event kinds they don't know, adding a new event kind bumps the
protocol just like changing or dropping one, so every Leaf at a given protocol knows the
same event kinds.

`build/browser/protocol-baseline.json` records the schemas for `$events`, each
`state.Record`, and the comment box's draft as they last stood. The build (`build/browser/protocol.mjs`)
rejects any change to an event record beyond annotations, or any added or removed kind,
until `$events.protocol` increments.

Every persisted record outside a page's log and document — each `state.Record` in a page
directory or the state home, plus the comment box's draft (`$events.draft`) — stores
`format: "leaf-<kind>/<since>"`. The `since` integer versions that record's schema
independently of `$events.protocol`:

- A new record kind starts at `1`.
- Increment `since` by `1` whenever the record's schema changes or an existing value takes
  a new meaning; a `$events.protocol` bump alone doesn't change `since`.
- The build rejects any schema change that leaves `since` unchanged, and rejects any
  decrease in `since`.

Each schema version lives in its own file, named with `@<since>` before its suffix
(`state.Record.file`). A Leaf installation reads and overwrites only files matching its
own `since`, so two Leaf versions running side by side leave each other's
non-coordination files untouched. Some record categories behave specially across schema
versions:

- **Cross-Leaf coordination records** (a page claim and its session lifecycle, a page
  service record, or a grant): if a file of _any_ schema version exists, Leaf treats the
  record as active regardless of its contents, refuses conflicting actions, and names the
  repair. Operations that end the record (session end, server stop, grant withdrawal, or
  page takeover) end it across all schema versions (`state.Record`).
  (`session-lifetime.md`, "Which Leaf runs a session", explains how an ended session's
  older `SESSION` file affects page claims.)
- **Drafts (`drafts@<since>.json`):** `page check` reports a drafts file from another
  schema version so the agent can point the user to their unsent words; all other
  non-coordination records from other schema versions are disposable.
- **Layer record (`layer.json`):** keeps a single un-suffixed file whose `since` is
  `$events.protocol` (`registry.storage.write_layer`). Its schema changes only on a
  protocol bump, and a file at another protocol belongs to another Leaf version (handled
  as above).

## Composition stamps

Every composition (`page init`'s layer and a page's own declarations over it) fills in
derived entries before validation so validation and all later readers see the same
complete schema:

- **`$modules`** (`source/registry/contract.MODULES`): maps each declared element that has
  a module to its module path among the composed files — `widgets/<tag>.js` in the kernel
  or a package, or `page/widgets/<tag>.js` (which takes precedence). Having a module makes
  a tag an upgraded widget without a separate flag in the declaration.
- **Declaration defaults** (`source/registry/contract.complete_declarations`): fills in
  omitted `content`, attribute schema, `type` and `additionalProperties` on attribute and
  verb `detail` schemas, each verb's `unit` and record `kind`, and each attribute bound by
  an input (as a string in the attribute schema, and in `refers` for the attribute named
  by its `reference`).

Composition then stamps browser-facing facts (`source/registry/layer.stamp_composition`),
overwriting any values a package declared, and finishes the attribute schemas that
validation reads:

- **`$decisions`**: each widget's deciding verb (`verbs`) and the member tags that each of
  its outcomes retires.
- **`$states`**: each verb's writer and the operation definition that an admitted event
  records.
- **Completed attribute schemas**: attributes naming a layer vocabulary (such as a tone)
  receive the layer's list as `enum`; every element accepts `id`; attributes holding a
  name that Leaf looks up (such as `id`) receive the name grammar as `pattern`; and a
  widget with a verb whose unit is the whole widget receives the boolean attribute a
  revision sets to take that verb back (`restated` for user verbs, `overruled` for agent
  verbs).

The kernel registry (`browser/runtime/kernel-registry.json`) declares the remaining facts
read by both runtimes (`registry.layer.KERNEL_FACTS`, described in
`source/registry/kernel.py`'s header, plus the classifications on each `$events.kinds`
entry). Because it ships with the runtime, both Python and the browser read the serving
Leaf's copy (the browser through `runtime/state/kernel-facts.js`). Composition layers
packages over it while keeping the kernel's values for those facts (none of them are
stamped into the composed layer for the browser), and check commands warn the author if a
package tries to override one (`registry.layer.kernel_fact_advice`).
