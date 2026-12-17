"""`<lf-panel-trigger>`: page-owned seat for Leaf's floating panel trigger."""

import re
from pathlib import Path

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import LONG_PAGE, leaf_page, open_page, panel_view, told, write

from leaf.pages import exporting as exporting_model
from leaf.source.render_checks import rendered
from leaf_dev.panel_paint import settled

FIXTURE = (
    Path(__file__).resolve().parents[1] / "fixtures" / "pages" / "panel-trigger.html"
).read_text(encoding="utf-8")

# Add a responsive hide rule and child iframe so hiding the rail during editing mirrors a
# real breakpoint resize without triggering `onPressAway` or `shift_watch.js`.
RAIL_PAGE_WITH_TOGGLE = FIXTURE.replace(
    "</style>",
    "  @media (max-width: 700px) { .pt-rail { display: none; } .pt-body { margin-inline-start: 0; } }\n"
    "</style>",
).replace(
    "</main>",
    '  <iframe id="child-frame" title="Child workspace" '
    'srcdoc="<button id=inside type=button>Child action</button>" '
    'style="display:block;width:320px;height:120px;margin-top:16px"></iframe>\n'
    "</main>",
)

TOP_PAGE = leaf_page(
    "panel-trigger-top",
    """<header id="top-bar" style="position:fixed;inset-block-start:66px;inset-inline:0;display:flex;justify-content:flex-end;padding-inline:12px">
  <lf-panel-trigger id="pt-seat"></lf-panel-trigger>
</header>
<main><h1 id="title">Header trigger</h1><p id="intro">Panel opens below.</p></main>""",
)

INFLOW_HEADER_PAGE = leaf_page(
    "panel-trigger-inflow",
    """<header style="display:flex;justify-content:flex-end;padding:8px 12px">
  <lf-panel-trigger id="pt-seat"></lf-panel-trigger>
</header>
<main style="min-height:2400px">
  <h1 id="title">Scrolling header</h1>
  <p id="intro">Scroll past the header to verify viewport fallback.</p>
</main>""",
)


def test_panel_trigger_seats_leaf_toggles_cleanly_and_isolates_chrome_rest(
    browser, serve
):
    """A page with `<lf-panel-trigger>` starts folded onto the seat even when the shared
    `lf-chrome-rest` preference is `"row"`, overlays `.lf-fp-leaf` with no overhang and no
    card shadow, mirrors `:state(open)`, keeps `.lf-fp-leaf` pinned while the panel opens
    and closes, exposes `"Close"` while unfolded, returns focus to the page on `c` then a
    single `Escape`, preserves typed drafts, dismisses on clicking inside a child iframe,
    and leaves `lf-chrome-rest` untouched."""
    url = serve(RAIL_PAGE_WITH_TOGGLE)
    page = open_page(browser, url)
    page.evaluate("() => localStorage.setItem('lf-chrome-rest', '\"row\"')")
    page.reload()
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    seat = page.locator("#pt-seat")
    card = page.locator(".lf-fp-card")

    expect(panel).to_have_attribute("data-lf-anchored", "")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(leaf).to_have_attribute("aria-expanded", "false")
    assert not seat.evaluate("el => el.matches(':state(open)')")
    assert card.evaluate("el => getComputedStyle(el).boxShadow") == "none"

    seat_box = seat.bounding_box()
    leaf_box = leaf.bounding_box()
    assert seat_box and leaf_box
    for key in ("x", "y", "width", "height"):
        assert leaf_box[key] == pytest.approx(seat_box[key], abs=1.0), (
            key,
            leaf_box,
            seat_box,
        )

    # One click opens Menu directly above the seat, and the leaf stays pinned inside it.
    leaf.click()
    expect(panel).to_have_attribute("data-lf-open", "menu")
    expect(leaf).to_have_attribute("aria-expanded", "true")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Close\b"))
    expect(page.locator(panel_view("menu"))).to_be_visible()
    settled(page)
    assert seat.evaluate("el => el.matches(':state(open)')")
    open_card = card.bounding_box()
    open_leaf = leaf.bounding_box()
    assert open_card and open_leaf
    assert open_card["y"] + open_card["height"] <= seat_box["y"]
    assert open_leaf["x"] == pytest.approx(seat_box["x"], abs=1.0)
    assert open_leaf["y"] == pytest.approx(seat_box["y"], abs=1.0)

    # Clicking the pinned leaf again collapses straight back to the seat.
    leaf.click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(leaf).to_be_focused()
    assert not seat.evaluate("el => el.matches(':state(open)')")

    # Unfolding with `.` advertises "Close" on the leaf instead of the next door.
    page.locator("#pt-intro").click()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Close\b"))
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # `c` opens the comment field; one Escape collapses it, keeps words, and returns
    # focus to the page rather than stranding it on `.lf-fp-leaf`.
    page.locator("#pt-intro").click()
    page.keyboard.press("c")
    editor = page.locator(".lf-fp-field leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Keep this draft safe")
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(leaf).not_to_be_focused()

    # Reopening keeps the draft; clicking inside a child iframe dismisses the popped row.
    page.locator("#pt-intro").click()
    page.keyboard.press("c")
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.value") == "Keep this draft safe"
    page.frame_locator("#child-frame").locator("#inside").click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Draw mode (`w`) keeps the row visible; pressing `.` must not claim it folded.
    page.locator("#pt-intro").click()
    page.keyboard.press("w")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Page menu\b"))
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    assert "Folded" not in (
        page.locator(".lf-chrome [aria-live]").first.text_content() or ""
    )
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Opening/closing never overwrote the shared `lf-chrome-rest` preference.
    assert page.evaluate("() => localStorage.getItem('lf-chrome-rest')") == '"row"'


