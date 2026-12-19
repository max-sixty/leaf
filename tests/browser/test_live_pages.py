"""How a page reading the machine's other live pages hears one of them arrive."""

from urllib.parse import urlsplit

from interact_support import serving
from playwright.sync_api import expect
from render_harness import leaf_page

from leaf.serving.page_listing_publisher import PageListingPublisher
from leaf.source.render_probes import wait_until_ready

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    "<title>Fleet</title></head><body><main class='layout-full'>"
    '<lf-fleet id="fleet"></lf-fleet>'
    "</main></body></html>"
)


def test_another_pages_listing_reaches_the_reader_with_no_news_look(browser, serve):
    """A page that starts serving reaches `<lf-fleet>`'s list while every news look
    the reading page makes goes unanswered: the list's own request carries it."""
    arrived_url = serve(
        leaf_page("Arrived elsewhere", "<h1>Arrived elsewhere</h1><p>Words.</p>")
    )
    arrived = serve.page_dir
    port = urlsplit(arrived_url).port
    assert port is not None
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(serve(FLEET, packages=["ui", "fleet"], reading=False))
    wait_until_ready(page)
    expect(page.locator("lf-fleet")).not_to_contain_text("Arrived elsewhere")

    unanswered = []
    page.route("**/api/news*", unanswered.append)
    with page.expect_request("**/api/news*"):
        pass
    serving(arrived, port)
    PageListingPublisher(arrived, "fixture-server").refresh()

    expect(page.locator("lf-fleet")).to_contain_text("Arrived elsewhere")
    assert unanswered, "a news look was answered"
