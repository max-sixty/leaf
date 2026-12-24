"""Browser-gate, arrival, layout, and layer integration tests."""

import itertools
import json
import re
from contextlib import nullcontext
from types import SimpleNamespace

import pytest
from interact_support import (
    PAGE,
    append_command,
    fresh_process,
    model_layer,
    stamp_version,
)

from leaf.base.findings import Finding, Rejected
from leaf.base.leases import lock_is_held
from leaf.base.state import EVENTS_FILE
from leaf.pages import page_snapshot
from leaf.pages.render_check import command as render_check_command
from leaf.pages.render_check.command import (
    PIN_VARIABLE,
    BrowserCheck,
    Desktop,
    RenderReading,
    WidgetQuality,
    browser_check,
    desktop_viewport,
    message_check,
    user_engine,
    user_scheme,
)
from leaf.pages.validation.command import check_page
from leaf.serving import reader
from leaf.serving.served_state.service import PageStateService
from leaf.source import render_probes, revision_artifact
from leaf.source.browser_judged import places_judged_widget
from leaf.source.structure import SourceDocument
from model.test_reader import CHROME, snapshot


@pytest.mark.parametrize(
    ("controls", "judged"),
    [
        ('<input type="range" name="warmth">', True),
        ('<input type="range">', True),
        ('Warmth <output for="warmth"></output>', True),
        ("Warmth", False),
    ],
)
def test_a_native_control_in_a_widget_needs_a_browser(controls, judged):
    """Only a widget's module says whether the native controls it holds make sense
    together, so any of them sends the page to the browser: a slider that lacks its
    `name`, and an `<output for>` left with no field, as much as a field written right.
    The same control outside a widget is the page's own."""
    registry = model_layer("playground")

    def judges(markup):
        return places_judged_widget(SourceDocument(markup), registry)

    aside = f"<aside><p>{controls}</p></aside>"
    assert (
        judges(
            f'<lf-playground id="pg"><form>{aside}<button>Use these settings</button></form></lf-playground>'
        )
        is judged
    )
    assert not judges(f"<main>{aside}</main>")


def test_grouped_screens_json(tmp_path):
    """`_screens_json` groups adjacent files that share a view description."""
    grouped = render_check_command._screens_json(
        (
            tmp_path,
            [
                (tmp_path / "desktop-1280px-1.png", "desktop"),
                (tmp_path / "desktop-1280px-2.png", "desktop"),
                (tmp_path / "dark-1280px.png", "desktop, dark"),
                (tmp_path / "phone-390px-1.png", "phone"),
                (tmp_path / "phone-390px-2.png", "phone"),
            ],
        )
    )
    assert grouped == {
        "directory": str(tmp_path),
        "views": [
            {
                "shows": "desktop",
                "files": ["desktop-1280px-1.png", "desktop-1280px-2.png"],
            },
            {"shows": "desktop, dark", "files": ["dark-1280px.png"]},
            {"shows": "phone", "files": ["phone-390px-1.png", "phone-390px-2.png"]},
        ],
    }


def test_a_finding_is_a_record_its_words_and_json_are_rendered_from():
    """A finding's fields are what a reader takes; its words and its JSON are both
    rendered from them, and where it was read stands around the words."""
    finding = Finding(
        "past-column",
        "<div id=wide>",
        {"place": "#wide", "past": 74},
        widths=(360, 400),
    )
    assert str(finding) == (
        "at 360–400px wide, <div id=wide> is set 74px past the column, out in the margin"
        '; to give it more room, mark it data-width="wide" or "available" rather than sizing it past the column, or scroll it sideways in a box of its own with class="lf-scroll"'
    )
    assert json.loads(json.dumps(finding.json())) == {
        "code": "past-column",
        "severity": "advice",
        "at": "<div id=wide>",
        "widths": [360, 400],
        "values": {"place": "#wide", "past": 74},
        "text": str(finding),
    }
    assert Finding.loads(finding.json()) == finding
    # Equal records are one finding, so they dedupe as their words did.
    assert len({finding, finding.but(values={})}) == 1
    with pytest.raises(ValueError):
        Finding("no-such-code")
    # A refusing code's words end with the guarantee its declaration names: input
    # a check refuses, or a page the browser's check fails. Only such a code refuses.
    unmarkable = Finding("unmarkable", "<div id=ghost>", {"w": 40, "h": 18})
    assert (unmarkable.severity, str(unmarkable)) == (
        "error",
        "<div id=ghost> shows 40x18px of words, but neither it nor anything inside it"
        " draws a box; put the words in an element that takes a box (fails the check so"
        " that each comment marks and reaches the element or part it anchors to)",
    )
    assert unmarkable.said == (
        "<div id=ghost> shows 40x18px of words, but neither it nor anything inside it"
        " draws a box; put the words in an element that takes a box"
    )
    duplicate = Finding("duplicate-ids", values={"ids": ["a"]})
    assert str(duplicate).endswith(
        "(refused so that each id names one element for comments and commands to reach)"
    )
    with pytest.raises(ValueError):
        Rejected([finding])


