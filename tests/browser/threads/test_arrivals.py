"""News arriving in a thread the user reads, from agent replies and other tabs, either
waits behind a notice or lands without moving what the user is reading or typing in."""

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import HOLD_MOTION, PANEL_PAGE, panel_comment
from render_harness import (
    LONG_PAGE,
    holding,
    nudge,
    open_page,
    resized,
    scroll_settled,
    sending,
    told,
    write,
)

from browser.threads import (
    LANDING_WORDS,
    PANEL_NEWS,
    PANEL_REPLY,
    append_agent_reply,
    append_user_reply,
    open_panel_thread,
    reply_by_keyboard,
    seed_panel_threads,
)
from leaf.log import event_log as events_model
from leaf.source.render_checks import rendered
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


@pytest.mark.watch_shifts
def test_returning_to_a_hidden_tab_reveals_held_and_refreshed_replies(browser, serve):
    """Returning catches up once, keeping the native draft and its caret.

    Losing focus during visible reading keeps the notice. A hidden interval ends
    that reading, including news admitted by the first asynchronous refresh; later
    arrivals protect the resumed reading again.
    """
    # The animated reveal is the path that could move the draft.
    motion = "no-preference"
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Keep this discussion open.", {"section": "how-store"}
    )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion=motion)
    # A passage's thread, in its margin card, holds news while the user writes there.
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    field = card.locator(
        ":scope > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply leaf-text"
    )
    words = "A thought to continue when I return."
    write(field, words)
    field.evaluate(
        "field => { field.setSelectionRange(8, 8); window.__returnEditor = field; }"
    )
    first = append_agent_reply(serve.page_dir, root, "An answer held during reading.")
    told(page)
    expect(card.locator(".lf-thread-news")).to_be_visible()
    first_message = card.locator(f'.lf-msg[data-lf-event="{first["id"]}"]')
    expect(first_message).to_have_count(0)

    page.evaluate("window.dispatchEvent(new Event('blur'))")
    rendered(page)
    expect(card.locator(".lf-thread-news")).to_be_visible()
    expect(first_message).to_have_count(0)

    page.evaluate("""() => {
      window.__lfTestVisibility = 'hidden';
      Object.defineProperty(document, 'visibilityState', {
        configurable: true, get: () => window.__lfTestVisibility,
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }""")
    held = []
    page.route("**/api/state*", lambda route: held.append(route))
    nudge(serve.page_dir)
    with page.expect_request("**/api/news"):
        page.evaluate("""() => {
          window.__lfTestVisibility = 'visible';
          document.dispatchEvent(new Event('visibilitychange'));
        }""")
    holding(page, held, 1, "the first refresh after returning")
    expect(first_message).to_be_visible()
    second = append_agent_reply(serve.page_dir, root, "Another answer while away.")
    expect(card.locator(f'.lf-msg[data-lf-event="{second["id"]}"]')).to_have_count(0)
    held.pop().continue_()
    page.unroute("**/api/state*")
    told(page)
    rendered(page)
    expect(card.locator(f'.lf-msg[data-lf-event="{second["id"]}"]')).to_be_visible()
    expect(card.locator(".lf-thread-news")).to_have_count(0)
    expect(field).to_have_js_property("value", words)
    expect(field).to_be_focused()
    assert field.evaluate("""field => field === window.__returnEditor
      && field.selectionStart === 8 && field.selectionEnd === 8""")

    third = append_agent_reply(serve.page_dir, root, "News after reading resumes.")
    told(page)
    rendered(page)
    expect(card.locator(".lf-thread-news")).to_be_visible()
    expect(card.locator(f'.lf-msg[data-lf-event="{third["id"]}"]')).to_have_count(0)