def test_panel_trigger_flips_below_wrapped_header_and_clamps_height(browser, serve):
    """A trigger seated below a narrow top strip (such as a wrapped header at y=66) flips
    below instead of crushing Threads into the top strip, and stays inside the viewport."""
    url = serve(TOP_PAGE)
    for i in range(25):
        panel_comment(serve.page_dir, f"Long thread item number {i}", author="agent")
    page = open_page(browser, url)
    page.set_viewport_size({"width": 560, "height": 760})
    seat = page.locator("#pt-seat")
    leaf = page.locator(".lf-fp-leaf")
    card = page.locator(".lf-fp-card")
    threads_view = page.locator(panel_view("threads"))

    leaf.click()
    expect(threads_view).to_be_visible()
    settled(page)
    seat_box = seat.bounding_box()
    card_box = card.bounding_box()
    view_box = threads_view.bounding_box()
    assert seat_box and card_box and view_box
    assert card_box["y"] >= seat_box["y"] + seat_box["height"]
    assert card_box["y"] + card_box["height"] <= 760
    assert view_box["height"] > 200


def test_panel_trigger_falls_back_on_hide_and_scroll_and_keeps_editor(browser, serve):
    """Hiding a trigger's container restores ordinary placement while keeping an active
    comment editor open and focused even when `lf-chrome-rest` is `"mark"`; scrolling a
    non-sticky header off-screen falls back into the viewport instead of following it."""
    url = serve(RAIL_PAGE_WITH_TOGGLE)
    page = open_page(browser, url)
    page.evaluate("() => localStorage.setItem('lf-chrome-rest', '\"mark\"')")
    page.reload()
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    card = page.locator(".lf-fp-card")
    editor = page.locator(".lf-fp-field leaf-text")

    page.locator("#pt-intro").click()
    page.keyboard.press("c")
    expect(editor).to_be_focused()
    write(editor, "Survives resize")

    # Resizing across the breakpoint hides the rail while keeping the open editor focused
    # and visible instead of collapsing to the corner tile.
    page.set_viewport_size({"width": 640, "height": 720})
    rendered(page)
    expect(panel).not_to_have_attribute("data-lf-anchored", "")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(editor).to_be_visible()
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.value") == "Survives resize"
    assert card.evaluate("el => getComputedStyle(el).boxShadow") != "none"

    page.set_viewport_size({"width": 1280, "height": 720})
    rendered(page)
    expect(panel).to_have_attribute("data-lf-anchored", "")
    assert leaf.bounding_box()["x"] < 300

    # Scrolling a non-sticky header past the viewport top falls back inside the viewport.
    scroll_url = serve(INFLOW_HEADER_PAGE)
    scroll_page = open_page(browser, scroll_url)
    s_panel = scroll_page.locator(".lf-floating-panel")
    s_leaf = scroll_page.locator(".lf-fp-leaf")
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    scroll_page.mouse.move(400, 300)
    scroll_page.mouse.wheel(0, 1000)
    rendered(scroll_page)
    expect(s_panel).not_to_have_attribute("data-lf-anchored", "")
    vh = scroll_page.evaluate("() => window.innerHeight")
    box = s_leaf.bounding_box()
    assert box and 0 <= box["y"] < vh

    scroll_page.mouse.wheel(0, -1000)
    rendered(scroll_page)
    expect(s_panel).to_have_attribute("data-lf-anchored", "")

    # Opening `c` while unanchored, then scrolling back to the seat, keeps the editor open
    # and focused instead of folding it away.
    scroll_page.evaluate("() => localStorage.setItem('lf-chrome-rest', '\"mark\"')")
    scroll_page.reload()
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    scroll_page.mouse.move(400, 300)
    scroll_page.mouse.wheel(0, 1000)
    rendered(scroll_page)
    expect(s_panel).not_to_have_attribute("data-lf-anchored", "")
    s_editor = scroll_page.locator(".lf-fp-field leaf-text")
    scroll_page.keyboard.press("c")
    expect(s_editor).to_be_focused()
    write(s_editor, "Opened offscreen")
    scroll_page.mouse.wheel(0, -1000)
    rendered(scroll_page)
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    expect(s_panel).to_have_attribute("data-lf-rest", "row")
    expect(s_editor).to_be_focused()
    assert s_editor.evaluate("el => el.value") == "Opened offscreen"

    # Conversely, dismissing an anchored editor after scrolling the seat away keeps
    # visible typed words on screen when scrolling back (scroll never hides a draft),
    # while an empty dismissed field stays folded instead of popping back open.
    scroll_page.mouse.wheel(0, 1000)
    rendered(scroll_page)
    expect(s_panel).not_to_have_attribute("data-lf-anchored", "")
    scroll_page.keyboard.press("Escape")
    scroll_page.mouse.wheel(0, -1000)
    rendered(scroll_page)
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    expect(s_panel).to_have_attribute("data-lf-rest", "row")
    expect(s_editor).to_be_visible()

    scroll_page.keyboard.press("c")
    write(s_editor, "")
    scroll_page.mouse.wheel(0, 1000)
    rendered(scroll_page)
    expect(s_panel).not_to_have_attribute("data-lf-anchored", "")
    scroll_page.keyboard.press("Escape")
    scroll_page.mouse.wheel(0, -1000)
    rendered(scroll_page)
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    expect(s_panel).to_have_attribute("data-lf-rest", "mark")


