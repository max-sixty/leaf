"""Tests scheduled by the measured cost of their boundary."""

from datetime import datetime, timedelta

import pytest
from interact_support import ROOT
from playwright.sync_api import expect
from render_harness import leaf_page, open_page, refuse

from leaf.base import state as cleanup_model
from leaf.records import page_data as page_data_model
from leaf_dev.browser import ticked

pytestmark = pytest.mark.shifts_unsurveyed


def test_pr_review_observed_age_refreshes_without_a_data_change(browser, serve):
    """The observation time follows the shared clock when the source revision remains
    unchanged, including after the brief leaves the page and returns with its painting
    kept."""
    authored = leaf_page(
        "pull request clock",
        '<lf-pr-brief id="reviewed-pr" source="pr-1842"></lf-pr-brief>',
    )
    url = serve(
        authored,
        packages=(ROOT / "examples/pr-walkthrough.page",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "pr-1842",
        {
            "repository": "acme/leaf",
            "number": 1842,
            "title": "Keep observed review evidence current",
            "author": "mara",
            "base": "main",
            "head": "clocked-render",
            "revision": "8f3b2cd",
            "status": "open",
            "description": "The description stays unchanged.",
            "observedAt": cleanup_model.now_iso(),
            "diff": {"files": 1, "additions": 1, "deletions": 0, "commits": 1},
            "checks": {"Unit suite": "passed"},
        },
    )
    page = open_page(browser, url)
    observed = page.locator(".pr-observed")
    expect(observed).to_have_text("Observed just now")

    # Only the browser's clock can be moved from here, and every state answer
    # recalibrates the page's one measured offset against the server's real `now`
    # (observeServerNow), which would put the three hours straight back. The page has
    # a lasting reason to ask for one: a served page's status claims work, so its
    # activity carries a transition deadline the jump crosses, and the feed asks
    # rather than beats on that tick. Refusing the read is the arrangement the paint
    # under test needs — no data change, and no answer that could carry one.
    page.route("**/api/state*", refuse)
    page.clock.set_fixed_time(datetime.now().astimezone() + timedelta(hours=3))
    ticked(page)
    expect(observed).to_have_text("Observed 3h ago")

    page.locator("#reviewed-pr").evaluate(
        """async (element) => {
          const parent = element.parentNode;
          const next = element.nextSibling;
          element.remove();
          await new Promise((resolve) => setTimeout(resolve));
          parent.insertBefore(element, next);
          await new Promise((resolve) => setTimeout(resolve));
        }"""
    )
    page.clock.set_fixed_time(datetime.now().astimezone() + timedelta(hours=6))
    ticked(page)
    expect(observed).to_have_text("Observed 6h ago")
