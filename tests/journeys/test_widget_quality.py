"""Widget quality reports and restored values in complete gallery views."""

import json
import os
import re
import subprocess
from pathlib import Path

import pytest
from conftest import LEAF_COMMAND
from interact_support import (
    BUNDLED_PACKAGE_ROOTS,
    WIDGET_FIXTURES,
    add_test_widget,
    checked_package,
    wait_for,
)
from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import ROOT

from leaf.log import event_log
from leaf.pages.render_check.command import widget_quality


def widget_findings(browser, package, composition):
    engine = (
        "firefox"
        if getattr(getattr(browser, "browser_type", None), "name", None) == "firefox"
        else "chromium"
    )
    return list(
        widget_quality(package, composition, screens=False, engine=engine).findings
    )


from leaf.source.render_probes import wait_until_ready

DELETION = (WIDGET_FIXTURES / "reasonless-deletion.js").read_text()
LEAVING = (WIDGET_FIXTURES / "page-leaving-controls.js").read_text()

INITIAL_DRAWING_PAGE = """
<h1 id="title">First drawing</h1>
<lf-group id="drawing-q" label="How should the field note look?"><lf-playground id="drawing" controls="top">
  <form>
    <label id="field-note-title">Title <input name="title" value="Field note"></label>
    <label id="radius">Corner radius, px <input type="range" name="radius" min="0" max="24" value="12"></label>
    <label id="compact"><input type="checkbox" name="compact" role="switch"> Compact spacing</label>
    <fieldset id="tone"><legend>Tone</legend>
      <label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>
      <label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>
    </fieldset>
  <button>Use these settings</button></form>
  <p id="drawing-words">The actual preview, with its own words.</p>
  <lf-playground-output>Build <output for="title"></output> with
    <output for="radius"></output>px corners and
    <output for="tone"></output> emphasis.</lf-playground-output>
</lf-playground></lf-group>
<lf-margin-entry-gallery id="faces-one"></lf-margin-entry-gallery>
<lf-margin-entry-gallery id="faces-two"></lf-margin-entry-gallery>
<p id="after">Reading after the widgets stays in place.</p>
"""


@pytest.fixture(name="gallery_page_files")
def gallery_page_files_fixture():
    """Keep the gallery's presentation tests on its actual page-owned assets."""
    companion = ROOT / "examples/developer/feature-gallery.page"
    return {
        path.relative_to(companion).as_posix(): path.read_text(encoding="utf-8")
        for path in companion.rglob("*")
        if path.is_file()
    }


@pytest.mark.parametrize(
    "package", BUNDLED_PACKAGE_ROOTS, ids=lambda package: package.name
)
def test_bundled_widgets_meet_the_widget_quality_checks(browser, package):
    """Each bundled package's worked examples pass `package check --render` with no
    findings."""
    findings = widget_findings(browser.unwatched, *checked_package(package))
    assert findings == [], "\n".join(str(finding) for finding in findings)


def test_package_check_render_reports_advice_and_saves_screens(
    tmp_path, headless_shell
):
    """The report names each widget no example draws, and exits 0. It saves screens of each widget the worked examples draw in each Layout, so the
    author sees each widget without making a page; a widget no example draws gets
    none."""
    package = tmp_path / "package"
    drawn = ("lf-first", "lf-second", "lf-third")
    for widget in ("lf-bare", *drawn):
        add_test_widget(package, widget, upgrade=True)
    registry_path = package / "registry.json"
    registry = json.loads(registry_path.read_text())
    del registry["lf-bare"]["example"]
    registry_path.write_text(json.dumps(registry))

    ran = subprocess.run(
        [*LEAF_COMMAND, "package", "check", str(package), "--render"],
        capture_output=True,
        text=True,
        check=False,
        env=os.environ | {"LEAF_BROWSER_EXECUTABLE": headless_shell},
    )
    assert ran.returncode == 0, ran.stderr
    report = json.loads(ran.stdout)
    assert report["status"] == 0
    screens = report["browser"].pop("screens")
    assert report["browser"] == {
        "asked": ["widget quality"],
        "ran": ["widget quality"],
        "browser": headless_shell,
    }
    into = Path(screens["directory"])
    shows = {name: view["shows"] for view in screens["views"] for name in view["files"]}
    assert sorted(path.name for path in into.iterdir()) == sorted(shows)
    # Each widget an example draws is named once per Layout, on its own screen or on
    # the one before where its own would repeat it, and no screen repeats another.
    for layout in ("column", "workspace"):
        named = [
            tag
            for label in shows.values()
            if label.endswith(f" the worked examples draw, in the {layout} layout")
            for tag in re.findall(r"<(lf-[a-z-]+)>", label)
        ]
        assert sorted(named) == sorted(drawn), shows
    images = [(into / name).read_bytes() for name in shows]
    assert len(set(images)) == len(images), shows
    assert [(f["code"], f["at"], f["severity"]) for f in report["findings"]] == [
        ("example", "<lf-bare>", "advice")
    ]


