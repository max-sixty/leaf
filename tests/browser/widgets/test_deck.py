"""A deck of cards: an answer moves it on, Later keeps a card for the end of the pass,
Back and Review step through answered cards, and a new tab opens where a card waits."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import gestures, revealing
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    clocked,
    holding,
    leaf_page,
    open_page,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    undo,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import devtools, text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def card(name, question):
    return f"""<lf-group id="{name}-ask" label="{question}"><h3 id="{name}-ask-h">{question}</h3>
      <lf-options id="{name}-choice">
        <lf-option id="{name}-yes" label="Yes"><strong>Yes</strong></lf-option>
        <lf-option id="{name}-no" label="No"><strong>No</strong></lf-option>
      </lf-options></lf-group>"""


DECK_PAGE = leaf_page(
    "Deck",
    "<h1>Before the release</h1>"
    '<lf-deck id="deck">'
    + card("store", "Keep Redis?")
    + card("beta", "Ship the beta?")
    + card("notes", "Post the notes?")
    + "</lf-deck><p>After the deck.</p>",
)

# The card the deck shows: a card stands directly inside `<lf-deck>`.
SHOWN = "lf-deck > [data-lf-view]:not([hidden])"
OPEN = f"() => document.querySelector('{SHOWN}')?.id ?? null"
# The deck's own element, which the deck draws its layout marks on.
DRAWING = "lf-deck"
# Whether any card or the end frame still runs a CSS transition, and whether all landed.
FLYING = (
    "() => [...document.querySelectorAll('lf-deck > [data-lf-view], lf-deck > .lf-deck-end')]"
    ".some((el) => el.getAnimations().some((a) => a.playState === 'running' || a.playState === 'paused'))"
)
LANDED = f"() => !({FLYING})()"
HOLD_DECK_TRANSITIONS = """() => {
  const deck = document.querySelector('lf-deck');
  const held = (window.__lfHeldTransitions = []);
  deck.addEventListener('transitionrun', (event) => {
    if (event.target.parentElement !== deck) return;
    for (const anim of event.target.getAnimations()) {
      if (anim instanceof CSSTransition && !held.includes(anim)) {
        anim.pause();
        anim.currentTime = 0;
        held.push(anim);
      }
    }
  });
}"""
FINISH_DECK_TRANSITIONS = """() => {
  const deck = document.querySelector('lf-deck');
  for (const el of deck.querySelectorAll(':scope > [data-lf-view], :scope > .lf-deck-end'))
    for (const anim of el.getAnimations()) anim.finish();
  window.__lfHeldTransitions = [];
}"""


def open_card(page, name):
    page.wait_for_function(f"() => ({OPEN})() === {name!r}")


def answer(page, option):
    page.locator(f"#{option}").click()
    round_trip(page)


def forward(page, title):
    control = page.locator("lf-deck .lf-deck-forward")
    expect(control).to_have_attribute("aria-label", title)
    control.click()


def again(page, words):
    """The end frame's step back in, which stands where the cards stood."""
    page.locator("lf-deck .lf-deck-end").get_by_role("button", name=words).click()


def test_a_pass_moves_on_by_answers_keeps_later_and_reviews_every_card(browser, serve):
    """An answer moves the deck to the next card that waits; Later moves on and leaves
    its card waiting, which the end of the pass comes back to; Back returns to an
    answered card; and once nothing waits, Review steps through every card in order."""
    page = open_page(browser, serve(DECK_PAGE))
    open_card(page, "store-ask")

    answer(page, "store-yes")
    open_card(page, "beta-ask")
    forward(page, "Next")
    open_card(page, "notes-ask")
    answer(page, "notes-no")
    expect(page.locator(SHOWN)).to_have_count(0)

    again(page, "Review 1 remaining card")
    open_card(page, "beta-ask")
    page.locator("lf-deck .lf-deck-back").click()
    open_card(page, "store-ask")
    forward(page, "Next")
    open_card(page, "beta-ask")
    # Stepping forward from card 2 visits answered card 3 in authored order before Summary.
    forward(page, "Next")
    open_card(page, "notes-ask")
    page.locator("lf-deck .lf-deck-back").click()
    open_card(page, "beta-ask")
    answer(page, "beta-yes")
    expect(page.locator(SHOWN)).to_have_count(0)

    again(page, "Review from the start")
    open_card(page, "store-ask")
    forward(page, "Next")
    open_card(page, "beta-ask")
    forward(page, "Next")
    open_card(page, "notes-ask")
    forward(page, "Summary")
    expect(page.locator(SHOWN)).to_have_count(0)


# A deck at the page's top with more page below it than the window shows, so a landing
# that put a card's options at the window's top would scroll the page.
DECK_ABOVE_MORE_PAGE = leaf_page(
    "Deck above more",
    "<h1>Before the release</h1>"
    '<lf-deck id="deck">'
    + card("store", "Keep Redis?")
    + card("beta", "Ship the beta?")
    + "</lf-deck>"
    + "".join(
        f"<p>Paragraph {i}. " + "Words to read. " * 30 + "</p>" for i in range(30)
    ),
)

# The page's offset and the top of the options of the card `arg` names.
PLACE = """(name) => [Math.round(scrollY),
  Math.round(document.getElementById(name).getBoundingClientRect().top)]"""


def test_undo_brings_back_the_card_an_answer_moved_on_from_where_it_stood(
    browser, serve
):
    """Taking back the answer that moved the deck on opens its card again where it
    stood, with the user on its question, and the page doesn't scroll."""
    page = open_page(browser, serve(DECK_ABOVE_MORE_PAGE))
    open_card(page, "store-ask")
    before = page.evaluate(PLACE, "store-choice")
    answer(page, "store-yes")
    open_card(page, "beta-ask")
    page.wait_for_function(LANDED)
    undo(page)
    open_card(page, "store-ask")
    expect(page.locator("#store-choice")).to_be_focused()
    assert page.evaluate(PLACE, "store-choice") == before


def test_the_end_of_the_pass_lists_each_answer_and_a_row_opens_its_card(browser, serve):
    """Once the pass is over, the cards are put away but the end frame lists each one's
    question beside the answer given, or that it still waits. A pass by keyboard ends
    on the step back in, the rows follow it in Tab order, and a row opens its card, by
    Enter as by pointer."""
    page = open_page(browser, serve(DECK_PAGE))
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.keyboard.press("1")
    round_trip(page)
    open_card(page, "beta-ask")
    expect(page.locator("#beta-ask")).to_be_focused()
    page.keyboard.press("ArrowRight")
    open_card(page, "notes-ask")
    page.keyboard.press("2")
    round_trip(page)
    end = page.locator("lf-deck .lf-deck-end")
    expect(end.get_by_role("button", name="Review 1 remaining card")).to_be_focused()

    recap = end.locator(".lf-deck-recap > li")
    expect(recap.locator("a")).to_have_text(
        ["Keep Redis?", "Ship the beta?", "Post the notes?"]
    )
    expect(recap.locator("span")).to_have_text(["Yes", "Waiting on me", "No"])

    page.keyboard.press("Tab")
    page.keyboard.press("Tab")
    expect(recap.get_by_role("link", name="Ship the beta?")).to_be_focused()
    page.keyboard.press("Enter")
    open_card(page, "beta-ask")
    page.locator("lf-deck .lf-deck-summary").click()
    expect(page.locator(SHOWN)).to_have_count(0)
    recap.get_by_role("link", name="Keep Redis?").click()
    open_card(page, "store-ask")


PLAIN_CARD_PAGE = leaf_page(
    "Deck with a card of no id",
    '<h1>Before the release</h1><lf-deck id="deck">'
    + card("store", "Keep Redis?")
    + "<section>"
    + card("docs", "Ship the docs?")
    + "</section></lf-deck>",
)


def test_a_recap_row_opens_a_card_with_no_id_of_its_own(browser, serve):
    """A card can be a plain wrapper around the question it holds; its row in the
    end frame still links to where the user answers it, and opens it."""
    page = open_page(browser, serve(PLAIN_CARD_PAGE))
    open_card(page, "store-ask")
    answer(page, "store-yes")
    expect(page.locator("#docs-ask")).to_be_visible()
    answer(page, "docs-no")
    expect(page.locator(SHOWN)).to_have_count(0)

    page.locator("lf-deck .lf-deck-recap").get_by_role(
        "link", name="Ship the docs?"
    ).click()
    expect(page.locator("#docs-ask")).to_be_visible()


