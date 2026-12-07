"""Eval fixture packages draw their widgets on a Leaf page.

`dev/tests/test_evals.py` installs these packages without drawing them, so a widget
module left in a form the runtime refuses would make its eval variant score a failure
alert rather than the agent's choice."""

from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import open_page

from leaf_dev import ROOT

TEAM_CHARTS = ROOT / "evals/numeric-grid-shows-shape/fixtures/team-charts"


def test_team_charts_draws_a_line_per_series_with_the_table_beside_it(browser, serve):
    url = serve(
        leaf_page(
            "Latency",
            '<lf-trend id="latency" label="p95 latency by week"><table>'
            "<tr><th>week</th><th>api</th><th>web</th></tr>"
            "<tr><td>1</td><td>120</td><td>210</td></tr>"
            "<tr><td>2</td><td>118</td><td>190</td></tr>"
            "</table></lf-trend>",
        ),
        packages=(TEAM_CHARTS,),
    )
    page = open_page(browser, url)
    trend = page.locator("lf-trend#latency")
    expect(trend).to_have_attribute("data-lf-rendered", "")
    expect(trend.locator("svg polyline")).to_have_count(2)
    expect(trend.locator("figcaption")).to_have_text("p95 latency by week")
    expect(trend.locator("details td").first).to_have_text("1")
