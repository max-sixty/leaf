"""Tests scheduled by the measured cost of their boundary."""

import pytest
from render_harness import leaf_page, open_page

from leaf_dev.browser import devtools

pytestmark = pytest.mark.shifts_unsurveyed

TABS = 40


def tab_strips(count):
    return leaf_page(
        "Many tab strips",
        "<h1>Many tab strips</h1>"
        + "".join(
            f'<lf-tabs id="tabs-{n}">'
            + "".join(
                f'<lf-tab id="s{n}-{part}" label="Part {part}"><p id="p{n}-{part}">'
                f"Strip {n}, part {part}.</p></lf-tab>"
                for part in range(3)
            )
            + "</lf-tabs>"
            for n in range(count)
        ),
    )


def test_a_focus_move_redraws_the_scopes_it_enters_and_leaves(browser, serve):
    """Moving between two of a page's forty tab strips reports the strip entered and
    redraws the two strips, and does no more work than the same move on a page of eight:
    no other strip reports or draws, and neither does the page's root."""

    def moved(count):
        page = open_page(browser, serve(tab_strips(count)))
        page.locator("#tabs-3").get_by_role("tab").first.click()
        session = devtools(page)
        session.send("Profiler.enable")
        session.send(
            "Profiler.startPreciseCoverage", {"callCount": True, "detailed": True}
        )
        session.send("Profiler.takePreciseCoverage")
        page.evaluate(
            """() => document.querySelector('#tabs-7 [role=tab]')
              .focus({preventScroll: true})"""
        )
        counted = {}
        for script in session.send("Profiler.takePreciseCoverage")["result"]:
            module = script["url"].split("/")[-1].split("?")[0]
            for function in script["functions"]:
                if function["ranges"][0]["count"]:
                    name = f"{module}:{function['functionName']}"
                    counted[name] = (
                        counted.get(name, 0) + function["ranges"][0]["count"]
                    )
        page.close()
        return counted

    few, many = moved(8), moved(TABS)
    # Each change to what reports asks every reporter standing for its report again,
    # the chrome's own among them, and the strips entered and left draw again, for the
    # tab focused and for the keys it now names.
    for name in ["key-scopes.js:report", "key-scopes.js:view", "lf-tabs.js:strip"]:
        assert many[name] == few[name], (name, few[name], many[name])
    assert many["lf-tabs.js:strip"] <= 4
    assert "document-root.js:view" not in many
