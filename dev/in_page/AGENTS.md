# Code run inside a page

A module of an `in_page/` directory holds code a test or tool runs in the page, written
in TypeScript and checked with the runtime it imports (`browser/types/tsconfig.json`):
`tests/in_page/` for code only the suite runs, and this directory for code `leaf-dev`
runs too. `tests/e2e/harness/in-page.ts` strips types on demand so no compiled `.js`
siblings are committed. The suite and `dev/ts/` call a module through `inPage<typeof Mod>`
(`tests/e2e/harness/in-page.ts`, `dev/ts/lib/browser.ts`). The page imports each module
once a document, so its module-level state lasts until the next navigation, and the
module's `/runtime/…` imports reach the page's own runtime. A page that runs such code
has a route for the modules, and Playwright keeps no HTTP cache for a page with routes.
A module that imports the runtime runs only in a page Leaf serves; one that imports none
also runs in a document `setContent` writes.

Code that must run before the page loads, as an init script does, is a module that
imports only types and exports nothing, which strips to a script with no import or
export, and its caller installs it through `readStrippedTs` (`painted`; `website`). `watch_runtime`, which hands the health watches what they read of the
runtime, also imports the watches and the runtime's own rules they apply, so the harness
bundles them into its script (`tests/e2e/harness/watches.ts`). Such code reaches a
runtime module through a loader that imports the module's address on the page,
`new URL(path, base).href`, since WebKit resolves a rooted path in such a script against the
script's own address; the page's import map answers the address with the page's own
instance. The base is `document.baseURI`, or, in a script that runs on exported pages
too, the runtime entry the page declares (`watch_runtime`), since an export's import map
names the runtime under the entry's `leaf:/` address. The loader's return type names the
module through a type-only namespace import of the same path (`import type * as Checks`,
`(): Promise<typeof Checks> => …`), which types what the script reads of it and lets
knip see those reads. A script that is one function runs in a page with no route, by its
source (`traffic`, the delivery ledger every wait on a trip reads).

The goal is that a test's reach into the runtime is checked before the test runs: `tsc`
checks a runtime name where a module reads it, and a module's name where a caller uses
it, and ESLint refuses a page script in a string that names the runtime
(`architecture/no-untyped-runtime-reach`). The conventions below keep the runtime's names on the
module's side of the call. A module follows them, though the checks don't all hold them:

- A function takes the test's intent in the test's own terms, such as an id, words, a
  flag or one of the runtime's values the test picks, such as a tone, and returns the
  test's question answered, or what the test asserts on in the same terms, rather than
  a runtime value for the test to compare. The module builds the runtime's objects and
  reads its answers, so one module changes when the runtime renames a field.
  `leaf_commands.editMessage` builds the `ThreadAction` a widget issues from a thread,
  message, words, and base version; `anchors.selectedPassage` returns what the captured
  anchor names; and a test's contributions are declared in its module
  (`margin_entries.contributeFaces`) or built from the choices a catalogue makes
  (`contributions.contributeControls`). An export whose parameter or result has an
  object type taken from the runtime's (`Parameters<…>`, `ReturnType<…>`) is the sign
  of a function to reshape.
- A record of the log's or the server's, such as an anchor or a served state, crosses
  to the test whole only to be passed on: written to the log, answered to the page,
  handed to another function here, or compared whole with another such record
  (`startup_projected_data.overtakenState`, and the `anchor` that
  `anchors.selectedPassage` returns beside its reading). A test that asserts on a
  field of one asks a module for it, since a record that
  crosses as JSON passes `!anchor.detached` for good once the runtime calls it something
  else.
