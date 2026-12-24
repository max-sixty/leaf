"""The passing words the panel says: news from the user's own act takes the seat from
background news, which comes back once the user's has passed."""

import re
from urllib.parse import urlsplit

import pytest
from browser.threads import open_panel_thread
from in_page import notices, thread_reading
from playwright.sync_api import expect
from render_cases_interaction import serve_questions
from render_cases_navigation import NOTED_PAGE
from render_harness import (
    expect_panel_says,
    open_page,
    panel_field,
)

from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import PANEL_THREAD

pytestmark = pytest.mark.shifts_unsurveyed


def test_user_news_interrupts_and_then_restores_background_news(browser, serve):
    """User news takes the panel's seat for passing words over background news, which
    comes back after it without being announced twice; the live region is retained
    through every change, and the user stays where they stood."""
    page = open_page(browser, serve(NOTED_PAGE))
    page.locator(".lf-fp-leaf").focus()
    page.evaluate(
        """() => {
          window.__lfStatusNodes = {'.lf-live': document.querySelector('.lf-live')};
          window.__lfNoticeFocus = document.activeElement;
          window.__lfLiveChanges = [];
          new MutationObserver(() => {
            const words = document.querySelector('.lf-live').textContent;
            if (words) window.__lfLiveChanges.push(words);
          }).observe(document.querySelector('.lf-live'), {
            childList: true,
            subtree: true,
          });
        }"""
    )
    notices.say_in_background(page, "Agent replied — open Threads")
    live = page.locator(".lf-live")
    notice = panel_field(page)
    expect(live).to_have_text("Agent replied — open Threads")
    # The placeholder ends with Comment, and the key that enters the field where keys
    # are shown.
    expect(notice).to_have_attribute(
        "placeholder", re.compile(r"^Agent replied — open Threads · Comment…( c)?$")
    )
    rendered(page)
    assert page.evaluate(
        """() => Object.entries(window.__lfStatusNodes).every(
          ([selector, node]) => document.querySelector(selector) === node
        )"""
    ), "a shared repaint replaced the retained live region"

    notices.say(page, "Saved")
    expect(live).to_have_text("Saved")
    expect(notice).to_have_attribute(
        "placeholder", re.compile(r"^Saved · Comment…( c)?$")
    )
    expect(notice).to_have_attribute(
        "placeholder", re.compile(r"^Agent replied — open Threads · Comment…( c)?$")
    )
    assert (
        page.evaluate(
            "() => window.__lfLiveChanges.filter("
            "words => words === 'Agent replied — open Threads').length"
        )
        == 1
    ), "restoring background news announced it again"
    # Go-to takes the seat, so the background news gives way to the sequence's word.
    page.keyboard.press("g")
    expect_panel_says(page, "Agent replied — open Threads", says=False)
    assert page.evaluate(
        """() => Object.entries(window.__lfStatusNodes).every(
          ([selector, node]) => document.querySelector(selector) === node
        ) && document.activeElement === window.__lfNoticeFocus"""
    ), "notice transitions replaced the live region or moved the user"


