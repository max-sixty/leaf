"""Code the suite and `leaf-dev` run inside a page, checked as ordinary source files.

Code that runs in a page and names anything of Leaf's lives in a TypeScript module of
an `in_page/` directory, checked with the runtime it imports (`browser/types/
tsconfig.json`): `tests/in_page/` for code only the suite runs, and this package for
code `leaf_dev` runs too, since `leaf_dev` can't import from `tests/`.
`build/typescript.mjs` compiles each module to the JavaScript the page imports and to
a Python module binding each export (`build/in-page-callers.mjs`), so a test calls
`margin_status.offer_approval(page)` and `ty` refuses a name the module no longer
exports. The page imports each module once a document, so its module-level state
lasts until the next navigation, and the module's `/runtime/…` imports reach the
page's own runtime (`layer_import_map`). A page that runs such code has a route for
the modules, and Playwright keeps no HTTP cache for a page with routes.

A module follows these conventions, which the checks don't all hold:

- Code only one test file runs goes in a module of its own, named `<subject>_<stem>`
  after the file (`margin_status` for `tests/browser/margin/test_status.py`), or
  `<stem>` for a file outside a subject package; a subject's file in `browser/` and its
  namesake in `journeys/` share one. Code several files run goes in a module named by
  what it does (`focus`, `keys`, `posts`), which a file's own module imports by
  relative path.
- A value one call leaves for a later one is module state, set by one export and read
  by another (`posts.ts`), never a window global.
- An element reaches the page as the call's target, a locator or handle, which the
  function takes first (`margin_card.failDraft`); every element a locator matches
  reaches it as one list through `.all` (`aims.flooredAims`).
- No `any` and no `as unknown as`. A cast builds only a partial fixture of a type the
  runtime declares, as `receipt` in `margin_status.ts` does.
- A module imports Leaf's public entries by their served path (`/runtime/check-api.js`;
  `eslint.config.mjs` lists them) and a vendor bundle by its own (`/vendor/…`).
"""

import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit
from weakref import WeakSet

from playwright.sync_api import ElementHandle, Frame, JSHandle, Locator, Page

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
# A wait polls a synchronous reading, so the module is imported before the first poll.
_IMPORT = f"""async module => {{
  (globalThis.__lfInPage ??= {{}})[module] = await import({_URL});
}}"""
_POLL = "({module, name, args}) => globalThis.__lfInPage[module][name](...args)"
_MODULE = re.compile(r"(?:[\w-]+/)*in_page/[\w-]+\.js")
_SERVED: WeakSet[Page] = WeakSet()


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

    def fulfill(route):
        name = urlsplit(route.request.url).path.removeprefix(IN_PAGE_PATH)
        if not _MODULE.fullmatch(name) or not (ROOT / name).is_file():
            route.fulfill(status=404, body=f"no in-page module {name}")
            return
        route.fulfill(path=ROOT / name, content_type="text/javascript")

    page.route(f"**{IN_PAGE_PATH}**", fulfill)
    _SERVED.add(page)


def unserved(page: Page) -> None:
    """Note that `page`'s routes were all removed, so its next call routes again."""
    _SERVED.discard(page)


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

    def all(self, target: Locator, *args: Any) -> Any:
        """Run it once on every element `target` matches, which it takes first as a
        list, and return what it returns."""
        _serve(target.page)
        return target.evaluate_all(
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
