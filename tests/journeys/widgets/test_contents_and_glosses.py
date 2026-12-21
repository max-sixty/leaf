"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.widgets.test_contents_and_glosses import (
    CHANGED,
    MARKER_OF,
    MARKS_IN_WORDS,
    ROW_BOXES,
    ROW_MARKS,
    contents_page,
)
from in_page import focus
from interact_support import append_command
from playwright.sync_api import expect
from render_harness import (
    CHROME_ROOT,
    clocked,
    dwelt,
    leaf_page,
    open_page,
    preview_parts,
    put_preview_away,
    resized,
    show_changes,
    told,
)

from leaf.source.render_probes import rendered
from leaf_dev.browser import chromium_alone
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_gloss_opens_at_its_phrase_for_pointer_keyboard_and_touch(browser, serve):
    """The explanation is a glance, not a mouse-only tooltip: the phrase previews it to
    a resting pointer and to Tab, which reaches its Explain control, in the face every
    tooltip wears, and a click pins it as the page's card for mouse or
    touch. The preview and the card each stay inside the viewport, Escape puts either
    away, and both the phrase and explanation remain the page's authored words."""
    source = leaf_page(
        "gloss",
        """
<h1>Rollout</h1>
<p style="margin-top: 110vh; text-align: right">
  Start with a
  <lf-gloss id="gloss-path"
    >walking skeleton<span popover>A thin, end-to-end path through the real system.</span></lf-gloss
  >.
</p>
""",
    )
    url = serve(source)
    page = open_page(clocked(browser), url)
    gloss = page.locator("#gloss-path")
    mark = gloss.get_by_role("button", name="Explain “walking skeleton”")
    bubble = page.locator("#gloss-path > .lf-gloss-popover")

    expect(bubble).to_be_hidden()
    affordance = gloss.evaluate(
        """el => {
          const phrase = getComputedStyle(el);
          const mark = el.querySelector('.lf-gloss-mark');
          // The phrase's words are the gloss's text, after the box its drawing stands in.
          const said =
            el.querySelector(':scope > [data-lf-authored="text"]')?.firstChild ??
            [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
          const words = document.createRange();
          words.selectNodeContents(said);
          const tokens = document.createElement('span');
          tokens.style.cssText = 'color: var(--lf-accent)';
          document.body.append(tokens);
          const tokenStyle = getComputedStyle(tokens);
          const accent = tokenStyle.color;
          tokens.remove();
          return {
            accent,
            extraWidth: el.getBoundingClientRect().width - words.getBoundingClientRect().width,
            underline: phrase.textDecorationColor,
            markOpacity: getComputedStyle(mark).opacity,
            markText: mark.textContent,
            markWidth: mark.getBoundingClientRect().width,
            pointer: phrase.cursor,
          };
        }"""
    )
    assert affordance["markText"] == ""
    assert affordance["markWidth"] == 1
    assert affordance["markOpacity"] == "0"
    assert affordance["pointer"] == "help"
    assert affordance["extraWidth"] == pytest.approx(0, abs=1)
    assert affordance["underline"] == affordance["accent"]
    preview = page.locator(".lf-preview")
    words = "A thin, end-to-end path through the real system."
    assert mark.evaluate(
        """button => button.ariaDescribedByElements?.[0] ===
          button.closest("lf-gloss").querySelector(":scope > .lf-gloss-popover")"""
    )
    gloss.hover()
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-preview-word")).to_have_text("walking skeleton")
    expect(preview.locator(".lf-preview-detail")).to_have_text(words)
    expect(bubble).to_be_hidden()
    rect = preview.evaluate("el => el.getBoundingClientRect().toJSON()")
    viewport = page.evaluate("() => ({ width: innerWidth, height: innerHeight })")
    assert rect["left"] >= 0 and rect["right"] <= viewport["width"]
    assert rect["top"] >= 0 and rect["bottom"] <= viewport["height"]
    # The pointer can move from the phrase onto its explanation, which stays (WCAG
    # 1.4.13), and leaving both puts it away.
    face = preview.locator(".lf-preview-face").bounding_box()
    page.mouse.move(
        face["x"] + face["width"] / 2, face["y"] + face["height"] / 2, steps=40
    )
    # Past the wait after which leaving the phrase alone would put it away.
    dwelt(page)
    expect(preview).to_be_visible()
    page.mouse.move(0, 0)
    expect(preview).to_be_hidden()
    gloss.hover()
    expect(preview).to_be_visible()
    # WCAG's hover-content route: Escape dismisses it without the pointer moving or
    # focus going to a control the user never used.
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()

    # A press pins the page's card, which the phrase's preview no longer covers.
    # Auto popovers light-dismiss on a press outside the card. The phrase is outside
    # the card too, so the click that pins must reconcile the browser's just-closed
    # popover with the widget state before the pointer leaves.
    gloss.click(position={"x": 20, "y": 8})
    page.mouse.move(0, 0)
    expect(bubble).to_be_visible()
    expect(bubble).to_have_text(words)
    rect = bubble.evaluate("el => el.getBoundingClientRect().toJSON()")
    assert rect["left"] >= 0 and rect["right"] <= viewport["width"]
    assert rect["top"] >= 0 and rect["bottom"] <= viewport["height"]
    gloss.hover()
    expect(preview).to_be_hidden()
    gloss.click(position={"x": 20, "y": 8})
    expect(bubble).to_be_hidden()
    expect(mark).to_have_attribute("aria-expanded", "false")
    gloss.click(position={"x": 20, "y": 8})
    expect(bubble).to_be_visible()
    page.locator("h1").click()
    expect(bubble).to_be_hidden()

    page.mouse.move(0, 0)
    focus.release_focus(page)
    page.keyboard.press("Tab")
    expect(mark).to_be_focused()
    expect(preview.locator(".lf-preview-detail")).to_have_text(words)
    expect(bubble).to_be_hidden()
    expect(gloss).to_have_css("outline-style", "solid")
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()

    # Enter pins the card while the phrase's words stand selected: a press from the
    # keyboard ends no selection, so the selected words don't refuse it.
    gloss.evaluate(
        """el => {
          // The phrase's words are the gloss's text, after the box its drawing stands in.
          const said =
            el.querySelector(':scope > [data-lf-authored="text"]')?.firstChild ??
            [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
          const words = document.createRange();
          words.selectNodeContents(said);
          getSelection().removeAllRanges();
          getSelection().addRange(words);
        }"""
    )
    expect(mark).to_be_focused()
    page.keyboard.press("Enter")
    expect(bubble).to_be_visible()
    page.keyboard.press("Escape")
    expect(bubble).to_be_hidden()

    assert (
        gloss.evaluate(
            """el => (
              el.querySelector(':scope > [data-lf-authored="text"]')?.firstChild ??
              [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim())
            ).data.trim()"""
        )
        == "walking skeleton"
    )
    page.close()

    # A real touch context, not a mouse click standing in for one: the tap pins the
    # explanation without a hover state, and a tap elsewhere light-dismisses it.
    context = browser.new_context(
        viewport={"width": 420, "height": 900}, has_touch=True
    )
    touch = open_page(browser, url, context=context)
    # Playwright's Firefox tap on words a widget draws in a `display: contents` span
    # gives no click, where a real touch in Firefox does (#10214).
    chromium_alone(touch, "Playwright's Firefox tap on a gloss's words gives no click")
    touch_gloss = touch.locator("#gloss-path")
    touch_bubble = touch_gloss.locator(":scope > .lf-gloss-popover")
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_visible()
    pop = touch_bubble.bounding_box()
    assert pop["x"] >= 11 and pop["x"] + pop["width"] <= 409, pop
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_hidden()
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_visible()
    touch.locator("h1").tap()
    expect(touch_bubble).to_be_hidden()


