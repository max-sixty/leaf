"""The browser in which `leaf page check` and other commands draw a page. Leaf never
downloads one, so it uses what the host has (`launch_browser`), looking in this order:

1. The executable that an environment variable names (`VARIABLES`). `CHROME_PATH` and
   `CHROME_BIN` are the names that Lighthouse and Karma already read for one. Leaf takes
   only a path from these, never launch arguments.
2. The installed Chrome. Playwright's `chrome` channel looks only at that release's
   fixed install path, so it misses every other build.
3. The first of `COMMANDS` on `PATH`. A list of install paths would need an entry for
   each distribution, and could never name a
   `/nix/store/<hash>-chromium-*/bin/chromium`.

Where the browser that last showed the page is Firefox (`command.user_engine`), Leaf
tries the installed Firefox before all of these, so that the check catches a fault only
Firefox draws. Safari can't be driven this way, since Playwright's WebKit is a build of
its own.
"""

import contextlib
import os
import shutil
import signal
import subprocess
from pathlib import Path

from leaf.base.machine import sandbox_remedy

VARIABLE = "LEAF_BROWSER_EXECUTABLE"
VARIABLES = (VARIABLE, "CHROME_PATH", "CHROME_BIN")

# Chrome first, as the channel is tried before `PATH`.
COMMANDS = (
    "google-chrome",
    "google-chrome-stable",
    "chrome",
    "chromium",
    "chromium-browser",
)


def named_executable() -> tuple[str, str] | None:
    """The variable this host set and the path it carries, or None. An empty variable
    counts as unset. A caller that wants no browser named in a child's environment
    clears every one of `VARIABLES`."""
    for name in VARIABLES:
        if value := os.environ.get(name):
            return name, value
    return None


def discovered_executable() -> str | None:
    for command in COMMANDS:
        if found := shutil.which(command):
            return found
    return None


def launch_browser(p, engine: str = "chromium", **options):
    """The host's browser, launched with Playwright's launch `options`, and what to call
    it in a message. Only the Chrome channel is called Chrome: any other executable goes
    by its path, since it may be another browser. Raises `PlaywrightError` where none
    launches, and where the one a variable names doesn't."""
    # Imported here because `playwright.sync_api` is slow to import and most `leaf`
    # commands never open a browser.
    from playwright.sync_api import Error as PlaywrightError

    if engine == "firefox":
        # A Firefox started with an update waiting installs it under the reader's own
        # Firefox, then starts again outside Playwright, where nothing closes it and
        # macOS sends it the links the reader opens.
        env = {**os.environ, "MOZ_DISABLE_UPDATE_PROCESSING": "1"}
        try:
            browser = p.firefox.launch(channel="moz-firefox", env=env, **options)
            return browser, "Firefox"
        except PlaywrightError as error:
            # The name says why this isn't the browser the user reads in.
            missed = str(error).strip().splitlines()[0]
            browser, name = launch_browser(p, **options)
            return (
                browser,
                f"{name}, since the reader's Firefox didn't launch: {missed}",
            )
    if named := named_executable():
        _, executable = named
        return p.chromium.launch(executable_path=executable, **options), executable
    try:
        return p.chromium.launch(channel="chrome", **options), "Chrome"
    except PlaywrightError:
        if executable := discovered_executable():
            return p.chromium.launch(executable_path=executable, **options), executable
        raise


def end_browser(browser) -> None:
    """End a browser that `launch_browser` launched, and remove the files it kept.

    Chrome is killed rather than asked to close, which can take many seconds on a busy
    Mac. Nothing is lost, since Playwright made its profile for this launch and removes
    it once the browser has gone. Chrome reports its own process id, and where
    `LEAF_BROWSER_EXECUTABLE` runs Chrome in a container that id belongs to some other
    process on this machine. So Leaf kills only a process whose command line names this
    launch's profile. In every other case `close` ends the browser."""
    if browser.browser_type.name == "chromium":
        with contextlib.suppress(Exception):
            session = browser.new_browser_cdp_session()
            launched = session.send("SystemInfo.getInfo")["commandLine"]
            _, _, given = launched.partition("--user-data-dir=")
            profile = Path(given.partition(" --")[0])
            processes = session.send("SystemInfo.getProcessInfo")["processInfo"]
            [pid] = [found["id"] for found in processes if found["type"] == "browser"]
            named = ["ps", "-ww", "-o", "command=", "-p", str(pid)]
            running = subprocess.run(named, capture_output=True, text=True).stdout
            if profile.name and profile.name in running:
                # Chrome keeps the socket this links to in a temporary folder that it
                # removes only when it closes itself.
                socket = profile / "SingletonSocket"
                kept = socket.resolve().parent if socket.is_symlink() else None
                os.kill(pid, signal.SIGKILL)
                if kept:
                    shutil.rmtree(kept, ignore_errors=True)
    browser.close()


def browser_hint() -> str:
    """What to tell an agent whose browser didn't launch. Claude Code's macOS sandbox and
    Codex's both stop an installed Chrome from starting, so inside one the line says
    where to run the check instead."""
    if remedy := sandbox_remedy():
        return f"The browser cannot start here: {remedy}."
    if named := named_executable():
        name, executable = named
        return f"{name} named {executable}."
    if executable := discovered_executable():
        return (
            f"Neither an installed Chrome nor {executable}, the browser on PATH, "
            "launched."
        )
    return (
        f"No installed Chrome launched and none of {', '.join(COMMANDS)} is on "
        f"PATH; {' or '.join(VARIABLES)} names a browser."
    )