def test_an_arrival_interrupts_nothing_the_user_holds(browser, serve):
    """The nodes themselves survive the poll: the reply being typed in the panel's
    field is the same element afterwards, still focused, caret where the typing left
    it, and where it stood, even when the arrival concerns that very thread."""
    url = serve(LONG_PAGE, comments=1)
    first = next(
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    )
    page = open_page(browser, url)
    open_panel_thread(page, first["id"])
    ta = page.locator(PANEL_REPLY)
    ta.click()
    ta.type("half a thought")
    page.evaluate("""() => {
        document.activeElement.setSelectionRange(4, 4);
        window.__heldEditor = document.activeElement;
    }""")
    before = ta.bounding_box()
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": first["id"],
            "text": "Landing right above the box being typed in.",
        },
    )
    told(page)
    news = page.locator(f"{PANEL_NEWS}:not([hidden])")
    arrived = page.locator(f'.lf-fp-view .lf-msg[data-lf-event="{reply["id"]}"]')
    expect(arrived.or_(news).first).to_be_visible()
    rendered(page)
    after = ta.bounding_box()
    for edge in before:
        assert after[edge] == pytest.approx(before[edge], abs=0.5), (before, after)
    assert page.evaluate("""() => {
        const ta = document.activeElement;
        return ta.localName === 'leaf-text'
            && ta === window.__heldEditor
            && ta.value === 'half a thought'
            && ta.selectionStart === 4 && ta.selectionEnd === 4;
    }"""), "the poll replaced or disturbed the node the user was typing into"


def test_an_agent_turn_arriving_while_the_user_writes_keeps_their_box_in_view(
    browser, serve
):
    """An arriving turn preserves the visible writing box, draft and Send control."""
    # The short window, where the arriving turn has the least room.
    size = (800, 520)
    url = serve(PANEL_PAGE)
    root = seed_panel_threads(serve.page_dir, 4, long_index=2)[2]
    page = open_page(browser, url)
    resized(page, *size)
    view = reply_by_keyboard(page, root)
    draft = "Half a thought I am still typing"
    page.keyboard.type(draft)
    rendered(page)
    editor = page.locator(PANEL_REPLY)
    before = editor.bounding_box()
    send = page.locator(".lf-fp-field .lf-compose-submit")
    assert clear_of_the_window(send), "Send starts outside the window"
    arrived = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root,
            "text": "An agent answer arrives. " + LANDING_WORDS,
        },
    )
    told(page)
    expect(
        view.locator(f'.lf-msg[data-lf-event="{arrived["id"]}"]')
        .or_(page.locator(f"{PANEL_NEWS}:not([hidden])"))
        .first
    ).to_be_visible()
    rendered(page)
    expect(editor).to_be_focused()
    assert editor.evaluate("box => box.value") == draft
    assert editor.bounding_box() == before
    assert clear_of_the_window(send), "the arrival pushed Send out of the window"


def clear_of_the_window(locator):
    return locator.evaluate(
        """node => { const box = node.getBoundingClientRect();
          return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight; }"""
    )


@pytest.mark.watch_shifts
def test_appended_replies_keep_the_panel_reading(browser, serve):
    """The open thread holds the reading while replies are appended to it: a reader
    scrolled back into a long thread keeps the message they read where it stood.
    Agent and other-tab user appends share the same rule."""
    url = serve(PANEL_PAGE)
    (root,) = seed_panel_threads(serve.page_dir, 1, long_index=0)
    page = open_page(browser, url)
    view = open_panel_thread(page, root)
    view.hover()
    page.mouse.wheel(0, -400)
    page.wait_for_function(
        "view => view.scrollHeight - view.scrollTop - view.clientHeight > 100",
        arg=view.element_handle(),
    )
    scroll_settled(page, PANEL_THREAD)
    page.mouse.move(100, 100)
    reference = view.locator(".lf-msg").nth(2)
    rendered(page)
    before = reference.bounding_box()
    for append in (append_agent_reply, append_user_reply):
        reply = append(
            serve.page_dir, root, "New material here.\n\nAnother paragraph follows."
        )
        told(page)
        arrived = view.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
        expect(
            arrived.or_(page.locator(f"{PANEL_NEWS}:not([hidden])")).first
        ).to_be_visible()
        rendered(page)
        assert reference.bounding_box() == before