@pytest.mark.watch_shifts
def test_page_search_marks_matching_contents_sections_and_tracks_the_active_match(
    browser, serve
):
    """Opening page search publishes live matches through `PageSearch`, so `lf-toc`
    marks every section holding a match on its spine or rule, distinguishes the active
    match's section, previews each section's match count, and clears cleanly on close
    without moving any row."""
    sections = (
        '<p id="intro">Lead with copper once.</p>'
        '<section id="s1"><h2>First</h2>'
        f"<p>Copper in first. {'Spacer. ' * 70}Copper again in first.</p></section>"
        '<section id="s2"><h2>Second</h2>'
        f"<p>No hit here. {'Spacer. ' * 70}</p></section>"
        '<section id="s3"><h2>Third</h2>'
        f"<p>Copper in third. {'Spacer. ' * 70}</p></section>"
    )
    page = open_page(
        browser, serve(contents_page("search toc", f"<h1>Title</h1>{sections}"))
    )
    resized(page, 1440, 900)
    rendered(page)

    toc = page.locator("#contents")
    markers = toc.locator(".lf-toc-marker")
    expect(markers).to_have_count(4)

    page.keyboard.press("/")
    field = page.get_by_role("searchbox", name="Search page text")
    expect(field).to_be_visible()
    field.fill("copper")
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 4")

    # Start row holds match 1 (active), First holds 2 matches, Second none, Third 1.
    expect(markers.nth(0)).to_have_attribute("data-lf-toc-match", "active")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(2)).not_to_have_attribute("data-lf-toc-match", re.compile(".*"))
    expect(markers.nth(3)).to_have_attribute("data-lf-toc-match", "match")

    stretch_colors = markers.evaluate_all(
        """nodes => nodes.map(node => getComputedStyle(node, '::after').backgroundColor)"""
    )
    assert stretch_colors[0] != stretch_colors[1], stretch_colors
    assert stretch_colors[1] == stretch_colors[3], stretch_colors
    assert stretch_colors[2] in ("rgba(0, 0, 0, 0)", "transparent"), stretch_colors

    # Previewing a matching section reports its match count.
    toc.locator(".lf-toc-start a").focus()
    expect(toc.locator(".lf-toc-labels")).to_have_css("opacity", "1")
    assert preview_parts(toc.get_by_role("link", name="First", exact=True)) == [
        "2 matches"
    ]
    assert preview_parts(toc.get_by_role("link", name="Third", exact=True)) == [
        "1 match"
    ]
    focus.release_focus(page)

    # Stepping with Tab moves the active stretch onto First, stays on First for match 3,
    # and moves to Third on match 4.
    field.focus()
    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("2 of 4")
    expect(markers.nth(0)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "active")

    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("3 of 4")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "active")

    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("4 of 4")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(3)).to_have_attribute("data-lf-toc-match", "active")

    # Closing search clears every search stretch from lf-toc.
    page.keyboard.press("Escape")
    expect(field).not_to_be_visible()
    expect(toc.locator("[data-lf-toc-match]")).to_have_count(0)


