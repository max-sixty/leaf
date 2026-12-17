"""Tests scheduled by the measured cost of their boundary."""

import pytest
from browser.controls.test_previews import (
    BOXES,
    DRAWN_PAGE,
    LINKS_PAGE,
    PREVIEW,
    WIDGET_THREADS,
    WIDGET_WORDS,
    WORDS_AT,
    _comment_on,
    _reads,
)
from browser.threads import open_panel_thread
from interact_support import append_carried_log_record, append_command
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, panel_comment
from render_harness import (
    clocked,
    dwelt,
    leaf_page,
    open_page,
    told,
)

from leaf.source.render_checks import rendered
from leaf_dev.browser import text_field


def test_a_link_into_the_page_previews_where_it_points(browser, serve):
    """A link into the page previews the place it names: its heading and first lines
    as the page reads them, a question's answer from the reading the page holds, the
    pick of a question authored settled, and the conversations about it or anything in
    it, with whose turn one is: for a heading, about the part of the page it heads. It holds only words, so no id or control of the place is
    repeated. A resting pointer and a Tab onto the link read it, and a press still
    follows the link. A link to another site previews nothing."""
    url = serve(LINKS_PAGE)
    # A question is answered by the user's pick in the log, never by the markup's own.
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "decision-options",
            "action": "choose",
            "detail": {"value": ["decision-ship"]},
            "answered": True,
        },
    )
    panel_comment(
        serve.page_dir,
        "Should this wait for the vendor's release?",
        {"element": "stall"},
        author="agent",
        obligation=True,
    )
    panel_comment(
        serve.page_dir,
        "Does backgrounding always clear it?",
        {"element": "stall-detail"},
    )
    panel_comment(
        serve.page_dir, "Does it cover queued edits?", {"element": "support-playbook"}
    )
    panel_comment(
        serve.page_dir, "Is this the right title?", {"element": "second-sibling"}
    )
    page = open_page(browser, url)
    preview = page.locator(PREVIEW)
    name = preview.locator(".lf-preview-name")

    page.locator("#to-stall").hover()
    expect(name).to_have_text("iOS reconnect stall")
    expect(preview).to_have_attribute("data-lf-face", "excerpt")
    expect(preview.locator(".lf-place-text")).to_have_text(
        "One reconnect in about 40 stalls until the app is backgrounded."
    )
    expect(preview).not_to_contain_text("offline editing")
    expect(preview.locator(".lf-place-foot")).to_have_text("Your turn2 threads")
    assert (
        preview.locator(
            ".lf-preview-face :is([id], a, button, input, [tabindex], lf-options)"
        ).count()
        == 0
    )
    page.locator("#to-decision").hover()
    expect(name).to_have_text("Patch decision")
    expect(preview.locator(".lf-place-state")).to_have_text(
        "Answered: Ship with the resend."
    )
    page.locator("#to-support").hover()
    expect(name).to_have_text("Support")
    expect(preview.locator(".lf-place-text").first).to_have_text(
        "The playbook covers the spinner."
    )
    expect(preview.locator(".lf-place-foot")).to_have_text("1 thread")
    # A conversation about a heading is its own part's, not the part before it.
    page.locator("#to-second").hover()
    expect(name).to_have_text("Second section")
    expect(preview.locator(".lf-place-foot")).to_have_text("1 thread")
    page.locator("#to-first").hover()
    expect(name).to_have_text("First section")
    expect(preview.locator(".lf-place-foot")).to_have_count(0)

    page.locator("#to-meeting").hover()
    expect(name).to_have_text("Where should the group meet?")
    expect(preview.locator(".lf-place-item[data-lf-chosen]")).to_have_text(
        "At reception"
    )
    expect(preview.locator(".lf-place-item:not([data-lf-chosen])")).to_have_text(
        "At the door"
    )
    # Each option stands on a line of its own.
    chosen, other = (
        preview.locator(f".lf-place-item{which}").bounding_box()
        for which in ("[data-lf-chosen]", ":not([data-lf-chosen])")
    )
    assert chosen and other, (chosen, other)
    assert abs(other["y"] - chosen["y"]) >= chosen["height"] - 0.5, (chosen, other)
    page.locator("#to-site").hover()
    expect(preview).to_be_hidden()

    # The keyboard's focus reads it at once, and Enter follows the link.
    page.locator("#to-site").focus()
    page.keyboard.press("Shift+Tab")
    expect(page.locator("#to-stall")).to_be_focused()
    expect(name).to_have_text("iOS reconnect stall")
    page.keyboard.press("Enter")
    expect(preview).to_be_hidden()
    page.wait_for_function("location.hash === '#stall'")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_link_s_preview_shows_only_what_the_page_draws(engine, request, serve):
    """A place's preview says what the page draws of it now, word by word as the
    browser computes it, in its name, its parts and its code alike: a closed disclosure
    its summary, words `display: none` or `hidden` and a script's text nothing, a title
    without its hidden word, a skipped subtree nothing, a word drawn inside a hidden
    one, a block with no box what it holds draws, a section whose title is hidden its
    body and not the title, code its lines without a hidden word or Leaf's control, a
    break before hidden words still a break, words a block's `content-visibility` skips
    nothing, a folded panel, which draws none of what it holds, all of it, and words a
    `content-visibility: auto` box skips out of view as they will draw: without what
    their own styles hide. Code cut short ends in an ellipsis, as cut prose does, and a
    hidden break joins the line it would have split."""
    page = open_page(request.getfixturevalue(engine), serve(DRAWN_PAGE))
    # Words Leaf writes into a block, as the paint pass writes a comment's count.
    page.evaluate(
        """() => {
          const words = document.createElement('span');
          words.className = 'lf-ui';
          words.textContent = 'COPY CONTROL';
          document.querySelector('#code span[style="display: none"]').after(words);
        }"""
    )
    preview = page.locator(PREVIEW)
    parts = preview.locator(".lf-preview-detail")
    for link, name, said in (
        ("#to-closed", "Method", None),
        ("#to-held", None, "Intro More"),
        ("#to-spans", None, "Before After"),
        ("#to-titled", "Public", "Body words."),
        ("#to-skipped", None, "Shown words."),
        ("#to-shown", None, "Plain Shown words."),
        ("#to-contents", None, "Boxed words."),
        ("#to-untitled", None, "Visible body."),
        ("#to-code", None, "one two three four…"),
        ("#to-broken", None, "first second"),
        ("#to-skipping", None, "Shown words."),
        ("#to-folded", "Folded title", "Folded body."),
        ("#to-far", None, "Far words."),
        ("#to-joined", None, "const value = 1;"),
    ):
        page.mouse.move(0, 0)
        expect(preview).to_be_hidden()
        page.locator(link).hover()
        expect(preview).to_be_visible()
        if name:
            expect(preview.locator(".lf-preview-word")).to_have_text(name)
        if said:
            assert " ".join(" ".join(parts.all_inner_texts()).split()) == said, link
        else:
            expect(parts).to_have_count(0)
        assert not {"SECRET", "HIDDEN", "CONTROL"} & set(preview.inner_text().split())