@pytest.mark.watch_shifts
def test_live_agent_reply_unfolds_smoothly_and_reopening_pending_thread_does_not_replay(
    browser, serve
):
    """A server-pushed agent reply unfolds smoothly via `unfoldBlock` without shift-watch
    violations, and switching back to a thread whose own send is still pending
    (`aria-busy="true"`) draws it at rest without replaying entry motion."""
    url = serve(PANEL_PAGE)
    first = panel_comment(serve.page_dir, "First thread.", {"section": "h-how"})
    second = panel_comment(serve.page_dir, "Second thread.", {"section": "how-store"})
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")

    view = open_panel_thread(page, first)
    before = page.locator(".lf-fp-card").bounding_box()
    page.evaluate(
        "() => { window.__lfAnimate = Element.prototype.animate;" + HOLD_MOTION + "}"
    )
    reply = append_agent_reply(
        serve.page_dir, first, "Agent reply unfolding cleanly into the open panel."
    )
    told(page)
    arrived = view.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
    expect(arrived).to_be_attached()
    unfolding = arrived.evaluate(
        "node => node.getAnimations().some(a => a.effect?.getKeyframes?.().some(k => 'blockSize' in k))"
    )
    assert unfolding is True
    page.evaluate("""() => {
      Element.prototype.animate = window.__lfAnimate;
      delete window.__lfAnimate;
      window.__lfHeld.splice(0).forEach(a => a.play());
    }""")
    page.wait_for_function(
        "() => !document.querySelector('.lf-floating-panel .lf-msg[data-lf-append-tail]')"
    )
    expect(arrived).to_be_visible()
    after = page.locator(".lf-fp-card").bounding_box()
    assert after["height"] > before["height"] + 30, (before, after)

    # Hold a reply POST so the user's message stays pending (`aria-busy="true"`), switch
    # away to another thread, then switch back: the pending turn must not replay entry motion.
    held = []
    page.route(
        "**/api/event",
        lambda route: (
            held.append(route)
            if '"kind":"reply"' in (route.request.post_data or "").replace(" ", "")
            else route.continue_()
        ),
    )
    editor = page.locator(PANEL_REPLY)
    editor.click()
    write(editor, "Still awaiting server admission.")
    page.keyboard.press("Enter")
    holding(page, held, 1, "pending reply POST")
    expect(view.locator('.lf-msg[aria-busy="true"]')).to_have_count(1)

    open_panel_thread(page, second)
    open_panel_thread(page, first)
    pending = view.locator('.lf-msg[aria-busy="true"]')
    expect(pending).to_be_visible()
    state = pending.evaluate("""node => ({
      opacity: Number(getComputedStyle(node).opacity),
      translate: getComputedStyle(node).translate,
      unfolding: node.getAnimations().some(
        a => a.effect?.getKeyframes?.().some(k => 'blockSize' in k)
      ),
    })""")
    assert state == {"opacity": 1, "translate": "none", "unfolding": False}, state

    while held:
        held.pop().continue_()
    page.unroute_all(behavior="wait")
    expect(view.locator('.lf-msg[aria-busy="true"]')).to_have_count(0)