SUGGESTION_DECK_PAGE = leaf_page(
    "Deck with a suggestion",
    '<h1>Before the release</h1><lf-deck id="deck">'
    '<section id="note-card"><h3>Tighten the upgrade note?</h3>'
    '<lf-suggestion id="note-suggestion">'
    "<lf-old><p>Users may need to clear their cache in some cases.</p></lf-old>"
    "<lf-new><p>Clear the cache once after installing.</p></lf-new>"
    "</lf-suggestion></section>" + card("store", "Keep Redis?") + "</lf-deck>",
)


def test_a_recap_row_names_a_question_with_no_words_as_questions_does(browser, serve):
    """A suggestion is set among words, in no group, so its question has no words of
    its own; its row in the end frame names it as Questions does, by the change it
    suggests."""
    page = open_page(browser, serve(SUGGESTION_DECK_PAGE))
    open_card(page, "note-card")
    page.get_by_role(
        "button", name=re.compile(r"^Accept the suggested change")
    ).first.click()
    round_trip(page)
    open_card(page, "store-ask")
    answer(page, "store-yes")
    expect(page.locator(SHOWN)).to_have_count(0)
    expect(page.locator("lf-deck .lf-deck-recap > li > a")).to_have_text(
        ["Users may need to clear their cache in some cases. → Clear…", "Keep Redis?"]
    )


def test_a_new_tab_opens_on_the_first_card_that_waits(browser, serve):
    """A tab that never showed the deck opens on the first card still waiting, not on
    the answered card the markup puts first; the tab that answered keeps its place."""
    url = live_url(serve(DECK_PAGE))
    first = open_page(browser, url)
    answer(first, "store-no")
    open_card(first, "beta-ask")

    # An address naming the deck itself names none of its cards.
    second = open_page(browser, f"{url}#deck")
    open_card(second, "beta-ask")


def test_an_address_naming_a_place_in_a_card_opens_the_deck_on_that_card(
    browser, serve
):
    """A link to a card, or to a place inside one, opens the deck on that card."""
    page = open_page(browser, f"{live_url(serve(DECK_PAGE))}#notes-choice")
    open_card(page, "notes-ask")


def pip(page, index):
    page.locator("lf-deck .lf-deck-pip").nth(index).click()


def test_a_reload_reopens_the_card_the_user_moved_to(browser, serve):
    """A reload opens the deck on the card the user last moved to, not on the card the
    address named when the tab opened."""
    page = open_page(browser, f"{live_url(serve(DECK_PAGE))}#store-ask")
    open_card(page, "store-ask")
    pip(page, 2)
    open_card(page, "notes-ask")

    page.reload(wait_until="load")
    wait_until_ready(page)
    open_card(page, "notes-ask")


def test_a_revision_that_draws_the_deck_anew_keeps_the_card_the_user_moved_to(
    browser, serve
):
    """A revision that moves the deck into a section of its own draws the deck anew,
    which opens on the card the user moved to, though the address still names the card
    the tab opened on."""
    page = open_page(browser, f"{live_url(serve(DECK_PAGE))}#store-ask")
    open_card(page, "store-ask")
    page.locator("lf-deck").evaluate("deck => { window.firstDeck = deck; }")
    pip(page, 2)
    open_card(page, "notes-ask")

    stamp_page(
        serve.page_dir,
        DECK_PAGE.replace('<lf-deck id="deck">', '<section><lf-deck id="deck">')
        .replace("</lf-deck>", "</lf-deck></section>")
        .replace("Post the notes?", "Post the release notes?"),
        "move the deck into a section",
    )
    wait_for_revision(page, 2)
    expect(page.locator("#notes-ask-h")).to_have_text("Post the release notes?")
    assert not page.evaluate("() => window.firstDeck.isConnected")
    open_card(page, "notes-ask")


def deck_of(*names):
    """A deck page whose cards are `names`, in order, each asking a question of its own."""
    return leaf_page(
        "Deck",
        "<h1>Before the release</h1>"
        '<lf-deck id="deck">'
        + "".join(card(name, f"Decide {name}?") for name in names)
        + "</lf-deck><p>After the deck.</p>",
    )


@pytest.mark.parametrize(
    ("on", "revised", "lands"),
    [
        ("notes", ["store", "notes", "beta"], "notes"),
        ("beta", ["store", "docs", "notes"], "notes"),
        ("beta", ["store", "notes", "docs"], "notes"),
        ("docs", ["store", "beta", "notes"], "notes"),
    ],
    ids=["reordered", "removed", "removed-in-its-place", "removed-last"],
)
def test_a_revision_that_keeps_the_deck_drawn_keeps_the_reader_on_their_card(
    browser, serve, on, revised, lands
):
    """A revision that keeps the deck drawn and reorders or removes its cards leaves the
    reader on the card they were on, or, where it's gone, on the card that came after
    it, wherever that card now stands, else the one that is now last."""
    names = ["store", "beta", "notes", "docs"]
    page = open_page(browser, live_url(serve(deck_of(*names))))
    open_card(page, "store-ask")
    page.locator("lf-deck").evaluate("deck => { window.firstDeck = deck; }")
    pip(page, names.index(on))
    open_card(page, f"{on}-ask")

    stamp_page(serve.page_dir, deck_of(*revised), "reorder the deck")
    wait_for_revision(page, 2)
    assert page.evaluate("() => window.firstDeck.isConnected")
    open_card(page, f"{lands}-ask")
    expect(page.locator(SHOWN)).to_have_count(1)
    # The tab keeps the card the deck moved the reader to, so a reload opens it too.
    page.reload(wait_until="load")
    wait_until_ready(page)
    open_card(page, f"{lands}-ask")


def test_a_revision_that_reorders_cards_with_no_id_keeps_the_reader_on_their_card(
    browser, serve
):
    """Cards with no id are told apart by what they hold, so a revision that reorders
    them leaves the reader on the card they were on."""

    def plain(*names):
        return leaf_page(
            "Deck",
            '<h1>Notes</h1><lf-deck id="deck">'
            + "".join(f"<section><p>Card {name}</p></section>" for name in names)
            + "</lf-deck>",
        )

    page = open_page(browser, live_url(serve(plain("A", "B", "C"))))
    shown = page.locator(SHOWN)
    expect(shown).to_have_text("Card A")
    pip(page, 1)
    expect(shown).to_have_text("Card B")

    stamp_page(serve.page_dir, plain("A", "C", "B"), "reorder the cards")
    wait_for_revision(page, 2)
    expect(shown).to_have_text("Card B")


def test_a_revision_that_swaps_cards_keeps_focus_on_the_pip_of_the_card_it_was_on(
    browser, serve
):
    """A revision that swaps two cards keeps focus on the pip of the card it was on,
    wherever that pip now stands, so Enter opens that card."""
    page = open_page(browser, live_url(serve(deck_of("store", "beta", "notes"))))
    open_card(page, "store-ask")
    page.locator("lf-deck .lf-deck-pip").nth(1).focus()

    stamp_page(serve.page_dir, deck_of("store", "notes", "beta"), "swap two cards")
    wait_for_revision(page, 2)
    expect(page.locator(":focus")).to_have_attribute(
        "aria-label", re.compile("Decide beta")
    )
    page.keyboard.press("Enter")
    open_card(page, "beta-ask")


def test_an_answer_from_another_window_moves_the_card_on_here_too(browser, serve):
    """A card answered in another window moves on in this one too, as it would had
    this window answered it."""
    url = live_url(serve(DECK_PAGE))
    watching = open_page(browser, url)
    open_card(watching, "store-ask")

    answering = open_page(browser, url)
    answer(answering, "store-no")
    open_card(watching, "beta-ask")