def test_page_check_json_names_only_the_gates_that_read_the_page():
    """Page code that keeps the page from getting ready leaves the render check nothing
    to read, so the report says it was asked for and did not run. A gate whose browser
    could not read the page, as one that crashed, ran no more than one no browser ran,
    and its finding fails nothing."""
    failed = Finding("page-report", values={"text": "leaf: <lf-x> failed"})
    gates = ["page code", "render check"]
    window = Desktop(1280, 720, "fixed")
    check = BrowserCheck(gates, window, "Chrome", page_code=[failed]).json()
    assert (check["asked"], check["ran"]) == (gates, ["page code"])
    crashed = Finding("browser-error", values={"error": "Target closed"})
    unread = BrowserCheck(
        gates,
        window,
        "Chrome",
        render=RenderReading([crashed], []),
    )
    assert (unread.ran, unread.status) == (["page code"], 0)
    assert BrowserCheck(["page code"], window, "Chrome", page_code=[crashed]).ran == []
    # A thread the page can't open is the page's own failure, read once the browser
    # has read the rest, so it fails the render check rather than leaving it unread.
    undrawn = Finding("thread-not-drawn", values={"thread": "t1", "error": "no card"})
    reading = RenderReading([undrawn], [])
    drawn = BrowserCheck(gates, window, "Chrome", render=reading)
    assert (drawn.ran, drawn.status) == (gates, 1)
    # No browser at all reads the same way, and says what went unchecked for it.
    missing = Finding("no-browser", values={"error": "no browser launched: none."})
    assert missing.unread and missing.said.startswith("no browser launched: none. ")
    assert missing.said.endswith(
        " The browser checks did not run, so a failure only they would find shows"
        " when a browser first draws the page"
    )
    # So with the widget quality gate, where a crash once failed the package check.
    quality = WidgetQuality(1, "Chrome", findings=(crashed,))
    assert (quality.status, quality.json()["ran"]) == (0, [])


def test_a_render_check_reports_screens_only_when_returned(page_dir, monkeypatch):
    """`check_page` reports screens when the Bun render check returns them, and omits
    `screens` when an unready page stopped before taking screens."""
    stuck = Finding("not-ready", values={"stage": "arrived", "error": "never landed"})
    responses = [
        {
            "ok": True,
            "browser": "Chrome",
            "page_code": [],
            "render": {
                "findings": [],
                "arrangement": [],
                "complete": True,
                "visuals": {},
                "has_questions": False,
            },
            "screens": {"directory": str(page_dir), "files": []},
        },
        {
            "ok": True,
            "browser": "Chrome",
            "page_code": [],
            "render": {
                "findings": [stuck.json(text=False)],
                "arrangement": [],
                "complete": True,
                "visuals": {},
                "has_questions": False,
            },
            "screens": None,
        },
    ]

    monkeypatch.setattr(render_check_command, "browser_check", browser_check)
    monkeypatch.setattr(
        render_check_command,
        "starting_render_check",
        lambda engine: nullcontext(lambda payload: responses.pop(0)),
    )

    ready, _ = check_page(page_dir, render=True)
    assert ready["status"] == 0, ready
    assert "screens" in ready["browser"], ready

    unready, _ = check_page(page_dir, render=True)
    assert [f["code"] for f in unready["findings"] if f["severity"] == "error"] == [
        "not-ready"
    ]
    assert "screens" not in unready["browser"], unready


def test_a_render_checks_capture_holds_the_page_lease_only_to_read_the_log(
    page_dir, monkeypatch
):
    """Every gesture waits for the page's append lease, so the capture a render check
    serves holds the lease only while it reads the log and what is read with it. It
    executes the candidate before it takes the lease."""
    stamp_version(page_dir)
    held = []
    execute = page_snapshot.executing

    def executing(artifact):
        held.append(lock_is_held(page_dir / EVENTS_FILE))
        return execute(artifact)

    monkeypatch.setattr(page_snapshot, "executing", executing)
    candidate = SourceDocument((page_dir / "index.html").read_text())
    page_snapshot.capture_page_snapshot(page_dir, candidate, 2, url="/")
    assert held == [False]