def test_undoing_a_reply_mid_unfold_folds_down_without_snapping_upward(browser, serve):
    """Undoing a tall reply while `unfoldBlock` is mid-flight starts `foldBlock` from
    the message's rendered mid-unfold pose instead of snapping up to natural height."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Root turn.", {"section": "h-how"})
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    open_panel_thread(page, root)
    editor = page.locator(PANEL_REPLY)
    editor.click()
    write(editor, "A reply to undo while unfolding.")
    rendered(page)

    page.evaluate(
        "() => { window.__lfAnimate = Element.prototype.animate;" + HOLD_MOTION + "}"
    )
    with sending(page, "reply to undo mid-unfold"):
        page.keyboard.press("Enter")
    expect(page.locator(".lf-floating-panel .lf-msg")).to_have_count(2)
    page.evaluate(
        "() => window.__lfHeld.forEach(a => { a.pause(); a.currentTime = 20; })"
    )
    mid_card_h = page.locator(".lf-fp-card").bounding_box()["height"]
    mid_msg_h = (
        page.locator(".lf-floating-panel .lf-msg").nth(1).bounding_box()["height"]
    )

    page.evaluate("() => window.__lfHeld.splice(0)")
    page.keyboard.press("Meta+z")
    page.wait_for_function(
        "() => document.querySelectorAll('.lf-floating-panel .lf-msg[inert]').length === 1"
    )
    page.evaluate(
        "() => window.__lfHeld.forEach(a => { a.pause(); a.currentTime = 0; })"
    )
    fold_card_h = page.locator(".lf-fp-card").bounding_box()["height"]
    fold_msg_h = page.locator(".lf-floating-panel .lf-msg[inert]").bounding_box()[
        "height"
    ]
    page.evaluate("""() => {
      Element.prototype.animate = window.__lfAnimate;
      delete window.__lfAnimate;
      window.__lfHeld.splice(0).forEach(a => a.finish());
    }""")
    assert fold_msg_h == pytest.approx(mid_msg_h, abs=1.5), (mid_msg_h, fold_msg_h)
    assert fold_card_h == pytest.approx(mid_card_h, abs=1.5), (mid_card_h, fold_card_h)


@pytest.mark.watch_shifts
def test_tall_live_agent_reply_in_narrow_card_unfolds_without_shift_violations(
    browser, serve
):
    """A tall live agent reply in a narrow margin card widens, reaches the viewport foot,
    and clamps into a scrolling transcript across multi-frame `unfoldBlock` cleanly."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Short.", {"section": "h-how"})
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    page.locator('[data-lf-margin-for="h-how"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    before = preview.locator(".lf-margin-preview-card").bounding_box()

    tall_reply = "\n\n".join(
        f"Paragraph {i}: A long agent answer that exceeds the narrow card width and "
        "tallies past the viewport foot so the card widens, switches plane, and scrolls."
        for i in range(1, 9)
    )
    reply = append_agent_reply(serve.page_dir, root, tall_reply)
    told(page)
    expect(preview.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')).to_be_visible()
    page.wait_for_function(
        "() => document.querySelectorAll('.lf-margin-preview .lf-msg')[1].getAnimations()"
        ".filter(a => a.effect?.getKeyframes?.().some(k => 'blockSize' in k)).length === 0"
    )
    rendered(page)
    after = preview.locator(".lf-margin-preview-card").bounding_box()
    assert after["height"] > before["height"] + 400, (before, after)


@pytest.mark.watch_shifts
def test_revealing_held_news_in_a_capped_card_scrolls_without_jumping_the_card(
    browser, serve
):
    """Clicking "2 new" on a capped margin card measures the revealed messages at their
    settled height so the card holds its top and height while the transcript scrolls."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Opening question on a capped card.", {"section": "how-store"}
    )
    for i in range(6):
        append_agent_reply(
            serve.page_dir,
            root,
            f"Earlier turn {i}. "
            + "Background context to fill the card height cap. " * 6,
        )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1280, 720)
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    preview = page.locator(".lf-margin-preview")
    expect(preview.locator(".lf-msg")).to_have_count(7)
    reply = preview.locator(".lf-thread-reply leaf-text")
    reply.click()
    write(reply, "Drafting a follow-up while news arrives.")
    rendered(page)

    append_agent_reply(
        serve.page_dir, root, "First held reply arriving while drafting."
    )
    append_agent_reply(
        serve.page_dir, root, "Second held reply arriving while drafting."
    )
    told(page)
    notice = preview.locator(".lf-margin-thread-controls .lf-thread-news")
    expect(notice).to_have_text("2 new")
    rendered(page)
    before = preview.evaluate("""el => {
      const card = el.querySelector('.lf-margin-preview-card').getBoundingClientRect();
      const transcript = el.querySelector('.lf-thread-transcript');
      return {
        top: card.top,
        height: card.height,
        scrollHeight: transcript.scrollHeight,
      };
    }""")

    notice.click()
    expect(preview.locator(".lf-msg")).to_have_count(9)
    expect(notice).to_have_count(0)
    rendered(page)
    after = preview.evaluate("""el => {
      const card = el.querySelector('.lf-margin-preview-card').getBoundingClientRect();
      const transcript = el.querySelector('.lf-thread-transcript');
      return {
        top: card.top,
        height: card.height,
        scrollHeight: transcript.scrollHeight,
      };
    }""")
    assert after["height"] == pytest.approx(before["height"], abs=1.5), (before, after)
    assert after["top"] == pytest.approx(before["top"], abs=1.5), (before, after)
    assert after["scrollHeight"] > before["scrollHeight"] + 80, (before, after)
