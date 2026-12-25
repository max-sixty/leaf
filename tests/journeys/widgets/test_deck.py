"""Tests scheduled by the measured cost of their boundary."""

import pytest
from playwright.sync_api import expect
from render_harness import expect_key_faces, leaf_page, open_page

pytestmark = pytest.mark.shifts_unsurveyed


def card(name, question):
    return f"""<lf-group id="{name}-ask" label="{question}"><h3 id="{name}-ask-h">{question}</h3>
      <lf-options id="{name}-choice">
        <lf-option id="{name}-yes" label="Yes"><strong>Yes</strong></lf-option>
        <lf-option id="{name}-no" label="No"><strong>No</strong></lf-option>
      </lf-options></lf-group>"""


def open_card(page, name):
    page.wait_for_function(
        f"() => (document.querySelector('lf-deck > [data-lf-view]:not([hidden])')?.id ?? null) === {name!r}"
    )


def test_autofocus_deck_lands_on_first_card_with_live_shortcuts_and_badges(
    browser, serve
):
    """An `<lf-deck autofocus>` receives arrival focus on its opening card's question
    without scrolling, lights up both deck and option binding badges immediately, and
    yields to fragments, Escape, and unfocused host frames."""
    from urllib.parse import urlsplit

    from render_harness import wait_until_ready

    url = serve(
        leaf_page(
            "Autofocus deck",
            '<header><h1 id="top">Release triage</h1></header>'
            '<lf-deck id="deck" autofocus>'
            + card("store", "Keep Redis?")
            + card("notes", "Post the notes?")
            + '</lf-deck><p id="after">After the deck.</p>',
            layout="workspace",
        )
    )
    page = open_page(browser, url)
    expect(page.locator("#store-ask")).to_be_focused()
    assert page.evaluate("() => scrollY") == 0
    # Both card option badges and deck forward badge are live on arrival.
    expect_key_faces(page.locator("#store-yes .lf-key-badge"), "1")
    expect_key_faces(page.locator("lf-deck .lf-deck-forward > .lf-key-badge"), "→")

    # Shortcuts work on the first keystroke without clicking first.
    page.keyboard.press("ArrowRight")
    open_card(page, "notes-ask")
    expect(page.locator("#notes-ask")).to_be_focused()

    # Escape lets go to body and clears the live binding badges.
    page.keyboard.press("Escape")
    expect(page.locator("body")).to_be_focused()
    expect_key_faces(page.locator("lf-deck .lf-deck-forward > .lf-key-badge"), "")

    # An addressed fragment arrival yields autofocus to the fragment.
    fragment_page = open_page(browser, f"{url}#after")
    expect(fragment_page.locator("#store-ask")).not_to_be_focused()

    # An `<lf-deck autofocus>` inside a named group lands inside the deck, never on
    # an enclosing group or an earlier sibling question outside the deck.
    grouped_url = serve(
        leaf_page(
            "Grouped autofocus deck",
            '<lf-group id="triage" label="Release triage">'
            '<lf-options id="prior-ask">'
            '<lf-option id="prior-a" label="A">A</lf-option>'
            '<lf-option id="prior-b" label="B">B</lf-option>'
            "</lf-options>"
            '<lf-deck id="deck" autofocus>'
            '<section id="card-1"><lf-options id="card-choice">'
            '<lf-option id="card-yes" label="Yes">Yes</lf-option>'
            '<lf-option id="card-no" label="No">No</lf-option>'
            "</lf-options></section>"
            "</lf-deck></lf-group>",
            layout="workspace",
        )
    )
    grouped_page = open_page(browser, grouped_url)
    expect(grouped_page.locator("#card-choice")).to_be_focused()

    # Inside an unfocused iframe, autofocus does not steal focus from the parent document.
    origin = f"{urlsplit(url).scheme}://{urlsplit(url).netloc}"
    host_page = browser.new_page(viewport={"width": 1200, "height": 800})
    host_page.route(
        f"{origin}/__two_pane__",
        lambda route: route.fulfill(
            content_type="text/html",
            body=(
                "<!doctype html><html><body>"
                '<input id="chat" autofocus>'
                f'<iframe id="pane" src="{url}" style="width:900px;height:700px"></iframe>'
                "</body></html>"
            ),
        ),
    )
    host_page.goto(f"{origin}/__two_pane__")
    leaf = host_page.locator("#pane").element_handle().content_frame()
    wait_until_ready(leaf)
    expect(host_page.locator("#chat")).to_be_focused()
