"""The person at a finished page: real touch input on a phone, a mouse on a desk.

`person_<request>.py` says what to take hold of on one builder's page and what to look at
afterwards; everything the two share is here. A `Person` keeps its findings in `log`, and
each finding is a fact read from the drawn page or from the page's own event log.
"""

import json
import time
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import Page, sync_playwright

from leaf_dev.browser import stand_for_person

PHONE = {"width": 390, "height": 844}
DESK = {"width": 1440, "height": 900}


class Finger:
    """Touches through the browser's own input, so scrolling and `pointercancel` are its."""

    def __init__(self, page: Page) -> None:
        self.page, self.cdp = page, page.context.new_cdp_session(page)

    def send(self, kind: str, *points: tuple[float, float]) -> None:
        self.cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [
                    {"x": x, "y": y, "id": number}
                    for number, (x, y) in enumerate(points)
                ],
            },
        )

    def go(self, start, end, *, steps: int = 14, rest: float = 0, lift: str = "touchEnd",
           before_lift=None) -> None:  # fmt: skip
        """One finger from `start` to `end`, resting `rest` ms first as a careful hand does."""
        self.send("touchStart", start)
        if rest:
            self.page.wait_for_timeout(rest)
        for step in range(1, steps + 1):
            part = step / steps
            at = tuple(a + (b - a) * part for a, b in zip(start, end, strict=True))
            self.send("touchMove", at)
            self.page.wait_for_timeout(16)
        if before_lift:
            before_lift(end)
        if lift:
            self.send(lift)


class Person:
    def __init__(self, browser, url: str, page_dir: Path, out: Path) -> None:
        self.browser, self.url, self.page_dir, self.out = browser, url, page_dir, out
        self.log: list[dict] = []
        out.mkdir(parents=True, exist_ok=True)

    def found(self, step: str, **facts) -> None:
        self.log.append({"step": step, **facts})
        print(json.dumps(self.log[-1], ensure_ascii=False), flush=True)

    def open(self, size: dict, *, touch: bool = False) -> Page:
        context = self.browser.new_context(
            viewport=size, has_touch=touch, is_mobile=touch
        )
        stand_for_person(context)
        page = context.new_page()
        errors: list[str] = []
        page.on("pageerror", lambda error: errors.append(str(error)[:300]))
        page.on(
            "console",
            lambda m: errors.append(m.text[:300]) if m.type == "error" else None,
        )
        page.errors = errors
        page.goto(self.url)
        page.wait_for_timeout(2500)
        return page

    def acts(self) -> list[dict]:
        """The events the page has recorded, oldest first."""
        path = self.page_dir / "events.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines() if line]

    def recorded(self, since: int) -> list[dict]:
        """The user's acts after the first `since` events, shortened to what they say."""
        return [
            {k: e[k] for k in ("kind", "type", "verb", "widget", "detail") if k in e}
            for e in self.acts()[since:]
        ]

    def picture(self, page: Page, name: str, **options) -> None:
        page.screenshot(path=self.out / f"{name}.png", **options)

    @contextmanager
    def step(self, page: Page, name: str, read):
        """Say what one act changed: what `read(page)` gives before and after, how far the
        page scrolled, and what was recorded."""
        before, scrolled, since = (
            read(page),
            page.evaluate("scrollY"),
            len(self.acts()),
        )
        facts: dict = {}
        try:
            yield facts
        except Exception as error:
            facts["broke"] = f"{type(error).__name__}: {error}"[:400]
        page.wait_for_timeout(700)
        after = read(page)
        changed = {
            k: [before.get(k), after.get(k)]
            for k in {**before, **after}
            if before.get(k) != after.get(k)
        }
        self.found(name, changed=changed, scrolled=page.evaluate("scrollY") - scrolled,
                   recorded=self.recorded(since), **facts)  # fmt: skip

    def new_version(self, words: str) -> None:
        """Save the page's source with one more line of prose at its end, as an agent would."""
        path = self.page_dir / "index.html"
        source = path.read_text()
        at = source.rfind("</main>")
        at = at if at >= 0 else source.rfind("</body>")
        path.write_text(source[:at] + f'<p id="note-{time.time_ns()}">{words}</p>\n' + source[at:])  # fmt: skip


@contextmanager
def person(url: str, page_dir: Path, out: Path):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        me = Person(browser, url, page_dir, out)
        try:
            yield me
        finally:
            (out / "found.json").write_text(
                json.dumps(me.log, indent=1, ensure_ascii=False)
            )
            browser.close()
