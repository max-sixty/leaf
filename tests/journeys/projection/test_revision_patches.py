"""Tests scheduled by the measured cost of their boundary."""

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import leaf_page, open_page, stamp_page, wait_for_revision

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_revision_that_rewrites_a_samples_template_shows_the_new_one(browser, serve):
    """A sample draws the template its revision's document holds, so a revision that
    rewrites the template shows the rewritten sample, though the tree keeps the
    sample's element."""
    first = leaf_page(
        "Sample template",
        """
<h1 id="sample-title">Sample template</h1>
<lf-sample id="sample-held" label="Live draft">
  <template id="sample-source" data-sample>
    <h1>Practice draft</h1>
  </template>
</lf-sample>
""",
    )
    page = open_page(browser, live_url(serve(first)))
    child = page.frame_locator("#sample-held iframe")
    expect(child.locator("h1")).to_have_text("Practice draft")
    page.evaluate("window.heldSample = document.getElementById('sample-held')")

    stamp_page(
        serve.page_dir,
        first.replace("Practice draft", "Practice revised"),
        "Rewrite the sample",
    )
    wait_for_revision(page, 2)
    expect(child.locator("h1")).to_have_text("Practice revised")
    assert page.evaluate("window.heldSample === document.getElementById('sample-held')")
