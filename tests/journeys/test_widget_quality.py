"""Widget quality reports and restored values in complete gallery views."""

import json
import os
import re
import subprocess
from pathlib import Path

import pytest
from browser.test_widget_quality import (
    DELETION,
    INITIAL_DRAWING_PAGE,
    LEAVING,
    gallery_page_files_fixture,  # noqa: F401 (fixtures)
)
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import BUNDLED_PACKAGE_ROOTS, add_test_widget, wait_for
from model_folds import leaf_page
from playwright.sync_api import expect

from leaf.commands import cli as cli_model
from leaf.log import event_log
from leaf.pages.render_gate.widget_quality import widget_findings
from leaf.source.render_checks import wait_until_ready


def keyed(tag: str, *, badged: bool) -> str:
    """A widget module whose question has one answer by the context key 1, which it
    draws a key face for where `badged` says so (`withKeys`' `badge`)."""
    badge = "keys.badge(h.span, 'go')" if badged else "null"
    return f"""\
import {{ Html, Schema, UiSchema }} from "/vendor/effect-ui.js";
import {{ defineWidget, drawRoot, widgetProps, withKeys }} from "/runtime/effect-widget.js";

const Message = UiSchema.TaggedEnum({{ Went: {{}} }});
const Keyed = Html.component({{
  name: "Keyed:{tag}",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Message,
}}).make({{
  init: () => null,
  update: {{ Went: ($) => $.model }},
  view: (h) =>
    drawRoot(h, (root) => root.children(withKeys(
      h,
      {{
        title: "Keyed",
        rows: [
          {{
            id: "{tag[3:]}.go",
            title: "Go",
            decision: true,
            contextKeys: ["1"],
            message: Message.Went(),
          }},
        ],
      }},
      (keys) => h.span.children("Go", {badge.replace("'go'", f"'{tag[3:]}.go'")}),
    ))),
}});

export default defineWidget("{tag}", Keyed);
"""


@pytest.mark.parametrize(
    "package", BUNDLED_PACKAGE_ROOTS, ids=lambda package: package.name
)
def test_bundled_widgets_meet_the_widget_quality_checks(browser, package):
    """Each bundled package's worked examples pass `package check --render` with no
    findings. `heldScrollers` writes a temporary block to test overflow, so it reads
    the pages unwatched."""
    findings = widget_findings(browser.unwatched, package)
    assert findings == [], "\n".join(str(finding) for finding in findings)


def test_package_check_render_reports_advice_and_saves_screens(
    tmp_path, headless_shell
):
    """The report names actionable content-growth and context-key advice, and exits 0.
    It saves screens of each widget the worked examples draw in each Layout, so the
    author sees each widget without making a page; a widget no example draws gets
    none."""
    package = tmp_path / "package"
    for widget in (
        "lf-bare",
        "lf-pinned",
        "lf-declared",
        "lf-sideways",
        "lf-roomy",
        "lf-shallow",
        "lf-keyed",
        "lf-badged",
    ):
        add_test_widget(package, widget, upgrade=True)
    widgets = package / "widgets"
    (widgets / "lf-keyed.js").write_text(keyed("lf-keyed", badged=False))
    (widgets / "lf-badged.js").write_text(keyed("lf-badged", badged=True))
    # An element the theme does not style is inline, whose box a padding would not
    # grow the way a block's grows.
    (package / "defaults.css").write_text(
        "lf-pinned, lf-declared, lf-sideways { display: block; block-size: 100px; }\n"
        "lf-pinned { overflow: auto; }\n"
        "lf-declared { overflow: auto; --lf-holds-height: 1; }\n"
        "lf-sideways { overflow-x: auto; }\n"
        "lf-roomy { display: flex; min-block-size: 100px; overflow: auto; }\n"
        "lf-shallow { display: block; block-size: 10px; overflow-x: auto; }\n"
    )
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
    drawn = {"lf-pinned", "lf-declared", "lf-sideways", "lf-roomy", "lf-shallow"}
    drawn |= {"lf-keyed", "lf-badged"}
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
    findings = report["findings"]
    assert {f["severity"] for f in findings} == {"advice"}, findings
    named = {}
    layouts = {}
    for f in findings:
        values = dict(f["values"])
        if "layout" in values:
            layouts.setdefault((f["code"], f["at"]), set()).add(values.pop("layout"))
        named.setdefault(f["code"], {})[f["at"]] = values
    # Each page of examples is read as a column document and in a workspace's pane, and
    # these widgets behave alike in both.
    assert all(seen == {"column", "workspace"} for seen in layouts.values()), layouts
    assert set(named) == {
        "example",
        "shows-context-keys",
        "grows-with-content",
    }, findings
    assert list(named["example"]) == ["<lf-bare>"]
    assert named["shows-context-keys"] == {
        "<lf-keyed id=keyed>": {"tag": "lf-keyed", "command": "keyed.go"}
    }
    assert {at: v["height"] for at, v in named["grows-with-content"].items()} == {
        "<lf-pinned id=pinned>": 100,
        "<lf-shallow id=shallow>": 10,
    }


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
        # Each of the page's two galleries draws one face per sample, the same samples.
        drawn = page.locator("lf-margin-entry-gallery").evaluate_all(
            "galleries => galleries.map(gallery => [gallery.querySelectorAll('.margin-entry-gallery-item').length, gallery.querySelectorAll('.margin-entry-gallery-face').length])"
        )
        assert len(drawn) == 2 and drawn[0] == drawn[1], drawn
        assert drawn[0][0] > 0 and drawn[0][0] == drawn[0][1], drawn
        assert page.locator(".margin-entry-gallery-item").evaluate_all(
            "items => items.every(item => item.querySelector('.margin-entry-gallery-copy').getBoundingClientRect().left - item.querySelector('.margin-entry-gallery-face').getBoundingClientRect().right >= 7.5)"
        ), "the gallery label must follow the actual control's width"
        ids = page.locator(".margin-entry-gallery-face[id]").evaluate_all(
            "nodes => nodes.map(node => node.id)"
        )
        assert len(ids) == len(set(ids))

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
            if event.get("action") == "tune"
        ],
        lambda tunes: tunes and tunes[-1]["tone"] == "bold",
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
    made = CliRunner().invoke(
        cli_model.cli,
        ["package", "init", str(package), "--widget", "lf-one", "--widget", "lf-two"],
    )
    assert made.exit_code == 0, made.output
    assert widget_findings(browser.unwatched, package) == []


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
    made = CliRunner().invoke(
        cli_model.cli,
        ["package", "init", str(package)]
        + ["--widget", "lf-deletion", "--widget", "lf-leaving"]
        + ["--widget", "lf-verdict", "--widget", "lf-sound"],
    )
    assert made.exit_code == 0, made.output
    verdict = package / "widgets/lf-verdict.js"
    verdict.write_text(
        verdict.read_text().replace("RecordAction.make(", "RecordAction.record(")
    )
    (package / "widgets/lf-deletion.js").write_text(DELETION)
    (package / "widgets/lf-leaving.js").write_text(LEAVING)
    findings = widget_findings(browser.unwatched, package)
    assert {(f.code, f.at, f.values["control"]) for f in findings} == {
        ("press-threw", "<lf-verdict id=verdict>", "Yes"),
        ("press-threw", "<lf-deletion id=deletion>", "Reason"),
    }, findings
    reported = {f.at: f.values["text"] for f in findings}
    assert (
        "RecordAction.record is not a function" in reported["<lf-verdict id=verdict>"]
    )
    assert 'no reason may be "Example"' in reported["<lf-deletion id=deletion>"]
    assert all(f.refuses for f in findings), findings
