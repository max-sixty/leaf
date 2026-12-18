"""Code the suite and `leaf-dev` run inside a page, checked as ordinary source files.

A module of an `in_page/` directory holds code a test runs in the page
(`tests/AGENTS.md` says which), written in TypeScript and checked with the runtime it
imports (`browser/types/tsconfig.json`): `tests/in_page/` for code only the suite runs,
and this package for code `leaf_dev` runs too, since `leaf_dev` can't import from
`tests/`. `build/typescript.mjs` compiles each to the JavaScript the page imports and to
a Python module binding each export (`build/in-page-callers.mjs`), so a test calls
`margin_status.offer_approval(page)` and `ty` refuses a name the module no longer
exports. The page imports each module once a document, so its module-level state lasts
until the next navigation, and the module's `/runtime/…` imports reach the page's own
runtime (`layer_import_map`). A page that runs such code has a route for the modules,
and Playwright keeps no HTTP cache for a page with routes. A document with no http
origin, such as one `set_content` writes, can't import them: serve its markup from a
route and open that instead.

A module follows these conventions, which the checks don't all hold:

- Code only one test file runs goes in a module of its own, named for the file's path
  below its tier without `test_` (`margin_status` for
  `tests/browser/margin/test_status.py`, `render_aim` for
  `tests/browser/test_render_aim.py`), which its namesake in the other tier shares.
  Code several files run goes in a module named by what it does (`focus`,
  `keyboard`, `posts`), in a word a test's locals won't shadow (`tab_drafts`, not
  `drafts`), which a file's own module imports by relative path. What a test's own
  script still reaches through the window (`keyboard.lendToWindow`, render_harness's
  `LANDING_TOP`) goes with the last such script, once its module imports the export.
- A value one call leaves for a later one is module state, set by one export and read
  by another (`posts.ts`). Where a module must write a window global that another
  script reads, such as an init script's record, it writes with `Object.assign`; where
  it must read one, it narrows `Reflect.get(window, …)` with a runtime check. Never
  augment `Window`'s type: the runtime type-checks in the same program.
- An element reaches the page as the call's target, a locator or handle, which the
  function takes first (`margin_card.failDraft`).
- No `any` and no `as unknown as`, which eslint refuses. A cast builds only a partial
  fixture of a type the runtime declares, as `receipt` in `margin_status.ts` does.
- A module imports Leaf's public entries by their served path (`/runtime/check-api.js`;
  `eslint.config.mjs` lists them) and a vendor bundle by its own (`/vendor/…`).
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit
from weakref import WeakKeyDictionary

from playwright.sync_api import ElementHandle, Frame, JSHandle, Locator, Page, Route

from leaf_dev import ROOT

# Where a page imports the modules from, by their path in this checkout: a path no
# Leaf server answers, so only this route can.
IN_PAGE_PATH = "/__lf_in_page/"

# One function for a document and for an element, which Playwright hands an element's
# function first: the request comes last, and what stands before it is the element.
_CALL = f"""async (...inputs) => {{
  const {{module, name, args}} = inputs.pop();
  return (await import(`{IN_PAGE_PATH}${{module}}`))[name](...inputs, ...args);
}}"""
# A wait polls a synchronous reading, so the module is imported before the first poll.
_IMPORT = f"""async module => {{
  (globalThis.__lfInPage ??= {{}})[module] = await import(`{IN_PAGE_PATH}${{module}}`);
}}"""
_POLL = "({module, name, args}) => globalThis.__lfInPage[module][name](...args)"
_MODULE = re.compile(r"(?:[\w-]+/)*in_page/[\w-]+\.js")
_ROUTE = f"**{IN_PAGE_PATH}**"
_SERVED: WeakKeyDictionary[Page, Callable[[Route], None]] = WeakKeyDictionary()


def _page_of(target: Page | Frame | Locator | ElementHandle) -> Page:
    if isinstance(target, Page):
        return target
    if isinstance(target, ElementHandle):
        frame = target.owner_frame()
        assert frame is not None, "the element is in no frame"
        return frame.page
    return target.page


def _serve(page: Page) -> None:
    """Answer `page`'s imports of the in-page modules, once until its routes are removed
    (`unserved`)."""
    if page in _SERVED:
        return

    def fulfill(route: Route) -> None:
        name = urlsplit(route.request.url).path.removeprefix(IN_PAGE_PATH)
        if not _MODULE.fullmatch(name) or not (ROOT / name).is_file():
            route.fulfill(status=404, body=f"no in-page module {name}")
            return
        route.fulfill(path=ROOT / name, content_type="text/javascript")

    page.route(_ROUTE, fulfill)
    _SERVED[page] = fulfill


def served_route(page: Page) -> tuple[str, Callable[[Route], None]] | None:
    """The route answering `page`'s imports of in-page modules, if it has one.

    Playwright tries a page's routes newest first, so a route a test adds later, such
    as `hold_routes(page, "**/*")`, would hold the import or send it on to the Leaf
    server. The suite's harness registers this route again after every other one
    (`_arming_page`, tests/render_harness.py), which keeps it first."""
    fulfill = _SERVED.get(page)
    return None if fulfill is None else (_ROUTE, fulfill)


def unserved(page: Page) -> None:
    """Note that `page`'s routes were all removed, so its next call routes again."""
    _SERVED.pop(page, None)


@dataclass(frozen=True)
class InPage:
    """A function an in-page module exports, to run in a page: the module by its path
    in this checkout, such as `tests/in_page/posts.js`."""

    module: str
    name: str

    def __call__(
        self, target: Page | Frame | Locator | ElementHandle, *args: Any
    ) -> Any:
        """Run it in `target`, a document or an element, which an element's function
        takes first, and return what it returns."""
        _serve(_page_of(target))
        return target.evaluate(
            _CALL, {"module": self.module, "name": self.name, "args": list(args)}
        )

    def wait(self, target: Page | Frame, *args: Any, **options: Any) -> JSHandle:
        """Wait until it returns a truthy value in `target`, polling a synchronous
        reading as `wait_for_function` does with `options`, and return that value's
        handle."""
        _serve(_page_of(target))
        target.evaluate(_IMPORT, self.module)
        return target.wait_for_function(
            _POLL,
            arg={"module": self.module, "name": self.name, "args": list(args)},
            **options,
        )


def bind(module: str, name: str) -> InPage:
    """The function `name` that the in-page module at `module` exports."""
    return InPage(module, name)
