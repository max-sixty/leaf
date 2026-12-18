"""JavaScript programs used by browser tests, checked as ordinary source files.

A module of `tests/in_page/` holds code a test runs in the page (`tests/AGENTS.md`
says which), written in TypeScript and checked with the runtime it imports
(`browser/types/tsconfig.json`). `build/typescript.mjs` compiles each to the
JavaScript the page imports and to a Python module binding each export
(`build/in-page-callers.mjs`), so a test calls `margin_status.offer_approval(page)`
and `ty` refuses a name the module no longer exports. The page imports each module
once a document, so its module-level state lasts until the next navigation, and the
module's `/runtime/…` imports reach the page's own runtime (`layer_import_map`). A
page that runs such code has a route for the modules, and Playwright keeps no HTTP
cache for a page with routes.

Modules are copied into a served fixture with ``browser_source``. A probe file
is an expression returning named callbacks, or a factory consuming another
file's callbacks through ``using``. ``browser_function`` evaluates the sources
in the same call as its selected callback, without installing page globals
(`leaf_dev.browser.page_function`). Playwright passes the callback's inputs
through its normal argument channel.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from weakref import WeakKeyDictionary

from playwright.sync_api import ElementHandle, Frame, JSHandle, Locator, Page, Route

from leaf_dev.browser import page_function

SOURCE_ROOT = Path(__file__).with_name("page_scripts")
IN_PAGE_ROOT = Path(__file__).with_name("in_page")
# Where a page imports the suite's in-page modules from: a path no Leaf server answers,
# so only this route can.
IN_PAGE_PATH = "/__lf_in_page/"

# One function for a document and for an element, which Playwright hands an element's
# function first: the request comes last, and what stands before it is the element.
_CALL = f"""async (...inputs) => {{
  const {{module, name, args}} = inputs.pop();
  return (await import(`{IN_PAGE_PATH}${{module}}.js`))[name](...inputs, ...args);
}}"""
# A wait polls a synchronous reading, so the module is imported before the first poll.
_IMPORT = f"""async module => {{
  (globalThis.__lfInPage ??= {{}})[module] = await import(`{IN_PAGE_PATH}${{module}}.js`);
}}"""
_POLL = "({module, name, args}) => globalThis.__lfInPage[module][name](...args)"
_MODULE = re.compile(r"[\w-]+\.js")
_ROUTE = f"**{IN_PAGE_PATH}*"
_SERVED: WeakKeyDictionary[Page, Callable[[Route], None]] = WeakKeyDictionary()


def _page_of(target: Page | Frame | Locator | ElementHandle) -> Page:
    if isinstance(target, Page):
        return target
    if isinstance(target, ElementHandle):
        frame = target.owner_frame()
        assert frame is not None, "the element is in no frame"
        return frame.page
    return target.page


def _serve_in_page(page: Page) -> None:
    """Answer `page`'s imports of the suite's in-page modules, once until its routes
    are removed (`unserved`)."""
    if page in _SERVED:
        return

    def fulfill(route: Route) -> None:
        name = urlsplit(route.request.url).path.removeprefix(IN_PAGE_PATH)
        if not _MODULE.fullmatch(name) or not (IN_PAGE_ROOT / name).is_file():
            route.fulfill(status=404, body=f"no in-page module {name}")
            return
        route.fulfill(path=IN_PAGE_ROOT / name, content_type="text/javascript")

    page.route(_ROUTE, fulfill)
    _SERVED[page] = fulfill


def served_route(page: Page) -> tuple[str, Callable[[Route], None]] | None:
    """The route answering `page`'s imports of in-page modules, if it has one.

    Playwright tries a page's routes newest first, so a route a test adds later, such
    as `hold_routes(page, "**/*")`, would hold the import or send it on to the Leaf
    server. The harness registers this route again after every other one
    (`_arming_page`), which keeps it first."""
    fulfill = _SERVED.get(page)
    return None if fulfill is None else (_ROUTE, fulfill)


def unserved(page: Page) -> None:
    """Note that `page`'s routes were all removed, so its next call routes again."""
    _SERVED.pop(page, None)


@dataclass(frozen=True)
class InPage:
    """A function `tests/in_page/<module>.ts` exports, to run in a page."""

    module: str
    name: str

    def __call__(
        self, target: Page | Frame | Locator | ElementHandle, *args: Any
    ) -> Any:
        """Run it in `target`, a document or an element, which an element's function
        takes first, and return what it returns."""
        _serve_in_page(_page_of(target))
        return target.evaluate(
            _CALL, {"module": self.module, "name": self.name, "args": list(args)}
        )

    def wait(self, target: Page | Frame, *args: Any, **options: Any) -> JSHandle:
        """Wait until it returns a truthy value in `target`, polling a synchronous
        reading as `wait_for_function` does with `options`, and return that value's
        handle."""
        _serve_in_page(_page_of(target))
        target.evaluate(_IMPORT, self.module)
        return target.wait_for_function(
            _POLL,
            arg={"module": self.module, "name": self.name, "args": list(args)},
            **options,
        )


def bind(module: str, name: str) -> InPage:
    """The in-page function `name` of `tests/in_page/<module>.ts`."""
    return InPage(module, name)


@cache
def browser_source(name: str) -> str:
    """Read a test-owned JavaScript file relative to ``tests/page_scripts``."""
    return (SOURCE_ROOT / name).read_text(encoding="utf-8")


def browser_function(name: str, function: str, *, using: str | None = None) -> str:
    """Select a callback without changing Playwright's Page/Locator call shape."""
    return page_function(
        browser_source(name),
        function,
        helpers=browser_source(using) if using else None,
    )
