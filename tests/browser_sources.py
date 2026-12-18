"""JavaScript programs used by browser tests, checked as ordinary source files.

Code a test runs in the page lives in a module of `tests/in_page/`, written in
TypeScript and checked with the runtime it imports (`browser/types/tsconfig.json`).
`build/typescript.mjs` compiles each to the JavaScript the page imports and to the
Python a test calls it through (`build/in-page-callers.mjs`), so a test calls
`margin_status.offer_approval(page)` and `ty` holds the call to what the module
exports. `call` runs one exported function: the page imports the module, once a
document, so its module-level state lasts until the next navigation, and the module
imports `/runtime/…` as the page's own runtime instance (`layer_import_map`). A short
expression that names nothing of Leaf's may stay beside its Python assertion.

Modules are copied into a served fixture with ``browser_source``. A probe file
is an expression returning named callbacks, or a factory consuming another
file's callbacks through ``using``. ``browser_function`` evaluates the sources
in the same call as its selected callback, without installing page globals
(`leaf_dev.browser.page_function`). Playwright passes the callback's inputs
through its normal argument channel.
"""

import re
from functools import cache
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from weakref import WeakSet

from playwright.sync_api import ElementHandle, Frame, Locator, Page

from leaf_dev.browser import page_function

SOURCE_ROOT = Path(__file__).with_name("page_scripts")
IN_PAGE_ROOT = Path(__file__).with_name("in_page")
# Where a page imports the suite's in-page modules from: a path no Leaf server answers,
# so only this route can.
IN_PAGE_PATH = "/__lf_in_page/"

# What an in-page function runs in: a document, or one element of it, which the
# function takes as its first argument.
type Document = Page | Frame
type Element = Locator | ElementHandle

_DOCUMENT_CALL = (
    "async ({module, name, args}) =>"
    f" (await import(`{IN_PAGE_PATH}${{module}}.js`))[name](...args)"
)
_ELEMENT_CALL = (
    "async (node, {module, name, args}) =>"
    f" (await import(`{IN_PAGE_PATH}${{module}}.js`))[name](node, ...args)"
)
_MODULE = re.compile(r"[\w-]+\.js")
_SERVED: WeakSet[Page] = WeakSet()


def _serve_in_page(page: Page) -> None:
    """Answer `page`'s imports of the suite's in-page modules, once per page.

    Registered at the first call, after any route the test set up, so a test's own
    catch-all route never sees these imports."""
    if page in _SERVED:
        return

    def fulfill(route):
        name = urlsplit(route.request.url).path.removeprefix(IN_PAGE_PATH)
        if not _MODULE.fullmatch(name) or not (IN_PAGE_ROOT / name).is_file():
            route.fulfill(status=404, body=f"no in-page module {name}")
            return
        route.fulfill(path=IN_PAGE_ROOT / name, content_type="text/javascript")

    page.route(f"**{IN_PAGE_PATH}*", fulfill)
    _SERVED.add(page)


def call(target: Document | Element, module: str, name: str, *args: Any) -> Any:
    """Run `name`, a function `tests/in_page/<module>.ts` exports, in `target` and
    return what it returns; an element `target` is its first argument."""
    request = {"module": module, "name": name, "args": list(args)}
    if isinstance(target, Locator):
        _serve_in_page(target.page)
        return target.evaluate(_ELEMENT_CALL, request)
    if isinstance(target, ElementHandle):
        frame = target.owner_frame()
        assert frame is not None, "the element is in no frame"
        _serve_in_page(frame.page)
        return target.evaluate(_ELEMENT_CALL, request)
    _serve_in_page(target if isinstance(target, Page) else target.page)
    return target.evaluate(_DOCUMENT_CALL, request)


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