def test_an_answer_in_words_from_another_window_reads_in_the_recap(browser, serve):
    """What the user answers in their own words in another window reads in the end frame
    by those words."""
    url = live_url(
        serve(
            leaf_page(
                "Deck of one",
                '<h1>Before the release</h1><lf-deck id="deck">'
                + card("store", "Keep Redis?")
                + "</lf-deck>",
            )
        )
    )
    watching = open_page(browser, url)
    open_card(watching, "store-ask")
    forward(watching, "Summary")
    said = watching.locator("lf-deck .lf-deck-recap > li > span")
    expect(said).to_have_text("Waiting on me")

    answering = open_page(browser, url)
    field = text_field(
        answering.locator("#store-choice .lf-options-write"),
        name="Something else",
        exact=True,
    )
    write(field, "Keep it a month")
    with sending(answering, "the answer"):
        field.press("Enter")
    expect(said).to_have_text("Keep it a month")


def test_an_answer_read_back_late_moves_the_card_and_not_the_page(browser, serve):
    """An answer moves its card on when the server's reading of it comes back,
    wherever the user is by then, as a slow first answer on a hosted page can come
    after they scrolled away and turned to another window. The page stays where they
    went, since the answer is no longer their latest gesture."""
    page = open_page(browser, serve(TALL_DECK_PAGE))
    open_card(page, "store-ask")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.locator("#store-yes").click()
    holding(page, held, 1, "the answer whose reading is held")
    page.mouse.wheel(0, -2000)
    page.wait_for_function("() => scrollY === 0")
    page.evaluate("() => { Document.prototype.hasFocus = () => false; }")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    open_card(page, "tall-ask")
    page.wait_for_function(LANDED)
    assert page.evaluate("() => scrollY") == 0


def test_an_answer_from_another_window_leaves_a_page_a_finger_scrolled(browser, serve):
    """A card answered in another window moves on in this one, and the words the user
    reads stay put where the scroll that took them from the deck was a finger's, begun
    on the deck itself."""
    below = "".join(f'<p id="below-{i}">{SENTENCE * 3}</p>' for i in range(20))
    url = live_url(serve(TALL_DECK_PAGE.replace("<p>After the deck.</p>", below)))
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=context)
    deck = page.locator("lf-deck")
    deck.evaluate("node => scrollBy(0, node.getBoundingClientRect().bottom - 300)")
    scroll_settled(page)
    cdp = devtools(page)

    def touch(kind, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [{"x": 195, "y": at} for at in points]},
        )

    touch("touchStart", 280)
    for y in range(260, -220, -20):
        touch("touchMove", y)
    touch("touchEnd")
    scroll_settled(page)
    # Any of the deck left in the window would hold the page's place, and the next card's
    # height would move the words under it.
    assert deck.evaluate("node => node.getBoundingClientRect().bottom") < 0
    reading = page.evaluate(
        """() => [...document.querySelectorAll("[id^=below-]")]
          .find((node) => node.getBoundingClientRect().top > 0).id"""
    )
    read = page.locator(f"#{reading}")
    before = read.bounding_box()["y"]

    answering = open_page(browser, url)
    answer(answering, "store-no")
    open_card(page, "tall-ask")
    page.wait_for_function(LANDED)
    scroll_settled(page)
    assert read.bounding_box()["y"] == pytest.approx(before, abs=1)