def test_a_thread_s_words_where_something_else_takes_the_pointer_preview_that(
    browser, serve
):
    """A thread's words preview the thread only where nothing else there takes the
    pointer (dom/widget-elements.js, `aimableAt`). Words inside a link, or all of a link's,
    preview the link; in a titled button, only the title the browser shows; a gloss's
    words, its explanation. Words in plain prose preview their thread."""
    url = serve(
        leaf_page(
            "Takers",
            '<p id="inside">Read <a id="holder" href="#destination">the plan for the '
            "small cohort today</a> first.</p>"
            '<p id="equal">Then <a id="whole" href="#destination">the whole link</a>'
            " again.</p>"
            '<p id="titled-block"><button id="titled" type="button" '
            'title="Inspect the rollout">Inspect the small group</button></p>'
            '<p id="glossed">Roll out behind <lf-gloss id="gloss">a gate<span '
            "popover>Check every gate before expanding.</span></lf-gloss> today.</p>"
            '<p id="prose">Plain prose with marked words in it.</p>'
            + "<p>More words.</p>"
            * 6
            + '<section id="destination"><h2>Destination details</h2>'
            "<p>The second stage starts once the cohort remains healthy.</p></section>",
        )
    )
    _comment_on(
        serve.page_dir,
        [
            {"element": "inside", "quote": "small cohort"},
            {"element": "equal", "quote": "the whole link"},
            {"element": "titled-block", "quote": "small group"},
            {"element": "glossed", "quote": "a gate"},
            {"element": "prose", "quote": "marked words"},
        ],
    )
    page = open_page(clocked(browser), url)
    readings = {
        "inside": _reads(page, "#holder", "cohort"),
        "equal": _reads(page, "#whole", "whole"),
        "titled": _reads(page, "#titled", "small"),
        "gloss": _reads(page, "#gloss", "gate"),
    }
    explained = page.locator(PREVIEW).locator(".lf-preview-detail").all_inner_texts()
    readings["prose"] = _reads(page, "#prose", "marked")
    assert readings == {
        "inside": "Destination details",
        "equal": "Destination details",
        "titled": None,
        "gloss": "a gate",
        "prose": "On prose",
    }
    assert explained == ["Check every gate before expanding."]


