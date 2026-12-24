"""Developer tooling checks."""

import json
import subprocess

from conftest import LEAF_COMMAND

from leaf_dev import draw_failures

# A preset whose value its field can't hold, and a thread message whose chart body
# throws, which plain `page check` never opens.
PAGE = """<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Control</title></head>
<body>
<main>
<lf-group id="control" label="Control page">
<h1 id="control-h">Control page</h1>
<lf-playground id="pg" controls="top">
  <form>
  <lf-playground-preset id="preset-wide" label="Wide">
    <lf-playground-setting for="radius" value="40"></lf-playground-setting>
  </lf-playground-preset>
<label id="radius">Corner radius <input type="range" name="radius" min="0" max="24" value="12"></label><button>Use these settings</button></form>
  <p>Preview</p>
  <lf-playground-output>Radius {radius}</lf-playground-output>
</lf-playground>
</lf-group>
</main>
</body>
</html>
"""
# Written to the log directly, since `thread create` draws a chart before posting
# and refuses this one.
MESSAGE = {
    "kind": "comment",
    "author": "agent",
    "agent": "Claude",
    "session": "control",
    "revision": 1,
    "text": "Which fix first?\n\n"
    '<lf-chart id="bad">\n<pre>{marks: [Plot.lineY([1, 2, 3], {x: nosuchvar})]}</pre></lf-chart>',
    "id": "c58f503e",
    "attention": False,
    "ts": "2026-10-24T22:04:00.076-07:00",
}


def check(page, *flags):
    return subprocess.run(
        [*LEAF_COMMAND, "page", "check", str(page), *flags],
        capture_output=True,
        text=True,
        check=False,
    )


def test_grader_reports_the_thread_widget_plain_check_never_opens(
    initialized_page, headless_shell, tmp_path
):
    """The grader reads failures from the final `--render`, which draws the page's
    widgets and goes on past one that fails to open each thread holding markup, so it
    reports both widgets here, where plain `page check` names the page's alone."""
    page = initialized_page(tmp_path / "page", ("playground",))
    (page / "index.html").write_text(PAGE)
    (page / "events.jsonl").write_text(json.dumps(MESSAGE) + "\n")

    plain = json.loads(check(page).stdout)
    [error] = [f["text"] for f in plain["findings"] if f["severity"] == "error"]
    assert '<lf-playground id="pg"> failed' in error, plain

    rendered = check(page, "--render")
    context = {
        "providerResponse": {
            "metadata": {
                "check_output": {"render": rendered.stdout},
                "check_log": [],
                "work": str(tmp_path),
            }
        }
    }
    graded = draw_failures.get_assert("", context)
    assert not graded["pass"], graded
    found = graded["metadata"]["draw_failures"]
    assert {failure["widget"] for failure in found["final"]} >= {
        "lf-playground",
        "lf-chart",
    }, found["final"]
    assert any(
        "preset Wide sets radius to 40, which it can't hold" in failure["text"]
        for failure in found["final"]
    )
    assert found["placed"]["messages"] == [["lf-chart"]]


def test_grader_rejects_unrun_browser_gates(tmp_path):
    """`draw_failures` passes only when every requested browser gate (including
    `render check`) actually ran."""
    page = tmp_path / "page"
    page.mkdir()
    (page / "index.html").write_text("<main><lf-rating id='r'></lf-rating></main>")
    (page / "events.jsonl").write_text("")

    def grade(report: dict) -> dict:
        context = {
            "providerResponse": {
                "metadata": {
                    "check_output": {"render": json.dumps(report)},
                    "check_log": [],
                    "work": str(tmp_path),
                }
            }
        }
        return draw_failures.get_assert("", context)

    no_browser = grade(
        {
            "status": 1,
            "findings": [
                {
                    "code": "no-browser",
                    "severity": "advice",
                    "text": "no browser launched: chromium not installed",
                }
            ],
            "browser": {
                "asked": ["page code", "render check"],
                "ran": [],
                "browser": None,
            },
        }
    )
    assert not no_browser["pass"], no_browser
    assert "did not run" in no_browser["reason"]
    assert "no-browser" in no_browser["reason"]

    source_error = grade(
        {
            "status": 1,
            "findings": [
                {"code": "unknown-tag", "severity": "error", "text": "<lf-bogus>"}
            ],
            "browser": None,
        }
    )
    assert not source_error["pass"], source_error
    assert "did not run" in source_error["reason"]

    clean = grade(
        {
            "status": 0,
            "findings": [],
            "browser": {
                "asked": ["page code", "render check"],
                "ran": ["page code", "render check"],
                "browser": "chromium",
            },
        }
    )
    assert clean["pass"], clean
    assert clean["reason"] == "every widget drew"