def test_blurring_the_page_removes_live_key_hints_and_restores_them_on_focus(
    browser, serve
):
    """When focus leaves a Leaf document (such as clicking into another pane beside an
    embedded page), live key hints disappear because those keys no longer reach the page,
    without shifting layout or reshuffling menu groups, and return when focus comes back."""
    leaf_url = serve_questions(serve, anchored=[("refill-now", "camera says so")])
    origin = f"{urlsplit(leaf_url).scheme}://{urlsplit(leaf_url).netloc}"
    page = browser.new_page(viewport={"width": 1600, "height": 900})
    page.route(
        f"{origin}/__two_pane__",
        lambda route: route.fulfill(
            content_type="text/html",
            body=f"""<!doctype html>
<html>
<head>
<style>
  html {{ margin: 0; height: 100%; }}
  body {{ margin: 0; height: 100%; width: 100%; display: flex; }}
  #left {{ width: 280px; flex: none; padding: 16px; }}
  #right {{ flex: 1; min-width: 0; border: 0; height: 100%; }}
</style>
</head>
<body>
  <div id="left"><input id="chat" placeholder="Chat" autofocus></div>
  <iframe id="right" src="{leaf_url}"></iframe>
</body>
</html>""",
        ),
    )
    page.goto(f"{origin}/__two_pane__")
    chat = page.locator("#chat")
    frame = page.frame_locator("#right")
    leaf = page.locator("#right").element_handle().content_frame()
    wait_until_ready(leaf)

    # Focus starts outside the embedded Leaf document: no live key hints show, while the
    # external Next question pointer control stays clickable without its key badge.
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next question")
    expect(frame.locator(".lf-fp-field .lf-key-badge:visible")).to_have_count(0)

    # Focusing the Leaf document restores `Next question [q]`, card `Reply… [c]`, and
    # option digits.
    frame.locator("h1").click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("q")

    page.keyboard.press("t")
    card = frame.locator(".lf-margin-preview").first
    expect(card).to_be_visible()
    expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).to_have_text("c")
    before = leaf.evaluate(
        """() => {
          const panel = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          const reply = document.querySelector('.lf-margin-preview leaf-text').getBoundingClientRect();
          return [panel.top, panel.height, card.top, card.height, reply.top, reply.height];
        }"""
    )

    # Blurring into the left pane removes key badges (`[q]` and card `[c]`) with zero
    # shift while keeping the clickable Next question button visible, and dims the
    # floating panel's Leaf icon at rest (full again when open).
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    panel = frame.locator(".lf-floating-panel")
    mark = panel.locator(".lf-fp-leaf > svg")
    expect(panel).to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "0.7")
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next question")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_count(0)
    expect(card.locator(".lf-key-badge:visible")).to_have_count(0)
    expect(card.locator("leaf-text")).to_have_attribute("placeholder", "Reply…")
    after = leaf.evaluate(
        """() => {
          const panel = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
          const reply = document.querySelector('.lf-margin-preview leaf-text').getBoundingClientRect();
          return [panel.top, panel.height, card.top, card.height, reply.top, reply.height];
        }"""
    )
    assert after == before, f"blur shifted geometry: {before} -> {after}"

    # Caret inside a reply box clears the field-end press; clicking into the sibling pane
    # moves focus out of the reply box and leaves Next question clickable without its
    # key cap.
    card.locator("leaf-text").click()
    expect(panel).not_to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "1")
    expect(card.locator(".lf-compose-placeholder > .lf-key-badge")).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press")).to_have_count(0)
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(card.locator(".lf-key-badge:visible")).to_have_count(0)
    expect(
        frame.locator(".lf-fp-field .lf-compose-press .lf-compose-press-word")
    ).to_have_text("Next question")
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_count(0)

    # An option's digit hides on blur and returns on focus.
    frame.locator("h1").click()
    page.keyboard.press("q")
    option_badges = frame.locator(
        "#live-question lf-option .lf-key-badge[data-lf-key-for]:visible"
    )
    expect(option_badges.first).to_be_visible()
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(option_badges).to_have_count(0)
    frame.locator("#live-question .lf-pick").first.click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(option_badges.first).to_be_visible()

    # Armed Go-to disarms on blur.
    frame.locator("h1").click()
    page.keyboard.press("g")
    expect(frame.locator(".lf-go-to-hints .lf-key-hint").first).to_be_visible()
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(frame.locator(".lf-go-to-hints .lf-key-hint")).to_have_count(0)

    # Select mode (`s`) stays open across blur while hiding its hint chips and `Close [esc]`,
    # and restores both when focus returns.
    frame.locator("h1").click()
    page.keyboard.press("s")
    expect(frame.locator(".lf-select-mode-hint").first).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("esc")
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(frame.locator(".lf-select-mode-hint")).to_have_count(0)
    expect(frame.locator(".lf-fp-field .lf-compose-press")).to_have_count(0)
    frame.locator(".lf-fp-mode").click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(frame.locator(".lf-select-mode-hint").first).to_be_visible()
    expect(frame.locator(".lf-fp-field .lf-compose-press kbd")).to_have_text("esc")
    page.keyboard.press("Escape")
    expect(frame.locator(".lf-select-mode-hint")).to_have_count(0)

    # Open panel thread reply box keeps its "Reply…" prompt on blur without `[c]`,
    # and restores `[c]` when focus returns.
    open_panel_thread(leaf, thread_reading.thread_ids(leaf)[0])
    page.keyboard.press("Escape")
    panel_reply = frame.locator('.lf-fp-field leaf-text[name="reply"]')
    expect(panel_reply).to_have_attribute("placeholder", re.compile(r"Reply… c$"))
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(panel_reply).to_have_attribute("placeholder", "Reply…")
    expect(frame.locator(".lf-fp-field .lf-key-badge:visible")).to_have_count(0)
    frame.locator(PANEL_THREAD).click()
    leaf.wait_for_function("() => document.hasFocus()")
    expect(panel_reply).to_have_attribute("placeholder", re.compile(r"Reply… c$"))
    page.keyboard.press("Escape")

    # Hovering a control while blurred shows its preview without key chips.
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    leaf_btn = frame.locator(".lf-fp-leaf")
    leaf_btn.hover()
    preview = frame.locator(".lf-preview:popover-open")
    expect(preview).to_be_visible()
    expect(preview.locator("kbd.lf-key-badge")).to_have_count(0)

    # Menu shortcuts hide on blur without reshuffling rows between groups.
    leaf_btn.click()
    frame.locator(".lf-fp-tab").first.click()
    menu = frame.locator(".lf-fp-view")
    expect(menu.locator("kbd.lf-key-badge").first).to_be_visible()
    focused_rows = menu.locator("[data-lf-row]").evaluate_all(
        "rows => rows.map(row => row.getAttribute('data-lf-row'))"
    )
    chat.click()
    leaf.wait_for_function("() => !document.hasFocus()")
    expect(panel).to_have_attribute("data-lf-unfocused", "")
    expect(mark).to_have_css("opacity", "1")
    expect(menu.locator("kbd.lf-key-badge")).to_have_count(0)
    blurred_rows = menu.locator("[data-lf-row]").evaluate_all(
        "rows => rows.map(row => row.getAttribute('data-lf-row'))"
    )
    assert blurred_rows == focused_rows
