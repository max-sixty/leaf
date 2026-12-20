"""Safari on an iOS simulator, for a probe or stills of an iPhone-only difference.

Playwright's WebKit is a desktop build and differs from iOS WebKit beyond its version:
iOS 26.1 lists adopted stylesheets in `document.styleSheets` and Playwright's WebKit
26.6 does not, so code that reads that list can break Leaf's chrome on iPhones alone.
Playwright drives no iOS browser, so this drives the simulator's Safari through
safaridriver, Apple's WebDriver server, with Selenium as its client.

The simulator shares the Mac's loopback, so a page served here opens at its own
address. The run uses an iPhone on the newest iOS runtime installed, since an older one
can lack what Leaf needs to start (iOS 26.1 has no `window.navigation`). A booted one
is used and left running; otherwise the runtime's first iPhone boots for the run and
shuts down after it. The host needs Xcode with an iOS runtime
(`xcodebuild -downloadPlatform iOS`).
"""

import json
import re
import subprocess
import time
from contextlib import contextmanager

import click
from selenium import webdriver
from selenium.common.exceptions import JavascriptException

from leaf.source.render_probes import (
    HANDOVER_DEADLINE_MS,
    STANDING_MOVED,
    UNREADY,
    HandoverProgress,
    PageNotReady,
    asked_again,
    refuse_unstarted,
)

# The bound on one script, as `SERVED_TIMEOUT_MS` bounds one Playwright probe.
SCRIPT_TIMEOUT_S = 120


def simctl(*args: str) -> str:
    return subprocess.run(
        ["xcrun", "simctl", *args], check=True, capture_output=True, text=True
    ).stdout


def iphone() -> tuple[str, bool]:
    """The udid of an iPhone simulator on the newest iOS runtime, a booted one if any
    is, else the runtime's first, and whether it was already booted."""
    devices = json.loads(simctl("list", "devices", "available", "-j"))["devices"]
    phones = [
        (
            tuple(map(int, re.findall(r"\d+", runtime))),
            device["state"] == "Booted",
            device["udid"],
        )
        for runtime, listed in devices.items()
        if ".iOS-" in runtime
        for device in listed
        if "iPhone" in device["deviceTypeIdentifier"]
    ]
    if not phones:
        raise click.ClickException(
            "no iPhone simulator; install an iOS runtime with "
            "`xcodebuild -downloadPlatform iOS`"
        )
    _, booted, udid = max(phones, key=lambda phone: phone[:2])
    return udid, booted


@contextmanager
def ios_safari(scheme: str = "light"):
    """A WebDriver session on an iPhone simulator's Safari, in `scheme`, closed however
    the block is left."""
    udid, booted = iphone()
    try:
        # Boots the device unless it is up, and returns once it has finished booting.
        simctl("bootstatus", udid, "-b")
        simctl("ui", udid, "appearance", scheme)
        options = webdriver.SafariOptions()
        options.set_capability("platformName", "iOS")
        options.set_capability("safari:useSimulator", True)
        options.set_capability("safari:deviceUDID", udid)
        # Under the default strategy, which waits for the page's load, navigating to a
        # Leaf page can fail to return; `load` waits on readiness instead.
        options.set_capability("pageLoadStrategy", "none")
        driver = webdriver.Safari(options=options)
        try:
            driver.set_script_timeout(SCRIPT_TIMEOUT_S)
            yield driver
        finally:
            driver.quit()
    finally:
        if not booted:
            simctl("shutdown", udid)


class Tab:
    """The simulator's Safari as a reading calls a Playwright `Page`, by `evaluate` and
    `screenshot`, so a command reads a tab the same way in every engine."""

    def __init__(self, driver):
        self.driver = driver

    def evaluate(self, expression: str, arg=None):
        return evaluate(self.driver, expression, arg)

    def screenshot(self) -> bytes:
        return self.driver.get_screenshot_as_png()


def evaluate(driver, expression: str, arg=None):
    """What `expression` gives in the page, awaited, as Playwright's `evaluate` takes it:
    a function is called with `arg`, and a function's source may end its statement,
    as a script file's does. The expression is part of the script WebDriver runs
    rather than a string the page evaluates, so a page's CSP doesn't refuse it."""
    expression = expression.strip().removesuffix(";")
    answer = driver.execute_async_script(
        "const [arg, done] = arguments;"
        f"Promise.resolve().then(() => {{ const v = ({expression}\n);"
        " return typeof v === 'function' ? v(arg) : v; })"
        ".then(value => done({value: value ?? null}),"
        " error => done({error: String(error?.stack ?? error)}));",
        arg,
    )
    if "error" in answer:
        raise JavascriptException(answer["error"])
    return answer["value"]


# Finite motion has run its course and the fonts have loaded: what a reading after
# `settle` relies on, short of the render driver, which only Playwright installs. A
# scroll-driven animation, such as lf-trace's overview window, follows the scroll
# rather than the clock and never ends, so only the document timeline's count.
SETTLED = """async () => {
  await document.fonts.ready;
  const finite = document.getAnimations()
    .filter(played => played.timeline === document.timeline
      && played.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.all(finite.map(played => played.finished.catch(() => {})));
}"""


def load(driver, address: str, leaf: bool = True) -> None:
    """Open `address` and wait for the new document: a Leaf page until it states it is
    ready (`pageReadiness`) and has settled, any other page until it has loaded. No
    server replaces the probe's, so a Leaf page opens at `asked_again` and one that
    declares it cannot start fails at once with its own reason."""
    # The old document answers until the new one commits, and a second arm's server
    # can take the first one's port, so the old document is marked as left.
    driver.execute_script("window.__leafProbeLeft = true")
    driver.get(asked_again(address) if leaf else address)
    stalls = time.monotonic() + HANDOVER_DEADLINE_MS / 1000
    progress = HandoverProgress()
    standing = (
        f"({STANDING_MOVED})({{asked: {{held: null, through: null}}, refusable: true,"
        " last: null})"
        if leaf
        else "document.readyState === 'complete' ? 'ready' : ['started', 0]"
    )
    standing_now = f"() => window.__leafProbeLeft ? ['started', 0] : {standing}"
    while (reached := evaluate(driver, standing_now)) not in ("ready", "refused"):
        if progress.moved(*reached):
            stalls = time.monotonic() + HANDOVER_DEADLINE_MS / 1000
        elif time.monotonic() > stalls:
            stage = reached[0]
            words = UNREADY[stage] if leaf else "the page never loaded"
            raise PageNotReady(
                stage, f"{words}: no progress in {HANDOVER_DEADLINE_MS}ms"
            )
        time.sleep(0.1)
    if leaf:
        refuse_unstarted(Tab(driver))
        evaluate(driver, SETTLED)