- `tsc` checks an object literal against the runtime's type only where the literal
  meets that type directly: as an argument, an annotated variable or an annotated
  return. A literal a callback returns, or one merged in through a conditional spread,
  is inferred first and passes unchecked, as does one the module types itself. So a
  module passes a runtime record, such as an argument object, straight to the call
  that takes it, hands the runtime its objects as values (`contributions.stand` takes
  the reading itself rather than a callback that builds it), writes an optional field
  as a property with `undefined` for none, or assigns it to the typed object afterwards
  where its type takes no `undefined` (`contributions.contributeControls`), and gives a
  field the runtime types loosely, such as a record of unknown values, `satisfies` its
  declared type (`leaf_commands.startThread`).
- Code only one test file runs goes in a module of its own, named for the file's path
  below its tier (`margin_status` for
  `tests/e2e/browser/margin/status.spec.ts`, `render_aim` for
  `tests/e2e/browser/aim/`), which its namesake in the other tier shares.
  Code several files run goes in a module named by what it does (`focus`,
  `keyboard`, `posts`), in a word a test's locals won't shadow (`tab_drafts`, not
  `drafts`), which a file's own module imports by relative path, as
  `navigation_threads` imports `beforeLandingFrame` from `landing`.
- A runtime-reaching script being converted becomes the cheapest proof of the same
  claim rather than a line-for-line port: an existing module call, a reading of the
  DOM the user sees, or a test of the owning module in `tests/runtime/`. `diffLanding`
  in `tests/e2e/browser/widgets/diffs.spec.ts` hands a DOM-only reading the band's top
  from `landing.band`. Page execution stays, in a module, where
  layout, ordering, identity or several owners working together is the claim. There
  one call reads all that one assertion compares, and awaits each step the script
  awaited, since two calls can see different frames and lose the order of the steps
  between them (`margin_scrollers.scrollPasses`).
- A value one call leaves for a later one is module state, set by one export and read
  by another (`posts.ts`, `navigation_threads.returnSubject`). Where a module must
  write a window global that another script reads, such as an init script's record, it
  writes with `Object.assign` (`rest.arm`); where it must read one,
  it narrows `Reflect.get(window, …)` with a runtime check. Never augment `Window`'s
  type: the runtime type-checks in the same program.
- A call that watches for a frame, an event or a request runs on its own, before the
  action that sets it off: `leaf_commands.goToWorkOnPress` before the press, and
  `navigation_threads.returnBeforeLanding` before the `t` that starts the trip. A
  module's first import in a document is asynchronous, so a watch armed in the same
  step as the action, or after it, can miss the very frame the test is about.
- An element reaches the page as the call's target, a locator or handle, which the
  function takes first (`margin_card.failDraft`); every element a locator matches
  reaches it as one list through `.all` (`aims.flooredAims`).
- No `any` and no `as unknown as`, which eslint refuses. A cast names a type the
  runtime declares for a value nothing else types: JSON a module parses, fetches or
  reads from posted state (`JSON.parse(body) as BrowserCommand` in `posts.ts`), since
  an `any` the parse infers passes the ban on writing one, and a partial fixture of a
  declared type (`receipt` in `margin_status.ts`).
- A module imports Leaf's public entries statically by their served path
  (`/runtime/check-api.js`; `eslint.config.mjs` lists them) and a vendor bundle by its
  own (`/vendor/…`). A name the runtime keeps private that a test must read in the page
  gets a re-export in `browser/runtime/check-api.ts`, the suite's diagnostic entry, as
  `RUNTIME_PAINT_ATTRIBUTE` does for `render_aim.pageMarkup`. Where running in the page
  adds no evidence, the pure function is tested beside its owning module instead.
- A name a module matches or dispatches, such as a message type or an event, comes
  from its owner rather than a string literal: imported (`LAYOUT`, through
  `layout_passes.layoutChanged`), its type imported where loading the owner would
  change the page (`NODE_CLICK` from the `lf-diagram` widget, in
  `widgets_lifecycle_and_controls`), or, for a name only
  `browser/types/runtime-globals.ts` declares, `satisfies` that declaration
  (`commands_ran`), which also types the event's `detail`.
