"""Tests scheduled by the measured cost of their boundary."""

import pytest
from playwright.sync_api import expect
from render_harness import PANEL, leaf_page, open_page

from leaf.source.render_probes import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_sample_starts_without_its_host_s_saved_chrome(browser, serve):
    """The reader's chrome preference, the panel folded to the Leaf icon, is saved for
    every page on the origin, but an isolated sample's child page starts without
    inheriting it: the child's panel stands at its row while its host's stays folded."""
    content = (
        '<lf-sample id="practice" label="Practice">'
        '<template id="practice-source" data-sample>'
        "<h1>Practice</h1><p>A sentence to practise on.</p>"
        "</template></lf-sample>"
    )
    url = serve(leaf_page("Folded host", content))
    context = browser.new_context(viewport={"width": 1600, "height": 900})
    priming = open_page(browser, url, context=context)
    priming.locator("body").focus()
    priming.keyboard.press(".")
    expect(priming.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    priming.close()

    host = context.new_page()
    host.goto(url, wait_until="load")
    wait_until_ready(host.locator("#practice iframe").element_handle().content_frame())
    expect(host.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    child = host.frame_locator("#practice iframe")
    expect(child.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