def test_panel_trigger_ignores_rendered_reply_trigger(browser, serve):
    """A `<lf-panel-trigger>` rendered inside an agent message stays hidden in the DOM
    and never anchors the page's panel."""
    plain_url = serve(LONG_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-reply-trigger",
            "author": "agent",
            "revision": 1,
            "title": "Trigger inside reply",
            "text": 'Ignore <lf-panel-trigger id="in-reply"></lf-panel-trigger> here.',
        },
    )
    plain = open_page(browser, plain_url)
    plain.locator(".lf-fp-leaf").click()
    expect(plain.locator(panel_view("threads"))).to_be_visible()
    plain.get_by_text("Trigger inside reply").click()
    expect(plain.locator(panel_view("thread"))).to_be_visible()
    told(plain)
    reply_trigger = plain.locator(".lf-msg-body lf-panel-trigger")
    expect(reply_trigger).to_have_count(1)
    expect(reply_trigger).to_be_hidden()
    assert reply_trigger.evaluate("el => getComputedStyle(el).anchorName") == "none"
    expect(plain.locator(".lf-floating-panel")).not_to_have_attribute(
        "data-lf-anchored", ""
    )


def test_panel_trigger_is_stripped_from_static_export(serve, tmp_path):
    """Static exports drop `<lf-panel-trigger>` beside Leaf's own chrome."""
    serve(FIXTURE)
    out = tmp_path / "static.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    assert "<lf-panel-trigger" not in out.read_text(encoding="utf-8")