@pytest.mark.parametrize("width", [1200, 390])
def test_complete_views_restore_native_values_in_wrapped_layouts(
    browser, serve, width, gallery_page_files
):
    """Readable desktop and phone source enhances into controls with saved inputs."""
    url = serve(
        leaf_page(
            "First drawing",
            INITIAL_DRAWING_PAGE,
            head='<link rel="stylesheet" href="/page/theme.css">'
            + (
                "<style>:root { --lf-sans: Georgia, serif; --lf-mono: Courier, monospace; }</style>"
                if width == 390
                else ""
            ),
        ),
        page_files=gallery_page_files,
    )
    page = browser.new_page(
        viewport={"width": width, "height": 900}, has_touch=width == 390
    )

    def check_upgraded(navigate, title):
        navigate()
        wait_until_ready(page)
        expect(page.locator("main")).to_be_visible()
        expect(page.locator("#drawing-words")).to_have_text(
            "The actual preview, with its own words."
        )
        expect(page.locator("#drawing input")).to_have_count(5)
        expect(page.get_by_role("textbox", name="Title")).to_have_value(title)
        expect(page.locator("lf-playground-output")).to_contain_text(title)
        # Each of the page's two galleries draws its own projection, under ids of its
        # own.
        for id in ("faces-one", "faces-two"):
            expect(
                page.locator(f"#{id} .margin-entry-gallery-projection")
            ).to_have_count(1)
        ids = page.locator("lf-margin-entry-gallery [id]").evaluate_all(
            "nodes => nodes.map(node => node.id)"
        )
        assert len(ids) == len(set(ids)) == 2, ids

    check_upgraded(lambda: page.goto(url, wait_until="load"), "Field note")
    title = "A longer title that wraps the actual instruction in a phone column"
    page.get_by_role("textbox", name="Title").fill(title)
    page.get_by_role("radio", name="Bold", exact=True).check()
    # The blur records the title and the press then records Bold; the press's
    # record waits for the first's answer, so a reload before the log holds it
    # leaves it unsent.
    wait_for(
        lambda: [
            event["detail"]["values"]
            for event in event_log.read_events(serve.page_dir)
            if event.get("verb") == "tune"
        ],
        lambda tunes: tunes and tunes[-1].get("tone") == "bold",
        failure="the press on Bold was never recorded",
    )
    check_upgraded(lambda: page.reload(wait_until="load"), title)
    expect(page.get_by_role("radio", name="Bold", exact=True)).to_be_checked()


def test_the_starter_widgets_leave_the_render_check_nothing_to_advise(
    tmp_path, browser
):
    """What `package init --widget` writes is right as written, for each tag named:
    the render check draws every starter's example and finds nothing to advise."""
    package = tmp_path / "package"
    subprocess.run(
        [
            *LEAF_COMMAND,
            "package",
            "init",
            str(package),
            "--widget",
            "lf-one",
            "--widget",
            "lf-two",
        ],
        check=True,
    )
    assert widget_findings(browser.unwatched, *checked_package(package)) == []


def test_package_render_check_fails_a_control_that_throws_when_pressed(
    tmp_path, browser
):
    """The check presses each control of each worked example, typing made-up words into
    a field, and fails on what a press makes the runtime report, naming the widget and
    the control. A starter whose press records its action reports nothing, and one
    whose press calls a function that doesn't exist reports it. A press can draw the
    next control to press: the deletion's reason field stands only once Delete is
    pressed. A press that would take the page elsewhere, by a form or by history,
    leaves it in place, so the deletion's finding before it stands and the starters'
    presses after it run."""
    package = tmp_path / "package"
    subprocess.run(
        [
            *LEAF_COMMAND,
            "package",
            "init",
            str(package),
            "--widget",
            "lf-deletion",
            "--widget",
            "lf-leaving",
            "--widget",
            "lf-verdict",
            "--widget",
            "lf-sound",
        ],
        check=True,
    )
    verdict = package / "widgets/lf-verdict.js"
    verdict.write_text(
        verdict.read_text().replace("RecordAction.make(", "RecordAction.record(")
    )
    (package / "widgets/lf-deletion.js").write_text(DELETION)
    (package / "widgets/lf-leaving.js").write_text(LEAVING)
    findings = widget_findings(browser.unwatched, *checked_package(package))
    assert {(f.code, f.at, f.values["control"]) for f in findings} == {
        ("press-threw", "<lf-verdict id=verdict>", "Yes"),
        ("press-threw", "<lf-deletion id=deletion>", "Reason"),
    }, findings
    reported = {f.at: f.values["text"] for f in findings}
    # The engine's own words for the call: Chromium names the receiver
    # (`RecordAction.record`), Firefox an `(intermediate value).record`.
    assert ".record is not a function" in reported["<lf-verdict id=verdict>"]
    assert 'no reason may be "Example"' in reported["<lf-deletion id=deletion>"]
    assert all(f.refuses for f in findings), findings
