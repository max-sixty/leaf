"""Command boundary for browser-backed page validation.

Delegates render checking, screenshot capture, widget quality checks,
and on-demand visual inventory reads to the TypeScript implementation in
`server/render/`. Top-level imports stay minimal so thread commands
that do not hit a browser-judged widget load no server or parser modules."""

import json
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass, field
from itertools import groupby
from pathlib import Path
from queue import SimpleQueue

from leaf.base.findings import Finding, Rejected, note
from leaf.base.state import PLUGIN_ROOT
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


class NoBrowser(Exception):
    """No browser ran: the message says why, in whole sentences."""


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


# --- The TypeScript browser checks, run from the tests (`tests/render-check.ts`) ---


@contextmanager
def starting_render_check(engine: str = "chromium"):
    """A function that runs one browser check in Bun and returns its JSON result."""
    path = f"{os.environ.get('PATH', '')}:{Path.home()}/.bun/bin"
    bun = shutil.which("bun", path=path) or "bun"

    def run(payload: dict) -> dict:
        ran = subprocess.run(
            [bun, str(PLUGIN_ROOT / "tests" / "render-check.ts")],
            input=json.dumps({**payload, "engine": engine}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
        if ran.returncode != 0:
            raise RuntimeError(
                f"tests/render-check.ts failed (exit {ran.returncode}): {ran.stderr}"
            )
        result = json.loads(ran.stdout)
        if result.get("no_browser"):
            raise NoBrowser(f"no browser launched: {result['no_browser']}")
        return result

    yield run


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


def _decode_render_reading(
    raw: dict | None, registry: dict | None = None
) -> RenderReading | None:
    if raw is None:
        return None
    findings = _decode_findings(raw.get("findings"))
    outputs = raw.get("outputs") or ()
    if outputs and registry is not None:
        from leaf.source.data_contracts import output_findings

        findings = list(dict.fromkeys([*findings, *output_findings(outputs, registry)]))
    return RenderReading(
        findings=findings,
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
    run,
    *,
    render: bool,
    screens: bool = True,
) -> BrowserCheck:
    """Serve `snapshot` on loopback and check it in a browser (`tests/render-check.ts`)."""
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
            result = run(payload)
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
        _decode_render_reading(result.get("render"), snapshot.candidate.registry),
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
    from leaf.pages.render_check.preview import (
        UnreadablePage,
        served_examples,
        worked_examples,
    )
    from leaf.source.data_contracts import output_findings

    tags, pages = worked_examples(package, composition)
    shown = {record["tag"] for _, page in pages for record in page.lf_elements}
    missing = [tag for tag in tags if tag not in shown]
    widgets = len(tags)

    with starting_render_check(engine) as run:
        try:
            with served_examples(package, pages) as served:
                try:
                    res = run(
                        {
                            "mode": "widget-quality",
                            "packageRoot": str(package.root),
                            "tags": tags,
                            "missingExampleTags": missing,
                            "examples": [
                                {"layout": layout, "url": url}
                                for layout, url, _ in served
                            ],
                            "saveScreens": screens,
                        }
                    )
                except NoBrowser as error:
                    return WidgetQuality(
                        widgets,
                        findings=(Finding("no-browser", values={"error": str(error)}),),
                    )
                findings = _decode_findings(res.get("findings"))
                for entry in res.get("example_outputs") or ():
                    _, _, artifact = served[entry["index"]]
                    findings.extend(
                        output_findings(entry["readings"], artifact.registry)
                    )
        except UnreadablePage as error:
            return WidgetQuality(
                widgets,
                findings=(
                    Finding("unreadable-examples", values={"error": str(error)}),
                ),
            )

    return WidgetQuality(
        widgets,
        res.get("browser"),
        tuple(dict.fromkeys(findings)),
        _decode_screens(res.get("screens")),
    )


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