def test_a_thread_s_words_in_a_widget_preview_it_unless_the_widget_draws_them(
    browser, serve
):
    """A thread's words in what a widget holds of the author's markup preview the
    thread where no control there takes the pointer: an option's chip beside the
    option's mark, a suggestion's old words, a playground's preview. A control in that
    markup takes it, as a link in an option previews the link. Words a widget draws
    itself, as code's, preview nothing."""
    url = serve(leaf_page("Widget words", WIDGET_WORDS))
    _comment_on(serve.page_dir, WIDGET_THREADS.values())
    page = open_page(clocked(browser), url)
    rendered(page)
    readings = {
        "code": _reads(page, "#code .lf-code-source", "marked_code"),
        "chip": _reads(page, "#o1", "cohort"),
        "link": _reads(page, "#o2-link", "trim"),
        "old": _reads(page, "#old", "feeder"),
        "preview": _reads(page, "#pg-words", "banner"),
    }
    assert readings == {
        "code": None,
        "chip": "On o1",
        "link": "Destination details",
        "old": "On old",
        "preview": "On pg-words",
    }


def test_a_message_s_parts_follow_its_accepted_edit(browser, serve):
    """A message's markup is outlined as the page is, and an edit the log accepts
    outlines it again: the paragraph after a heading the edit changed stands under the
    new heading."""
    url = serve(PANEL_PAGE)
    thread = panel_comment(
        serve.page_dir, "## Original heading\n\nWords after the heading."
    )
    page = open_page(browser, url)
    view = open_panel_thread(page, thread)
    part = """async () => {
      const {partOver} = await import('/runtime/records/thread/placement.js');
      const {readAtom} = await import('/runtime/base/state-atom.js');
      const words = [...document.querySelectorAll('.lf-msg-body p')]
        .find((p) => p.textContent.includes('Words after the heading'));
      return partOver(readAtom, words)?.textContent.trim() ?? null;
    }"""
    expect(view.locator("h2")).to_have_text("Original heading")
    assert page.evaluate(part) == "Original heading"
    view.locator(".lf-msg-text").dblclick()
    expect(view.locator(".lf-msg-editor leaf-text")).to_be_focused()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("### Changed heading")
    page.keyboard.press("Shift+Enter")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("Words after the heading.")
    page.keyboard.press("Enter")
    expect(view.locator(".lf-msg-editor")).to_have_count(0)
    expect(view.locator(".lf-edited")).to_have_text("edited")
    told(page)
    expect(view.locator("h3")).to_have_text("Changed heading")
    assert page.evaluate(part) == "Changed heading"