def test_a_messages_render_check_parses_none_of_the_pages_versions(
    page_dir, monkeypatch
):
    """A message's render check serves the message as a page of its own, with none
    of the page's log (`render_check.messages`). Neither its capture nor the state its
    browser first reads parses a stored version of the page, so a reply costs no
    more on a page of many versions and threads. Here a thread placed on the first
    of three versions is about an option the message page lacks, which a run over
    the page's log would quote from that version."""
    for heading in ("Plan", "Second plan", "Third plan"):
        (page_dir / "index.html").write_text(
            PAGE.replace("<h2>Plan</h2>", f"<h2>{heading}</h2>")
        )
        stamp_version(page_dir)
    append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "flag-first"},
            "text": "Why lead with this?",
        },
    )
    parsed = []

    class Parsed(revision_artifact.SourceDocument):
        def __init__(self, source, **kwargs):
            parsed.append(source)
            super().__init__(source, **kwargs)

    captured = []

    def browser_check(page_dir, snapshot, run, **_):
        captured.append(len(parsed))
        PageStateService(page_dir, source=snapshot).page_state()
        captured.append(len(parsed))
        return BrowserCheck(["page code"], Desktop(1280, 720, "fixed"), "Chrome")

    monkeypatch.setattr(revision_artifact, "SourceDocument", Parsed)
    monkeypatch.setattr(render_check_command, "browser_check", browser_check)
    patch = (
        '<lf-diff id="m-patch"><pre>\ndiff --git a/a.py b/a.py\n--- a/a.py\n'
        "+++ b/a.py\n@@ -1 +1 @@\n-a = 1\n+a = 2\n</pre></lf-diff>"
    )
    with fresh_process():
        message_check(page_dir, "reply", patch)
    assert captured == [0, 0]


def test_message_check_skips_browser_for_static_body_errors(
    tmp_path, initialized_page, monkeypatch
):
    """Markup the static message gate already refuses — a `<pre>` CommonMark split at a
    blank line, a `<script type="text/plain">` data-widget body, or an invalid attribute
    — is that gate's to report; `message_check` skips the browser run instead of waiting
    on Chrome and reporting a downstream widget error."""
    page_dir = initialized_page(tmp_path / "page", ("ui", "diff"))
    ran = []
    monkeypatch.setattr(
        render_check_command,
        "browser_check",
        lambda *args, **kwargs: ran.append((args, kwargs)),
    )
    split_pre = (
        '<lf-diff id="split"><pre>\n'
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1,3 +1,3 @@\n"
        " first\n<p>-old<br />\n+new</p>\n</pre></lf-diff>"
    )
    script_body = (
        '<lf-diff id="scripted"><script type="text/plain">\n'
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-a\n+b\n"
        "</script></lf-diff>"
    )
    bad_attr = (
        '<lf-diff id="bad-attr" overflow="bogus"><pre>\n'
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-a\n+b\n"
        "</pre></lf-diff>"
    )
    message_check(page_dir, "reply", split_pre)
    message_check(page_dir, "reply", script_body)
    message_check(page_dir, "reply", bad_attr)
    assert ran == []


def test_the_render_check_reads_the_desktop_in_the_last_reported_window(
    tmp_path, monkeypatch
):
    """`page check --render` reads its desktop at the window of the human browser
    that reported last, and at the fixed laptop window before any report or when the
    caller pins it."""
    monkeypatch.delenv(PIN_VARIABLE)

    def read():
        return desktop_viewport(tmp_path).json()

    unviewed = read()
    assert (unviewed["width"], unviewed["height"]) == (1280, 720)
    assert unviewed["from"].startswith("fixed, since no browser")

    reader.observe_reader(tmp_path, snapshot(width=900, height=700))
    reader.observe_reader(tmp_path, snapshot(width=1728, height=999))
    assert read() == {"width": 1728, "height": 999, "from": "the user's window"}

    monkeypatch.setenv(PIN_VARIABLE, "fixed")
    assert read() == {
        "width": 1280,
        "height": 720,
        "from": f"fixed, pinned by {PIN_VARIABLE}",
    }
    monkeypatch.setenv(PIN_VARIABLE, "1728x999")
    with pytest.raises(ValueError, match="takes only 'fixed'"):
        read()


