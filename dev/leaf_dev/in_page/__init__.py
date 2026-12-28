"""Code the suite and `leaf-dev` run inside a page, checked as ordinary source files.

A module of an `in_page/` directory holds code a test or tool runs in the page, written
in TypeScript and checked with the runtime it imports (`browser/types/tsconfig.json`):
`tests/in_page/` for code only the suite runs, and this package for code `leaf_dev` runs
too. `build/typescript.mjs` compiles each to the JavaScript the page imports. The suite
and `dev/ts/` call a module through `inPage<typeof Mod>`
(`tests/e2e/harness/in-page.ts`), and `leaf_dev`'s Python calls a module of this package
through a Python module binding each export (`build/in-page-callers.mjs`), so `ty`
refuses `key_routes.routes_at_rest(page)` once the module no longer exports it. The page
imports each module once a document, so its module-level state lasts until the next
navigation, and the module's `/runtime/…` imports reach the page's own runtime
(`layer_import_map`). A page that runs such code has a route for the modules, and
Playwright keeps no HTTP cache for a page with routes. A module that imports the runtime
runs only in a page Leaf serves; one that imports none also runs in a document
`set_content` writes (`IN_PAGE_PATH`).

Code that must run before the page loads, as an init script does, is a module that
imports only types and exports nothing, which compiles to a script with no import or
export, so it gets no Python module and its caller installs its `.js` itself (`painted`;
`website`). `watch_runtime`, which hands the health watches what they read of the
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

The goal is that a test's reach into the runtime is checked before the test runs: a
runtime name a module reads is checked by `tsc` where it is read, and a module name a
caller uses by `tsc` or, in Python, by `ty`; `leaf-dev lint` refuses a page script in a
string that names the runtime (`page-script-runtime-reach`). What crosses between Python
and a module crosses untyped, so the conventions below keep the runtime's names on the
module's side of the call. A module follows them, though the checks don't all hold them:

- A function takes the test's intent in the test's own terms, such as an id, words, a
  flag or one of the runtime's values the test picks, such as a tone, and returns the
  test's question answered, or what the test asserts on in the same terms, rather than
  a runtime value for Python to compare. The module builds the runtime's objects and
  reads its answers, so a renamed field fails `tsc` in the module rather than passing
  `ty` in a Python dict. `leaf_commands.reply(page, thread, text)` builds the
  `ThreadAction` a widget issues; `anchors.selected_passage` returns what the captured
  anchor names; and a test's contributions are declared in its module
  (`margin_entries.contribute_faces`) or built from the choices a catalogue makes
  (`contributions.contribute_controls`). An export whose parameter or result has an
  object type taken from the runtime's (`Parameters<…>`, `ReturnType<…>`) is the sign
  of a function to reshape.
- A record of the log's or the server's, such as an anchor or a served state, crosses
  to Python whole only to be passed on: written to the log, answered to the page,
  handed to another function here, or compared whole with another such record
  (`startup_projected_data.overtaken_state`, and the `anchor` that
  `anchors.selected_passage` returns beside its reading). A test that asserts on a
  field of one asks a module for it, since `not anchor.get("detached")` passes for good
  once the runtime calls it something else.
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
  below its tier without `test_` (`margin_status` for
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
  from `landing.band`, and `left_alone` asks the
  product's own `render_probes.leaf_frame`. Page execution stays, in a module, where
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
  action that sets it off: `leaf_commands.go_to_work_on_press` before the press, and
  `navigation_threads.return_before_landing` before the `t` that starts the trip. A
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
  `widgets_lifecycle_and_controls`),
  or, for a name only `browser/types/runtime-globals.ts` declares, `satisfies` that
  declaration (`commands_ran`), which also types the event's `detail`.
"""

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit
from weakref import WeakSet

from playwright.sync_api import ElementHandle, Frame, JSHandle, Locator, Page, Route

from leaf_dev import ROOT

# Where a page imports the modules from, by their path in this checkout: a path no
# Leaf server answers, so only this route can. A document with no URL to resolve the
# path against, as one `set_content` writes into `about:blank`, imports from an origin
# no server answers either; a `/runtime/…` import resolves there to nothing, so only a
# module that imports none runs in such a document.
IN_PAGE_PATH = "/__lf_in_page/"
_URL = f"""new URL(`{IN_PAGE_PATH}${{module}}`,
  /^https?:/.test(document.baseURI) ? document.baseURI : "http://in-page.invalid")"""

# One function for a document, an element and a list of elements, which Playwright hands
# the function first: the request comes last, and what stands before it is the element.
_CALL = f"""async (...inputs) => {{
  const {{module, name, args}} = inputs.pop();
  return (await import({_URL}))[name](...inputs, ...args);
}}"""
# A wait polls a synchronous reading, so the module is imported before the first poll
# and the poll calls the function it exports. An async reading's promise would answer
# the first poll, as `wait_for_function` takes any promise as a truthy value, so the
# poll refuses one.
_IMPORT = f"""async ({{module, name}}) => (await import({_URL}))[name]"""
_POLL = """([read, args]) => {
  const value = read(...args);
  if (value instanceof Promise) throw new Error(`${read.name} is async; wait on a synchronous reading`);
  return value;
}"""
_MODULE = re.compile(r"(?:[\w-]+/)*in_page/[\w-]+\.js")
_ROUTE = f"**{IN_PAGE_PATH}**"
_ROUTED: WeakSet[Page] = WeakSet()


def _page_of(target: Page | Frame | Locator | ElementHandle) -> Page:
    if isinstance(target, Page):
        return target
    if isinstance(target, ElementHandle):
        frame = target.owner_frame()
        assert frame is not None, "the element is in no frame"
        return frame.page
    return target.page


def _fulfill(route: Route) -> None:
    """Answer an import of an in-page module with its file in this checkout."""
    name = urlsplit(route.request.url).path.removeprefix(IN_PAGE_PATH)
    if not _MODULE.fullmatch(name) or not (ROOT / name).is_file():
        route.fulfill(status=404, body=f"no in-page module {name}")
        return
    route.fulfill(path=ROOT / name, content_type="text/javascript")


def route_modules(page: Page) -> None:
    """Answer `page`'s imports of the in-page modules, once a page."""
    if page in _ROUTED:
        return
    page.route(_ROUTE, _fulfill)
    _ROUTED.add(page)


@dataclass(frozen=True)
class InPage:
    """A function an in-page module exports, to run in a page: the module by its path
    in this checkout, such as `dev/leaf_dev/in_page/key_routes.js`."""

    module: str
    name: str

    def __call__(
        self, target: Page | Frame | Locator | ElementHandle, *args: Any
    ) -> Any:
        """Run it in `target`, a document or an element, which an element's function
        takes first, and return what it returns."""
        route_modules(_page_of(target))
        return target.evaluate(
            _CALL, {"module": self.module, "name": self.name, "args": list(args)}
        )

    def all(self, target: Locator, *args: Any) -> Any:
        """Run it once on every element `target` matches, which it takes first as a
        list, and return what it returns."""
        route_modules(target.page)
        return target.evaluate_all(
            _CALL, {"module": self.module, "name": self.name, "args": list(args)}
        )

    def wait(self, target: Page | Frame, *args: Any, **options: Any) -> JSHandle:
        """Wait until it returns a truthy value in `target`, polling a synchronous
        reading as `wait_for_function` does with `options`, and return that value's
        handle."""
        route_modules(_page_of(target))
        read = target.evaluate_handle(
            _IMPORT, {"module": self.module, "name": self.name}
        )
        return target.wait_for_function(_POLL, arg=[read, list(args)], **options)