def test_a_scroll_as_the_card_moves_on_keeps_the_page(browser, serve):
    """An answer by key brings up the next card, and a wheel the user turns while it
    comes up leaves the page where the wheel took it: the card's landing scroll does
    not pull it back."""
    page = open_page(clocked(browser), serve(TALL_DECK_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.evaluate(HOLD_DECK_TRANSITIONS)
    page.evaluate(
        "() => { window.__wheeled = new Promise((read) =>"
        " addEventListener('wheel', read, { once: true, passive: true })); }"
    )
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.keyboard.press("1")
    page.mouse.wheel(0, -3000)
    page.evaluate("() => window.__wheeled.then(() => {})")
    page.evaluate(FINISH_DECK_TRANSITIONS)
    page.clock.resume()
    open_card(page, "tall-ask")
    page.wait_for_function(LANDED)
    page.wait_for_function(
        "() => !document.querySelector('lf-deck [data-lf-deck-settling]')"
    )
    # Firefox draws the wheel's scroll over several frames, which can outlast the landing.
    scroll_settled(page)
    assert page.evaluate("() => scrollY") == 0


DRAFT_DECK_PAGE = leaf_page(
    "Deck with a draft",
    '<h1>Before the release</h1><lf-deck id="deck">'
    '<lf-group id="reply-ask" label="Send this reply?"><h3 id="reply-ask-h">Send this reply?</h3>'
    '<lf-draft id="reply-draft"><pre>\nThanks for the report.</pre></lf-draft>'
    '<lf-options id="reply-choice">'
    '<lf-option id="reply-send" label="Send it"><strong>Send it</strong></lf-option>'
    '<lf-option id="reply-hold" label="Hold it"><strong>Hold it</strong></lf-option>'
    "</lf-options></lf-group>" + card("notes", "Post the notes?") + "</lf-deck>",
)


def test_an_answer_saves_the_open_draft_before_the_card_moves_on(browser, serve):
    """An answer pressed on a card whose draft editor is still open saves the edit, as
    any press away from the editor does, and the deck moves on with nothing lost."""
    page = open_page(browser, serve(DRAFT_DECK_PAGE))
    open_card(page, "reply-ask")
    page.locator('#reply-draft [data-lf-draft-action="edit"]').click()
    editor = page.locator("#reply-draft leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("End")
    page.keyboard.type(" Sorry for the wait.")
    answer(page, "reply-send")
    open_card(page, "notes-ask")
    edits = [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("verb") == "edit"
    ]
    assert edits == ["Thanks for the report. Sorry for the wait."], edits


SENTENCE = "Each platform adds a day of smoke testing before the beta ships. "
TALL_CARD = (
    '<lf-group id="tall-ask" label="Ship the beta on every platform?">'
    "<h3>Ship the beta on every platform?</h3>"
    + "".join(f"<p>{SENTENCE * 3}</p>" for _ in range(4))
    + '<lf-options id="tall-choice">'
    '<lf-option id="tall-yes" label="Yes"><strong>Yes</strong></lf-option>'
    '<lf-option id="tall-no" label="No"><strong>No</strong></lf-option>'
    "</lf-options></lf-group>"
)
TALL_DECK_PAGE = leaf_page(
    "Deck below an opening",
    "<h1>Before the release</h1>"
    + "".join(f"<p>{SENTENCE * 3}</p>" for _ in range(4))
    + '<lf-deck id="deck">'
    + card("store", "Keep Redis?")
    + TALL_CARD
    + "</lf-deck><p>After the deck.</p>",
)


def test_answering_to_a_taller_card_keeps_the_page_still_when_the_deck_is_in_view(
    browser, serve
):
    """Answering a card while the deck's bar is already on screen keeps the page's
    scroll position and bar top still even when the next card is taller — neither
    transient height collapse nor question navigation shifts the page. Once the
    user scrolls past the deck's top on a tall card, answering returns to the deck."""
    page = open_page(browser, serve(TALL_DECK_PAGE))
    page.set_viewport_size({"width": 1280, "height": 640})
    page.emulate_media(reduced_motion="no-preference")
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.wait_for_function("() => scrollY > 0")
    # Let q's landing glide settle before checking that answering adds no shift.
    scroll_settled(page)
    before = page.evaluate("""() => ({
        y: Math.round(scrollY),
        top: Math.round(document.querySelector('lf-deck .lf-deck-bar').getBoundingClientRect().top),
    })""")
    page.evaluate("""() => {
        window.__scrollMoved = [];
        window.addEventListener('scroll', () => window.__scrollMoved.push(Math.round(scrollY)), { passive: true });
    }""")
    page.keyboard.press("1")
    open_card(page, "tall-ask")
    expect(page.locator("#tall-ask")).to_be_focused()
    page.wait_for_function(LANDED)
    after = page.evaluate("""() => ({
        y: Math.round(scrollY),
        top: Math.round(document.querySelector('lf-deck .lf-deck-bar').getBoundingClientRect().top),
    })""")
    assert after == before, f"expected {before}, got {after}"
    assert page.evaluate("() => window.__scrollMoved") == []

    # Scrolling past the deck's top on a viewport shorter than the tall card and
    # answering brings the deck back to view.
    page.set_viewport_size({"width": 1280, "height": 420})
    page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_function(
        "() => document.querySelector('lf-deck').getBoundingClientRect().top < 0"
    )
    page.keyboard.press("1")
    expect(page.locator(".lf-deck-again")).to_be_focused()
    page.wait_for_function(LANDED)
    page.wait_for_function(
        "() => document.querySelector('lf-deck').getBoundingClientRect().top >= -1"
    )


def test_each_tap_through_a_pass_on_a_phone_brings_up_the_next_question(browser, serve):
    """A card longer than a phone's window is answered with its question scrolled away.
    The tap brings up the next question from its start, and the last one the list of
    answers."""
    page = open_page(
        browser,
        serve(named_source("catch-up")),
        context=browser.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True
        ),
    )
    for left in range(7, 0, -1):
        page.locator(f"{SHOWN} lf-option strong").first.tap()
        bar = page.locator("lf-deck .lf-deck-bar")
        expect(bar).to_contain_text(
            f"{left - 1} left to answer" if left > 1 else "All 7 answered"
        )
        page.wait_for_function(LANDED)
        shown = f"{SHOWN} :is(h2, hgroup)" if left > 1 else ".lf-deck-recap"
        expect(page.locator(shown).first).to_be_in_viewport(ratio=1)
        expect(page.locator("lf-deck [data-lf-deck-settling]")).to_have_count(0)


def test_own_words_sent_by_a_tap_on_a_phone_bring_up_the_next_question(browser, serve):
    page = open_page(
        browser,
        serve(named_source("catch-up")),
        context=browser.new_context(
            viewport={"width": 390, "height": 500}, has_touch=True
        ),
    )
    question = page.locator(f"{SHOWN} h2").first
    asked = question.inner_text()
    choice = page.locator(f"{SHOWN} .lf-options-write").first
    write(text_field(choice, name="Something else", exact=True), "By the stairs")
    expect(question).not_to_be_in_viewport()
    with sending(page, "the answer"):
        choice.get_by_role("button", name="Answer", exact=True).tap()
    page.wait_for_function(LANDED)
    expect(question).not_to_have_text(asked)
    expect(question).to_be_in_viewport(ratio=1)


def test_by_keyboard_an_answer_lands_on_the_next_question_once(browser, serve):
    """A digit that answers a card brings the user to the next card's question once it
    has settled, so its digits answer it. Once the pass is over, the end frame says what
    is left and takes the user back in."""
    page = open_page(browser, serve(DECK_PAGE))
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.keyboard.press("1")
    round_trip(page)
    open_card(page, "beta-ask")
    expect(page.locator("#beta-ask")).to_be_focused()
    page.keyboard.press("ArrowRight")
    open_card(page, "notes-ask")
    page.keyboard.press("2")
    round_trip(page)
    end = page.locator("lf-deck .lf-deck-end")
    expect(end).to_contain_text("1 card waiting on me.")
    again = end.get_by_role("button", name="Review 1 remaining card")
    expect(again).to_be_focused()
    page.keyboard.press("Enter")
    open_card(page, "beta-ask")


def test_arrows_follow_a_click_into_the_deck_until_the_user_leaves(browser, serve):
    page = open_page(browser, serve(DECK_PAGE))
    page.locator("#store-ask-h").click()
    page.keyboard.press("ArrowRight")
    expect(page.locator("#beta-ask")).to_be_focused()
    page.keyboard.press("1")
    open_card(page, "notes-ask")

    page.locator("#notes-yes").get_by_role("checkbox").click()
    expect(page.locator(".lf-deck-again")).to_be_visible()
    page.keyboard.press("ArrowLeft")
    open_card(page, "notes-ask")
    forward(page, "Summary")
    expect(page.locator(".lf-deck-again")).to_be_visible()
    page.keyboard.press("ArrowLeft")
    open_card(page, "notes-ask")
    page.get_by_text("After the deck.", exact=True).click()
    page.keyboard.press("ArrowLeft")
    open_card(page, "notes-ask")


def test_by_keyboard_back_from_the_end_of_the_pass_keeps_stepping_back(browser, serve):
    """Back pressed on the end frame's step back in brings the last card up with the
    user on it, so the next Back steps further rather than falling to the page."""
    page = open_page(browser, serve(DECK_PAGE))
    page.keyboard.press("q")
    for name in ["store", "beta", "notes"]:
        expect(page.locator(f"#{name}-ask")).to_be_focused()
        page.keyboard.press("1")
        round_trip(page)
    end = page.locator("lf-deck .lf-deck-end")
    expect(end.get_by_role("button", name="Review from the start")).to_be_focused()
    page.keyboard.press("ArrowLeft")
    open_card(page, "notes-ask")
    expect(page.locator("#notes-ask")).to_be_focused()
    page.keyboard.press("ArrowLeft")
    open_card(page, "beta-ask")


def test_by_keyboard_back_to_an_answered_card_lands_on_its_question(browser, serve):
    """Back to a card whose question is answered puts the user on that question, not on
    the card around it, so a digit revises the answer and the arrows keep stepping."""

    def wrapped(name, question):
        return f'<section id="{name}-card"><p>About {name}.</p>{card(name, question)}</section>'

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Deck",
                '<lf-deck id="deck">'
                + wrapped("store", "Keep Redis?")
                + wrapped("beta", "Ship the beta?")
                + "</lf-deck>",
            )
        ),
    )
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.keyboard.press("1")
    round_trip(page)
    open_card(page, "beta-card")
    page.keyboard.press("ArrowLeft")
    open_card(page, "store-card")
    expect(page.locator("#store-ask")).to_be_focused()
    page.keyboard.press("2")
    round_trip(page)
    assert [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("widget") == "store-choice"
    ] == [["store-yes"], ["store-no"]]
    page.keyboard.press("ArrowRight")
    open_card(page, "beta-card")


def test_by_keyboard_the_forward_control_hands_over_to_the_step_back_in(browser, serve):
    """Forward ("Summary") pressed from the bar on the last card opens the recap and
    disables the bar's forward control; focus hands over to the end frame's review
    button rather than dropping to the page."""
    page = open_page(browser, serve(DECK_PAGE))
    page.keyboard.press("q")
    for name in ["store", "beta"]:
        expect(page.locator(f"#{name}-ask")).to_be_focused()
        page.keyboard.press("1")
        round_trip(page)
    expect(page.locator("#notes-ask")).to_be_focused()
    page.keyboard.press("Shift+Tab")
    forward_control = page.locator("lf-deck .lf-deck-forward")
    expect(forward_control).to_be_focused()
    page.keyboard.press("Enter")
    end = page.locator("lf-deck .lf-deck-end")
    expect(end.get_by_role("button", name="Review 1 remaining card")).to_be_focused()