def test_a_control_previews_its_word_and_every_key_that_presses_it(browser, serve):
    """A thread's Resolve shows its symbol, so its preview says its word and, as key
    chips, the keys that press it from where the user is: after a short rest of the
    pointer, at once under the keyboard's focus, and with no tooltip of the platform's
    beside it. `r` presses it from the thread, but the caret in its reply types an r,
    so there it says no key. The preview moves nothing, the pointer can cross onto it
    and read it there, and the next control the pointer reaches says its own at once.
    While it stands, Escape puts it away and does nothing else, so the thread it covers
    stays open; the next Escape leaves it."""
    url = serve(PANEL_PAGE)
    thread = panel_comment(serve.page_dir, "Could the mobile cohort wait a week?")
    page = open_page(clocked(browser), url)
    view = open_panel_thread(page, thread)
    resolve = page.locator(".lf-fp-thread-controls .lf-resolve")
    reply = text_field(page, name="Reply to Could the mobile cohort wait a week?")
    preview = page.locator(PREVIEW)
    expect(resolve).to_be_visible()
    # It writes no title, so the browser shows no tooltip beside the preview.
    assert resolve.get_attribute("title") is None, (
        "the browser's tooltip would show too"
    )
    expect(reply).to_be_focused()
    rendered(page)
    before = page.evaluate(BOXES)

    resolve.hover()
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-preview-word")).to_have_text("Resolve thread")
    expect(preview.locator("kbd.lf-key-badge")).to_have_count(0)
    # And a screen reader hears no key there either.
    assert "r" not in (resolve.get_attribute("aria-keyshortcuts") or "").split()
    rendered(page)
    assert page.evaluate(BOXES) == before, "showing the preview moved the thread"
    page.mouse.move(0, 0)
    expect(preview).to_be_hidden()
    # Out of the reply, on the thread, `r` presses Resolve, and the preview says so.
    page.keyboard.press("Escape")
    expect(reply).not_to_be_focused()
    expect(view).to_be_visible()
    resolve.hover()
    expect(preview.locator("kbd.lf-key-badge")).to_have_text(["r"])
    # The chip's key is the one a screen reader hears it has.
    assert "r" in resolve.get_attribute("aria-keyshortcuts").split()
    tip = preview.bounding_box()
    # The pointer onto the preview keeps it, and reads it there (WCAG 1.4.13).
    page.mouse.move(tip["x"] + tip["width"] / 2, tip["y"] + tip["height"] / 2)
    dwelt(page)
    # A preview put away keeps its words, so only its showing says it stayed.
    assert preview.is_visible(), "the pointer moving onto the preview put it away"
    expect(preview.locator(".lf-preview-word")).to_have_text("Resolve thread")

    close = page.locator(".lf-fp-head .lf-fp-close")
    close.hover()
    expect(preview.locator(".lf-preview-word")).to_have_text(
        close.get_attribute("aria-label")
    )
    page.mouse.move(0, 0)
    expect(preview).to_be_hidden()

    # The keyboard's focus reads it at once, and Escape hides it.
    resolve.focus()
    page.keyboard.press("Shift+Tab")
    page.keyboard.press("Tab")
    expect(resolve).to_be_focused()
    expect(preview.locator("kbd.lf-key-badge")).to_have_text(["r"])
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()
    expect(resolve).to_be_focused()
    expect(view).to_be_visible()
    page.keyboard.press("Escape")
    expect(view).to_be_hidden()


def test_a_passage_entered_by_bold_words_lets_the_link_and_gloss_in_it_preview(
    browser, serve
):
    """A thread's passage that starts in bold words previews as the thread there, and the
    link and the gloss further on in it preview as themselves, since they take the
    pointer, whichever of its pieces the pointer came onto it by. A link that only
    partly overlaps a passage previews as the link on the words they share, however the
    pointer reached them, and the passage's other words as the thread."""
    url = serve(
        leaf_page(
            "Rollout",
            '<p id="marked"><strong id="lead">The rollout starts with</strong> '
            '<a id="linked" href="#destination">a small cohort</a> and uses '
            '<lf-gloss id="gloss">a gate<span popover>Check every gate before '
            "expanding.</span></lf-gloss> before expanding.</p>"
            '<p id="partial">This section keeps <a id="partial-link" '
            'href="#destination">the first group and the remaining group</a> '
            "together.</p>"
            + "<p>More words.</p>"
            * 6
            + '<section id="destination"><h2>Destination details</h2>'
            "<p>The second stage starts once the cohort remains healthy.</p></section>",
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Should we expand this rollout?",
            "anchor": {
                "element": "marked",
                "quote": "The rollout starts with a small cohort and uses a gate",
            },
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "text": "Check the first group only.",
            "anchor": {"element": "partial", "quote": "This section keeps the first"},
        },
    )
    page = open_page(browser, url)
    word = page.locator(PREVIEW).locator(".lf-preview-word")
    rendered(page)

    def onto(selector, words):
        at = page.evaluate(WORDS_AT, [selector, words])
        page.mouse.move(at["x"], at["y"], steps=3)

    page.mouse.move(2, 2)
    onto("#lead", "rollout")
    expect(word).to_have_text("Should we expand this rollout?")
    onto("#linked", "cohort")
    expect(word).to_have_text("Destination details")
    onto("#gloss", "gate")
    expect(word).to_have_text("a gate")
    onto("#lead", "rollout")
    expect(word).to_have_text("Should we expand this rollout?")

    # The card under the first line covers the next one, so it goes first.
    page.mouse.move(2, 2)
    expect(word).to_have_count(0)
    onto("#partial-link", "first")
    expect(word).to_have_text("Destination details")
    onto("#partial", "section")
    expect(word).to_have_text("Check the first group only.")
    onto("#partial-link", "first")
    expect(word).to_have_text("Destination details")
