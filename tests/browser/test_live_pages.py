"""How a page reading the machine's other live pages hears one of them arrive."""

from urllib.parse import urlsplit

from interact_support import serving
from playwright.sync_api import expect
from render_harness import TOKEN, _traffic, leaf_page

from leaf.base.server import ACCESS, state_home
from leaf.serving.page_listing_publisher import PageListingPublisher
from leaf.source.render_probes import wait_until_ready

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    "<title>Fleet</title></head><body><main class='layout-full'>"
    '<lf-fleet id="fleet"></lf-fleet>'
    "</main></body></html>"
)


def test_another_pages_listing_reaches_the_reader_on_its_news(browser, serve):
    """A page that starts serving reaches `<lf-fleet>`'s list on the news stream of the
    page reading it, and the reading page asks for none of its own state: another
    page's change moves only the list."""
    # The list links each page with the machine's key, which its servers take.
    ACCESS.write(state_home() / "access.json", {"token": TOKEN})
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

    asked = _traffic(page).asked
    serving(arrived, port)
    PageListingPublisher(arrived, "fixture-server").refresh()

    expect(page.locator("lf-fleet")).to_contain_text("Arrived elsewhere")
    # News of the page's own reading would come on the stream before the list.
    assert _traffic(page).asked == asked, "another page's listing moved this page"
