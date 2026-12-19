"""`<lf-fleet>` over the machine's pages: the address names the page Fleet shows, so a
reload or a copied address comes back to it; the rail's keys go on working from a row
the user picked; and a Sweep steps through what waits on the user across pages,
opening each at its question.

The machine lists one real neighbour, so the page's news names a listing; the test
answers the list's read with fixture pages, each framed as a blank document."""

import re
from datetime import datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from interact_support import serving
from playwright.sync_api import expect
from render_harness import leaf_page

from leaf.serving.page_listing_publisher import PageListingPublisher
from leaf.source.render_probes import wait_until_ready

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fleet</title>'
    '</head><body><main class="layout-full"><lf-fleet id="fleet"></lf-fleet></main>'
    "</body></html>"
)


def _listed(origin, key, title, *, questions=(), **activity):
    return {
        "page_key": key,
        "url": f"{origin}/fleet-fixture/{key}/",
        "title": title,
        "session_cwd": f"/Users/max/workspace/aviary.{key[:4]}",
        "agent": "Claude",
        "activity": {
            "presence": "here",
            "state": "waiting",
            "reason": None,
            "intervention": None,
            "detail": "",
            "observed": "",
            "observed_kind": None,
            "counts": {"running": 0, "waiting": 0, "stalled": 0, "undelivered": 0},
            "ts": (datetime.now().astimezone() - timedelta(minutes=4)).isoformat(),
            "next_transition_at": None,
            **activity,
        },
        "on_user_items": [
            {
                "id": f"widget:{q}",
                "kind": "widget",
                "title": q,
                "target": q,
                "thread": None,
            }
            for q in questions
        ],
        "threads": {"open": 0, "unread": 0},
        "unread_threads": [],
    }


def _with_page(url, page_id):
    parts = urlsplit(url)
    query = [*parse_qsl(parts.query), ("page", page_id)]
    return urlunsplit(parts._replace(query=urlencode(query)))


def test_the_address_names_the_shown_page_and_a_sweep_steps_through_what_waits(
    browser, serve
):
    child_url = serve(leaf_page("Neighbour", "<p>Neighbour</p>"))
    child_port = urlsplit(child_url).port
    assert child_port is not None
    serving(serve.page_dir, child_port)
    PageListingPublisher(serve.page_dir, "fixture-server").refresh()
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))

    importer, baffles, survey = "a" * 32, "b" * 32, "c" * 32
    pages = [
        _listed(origin, importer, "Cut the importer over", questions=("q1", "q2")),
        _listed(
            origin, baffles, "Fit the baffles", state="running", intervention="terminal"
        ),
        _listed(origin, survey, "Survey notes", state="running", detail="counting"),
    ]
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.route("**/api/pages*", lambda route: route.fulfill(json=pages))
    page.route(
        "**/fleet-fixture/**",
        lambda route: route.fulfill(
            body='<!doctype html><meta charset="utf-8">', content_type="text/html"
        ),
    )

    # Arriving at an address that names a page shows that page, not the rail's first,
    # with focus in Fleet, so its keys answer at once.
    page.goto(_with_page(fleet_url, survey[:12]))
    wait_until_ready(page)
    shown = page.locator('lf-fleet .lf-fleet-row[aria-current="page"]')
    expect(shown).to_contain_text("Survey notes")
    expect(page.locator("lf-fleet .lf-fleet-shell")).to_be_focused()

    # Showing another page names it in the address, which a reload comes back to.
    page.locator(".lf-fleet-row", has_text="Cut the importer over").click()
    expect(page).to_have_url(re.compile(rf"[?&]page={importer[:12]}(&|$)"))
    page.reload()
    wait_until_ready(page)
    expect(shown).to_contain_text("Cut the importer over")

    # The row the user picked keeps focus as it becomes the shown page's, so its keys
    # go on working: ArrowRight steps into the framed page.
    page.locator(".lf-fleet-row", has_text="Survey notes").click()
    expect(shown).to_contain_text("Survey notes")
    page.keyboard.press("ArrowRight")
    expect(page.locator("lf-fleet")).to_have_attribute("data-lf-focus-surface", "page")

    # A Sweep starts at the most urgent stop, the question waiting in a terminal...
    frame = page.locator('lf-fleet iframe[data-lf-active="1"]')
    page.locator("lf-fleet .lf-fleet-total").click()
    page.keyboard.press("s")
    sweep = page.locator("lf-fleet .lf-fleet-sweep")
    expect(sweep.locator(".lf-fleet-sweep-count")).to_have_text("1 of 3")
    expect(sweep).to_contain_text("Fit the baffles · Question waiting in the terminal")
    expect(shown).to_contain_text("Fit the baffles")

    # ...and its Next opens the next page at its question.
    sweep.get_by_role("button", name="Next question").click()
    expect(sweep.locator(".lf-fleet-sweep-count")).to_have_text("2 of 3")
    expect(sweep).to_contain_text("Cut the importer over · q1")
    expect(frame).to_have_attribute("src", re.compile(rf"/{importer}/#q1$"))

    # Escape, back in Fleet, ends it.
    page.locator("lf-fleet .lf-fleet-total").click()
    page.keyboard.press("Escape")
    expect(sweep).to_have_count(0)