def test_each_contents_row_marks_where_its_section_s_threads_on_me_and_changes_stand(
    browser, serve
):
    """The runbook fixture holds open threads on its lede and under four headings, a
    resolved one under a fifth, a question waiting on the user in two sections, and an
    earlier version. Each row of its contents wears one mark for its section, an On Me
    item outranking a thread: a halo round its marker on the map's spine, a haloed dot
    on the column outline's rule. Its link previews how many of each, which a screen
    reader hears where Tab lands on it; what stands before the first section is the map's title row's, and in the column,
    whose disclosure leaves that row out, its open toggle's. A thread arriving marks its
    section; the changes view draws each changed section as its stretch of the spine or
    the rule. No mark moves a row or stands among its words."""
    page = open_page(
        clocked(browser),
        serve(named_source("contents-map")),
    )
    toc = page.locator("lf-toc")
    toggle = toc.locator(".lf-toc-toggle")
    held = {
        "Record the baseline": "thread",
        "Create the new credentials": "thread",
        "Switch the services": "on-me",
        "Ledger": "thread",
        "Retire the old password": "on-me",
    }
    # The title row is where the reader is, so the map fills its marker, and its thread
    # stays on the row for the preview.
    expect(toc.locator(".lf-toc-start")).to_have_attribute("data-lf-toc-mark", "thread")
    assert toc.evaluate(ROW_MARKS) == held
    rendered(page)
    assert toc.evaluate(MARKS_IN_WORDS) == []
    boxes = toc.evaluate(ROW_BOXES)

    # A row's preview says its counts alone, which a screen reader hears after the
    # link's name, since the link's words already say the section.
    ledger = toc.get_by_role("link", name="Ledger")
    assert preview_parts(ledger, route="focus") == ["2 threads"]
    assert ledger.evaluate(
        "(link) => (link.ariaDescribedByElements ?? []).map((tip) => tip.textContent)"
    ) == ["2 threads"]
    page.keyboard.press("Escape")
    # A row with nothing to count previews nothing past the words it shows.
    page.mouse.move(2, 2)
    access = toc.get_by_role("link", name="Confirm access")
    access_box = access.bounding_box()
    assert access_box is not None
    # The map reveals the label from its spine.
    page.mouse.move(access_box["x"] + 4, access_box["y"] + 4)
    access.hover()
    # The page's clock runs past the rest a pointer's preview waits for.
    dwelt(page)
    expect(page.locator(".lf-preview")).to_be_hidden()

    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 2,
            "text": "Who grants the vault access?",
            "anchor": {"element": "rotation-access"},
        },
    )
    told(page)
    expect(toc.locator("li", has_text="Confirm access")).to_have_attribute(
        "data-lf-toc-mark", "thread"
    )
    assert toc.evaluate(ROW_MARKS) == {**held, "Confirm access": "thread"}
    show_changes(page)
    expect(toc.locator(":not(.lf-toc-marker)[data-lf-toc-changed]")).to_have_count(3)
    rendered(page)
    assert toc.evaluate(ROW_BOXES) == boxes, "a mark moved the map"
    verify = toc.locator("li", has_text="Verify")
    assert verify.evaluate(CHANGED)
    # Versions hands focus to the Leaf icon as its Compare closes it; back on the
    # map's row, the map stands open under the pointer again.
    toc.get_by_role("link", name="Ledger").focus()
    assert preview_parts(toc.get_by_role("link", name="Switch the services")) == [
        "1 waiting on me · 1 thread · 1 change"
    ]
    # A changed stretch is a change mark, so hiding annotations hides it, as it hides
    # the change's bar in the margin (toc.css).
    focus.release_focus(page)
    chrome = page.locator(CHROME_ROOT)
    face = (
        "(row) => getComputedStyle((" + MARKER_OF + ")(row), '::after').backgroundColor"
    )
    drawn = verify.evaluate(face)
    assert drawn != "rgba(0, 0, 0, 0)"
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(chrome).to_have_attribute("data-lf-annotations-hidden", "")
    assert verify.evaluate(face) == "rgba(0, 0, 0, 0)"
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(chrome).not_to_have_attribute("data-lf-annotations-hidden", re.compile(".*"))
    assert verify.evaluate(face) == drawn

    # On a narrow window, the outline the reader opens marks the same sections in the
    # gutter beside its rule, the changed ones on the rule.
    focus.release_focus(page)
    resized(page, 700, 900)
    rendered(page)
    expect(toc.locator("details")).not_to_have_attribute("open", "")
    expect(toggle.locator(".lf-toc-mark")).to_be_hidden()
    expect(toggle.locator(".lf-toc-start-says")).to_be_hidden()
    toggle.click()
    expect(toc.locator("details")).to_have_attribute("open", "")
    rendered(page)
    assert toc.evaluate(ROW_MARKS) == {**held, "Confirm access": "thread"}
    expect(toggle).to_have_attribute("data-lf-toc-mark", "thread")
    expect(toggle.locator(".lf-toc-mark")).to_be_visible()
    assert toc.evaluate(MARKS_IN_WORDS) == []
    assert verify.evaluate(CHANGED)
    # It says what stands before the first section, where every reader sees it.
    expect(toggle.locator(".lf-toc-start-says")).to_have_text("· 1 thread")
    assert preview_parts(toc.get_by_role("link", name="Verify"), route="focus") == [
        "1 change"
    ]
    put_preview_away(page)
    with_changes = toc.evaluate(ROW_BOXES)
    show_changes(page)
    expect(toc.locator("[data-lf-toc-changed]")).to_have_count(0)
    rendered(page)
    assert toc.evaluate(ROW_BOXES) == with_changes, "a mark moved the outline"
