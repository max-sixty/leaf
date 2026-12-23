"""Authored reading and native interaction precede progressive widget rendering."""

import re

from in_page import render_initial_delivery
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    hold_routes,
    leaf_page,
    open_page,
    resized,
    stamp_page,
)

from leaf.source.render_probes import asked_again, wait_until_ready


def _source():
    return leaf_page(
        "First presentation",
        '<h1>Report</h1><p><a id="early-link" href="#evidence">Read the evidence</a></p>'
        '<lf-toc id="contents" open></lf-toc>'
        '<section id="evidence"><h2>Evidence</h2><p id="prose">Read the counts.</p>'
        '</section><lf-activity id="feed"></lf-activity>'
        '<p><lf-tally id="left" for="queue" next></lf-tally></p>'
        '<section id="queue"><lf-group id="decision" label="Ship it?"><h2 id="decision-h">Ship it?</h2>'
        '<lf-options id="choice"><lf-option id="yes">Ship it</lf-option>'
        "</lf-options></lf-group></section>",
    )


def test_reading_precedes_modules_and_widgets_restore_their_view(browser, serve):
    """Reading does not wait for modules; saved disclosure and live counts follow."""
    url = live_url(serve(_source()))
    page = open_page(browser, url)
    # A phone's width keeps the contents an in-flow disclosure; a wide column fixes
    # it as the reading map, which has no toggle (toc.css).
    resized(page, 390, 844)
    page.locator("#feed .lf-activity-news").click()
    expect(page.locator("#feed .lf-activity-row")).to_have_count(1)
    with hold_routes(page, "**/widgets/lf-*.js") as boot:
        with page.expect_request("**/widgets/lf-*.js"):
            page.reload(wait_until="commit")
        expect(page.locator("main")).to_be_visible()
        expect(page.locator("#early-link")).to_be_visible()
        expect(page.locator("#choice")).to_have_attribute("inert", "")
        expect(page.locator("#yes")).to_be_visible()
        assert boot, "widget modules must remain held while authored text is readable"
    wait_until_ready(page)

    expect(page.locator("main")).to_be_visible()
    expect(page.locator("#left .lf-tally-count")).to_have_text("1 left to answer")
    expect(page.locator("#left .lf-tally-next")).to_be_enabled()
    expect(page.locator("#feed .lf-activity-row")).to_be_visible()
    expect(page.locator("#feed .lf-activity-news")).to_have_attribute(
        "aria-expanded", "true"
    )
    # The reload returns focus to the control the user last pressed.
    expect(page.locator("#feed .lf-activity-news")).to_be_focused()
    summary = page.locator("#contents summary")
    summary.press("Enter")
    expect(page.locator("#contents details")).not_to_have_attribute("open", "")
    summary.press("Enter")
    expect(page.locator('#contents a[href="#evidence"]')).to_be_visible()
    page.locator("#feed .lf-activity-news").click()
    expect(page.locator("#feed .lf-activity-row")).to_be_hidden()


def test_a_registry_that_never_arrives_releases_every_authored_tab(browser, serve):
    """Leaf mounts nothing in the body until its registry arrives (the authored markup
    waits in `<template id="lf-source">`), so a registry that fails reveals that source:
    every tab panel stands readable under its own label, the notice says Leaf couldn't
    start, the page never claims to be presented, and the keyboard reaches the notice's
    Reload and then the page's links. A
    widget module that fails alone is the widget's failure, not the page's
    (`test_render_pages.py`, `test_a_tab_set_whose_module_could_not_load_shows_every_panel`)."""
    source = _source().replace(
        "</main>",
        '<lf-tabs id="fallback-views">'
        '<lf-tab id="first-panel" label="First"><p>First authored panel.</p></lf-tab>'
        '<lf-tab id="second-panel" label="Second"><p>Second authored panel.</p></lf-tab>'
        "</lf-tabs></main>",
    )
    page = browser.new_page()
    page.route("**/registry.json", lambda route: route.abort())
    page.goto(asked_again(serve(source)), wait_until="load")
    expect(
        page.get_by_text("Leaf couldn't start. This page reloads when it can.")
    ).to_be_visible()
    expect(page.locator("#prose")).to_be_visible()
    expect(page.locator("#first-panel")).to_be_visible()
    expect(page.locator("#second-panel")).to_be_visible()
    assert (
        page.evaluate(
            "getComputedStyle(document.getElementById('second-panel'), '::before')"
            ".content"
        )
        == '"Second"'
    )
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    page.keyboard.press("Tab")
    expect(page.get_by_role("button", name="Reload")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#early-link")).to_be_focused()
    consume_browser_errors(page, "registry.json", "net::ERR_FAILED", "Failed to fetch")


def test_page_scripts_run_once_after_the_root_draws_while_the_registry_loads(
    browser, serve
):
    """Leaf draws the page from its source before a page script runs, so typed state is
    the markup's however long the registry takes, each script runs once, and a revision
    keeps the nodes a script holds."""
    page = browser.new_page()
    script = """<script>
      window.captureProbeRuns = (window.captureProbeRuns || 0) + 1;
      window.captureOption = document.getElementById('yes');
    </script>"""
    source = _source().replace("</body>", script + "</body>")
    with hold_routes(page, "**/registry.json") as held:
        address = live_url(serve(source))
        # Once the runtime's modules have run, whose listener reports the fault.
        page.goto(address, wait_until="domcontentloaded")
        page.evaluate(
            """window.dispatchEvent(new ErrorEvent('error', {
              message: 'Nonfatal authored capture probe',
              error: new Error('Nonfatal authored capture probe')
            }))"""
        )
        expect(page.locator("html")).to_have_attribute(
            "data-lf-startup-error", re.compile("Nonfatal authored capture probe")
        )
        expect(page.locator("html")).to_have_attribute("data-lf-interactive", "")
        expect(page.locator("main")).to_be_visible()
        assert held, "typed capture must still await its registry"
        assert page.evaluate("window.captureProbeRuns") is None
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    page.wait_for_function("window.captureProbeRuns === 1")
    expect(page.locator("main")).to_be_visible()
    assert render_initial_delivery.chosen(page, "choice") == []

    stamp_page(
        serve.page_dir,
        source.replace("Read the counts.", "Read the revised counts."),
        "Revise surrounding prose",
    )
    expect(page.locator("#prose")).to_have_text("Read the revised counts.")
    assert page.evaluate(
        "window.captureProbeRuns === 1 && "
        "window.captureOption === document.getElementById('yes')"
    )
    consume_browser_errors(page, "Nonfatal authored capture probe")


PROGRESSIVE_WIDGET = (WIDGET_FIXTURES / "progressive-proof.js").read_text()
PROGRESSIVE_REGISTRY = {
    "lf-progressive-proof": {
        "description": "A progressive widget retaining native authored children.",
        "attributes": {
            "properties": {
                "label": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "markup",
        "shadow": True,
    }
}