def test_the_render_check_draws_in_the_engine_of_the_last_reported_browser(
    tmp_path, monkeypatch
):
    """`page check` draws in Firefox where the browser that reported last is a Firefox,
    so a break only Firefox draws reaches the author, and in Chromium for any other
    reader, before any report, and when the caller pins the check. Firefox on iOS is a
    WebKit and names itself otherwise."""
    monkeypatch.delenv(PIN_VARIABLE)
    assert user_engine(tmp_path) == "chromium"

    agents = {
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:160.0) Gecko/20100101"
        " Firefox/160.0": "firefox",
        "Mozilla/5.0 (Android 14; Mobile; rv:160.0) Gecko/160.0 Firefox/160.0": "firefox",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15"
        " (KHTML, like Gecko) FxiOS/146.0 Mobile/15E148 Safari/605.1.15": "chromium",
        CHROME: "chromium",
    }
    for agent, engine in agents.items():
        reader.observe_reader(tmp_path, snapshot(user_agent=agent))
        assert user_engine(tmp_path) == engine, agent
    reader.observe_reader(tmp_path, snapshot(user_agent=next(iter(agents))))
    assert user_engine(tmp_path) == "firefox"
    monkeypatch.setenv(PIN_VARIABLE, "fixed")
    assert user_engine(tmp_path) == "chromium"


def test_the_render_check_draws_in_the_scheme_of_the_last_reported_browser(
    tmp_path, monkeypatch
):
    """`page check` prefers the scheme the reader's browser drew the page in, so an
    author whose reader reads dark sees the page dark, and light before any report
    and when the caller pins the check."""
    monkeypatch.delenv(PIN_VARIABLE)
    assert user_scheme(tmp_path) == "light"
    reader.observe_reader(tmp_path, snapshot(color_scheme="dark"))
    assert user_scheme(tmp_path) == "dark"
    monkeypatch.setenv(PIN_VARIABLE, "fixed")
    assert user_scheme(tmp_path) == "light"


def test_a_handover_whose_arrivals_only_swing_ends_at_its_bound():
    """A page whose arrivals left swing between two counts at every reading, as they
    do where each arrival makes way for the next, never progresses, so its readiness
    wait ends at its bound however fast the readings come."""

    class SwingingPage:
        readings = itertools.cycle((["arrived", 2], ["arrived", 3]))

        def wait_for_function(self, expression, *, arg, timeout, polling="raf"):
            reading = (
                "arrived"
                if expression == render_probes.OUTSTANDING
                else next(self.readings)
            )
            return SimpleNamespace(json_value=lambda: reading)

    # The bound this wait is expected to run out: the readings come as fast as the
    # wait asks, so its length doesn't change the case.
    expected_stall_ms = 50
    with pytest.raises(render_probes.PageNotReady) as unready:
        render_probes.wait_until_ready(SwingingPage(), timeout_ms=expected_stall_ms)
    assert unready.value.stage == "arrived"


def test_a_handover_that_replaces_the_document_waits_on_in_the_new_one():
    """A page may replace its document on the way to ready, as a revision that cannot
    be patched in does, between the standing the old document answered and the read
    of that answer. The wait goes on in the new document rather than failing."""
    from playwright.sync_api import Error as PlaywrightError

    class ReplacingPage:
        readings = iter(("replaced", "ready"))

        def wait_for_function(self, expression, *, arg, timeout, polling="raf"):
            reading = next(self.readings)

            def json_value():
                if reading == "replaced":
                    raise PlaywrightError(
                        "JSHandle.json_value: Execution context was destroyed, "
                        "most likely because of a navigation"
                    )
                return reading

            return SimpleNamespace(json_value=json_value)

    page = ReplacingPage()
    render_probes.wait_until_ready(page)
    assert next(page.readings, None) is None


def test_output_contract_failures_refuse_page_and_package_checks():
    from leaf.source.data_contracts import output_findings

    registry = {
        "$data": {
            "contracts": {
                "counts": {
                    "schema": {
                        "type": "object",
                        "properties": {"count": {"type": "integer"}},
                        "required": ["count"],
                    }
                }
            }
        }
    }
    readings = [
        {
            "tag": "lf-counter",
            "id": "count",
            "output": "total",
            "contract": "counts",
            "value": value,
        }
        for value in ({"count": 2}, {"count": "wrong"})
    ]
    registry["$modules"] = {"lf-counter": "widgets/lf-counter.js"}
    found = output_findings(readings, registry)
    assert len(found) == 1
    assert found[0].said == (
        "<lf-counter id=count> (package producer): output 'total' value is invalid "
        "for contract 'counts' at $.count: 'wrong' is not of type 'integer'"
    )
    window = Desktop(1280, 720, "fixed")
    drawn = BrowserCheck(["render check"], window, render=RenderReading(found, []))
    assert drawn.status == 1
    assert WidgetQuality(1, findings=tuple(found)).status == 1