def test_deck_steps_mirror_back_and_leave_the_outgoing_card_out_of_tab_order(
    browser, serve
):
    """At the same instant of Back and Forward, the incoming card stands equally far
    to either side. Answering keeps the answered card on top for a brief beat with
    the picked option highlighted and unselected options dimmed before dealing it off,
    while landing focus on the next card. Once the move settles, the landed card
    returns to an immediate spring-back transition with no answer delay."""
    page = open_page(clocked(browser), serve(DECK_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.evaluate(HOLD_DECK_TRANSITIONS)

    def frame(incoming, direction):
        page.wait_for_function(FLYING)
        x, tilt, arriving, exit_x, exit_tilt, departing = incoming.evaluate("""card => {
          const deck = card.closest('lf-deck');
          const leaving = [...deck.querySelectorAll(':scope > [data-lf-view][hidden], :scope > .lf-deck-end[hidden]')]
            .find(el => el.getAnimations().some(a => a.playState === 'running' || a.playState === 'paused'));
          for (const animation of [...card.getAnimations(), ...leaving.getAnimations()]) {
            animation.pause();
            animation.currentTime = 45;
          }
          const style = getComputedStyle(card);
          const exit = getComputedStyle(leaving);
          return [
            parseFloat(style.translate), parseFloat(style.rotate), Number(style.opacity),
            parseFloat(exit.translate), parseFloat(exit.rotate), Number(exit.opacity),
          ];
        }""")
        assert direction * x > 0
        assert direction * tilt > 0
        assert direction * exit_x < 0
        assert direction * exit_tilt < 0
        assert 0 < arriving < 1 and 0 < departing < 1
        return [
            direction * x,
            direction * tilt,
            arriving,
            -direction * exit_x,
            -direction * exit_tilt,
            departing,
        ]

    def settle():
        page.evaluate(FINISH_DECK_TRANSITIONS)
        page.wait_for_function(LANDED)
        # Start another deliberate step; rapid repeated navigation skips its motion.
        page.clock.fast_forward(1000)
        # The deck hears its slide end from the finished transitions' events, or from
        # the cooldown the clock just ran, and draws the end of the move after that.
        page.wait_for_function(
            "() => !document.querySelector('lf-deck[data-lf-deck-moving]')"
        )

    store = page.locator("#store-ask")
    beta = page.locator("#beta-ask")
    deck = page.locator("lf-deck")
    # An author's own `display` on a card (such as `grid`) stays intact while open and
    # while exiting across both native `allow-discrete` and Firefox's leaving-display hold.
    page.add_style_tag(content="#beta-ask { display: grid; }")
    assert deck.evaluate("el => getComputedStyle(el).overflow") == "visible"
    page.keyboard.press("ArrowRight")
    forward_frame = frame(beta, 1)
    assert deck.evaluate(
        "el => [getComputedStyle(el).overflow, getComputedStyle(el).overflowClipMargin]"
    ) == ["clip", "12px"]
    settle()
    assert beta.evaluate("el => getComputedStyle(el).display") == "grid"
    assert deck.evaluate("el => getComputedStyle(el).overflow") == "visible"
    page.keyboard.press("ArrowLeft")
    assert beta.evaluate("el => getComputedStyle(el).display") == "grid"
    assert frame(store, -1) == pytest.approx(forward_frame)
    settle()

    page.keyboard.press("1")
    expect(beta).to_be_focused()
    page.wait_for_function(FLYING)
    # During the 120 ms hold beat, the answered card stays opaque on top showing the
    # picked option highlighted and its siblings dimmed while the next card waits
    # transparent underneath.
    beat = page.evaluate("""() => {
      const store = document.querySelector('#store-ask');
      const beta = document.querySelector('#beta-ask');
      const yes = document.querySelector('#store-yes');
      const no = document.querySelector('#store-no');
      const write = document.querySelector('#store-choice > [part~="write"]');
      for (const el of [store, beta, no, write]) {
        for (const a of el.getAnimations()) {
          a.pause();
          a.currentTime = 45;
        }
      }
      const ss = getComputedStyle(store);
      const bs = getComputedStyle(beta);
      return {
        storeZ: ss.zIndex,
        betaZ: bs.zIndex,
        storeOp: Number(ss.opacity),
        betaOp: Number(bs.opacity),
        yesSel: yes.hasAttribute('selected'),
        yesOp: Number(getComputedStyle(yes).opacity),
        noOp: Number(getComputedStyle(no).opacity),
        writeOp: Number(getComputedStyle(write).opacity),
      };
    }""")
    assert beat["storeZ"] == "2" and beat["betaZ"] == "1"
    assert beat["storeOp"] == 1 and beat["betaOp"] == 0
    assert beat["yesSel"] and beat["yesOp"] == 1
    assert beat["noOp"] < 0.8 and beat["writeOp"] < 0.8

    # Past the hold beat, the answered card deals off left on top while dissolving
    # cleanly as the next card rises into place underneath.
    glide = page.evaluate("""() => {
      const store = document.querySelector('#store-ask');
      const beta = document.querySelector('#beta-ask');
      for (const el of [store, beta]) {
        for (const a of el.getAnimations()) {
          a.pause();
          a.currentTime = 180;
        }
      }
      const ss = getComputedStyle(store);
      const bs = getComputedStyle(beta);
      return {
        storeZ: ss.zIndex,
        exitX: parseFloat(ss.translate),
        exitTilt: parseFloat(ss.rotate),
        departing: Number(ss.opacity),
        arriving: Number(bs.opacity),
      };
    }""")
    assert glide["storeZ"] == "2"
    assert glide["exitX"] < 0 and glide["exitTilt"] < 0
    assert 0 < glide["departing"] < 1 and 0 < glide["arriving"] < 1

    page.keyboard.press("Shift+Tab")
    expect(page.locator("lf-deck .lf-deck-forward")).to_be_focused()
    settle()
    expect(store).to_be_hidden()
    expect(store).to_have_attribute("inert", "")
    # Once settled, the answered attribute clears so a touch drag on the landed card
    # springs back immediately with both translate and rotate rather than hanging on
    # the answer-beat delay.
    expect(deck).not_to_have_attribute("data-lf-deck-answered", "")
    settled_transition = beta.evaluate("""el => {
      const style = getComputedStyle(el);
      return {
        properties: style.transitionProperty.split(",").map(s => s.trim()),
        delays: style.transitionDelay.split(",").map(s => parseFloat(s)),
      };
    }""")
    assert "translate" in settled_transition["properties"]
    assert "rotate" in settled_transition["properties"]
    assert all(d == 0 for d in settled_transition["delays"]), settled_transition

    # The recap occupies the same place as a card at the end of a pass.
    page.keyboard.press("ArrowRight")
    assert frame(page.locator("#notes-ask"), 1) == pytest.approx(forward_frame)
    settle()
    page.keyboard.press("ArrowRight")
    recap = page.locator(".lf-deck-end")
    expect(recap).to_be_visible()
    assert frame(recap, 1) == pytest.approx(forward_frame)
    settle()
    page.keyboard.press("ArrowLeft")
    assert frame(page.locator("#notes-ask"), -1) == pytest.approx(forward_frame)
    settle()


def test_revealing_a_third_card_during_exit_keeps_the_revealed_card(browser, serve):
    """An authoritative reveal of card C while A -> B is mid-exit cancels A's exit
    cleanup so C stays visible and active even after held animations settle."""
    page = open_page(browser, serve(DECK_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    card_a = page.locator("#store-ask")
    card_b = page.locator("#beta-ask")
    card_c = page.locator("#notes-ask")
    expect(card_a).to_be_visible()
    expect(card_b).to_be_hidden()
    expect(card_c).to_be_hidden()

    page.evaluate(HOLD_DECK_TRANSITIONS)
    page.locator("lf-deck .lf-deck-forward").click()
    page.wait_for_function(FLYING)
    expect(card_a).to_have_attribute("hidden", "")
    expect(card_a).to_have_attribute("inert", "")
    expect(card_a).to_be_visible()
    expect(card_b).to_be_visible()

    # Authoritatively reveal card C while A -> B exit is held mid-flight.
    revealing.reveal_held(page.locator("#notes-ask-h"))
    expect(card_c).to_be_visible()
    expect(card_a).to_be_hidden()
    expect(card_b).to_be_hidden()
    expect(card_a).to_have_attribute("inert", "")
    expect(card_b).to_have_attribute("inert", "")
    expect(card_c).not_to_have_attribute("inert", "")
    page.wait_for_function(LANDED)
    open_card(page, "notes-ask")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_the_link_of_a_title_that_slides_in_under_the_pointer_stands_before_it(
    request, serve, engine
):
    """The user goes to the next card with the pointer where its title arrives. The
    title's link shows while the card still slides, and stands in the gutter before the
    title once it has landed."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(DECK_PAGE)))
    page.emulate_media(reduced_motion="no-preference")
    page.locator("#store-ask-h").click()
    page.evaluate(
        """() => {
      const deck = document.querySelector('lf-deck');
      deck.addEventListener('transitionrun', ({ target }) => {
        if (target.parentElement !== deck) return;
        for (const slide of target.getAnimations()) {
          slide.pause();
          slide.currentTime = slide.effect.getTiming().duration * 0.5;
        }
      });
    }"""
    )
    page.keyboard.press("ArrowRight")
    page.wait_for_function(FLYING)
    title = page.locator("#beta-ask-h")
    box = title.bounding_box()
    page.mouse.move(max(box["x"], 0) + 20, box["y"] + box["height"] / 2)
    link = page.locator(".lf-chrome .lf-heading-link")
    expect(link).to_have_count(1)
    rendered(page)
    page.evaluate(FINISH_DECK_TRANSITIONS)
    page.wait_for_function(LANDED)
    box = title.bounding_box()
    page.mouse.move(box["x"] + 24, box["y"] + box["height"] / 2)
    rendered(page)
    stands = link.bounding_box()
    assert stands["x"] + stands["width"] <= box["x"] + 1, (stands, box)
    middle = stands["y"] + stands["height"] / 2
    assert middle == pytest.approx(box["y"] + box["height"] / 2, abs=3), (stands, box)


def test_a_swipe_stays_held_until_the_fingers_lift(browser, serve):
    """A swipe of the open card says the user holds it (`lf-hold`) from its first
    sideways move until the finger lifts. A second finger that lands on the card
    mid-swipe leaves the swipe to the first, so once both lift the hold has ended and
    the card stands where it was."""
    context = browser.new_context(
        has_touch=True, viewport={"width": 900, "height": 800}
    )
    page = open_page(browser, serve(DECK_PAGE), context=context)
    open_card(page, "store-ask")
    cdp = devtools(page)

    def touch(kind, *points):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [{"x": x, "y": y, "id": i} for i, x, y in points],
            },
        )

    box = page.locator("#store-ask-h").bounding_box()
    x, y = box["x"] + 20, box["y"] + box["height"] / 2

    def swipe():
        touch("touchStart", (0, x, y))
        touch("touchMove", (0, x + 15, y))
        touch("touchMove", (0, x + 30, y))
        gestures.drag_is_held.wait(page)

    swipe()
    touch("touchEnd")
    gestures.drag_is_released.wait(page)

    swipe()
    touch("touchStart", (0, x + 30, y), (1, x + 80, y + 2))
    touch("touchEnd")
    gestures.drag_is_released.wait(page)
    assert page.evaluate(OPEN) == "store-ask"
    assert (
        page.evaluate("() => document.querySelector('#store-ask').style.translate")
        == ""
    )


def test_two_fingers_zoom_the_open_card(browser, serve):
    """Two fingers spread on the open card zoom the page, as on any words, and the card
    stays where it is."""
    context = browser.new_context(
        has_touch=True, is_mobile=True, viewport={"width": 390, "height": 844}
    )
    page = open_page(browser, serve(DECK_PAGE), context=context)
    open_card(page, "store-ask")
    cdp = devtools(page)
    box = page.locator("#store-ask-h").bounding_box()
    x, y = 195, box["y"] + box["height"] / 2
    for half in (30, 40, 60, 80, 100, 120):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchStart" if half == 30 else "touchMove",
                "touchPoints": [
                    {"x": x - half, "y": y, "id": 0},
                    {"x": x + half, "y": y, "id": 1},
                ],
            },
        )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_function("() => visualViewport.scale > 1.5")
    assert page.evaluate(OPEN) == "store-ask"
    assert (
        page.evaluate("() => document.querySelector('#store-ask').style.translate")
        == ""
    )


def test_a_flick_sends_the_card_where_a_slow_drag_as_short_settles_back(browser, serve):
    """A drag a third of the way to sending the card, made over a second, settles the
    card back; the same drag flicked in a twentieth of a second after the finger has
    rested a second on the card sends it Later, since a flick is judged by the finger's
    latest move. Each touch carries its own time, so the runner's speed decides
    neither."""
    context = browser.new_context(
        has_touch=True, viewport={"width": 900, "height": 800}
    )
    page = open_page(browser, serve(DECK_PAGE), context=context)
    open_card(page, "store-ask")
    cdp = devtools(page)
    box = page.locator("#store-ask-h").bounding_box()
    x, y = box["x"] + 200, box["y"] + box["height"] / 2

    def drag(rest, seconds):
        start = datetime.now(UTC).timestamp()
        for kind, dx, at in [
            ("touchStart", 0, 0),
            ("touchMove", -15, rest + seconds / 2),
            ("touchMove", -30, rest + seconds),
        ]:
            cdp.send(
                "Input.dispatchTouchEvent",
                {
                    "type": kind,
                    "touchPoints": [{"x": x + dx, "y": y, "id": 0}],
                    "timestamp": start + at,
                },
            )
        gestures.drag_is_held.wait(page)
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchEnd",
                "touchPoints": [],
                "timestamp": start + rest + seconds,
            },
        )
        gestures.drag_is_released.wait(page)

    drag(0, 1)
    assert page.evaluate(OPEN) == "store-ask"
    # On a committed flick, the leaving card's exit transitions start from its dragged
    # coordinates (-30px, -1deg) rather than snapping back to 0 first.
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate(HOLD_DECK_TRANSITIONS)
    drag(1, 0.05)
    page.wait_for_function(f"() => ({OPEN})() !== 'store-ask'")
    page.wait_for_function(FLYING)
    exit_start = page.evaluate("""() => {
      const store = document.querySelector('#store-ask');
      const byProp = Object.fromEntries(
        store.getAnimations()
          .filter(a => a instanceof CSSTransition)
          .map(a => [a.transitionProperty, a.effect.getKeyframes()[0][a.transitionProperty]])
      );
      return {
        x: parseFloat(byProp.translate),
        tilt: parseFloat(byProp.rotate),
      };
    }""")
    assert exit_start["x"] <= -20 and exit_start["tilt"] < 0, exit_start
    page.evaluate(FINISH_DECK_TRANSITIONS)
    page.wait_for_function(LANDED)


def test_a_swipe_on_a_nested_deck_moves_that_deck_alone(browser, serve):
    """A deck inside another deck's card holds the swipes begun on its own cards; the
    deck around it, which hears the press pass through its own element first, stays on
    the card holding the nested deck."""
    nested = leaf_page(
        "Nested decks",
        "<h1>Nested decks</h1>"
        '<lf-deck id="outer"><section id="outer-one"><h3 id="outer-one-h">Inside</h3>'
        '<lf-deck id="inner">'
        + card("in-store", "Keep Redis?")
        + card("in-beta", "Ship the beta?")
        + "</lf-deck></section>"
        + card("outer-two", "Post the notes?")
        + "</lf-deck>",
    )
    context = browser.new_context(
        has_touch=True, viewport={"width": 900, "height": 800}
    )
    page = open_page(browser, serve(nested), context=context)
    shown = """(deck) => document.querySelector(
      `#${deck} > [data-lf-view]:not([hidden])`)?.id ?? null"""
    page.wait_for_function(f"() => ({shown})('inner') === 'in-store-ask'")
    assert page.evaluate(f"() => ({shown})('outer')") == "outer-one"
    cdp = devtools(page)
    box = page.locator("#in-store-ask-h").bounding_box()
    x, y = box["x"] + 200, box["y"] + box["height"] / 2
    # A flick after the finger rests a second sends a card on (as the flick test above).
    start = datetime.now(UTC).timestamp()
    for kind, dx, at in [
        ("touchStart", 0, 0),
        ("touchMove", -15, 1.025),
        ("touchMove", -30, 1.05),
    ]:
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": kind,
                "touchPoints": [{"x": x + dx, "y": y, "id": 0}],
                "timestamp": start + at,
            },
        )
    gestures.drag_is_held.wait(page)
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchEnd", "touchPoints": [], "timestamp": start + 1.05},
    )
    gestures.drag_is_released.wait(page)
    page.wait_for_function(f"() => ({shown})('inner') !== 'in-store-ask'")
    page.wait_for_function(LANDED)
    assert page.evaluate(f"() => ({shown})('outer')") == "outer-one"


@pytest.mark.parametrize("fits", [True, False], ids=["fits", "overflows"])
@pytest.mark.parametrize("box", ["pre", "table"])
def test_a_box_in_a_card_takes_a_sideways_drag_only_where_it_scrolls(
    browser, serve, box, fits
):
    """A code block or a table may scroll sideways, so the browser takes a finger's drag
    on one. Where all it holds shows, the drag is the card's; where it holds more, the
    box scrolls and the card stays. The swipe adds no Back step, since the user is still
    in the deck."""
    words = "redis" if fits else "redis" * 40
    markup = {
        "pre": f'<pre id="box" style="white-space: pre"><code>{words}</code></pre>',
        "table": f'<table id="box"><tr><td>Store</td><td style="white-space: nowrap">'
        f"{words}</td></tr></table>",
    }[box]
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A box in a card",
                '<h1>A box in a card</h1><lf-deck id="deck">'
                + card("store", "Keep Redis?").replace("</h3>", f"</h3>{markup}", 1)
                + card("beta", "Ship the beta?")
                + "</lf-deck>",
            )
        ),
        context=context,
    )
    open_card(page, "store-ask")
    page.wait_for_function(LANDED)
    steps = page.evaluate("() => history.length")
    at = page.locator("#box").bounding_box()
    x, y = min(at["x"] + at["width"], 370) - 20, at["y"] + at["height"] / 2
    cdp = devtools(page)
    for dx in range(0, -201, -20):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchMove" if dx else "touchStart",
                "touchPoints": [{"x": x + dx, "y": y, "id": 0}],
            },
        )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    if fits:
        page.wait_for_function(f"() => ({OPEN})() === 'beta-ask'")
        expect(page.locator("#beta-ask")).to_be_visible()
        page.wait_for_function(LANDED)
        assert page.evaluate("() => history.length") == steps
    else:
        page.wait_for_function("() => document.querySelector('#box').scrollLeft > 0")
        rendered(page)
        assert page.evaluate(OPEN) == "store-ask"


def test_a_swipe_begun_on_read_only_text_moves_the_card(browser, serve):
    """Text a card's content marks `contenteditable="false"`, as a diff's rows are, is
    no control, so a swipe begun on it holds the card as one begun on plain text does."""
    context = browser.new_context(
        has_touch=True, viewport={"width": 900, "height": 800}
    )
    page = open_page(browser, serve(DECK_PAGE), context=context)
    open_card(page, "store-ask")
    page.evaluate(
        "() => document.querySelector('#store-ask-h')"
        ".setAttribute('contenteditable', 'false')"
    )
    cdp = devtools(page)
    box = page.locator("#store-ask-h").bounding_box()
    x, y = box["x"] + 20, box["y"] + box["height"] / 2
    for kind, dx in [("touchStart", 0), ("touchMove", 15), ("touchMove", 30)]:
        cdp.send(
            "Input.dispatchTouchEvent",
            {"type": kind, "touchPoints": [{"x": x + dx, "y": y, "id": 0}]},
        )
    gestures.drag_is_held.wait(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})


def test_the_deck_grows_to_the_end_frame_it_lands_on(browser, serve):
    """The last answer brings up the end frame with its record of the pass on its first
    draw, and the deck holds its floor at the frame's whole height rather than stopping
    at an empty frame's height."""
    page = open_page(browser, serve(DECK_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    height = (
        "() => parseFloat(getComputedStyle(document.querySelector('lf-deck')).height)"
    )
    for name, option in [
        ("store", "store-yes"),
        ("beta", "beta-no"),
        ("notes", "notes-no"),
    ]:
        open_card(page, f"{name}-ask")
        page.wait_for_function(LANDED)
        answer(page, option)
    expect(page.locator("lf-deck .lf-deck-recap > li")).to_have_count(3)
    page.wait_for_function(LANDED)
    landed = page.evaluate(height)
    floor = page.evaluate(
        "() => parseFloat(getComputedStyle(document.querySelector('lf-deck')).minBlockSize)"
    )
    assert abs(floor - landed) <= 1, (floor, landed)
    frame = page.locator("lf-deck .lf-deck-end").bounding_box()
    deck = page.locator("lf-deck").bounding_box()
    assert frame["y"] + frame["height"] <= deck["y"] + deck["height"] + 1


def test_questions_keeps_the_height_of_a_tall_revealed_card(browser, serve):
    page = open_page(browser, serve(DECK_PAGE))
    deck = page.locator("#deck")
    short_card = page.locator("#store-ask")
    page.locator("#beta-ask").evaluate("card => card.style.minBlockSize = '950px'")
    page.keyboard.press("q")
    expect(short_card).to_be_focused()
    short = short_card.bounding_box()
    page.keyboard.press("q")
    open_card(page, "beta-ask")
    page.wait_for_function(
        f"() => parseFloat(getComputedStyle(document.querySelector('{DRAWING}')).minBlockSize) >= 950"
    )
    tall = deck.bounding_box()
    page.keyboard.press("Shift+q")
    open_card(page, "store-ask")
    # Within less than either engine's layout unit (1/64 or 1/60 px), since Firefox
    # hands Playwright a box's edges in float32: the 290.6 px card reads 290.60001 at
    # one scroll and 290.59999 at another.
    assert deck.bounding_box()["height"] == pytest.approx(tall["height"], abs=0.01)
    assert short_card.bounding_box()["height"] == pytest.approx(
        short["height"], abs=0.01
    )


def test_as_a_workspace_body_a_tall_card_scrolls_under_the_bar(browser, serve):
    """As a workspace's body the deck is the box that scrolls, and a card taller than
    the room scrolls under the bar: read down to its options, the bar still stands at
    the deck's top, and the options take a press."""
    context = browser.new_context(viewport={"width": 1100, "height": 560})
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Deck as a workspace",
                "<header><h1>Before the release</h1></header>"
                + '<lf-deck id="deck">'
                + TALL_CARD
                + card("store", "Keep Redis?")
                + "</lf-deck>",
                layout="workspace",
            )
        ),
        context=context,
    )
    open_card(page, "tall-ask")
    page.wait_for_function(LANDED)
    bar = page.locator("lf-deck .lf-deck-bar")
    before = bar.bounding_box()["y"]
    box = page.locator("#tall-ask").bounding_box()
    page.mouse.move(box["x"] + 40, box["y"] + 80)
    page.mouse.wheel(0, 2000)
    page.wait_for_function(
        "() => { const d = document.querySelector('lf-deck');"
        " return d.scrollTop > 0 && d.scrollTop >= d.scrollHeight - d.clientHeight - 1; }"
    )
    expect(page.locator("#tall-no")).to_be_in_viewport()
    assert bar.bounding_box()["y"] == before
    answer(page, "tall-no")
    open_card(page, "store-ask")
    page.wait_for_function(LANDED)
    deck_box = page.locator("#deck").bounding_box()
    store_box = page.locator("#store-ask").bounding_box()
    assert (
        store_box["y"] + store_box["height"] < deck_box["y"] + deck_box["height"] - 100
    )


def test_below_workspace_breakpoint_stepping_keeps_the_deck_bar_below_sticky_header(
    browser, serve
):
    """Below the workspace breakpoint the page header sticks above the deck, so stepping
    into a tall card keeps the deck bar visible below that header rather than scrolling
    the bar behind it."""
    context = browser.new_context(viewport={"width": 640, "height": 800})
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Deck below workspace breakpoint",
                "<header><h1>Before the release</h1></header>"
                + '<lf-deck id="deck">'
                + card("store", "Keep Redis?")
                + TALL_CARD
                + "</lf-deck>",
                layout="workspace",
            )
        ),
        context=context,
    )
    open_card(page, "store-ask")
    page.wait_for_function(LANDED)
    page.locator(".lf-deck-forward").click()
    open_card(page, "tall-ask")
    page.wait_for_function(LANDED)
    header_box = page.locator("header").bounding_box()
    bar_box = page.locator("lf-deck .lf-deck-bar").bounding_box()
    assert bar_box["y"] >= header_box["y"] + header_box["height"] - 1, (
        header_box,
        bar_box,
    )


