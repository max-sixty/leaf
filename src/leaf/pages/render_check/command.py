"""Command boundary for browser-backed page validation.

Delegates render checking, screenshot capture, widget quality checks,
drawing-comment pictures, and on-demand visual inventory reads one-way to the
native TypeScript Playwright implementation (`bin/leaf page _render-check`)
over URL-on-stdin handoff. Top-level imports stay minimal so thread commands
that do not hit a browser-judged widget load no server or parser modules."""

import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from itertools import groupby
from pathlib import Path
from queue import SimpleQueue

from leaf.base.findings import Finding, Rejected, note
from leaf.base.refusals import Refused
from leaf.base.state import launcher, page_key, state_home
from leaf.serving.reader import read_reader
from leaf.source.render_probes import RENDER_VIEWPORT

# Set to `fixed` by a caller whose verdicts must not depend on who viewed the page: the
# suite, CI, evals and leaf-dev's children (`leaf_dev.arms.environment`).
PIN_VARIABLE = "LEAF_RENDER_VIEWPORT"


@dataclass(frozen=True, slots=True)
class Desktop:
    """The desktop window the render check reads at, and why that one."""

    width: int
    height: int
    source: str

    @property
    def viewport(self) -> dict:
        return {"width": self.width, "height": self.height}

    def json(self) -> dict:
        return {"width": self.width, "height": self.height, "from": self.source}


def _pinned() -> bool:
    pin = os.environ.get(PIN_VARIABLE)
    if pin not in (None, "", "fixed"):
        raise ValueError(f"{PIN_VARIABLE} takes only 'fixed', not {pin!r}")
    return pin == "fixed"


def desktop_viewport(page_dir: Path) -> Desktop:
    """The window of the human browser that last showed the page, or the fixed
    laptop window (`RENDER_VIEWPORT`) when unviewed or pinned."""
    fixed = RENDER_VIEWPORT["width"], RENDER_VIEWPORT["height"]
    if _pinned():
        return Desktop(*fixed, f"fixed, pinned by {PIN_VARIABLE}")
    reader = read_reader(page_dir)
    if reader is None:
        return Desktop(
            *fixed,
            "fixed, since no browser has shown the page yet; once the user"
            " opens it, the check reads their window",
        )
    window = reader["viewport"]
    return Desktop(round(window["width"]), round(window["height"]), "the user's window")


def user_engine(page_dir: Path) -> str:
    """`firefox` where the last human browser was Firefox, else `chromium`."""
    if _pinned():
        return "chromium"
    reader = read_reader(page_dir)
    if reader is None:
        return "chromium"
    agent = reader["user_agent"]
    return "firefox" if "Gecko/" in agent and "Firefox/" in agent else "chromium"


def user_scheme(page_dir: Path) -> str:
    """The color scheme the last human browser drew the page in, else `light`."""
    if _pinned():
        return "light"
    reader = read_reader(page_dir)
    return "light" if reader is None else reader["color_scheme"]


def page_files(kind: str, page_dir: Path) -> Path:
    """The state home's directory of `kind` files for one page or package."""
    return state_home() / kind / f"{page_dir.name}-{page_key(page_dir)[:12]}"


def screens_dir(page_dir: Path) -> Path:
    """The page's screens directory, the same for every check of that page."""
    return page_files("screens", page_dir)


class NoBrowser(Exception):
    """No browser ran: the message says why, in whole sentences."""


def run_in_browser(read, engine: str = "chromium"):
    """What `read` finds with the host's browser (`exporting.py`)."""
    with starting_browser(engine) as run:
        return run(read)


@contextmanager
def starting_browser(engine: str = "chromium"):
    """Launch the host's browser on a Playwright thread (`exporting.py`)."""
    import playwright.sync_api  # noqa: F401

    reads: SimpleQueue = SimpleQueue()
    with ThreadPoolExecutor(1) as pool:
        launched = pool.submit(_launch, reads.get, engine)

        def run(read):
            reads.put(read)
            found = launched.result()
            if isinstance(found, str):
                raise NoBrowser(found)
            return found

        try:
            yield run
        finally:
            reads.put(None)