@pytest.mark.parametrize("code", ["clipped-content", "past-column"])
def test_a_box_a_module_built_is_told_to_scroll_by_its_package(code):
    """The page's own box scrolls sideways with the page's `lf-scroll` class; a box a
    module built (`built`) can't take the page's markup, so its finding names the
    view's `asReadingRegion` and the package's CSS instead."""
    values = {"across": 900, "down": 0, "past": 900}
    page = str(Finding(code, "<div id=own>", values))
    built = str(Finding(code, "<div> in <lf-stages id=s>", values | {"built": True}))
    assert 'class="lf-scroll"' in page and "asReadingRegion" not in page
    assert 'class="lf-scroll"' not in built
    assert 'asReadingRegion({ name: "" })' in built and "package's CSS" in built


def test_a_frame_taken_away_while_its_outputs_are_awaited_leaves_the_check_running():
    """A page can swap one of its frames out at any time, such as a rotating embed, so
    a frame that goes while the check waits for its outputs costs the check nothing
    already reported, and a frame still on the page that fails the wait stops it."""
    from playwright.sync_api import Error as PlaywrightError

    page = SimpleNamespace(_leaf_output_values=["kept"])

    def frame(detached):
        def wait_for_function(*args, **kwargs):
            raise PlaywrightError("Frame was detached")

        return SimpleNamespace(
            page=page,
            wait_for_function=wait_for_function,
            is_detached=lambda: detached,
        )

    page.frames = [frame(detached=True)]
    assert render_probes.output_values(page) == ["kept"]
    page.frames = [frame(detached=False)]
    with pytest.raises(PlaywrightError):
        render_probes.output_values(page)


@pytest.mark.parametrize(
    ("presented", "expected"),
    [
        ([False], "no rendering update arrived within 50ms"),
        (None, "no rendering update arrived within 50ms"),
        ([True], "the page's rendering never settled within 50ms"),
    ],
)
def test_rendered_timeout_names_whether_a_frame_arrived(presented, expected):
    """Combining frame presentation and settlement into one poll still reports the
    missing rendering update when no frame arrived, and unsettled rendering once one
    did."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeout

    waits = 0

    class StubPage:
        _leaf_probe_timeout_ms = 50

        def evaluate(self, script):
            assert script == render_probes._REQUEST_FRAME
            return 7

        def wait_for_function(self, expression, *, arg=None, timeout, polling="raf"):
            nonlocal waits
            waits += 1
            if waits == 1:
                raise PlaywrightTimeout("timed out")
            if presented is None:
                raise PlaywrightTimeout("wedged")
            return SimpleNamespace(json_value=lambda: presented)

    with pytest.raises(PlaywrightTimeout, match=re.escape(expected)) as raised:
        render_probes.rendered(StubPage())
    assert str(raised.value.__cause__) == "timed out"


def test_past_column_tailors_remedy_to_element_kind():
    """Inline elements and non-root SVG descendants cannot take `data-width="wide"` or
    their own scroll box, so `past-column` gives the remedy that works for each kind."""
    inline = str(
        Finding(
            "past-column", "<a> in <section id=alerts>", {"past": 8, "kind": "inline"}
        )
    )
    assert inline == (
        "<a> in <section id=alerts> is set 8px past the column, out in the margin; "
        "data-width does not widen an inline element — remove white-space: nowrap"
        " (on it or its children) if set and set overflow-wrap: anywhere so long"
        " tokens wrap, or fit a wide child, such as an image, to the column"
    )

    svg_child = str(
        Finding(
            "past-column",
            "<text> in <svg id=diagram>",
            {"past": 3, "kind": "svg-child"},
        )
    )
    assert svg_child == (
        "<text> in <svg id=diagram> is set 3px past the column, out in the margin; "
        "data-width does not apply inside an <svg> — widen the enclosing <svg>'s"
        " viewBox (or its width, if it has no viewBox) so the content fits; if the"
        ' <svg> then needs more room, give it data-width="wide" or "available", or'
        ' wrap it in a box that scrolls sideways with class="lf-scroll"'
    )
    built_svg = str(
        Finding(
            "past-column",
            "<text> in <lf-chart id=c>",
            {"past": 3, "kind": "svg-child", "built": True},
        )
    )
    assert 'asReadingRegion({ name: "" })' in built_svg