def test_rapid_repeated_steps_land_without_trailing_motion(browser, serve):
    """A deliberate step plays the deck's card animation, while another step within
    the card's arrival time lands in one frame without starting new animations."""
    page = open_page(
        clocked(browser),
        serve(
            leaf_page(
                "Rapid deck steps",
                '<lf-deck id="deck">'
                + card("one", "First?")
                + card("two", "Second?")
                + card("three", "Third?")
                + card("four", "Fourth?")
                + "</lf-deck>",
            )
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    open_card(page, "one-ask")
    page.wait_for_function(LANDED)
    page.evaluate("""() => {
      window.__lfDeckAnimStarts = 0;
      const deck = document.querySelector('lf-deck');
      deck.addEventListener('transitionrun', (event) => {
        if (event.target.parentElement === deck) window.__lfDeckAnimStarts += 1;
      });
    }""")
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    page.locator(".lf-deck-forward").click()
    open_card(page, "two-ask")
    page.wait_for_function("() => window.__lfDeckAnimStarts > 0")
    page.wait_for_function(LANDED)
    after_first = page.evaluate("() => window.__lfDeckAnimStarts")
    assert after_first > 0
    # Step within RAPID_MS (220 ms) on the controlled clock: lands without motion.
    page.clock.run_for(100)
    page.keyboard.press("Enter")
    open_card(page, "three-ask")
    page.wait_for_function(LANDED)
    assert page.evaluate("() => window.__lfDeckAnimStarts") == after_first
    # Past RAPID_MS, a deliberate step animates again.
    page.clock.run_for(450)
    page.keyboard.press("Enter")
    open_card(page, "four-ask")
    page.wait_for_function(
        "(before) => window.__lfDeckAnimStarts > before", arg=after_first
    )
    page.wait_for_function(LANDED)
    assert page.evaluate("() => window.__lfDeckAnimStarts") > after_first
    page.clock.resume()


def test_answering_never_flickers_focus_onto_the_outer_deck(browser, serve):
    """Answering from an unfocused page or by consecutive keyboard digits and clicking
    card text focus the card/question directly rather than the outer lf-deck."""
    page = open_page(browser, serve(DECK_PAGE))
    page.emulate_media(reduced_motion="no-preference")
    page.evaluate("""() => {
      window.__deckFocused = [];
      const deck = document.querySelector("lf-deck");
      const record = () => {
        if (document.activeElement === deck)
          window.__deckFocused.push(performance.now());
      };
      document.addEventListener("focusin", record, true);
    }""")
    # Clicking an option from a fresh page (focus on body) hands focus to the next card.
    page.locator("#store-yes").click()
    open_card(page, "beta-ask")
    expect(page.locator("#beta-ask")).to_be_focused()
    # Clicking card text focuses the card (not lf-deck), so rapid consecutive digits
    # without waiting out the visual confirmation hold advance cleanly to the recap.
    page.locator("#beta-ask-h").click()
    expect(page.locator("#beta-ask")).to_be_focused()
    page.keyboard.press("1")
    page.keyboard.press("2")
    expect(page.locator(".lf-deck-again")).to_be_focused()
    page.wait_for_function(LANDED)
    assert page.evaluate("() => window.__deckFocused") == []
    assert page.locator("lf-deck").get_attribute("tabindex") is None


def test_pips_jump_between_cards_count_shows_position_and_completed_recap_is_solid(
    browser, serve
):
    """Progress pips carry each card's status and current-location mark, jump between
    cards by pointer and keyboard, and Summary returns to the completed recap."""
    page = open_page(browser, serve(DECK_PAGE))
    open_card(page, "store-ask")
    count = page.locator("lf-deck .lf-deck-count")
    pips = page.locator("lf-deck .lf-deck-pip")
    summary_btn = page.locator("lf-deck .lf-deck-summary")
    expect(count).to_have_text("1 of 3 · 3 left to answer")
    expect(pips).to_have_count(3)
    expect(pips.nth(0)).to_have_attribute("aria-current", "step")
    expect(pips.nth(0)).to_have_attribute("data-lf-state", "waiting")
    assert round(pips.nth(0).bounding_box()["height"]) >= 24

    # Focus and activate pip 3 by keyboard to jump straight to the third card, then click pip 1.
    pips.nth(2).focus()
    page.keyboard.press("Enter")
    open_card(page, "notes-ask")
    expect(count).to_have_text("3 of 3 · 3 left to answer")
    expect(pips.nth(2)).to_have_attribute("aria-current", "step")

    pips.nth(0).click()
    open_card(page, "store-ask")

    # Answering every card lands on the completed recap and clears the current pip.
    for option in ("store-yes", "beta-no", "notes-yes"):
        answer(page, option)
    end = page.locator("lf-deck .lf-deck-end")
    expect(end).to_be_visible()
    expect(end).to_have_attribute("data-lf-complete", "")
    expect(count).to_have_text("Summary · All 3 answered")
    expect(summary_btn).to_have_attribute("aria-pressed", "true")
    expect(page.locator('lf-deck .lf-deck-pip[aria-current="step"]')).to_have_count(0)
    expect(page.locator("lf-deck .lf-deck-forward")).to_have_attribute(
        "aria-disabled", "true"
    )
    assert end.evaluate("el => getComputedStyle(el).borderTopStyle") == "solid"
    grounds = page.evaluate(
        """() => {
          const end = document.querySelector("lf-deck .lf-deck-end");
          const bar = document.querySelector("lf-deck .lf-deck-bar");
          const root = getComputedStyle(document.documentElement);
          return {
            cardToken: root.getPropertyValue("--lf-card").trim(),
            paperToken: root.getPropertyValue("--lf-paper").trim(),
            endGround: getComputedStyle(end).getPropertyValue("--lf-ground").trim(),
            barGround: getComputedStyle(bar).getPropertyValue("--lf-ground").trim(),
          };
        }"""
    )
    assert grounds["endGround"] == grounds["cardToken"]
    assert grounds["barGround"] == grounds["paperToken"]

    # Clicking a pip from the recap opens that answered card with done status; Summary jumps back.
    pips.nth(1).click()
    open_card(page, "beta-ask")
    assert (
        page.locator("#beta-ask").evaluate(
            "el => getComputedStyle(el).getPropertyValue('--lf-ground').trim()"
        )
        == grounds["cardToken"]
    )
    expect(pips.nth(1)).to_have_attribute("data-lf-state", "done")
    expect(pips.nth(1)).to_have_attribute("aria-current", "step")
    summary_btn.focus()
    page.keyboard.press("Enter")
    expect(end).to_be_visible()


def test_chrome_reseats_cleanly_after_a_deck_card_slides(browser, serve):
    """Once a sliding deck card settles, `lf-layout` re-anchors the resting comment box
    cleanly onto the landed card at its resting position."""
    page = open_page(browser, serve(DECK_PAGE))
    page.set_viewport_size({"width": 1440, "height": 900})
    page.emulate_media(reduced_motion="no-preference")
    page.keyboard.press("q")
    expect(page.locator("#store-ask")).to_be_focused()
    page.wait_for_selector(".lf-anchored-comment-box[data-lf-placement]")
    before = page.evaluate("""() => ({
      boxX: Math.round(document.querySelector(".lf-anchored-comment-box").getBoundingClientRect().left),
    })""")
    page.evaluate(HOLD_DECK_TRANSITIONS)
    page.keyboard.press("ArrowRight")
    open_card(page, "beta-ask")
    page.wait_for_function(FLYING)
    page.evaluate(FINISH_DECK_TRANSITIONS)
    page.wait_for_function(LANDED)
    # The box first seats against the arriving card's start-of-slide transform, and
    # the `lf-layout` the landing sends seats it again a frame later, at the same
    # anchor. So the read waits for the resting seat rather than for the anchor, which
    # the first seat already names.
    page.wait_for_function(
        """(x) => {
      const box = document.querySelector(".lf-anchored-comment-box");
      const betaAnchor = getComputedStyle(document.querySelector("#beta-ask")).anchorName;
      return betaAnchor && betaAnchor !== "none"
        && getComputedStyle(box).positionAnchor === betaAnchor
        && box.hasAttribute("data-lf-placement")
        && Math.abs(Math.round(box.getBoundingClientRect().left) - x) <= 1;
    }""",
        arg=before["boxX"],
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_pick_is_taken_under_the_bar_a_screen_reader_scrolled_it_to(
    request, serve, engine
):
    """A screen reader scrolls each control it reads to the window's top, where the
    deck's bar covers it, and Space there picks as it does in sight."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Deck",
                '<lf-deck id="deck">'
                + card("store", "Keep Redis?")
                + card("beta", "Ship the beta?")
                + '</lf-deck><div style="height:2000px"></div>',
            )
        ),
    )
    open_card(page, "store-ask")
    option = page.locator("#store-no [role=checkbox]")
    option.focus()
    rendered(page)
    option.evaluate(
        "node => scrollBy({top: node.getBoundingClientRect().top, behavior: 'instant'})"
    )
    scroll_settled(page)
    assert option.evaluate(
        """node => {
          const { left, top, width, height } = node.getBoundingClientRect();
          return !node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }"""
    ), "nothing covers the option"
    page.keyboard.press("Space")
    expect(page.locator("#store-no")).to_have_attribute("selected", "")
    round_trip(page)