def _launch(awaited, engine):
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    from leaf.pages.render_check.browser import (
        browser_hint,
        end_browser,
        launch_browser,
    )

    with ExitStack() as stack:
        try:
            p = stack.enter_context(sync_playwright())
        except Exception as error:
            asked = subprocess.run(
                [sys.executable, "-m", "playwright", "--version"],
                capture_output=True,
                text=True,
                check=False,
            )
            said = asked.stderr.strip().splitlines() or [str(error)]
            return f"Playwright's driver did not start: {said[-1]}."
        try:
            browser, browser_name = launch_browser(p, engine)
        except PlaywrightError as error:
            return (
                f"no browser launched: {str(error).strip().splitlines()[0]}. "
                f"{browser_hint()}"
            )
        stack.callback(end_browser, browser)
        read = awaited()
        return read and read(browser), browser_name


# --- One-way Bun URL-on-stdin handoff (`bin/leaf page _render-check`) ---


@contextmanager
def starting_render_check(engine: str = "chromium"):
    """Spawn `bin/leaf page _render-check --engine <engine>` eagerly so Chromium
    boots in parallel with Python's static source check. Call `run(payload)` once
    with the preview URL and request options; if never called, cancelling on exit
    closes the child and browser cleanly with zero orphans."""
    proc = subprocess.Popen(
        [str(launcher()), "page", "_render-check", "--engine", engine],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    used = False

    def run(payload: dict) -> dict:
        nonlocal used
        used = True
        out, err = proc.communicate(json.dumps(payload) + "\n")
        if proc.returncode != 0:
            detail = (err or out).strip() or f"exit {proc.returncode}"
            raise NoBrowser(f"no browser launched: {detail}")
        result = json.loads(out)
        if result.get("no_browser"):
            raise NoBrowser(f"no browser launched: {result['no_browser']}")
        return result

    try:
        yield run
    finally:
        if not used:
            try:
                if proc.stdin is not None:
                    proc.stdin.write('{"mode":"cancel"}\n')
                    proc.stdin.close()
            except OSError:
                pass
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def _run_render_check(payload: dict, engine: str = "chromium") -> dict:
    with starting_render_check(engine) as run:
        return run(payload)


def _decode_findings(raw: list[dict] | None) -> list[Finding]:
    return [Finding.loads(entry) for entry in (raw or ())]


def _decode_screens(raw: dict | None) -> tuple[Path, list[tuple[Path, str]]] | None:
    if raw is None:
        return None
    directory = Path(raw["directory"])
    files = [(Path(path), label) for path, label in raw["files"]]
    return directory, files


@dataclass(frozen=True, slots=True)
class RenderReading:
    """What the browser gate read of a revision."""

    findings: list[Finding]
    arrangement: list[tuple[int, str, str]]
    complete: bool = True
    visuals: dict[str, dict] = field(default_factory=dict)

    @property
    def failures(self) -> list[Finding]:
        return [f for f in self.findings if f.refuses]

    @property
    def advice(self) -> list[Finding]:
        return [f for f in self.findings if not f.refuses]


def _decode_render_reading(raw: dict | None) -> RenderReading | None:
    if raw is None:
        return None
    return RenderReading(
        findings=_decode_findings(raw.get("findings")),
        arrangement=[tuple(item) for item in raw.get("arrangement", ())],
        complete=bool(raw.get("complete", True)),
        visuals=dict(raw.get("visuals") or {}),
    )


@dataclass(frozen=True, slots=True)
class BrowserCheck:
    """What the browser gates read of the candidate."""

    gates: list[str]
    desktop: Desktop
    browser: str | None = None
    page_code: list[Finding] = field(default_factory=list)
    render: RenderReading | None = None
    screens: tuple[Path, list[tuple[Path, str]]] | None = None

    @property
    def status(self) -> int:
        return 1 if any(f.refuses for f in self.findings()) else 0

    def findings(self) -> list[Finding]:
        return list(
            dict.fromkeys(
                [
                    *self.page_code,
                    *(self.render.findings if self.render else []),
                ]
            )
        )

    @property
    def ran(self) -> list[str]:
        return [
            gate
            for gate, found in (
                ("page code", self.page_code),
                ("render check", self.render.findings if self.render else None),
            )
            if found is not None and not any(f.unread for f in found)
        ]

    def json(self) -> dict:
        reading = {
            "asked": self.gates,
            "ran": self.ran,
            "browser": self.browser,
            "desktop": self.desktop.json(),
        }
        if self.screens is not None:
            reading["screens"] = {
                **_screens_json(self.screens),
                "next": (
                    'before handover, follow page-checkpoints.md, "Pre-handover review"'
                    if "render check" in self.gates
                    else "look at it as the page's reader would before you serve the page"
                ),
            }
        return reading


def _screens_json(screens: tuple[Path, list[tuple[Path, str]]]) -> dict:
    into, saved = screens
    return {
        "directory": str(into),
        "views": [
            {"shows": label, "files": [shot.name for shot, _ in group]}
            for label, group in groupby(saved, key=lambda item: item[1])
        ],
    }


def browser_check(
    page_dir: Path,
    snapshot,
    run=None,
    *,
    render: bool,
    screens: bool = True,
) -> BrowserCheck:
    """Serve `snapshot` on loopback and hand its URL to Bun (`page _render-check`)."""
    from leaf.pages.render_check.preview import preview_server

    gates = ["page code", "render check"] if render else ["page code"]
    desktop = desktop_viewport(page_dir)
    scheme = user_scheme(page_dir)

    with preview_server(page_dir, snapshot) as url:
        payload = {
            "mode": "page",
            "url": url,
            "pageDir": str(page_dir),
            "render": render,
            "screens": screens,
            "desktop": desktop.viewport,
            "scheme": scheme,
        }
        try:
            result = (
                _run_render_check(payload, user_engine(page_dir))
                if run is None
                else run(payload)
            )
        except NoBrowser as error:
            missed = [Finding("no-browser", values={"error": str(error)})]
            return BrowserCheck(
                gates,
                desktop,
                page_code=missed,
                render=RenderReading(missed, [], complete=False) if render else None,
            )

    return BrowserCheck(
        gates,
        desktop,
        result.get("browser"),
        _decode_findings(result.get("page_code")),
        _decode_render_reading(result.get("render")),
        _decode_screens(result.get("screens")),
    )


@dataclass(frozen=True, slots=True)
class WidgetQuality:
    """What `package check --render` read of the package's `widgets`."""

    widgets: int
    browser: str | None = None
    findings: tuple[Finding, ...] = ()
    screens: tuple[Path, list[tuple[Path, str]]] | None = None

    @property
    def status(self) -> int:
        return 1 if any(f.refuses for f in self.findings) else 0

    def json(self) -> dict:
        unread = any(f.unread for f in self.findings)
        ran = [] if unread else ["widget quality"]
        reading = {"asked": ["widget quality"], "ran": ran, "browser": self.browser}
        if self.screens is not None:
            reading["screens"] = _screens_json(self.screens)
        return reading


def widget_quality(
    package,
    composition,
    *,
    screens: bool = True,
    engine: str = "chromium",
) -> WidgetQuality:
    """Serve worked examples of `package` and run widget quality checks in Bun."""
    from leaf.base.schema import MEDIA_DIR
    from leaf.pages.page_snapshot import capture_page_snapshot
    from leaf.pages.render_check.preview import (
        MEDIA_REFERENCE,
        UnreadablePage,
        _blank_image,
        preview_server,
        worked_examples,
    )
    from leaf.pages.vendoring import start_throwaway_page
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.vocabulary import read_page_registry

    tags, pages = worked_examples(package, composition)
    shown = {record["tag"] for _, page in pages for record in page.lf_elements}
    missing = [tag for tag in tags if tag not in shown]
    widgets = len(tags)

    if not pages:
        try:
            res = _run_render_check(
                {
                    "mode": "widget-quality",
                    "packageRoot": str(package.root),
                    "tags": tags,
                    "missingExampleTags": missing,
                    "examples": [],
                    "saveScreens": screens,
                },
                engine,
            )
            return WidgetQuality(
                widgets,
                res.get("browser"),
                tuple(_decode_findings(res.get("findings"))),
                None,
            )
        except NoBrowser as error:
            return WidgetQuality(
                widgets,
                findings=(Finding("no-browser", values={"error": str(error)}),),
            )

    with ExitStack() as stack:
        run = stack.enter_context(starting_render_check(engine))
        temp_dir = Path(
            stack.enter_context(tempfile.TemporaryDirectory(prefix="leaf-widgets-"))
        )
        start_throwaway_page(temp_dir, package)
        candidate = read_page_registry(temp_dir)
        (temp_dir / MEDIA_DIR).mkdir(exist_ok=True)
        served: list[dict] = []
        try:
            for layout, document in pages:
                for reference in sorted(document.authoring.media_refs):
                    if not MEDIA_REFERENCE.fullmatch(reference):
                        raise UnreadablePage(
                            f"{reference} isn't a media name a page serves"
                        )
                    image = temp_dir / reference.lstrip("/")
                    image.write_bytes(_blank_image(image.suffix))
                try:
                    artifact = capture_artifact(temp_dir, document, candidate.registry)
                except ArtifactError as error:
                    raise UnreadablePage(str(error)) from error
                snapshot = capture_page_snapshot(
                    temp_dir, document, 1, url="/", artifact=artifact
                )
                url = stack.enter_context(preview_server(temp_dir, snapshot))
                served.append(
                    {
                        "layout": layout,
                        "url": url,
                        "registry": snapshot.candidate.registry,
                    }
                )
        except UnreadablePage as error:
            return WidgetQuality(
                widgets,
                findings=(
                    Finding("unreadable-examples", values={"error": str(error)}),
                ),
            )

        try:
            res = run(
                {
                    "mode": "widget-quality",
                    "packageRoot": str(package.root),
                    "tags": tags,
                    "missingExampleTags": missing,
                    "examples": served,
                    "saveScreens": screens,
                }
            )
        except NoBrowser as error:
            return WidgetQuality(
                widgets,
                findings=(Finding("no-browser", values={"error": str(error)}),),
            )

    return WidgetQuality(
        widgets,
        res.get("browser"),
        tuple(_decode_findings(res.get("findings"))),
        _decode_screens(res.get("screens")),
    )


def cmd_picture(page_dir: Path, message: str) -> dict:
    """Write the picture of drawing comment `message` via Bun and return its `file`."""
    from leaf.base.event_reader import read_events
    from leaf.base.leases import page_locked
    from leaf.pages.page_snapshot import capture_page_snapshot
    from leaf.pages.render_check.preview import preview_server
    from leaf.source.revision_artifact import read_revision

    comment = next(
        (event for event in read_events(page_dir) if event["id"] == message), None
    )
    if comment is None or Path(message).name != message:
        raise Refused(f"{page_dir} has no message {message}")
    if "drawing" not in comment:
        raise Refused(f"message {message} carries no drawing")
    revision = comment["revision"]
    with page_locked(page_dir):
        snapshot = capture_page_snapshot(
            page_dir, read_revision(page_dir, revision).document, revision, url="/"
        ).through(comment["seq"])
    with preview_server(page_dir, snapshot) as url:
        try:
            result = _run_render_check(
                {
                    "mode": "picture",
                    "url": url,
                    "pageDir": str(page_dir),
                    "message": message,
                    "revision": revision,
                    "anchorElement": comment["anchor"]["element"],
                    "viewport": list(comment["drawing"]["viewport"]),
                    "scheme": comment["drawing"]["scheme"],
                }
            )
        except NoBrowser as error:
            raise Refused(f"no picture: {error}") from error
    if not result.get("ok"):
        raise Refused(f"message {message}: {result.get('error', 'picture failed')}")
    return {"file": result["file"]}


def drawn_visuals(page_dir: Path, revision: int) -> dict[str, dict] | None:
    """Read `drawnVisuals` of `revision` via Bun and cache in `render_reading`."""
    from leaf.pages.page_snapshot import capture_page_snapshot
    from leaf.pages.render_check.preview import preview_server
    from leaf.records.render_reading import write_visuals
    from leaf.source.revision_artifact import read_revision

    snapshot = capture_page_snapshot(
        page_dir, read_revision(page_dir, revision).document, revision, url="/"
    )
    viewport = desktop_viewport(page_dir).viewport
    with preview_server(page_dir, snapshot) as url:
        try:
            result = _run_render_check(
                {
                    "mode": "drawn-visuals",
                    "url": url,
                    "viewport": viewport,
                },
                user_engine(page_dir),
            )
        except NoBrowser:
            return None
    found = result.get("visuals")
    if found is not None:
        write_visuals(
            page_dir,
            snapshot.candidate.digest,
            snapshot.context.stored_data()["version"],
            found,
        )
    return found


def message_page(markup: str):
    """Wrap thread-message markup in a standalone CSP column page without JS scripts."""
    import turbohtml

    from leaf.source.structure import SourceDocument, element_attrs, script_kind

    source = (
        '<!doctype html><html lang="en"><head><title>Message</title>'
        '<meta http-equiv="Content-Security-Policy"'
        " content=\"script-src 'self' 'unsafe-eval'; frame-src 'self'\"></head>"
        f'<body><main class="layout-column">{markup}</main></body></html>'
    )
    tree = turbohtml.parse(source, scripting=True, source_locations=True)
    for script in reversed(tree.find_all("script")):
        location = script.source_location
        if location is None or script_kind(element_attrs(script)) == "data":
            continue
        end = (location.end_tag or location.start_tag).end_offset
        source = source[: location.start_tag.start_offset] + source[end:]
    return SourceDocument(source)


def message_check(page_dir: Path, kind: str, markup: str) -> None:
    """Run a thread message's markup through Bun's page-code gate where it places
    a browser-judged widget."""
    from leaf.base.files import latest_revision
    from leaf.records.authored_checks.documents import message_static_findings
    from leaf.source.browser_judged import places_judged_widget
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument
    from leaf.source.vocabulary import read_page_registry

    layer = read_page_registry(page_dir)
    if layer is None:
        return
    fragment = SourceDocument(markup, fragment=True)
    if any(
        found.refuses for found in message_static_findings(fragment, layer.registry)
    ):
        return
    document = message_page(markup)
    try:
        artifact = capture_artifact(page_dir, document, layer.registry)
    except ArtifactError:
        return
    if not places_judged_widget(document, artifact.registry):
        return
    from leaf.pages.page_snapshot import capture_page_snapshot

    revision = (latest_revision(page_dir) or 0) + 1
    snapshot = capture_page_snapshot(
        page_dir, document, revision, url="/", artifact=artifact, log=[]
    )
    with starting_render_check(user_engine(page_dir)) as run:
        ran = browser_check(page_dir, snapshot, run, render=False, screens=False)
    note(*(f for f in ran.findings() if not f.refuses))
    if ran.status:
        raise Rejected(
            [f for f in ran.findings() if f.refuses],
            f"the HTML in the {kind} doesn't draw",
        )


def _engine_of(browser) -> str:
    browser_type = getattr(browser, "browser_type", None)
    name = getattr(browser_type, "name", None)
    return "firefox" if name == "firefox" else "chromium"


def render_revision(
    browser,
    url: str,
    served_timeout_ms: int | None = None,
    desktop: dict = RENDER_VIEWPORT,
    *,
    scheme: str = "light",
    page_code: list | None = None,
    save_screens_to: Path | None = None,
) -> RenderReading:
    """Delegate a direct URL render reading to Bun (`page _render-check`)."""
    payload: dict = {
        "mode": "render-revision",
        "url": url,
        "desktop": desktop,
        "scheme": scheme,
        "withPageCode": page_code is not None,
    }
    if served_timeout_ms is not None:
        payload["servedTimeoutMs"] = served_timeout_ms
    if save_screens_to is not None:
        payload["saveScreensTo"] = str(save_screens_to)
    result = _run_render_check(payload, _engine_of(browser))
    if page_code is not None:
        page_code.extend(_decode_findings(result.get("page_code")))
    return _decode_render_reading(result.get("render")) or RenderReading([], [], False)


def run_page_code(
    browser,
    url: str,
    scheme: str = "light",
    window: dict = RENDER_VIEWPORT,
) -> list[Finding]:
    """Delegate a direct URL page-code check to Bun (`page _render-check`)."""
    result = _run_render_check(
        {
            "mode": "page-code",
            "url": url,
            "viewport": window,
            "scheme": scheme,
        },
        _engine_of(browser),
    )
    return _decode_findings(result.get("findings"))
