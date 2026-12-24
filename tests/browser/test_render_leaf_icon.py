"""`<lf-leaf-icon>`: page-owned seat for the floating panel's Leaf icon."""

import re
from contextlib import contextmanager
from pathlib import Path

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_cases_layout import solid_png
from render_harness import (
    LONG_PAGE,
    ROW_STANDS,
    clocked,
    go_to_versions,
    hide_and_show,
    leaf_page,
    open_page,
    panel_settled,
    panel_view,
    prefer_rest,
    preferred_rest,
    sending,
    told,
    write,
)

from browser.threads import paste_image
from leaf.pages import exporting as exporting_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import open_menu
from leaf_dev.in_page import raised_errors
from leaf_dev.panel_paint import settled

FIXTURE = (
    Path(__file__).resolve().parents[1] / "fixtures" / "pages" / "leaf-icon.html"
).read_text(encoding="utf-8")

# Add a responsive hide rule so hiding the rail during editing mirrors a real breakpoint
# resize without triggering `onPressAway` or `shift_watch.js`.
RAIL_PAGE_WITH_TOGGLE = FIXTURE.replace(
    "</style>",
    "  @media (max-width: 700px) { .icon-rail { display: none; } .icon-body { margin-inline-start: 0; } }\n"
    "</style>",
)

TOP_PAGE = leaf_page(
    "leaf-icon-top",
    """<header id="top-bar" style="position:fixed;inset-block-start:66px;inset-inline:0;display:flex;justify-content:flex-end;padding-inline:12px">
  <lf-leaf-icon id="icon-seat"></lf-leaf-icon>
</header>
<main><h1 id="title">Leaf icon in a header</h1><p id="intro">Panel opens below.</p></main>""",
)

INFLOW_HEADER_PAGE = leaf_page(
    "leaf-icon-inflow",
    """<header style="display:flex;justify-content:flex-end;padding:8px 12px">
  <lf-leaf-icon id="icon-seat"></lf-leaf-icon>
</header>
<main style="min-height:2400px">
  <h1 id="title">Scrolling header</h1>
  <p id="intro">Scroll past the header to verify viewport fallback.</p>
</main>""",
)

# A Leaf icon above the middle of the window, with a strip over it that a short box
# fits in and a long one doesn't.
MIDDLE_PAGE = leaf_page(
    "leaf-icon-middle",
    """<div style="position:fixed;inset-block-start:280px;inset-inline-start:24px">
  <lf-leaf-icon id="icon-seat"></lf-leaf-icon>
</div>
<main style="margin-inline-start:40vw"><h1 id="title">Leaf icon in a pane</h1>
<p id="intro">The panel stands on the side with more of the window.</p></main>""",
)


def test_leaf_icon_seats_leaf_toggles_cleanly_and_isolates_chrome_rest(browser, serve):
    """A page with `<lf-leaf-icon>` starts folded onto the seat even when the shared
    `lf-chrome-rest` preference is `"row"`, overlays `.lf-fp-leaf` with no overhang and no
    card shadow, mirrors `:state(open)`, keeps `.lf-fp-leaf` pinned while the panel opens
    and closes, exposes `"Close"` while Threads stands, returns focus to the page on `c`
    then a single `Escape`, preserves typed drafts, folds on a press elsewhere on the page, and
    leaves `lf-chrome-rest` untouched. While folded over an unsent page comment, the Leaf
    icon wears the grey draft dot and opens Threads, whose field holds the words."""
    url = serve(RAIL_PAGE_WITH_TOGGLE)
    page = open_page(browser, url)
    prefer_rest(page, "row")
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    seat = page.locator("#icon-seat")
    card = page.locator(".lf-fp-card")

    expect(panel).to_have_attribute("data-lf-anchored", "")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(leaf).to_have_attribute("aria-expanded", "false")
    assert not seat.evaluate("el => el.matches(':state(open)')")
    expect(card).to_be_hidden()
    expect(seat.locator(".lf-fp-leaf")).to_have_count(1)
    expect(panel.locator(".lf-fp-leaf")).to_have_count(0)

    seat_box = seat.bounding_box()
    leaf_box = leaf.bounding_box()
    assert seat_box and leaf_box
    for key in ("x", "y", "width", "height"):
        assert leaf_box[key] == pytest.approx(seat_box[key], abs=1.0), (
            key,
            leaf_box,
            seat_box,
        )

    # One click opens Threads directly above the seat, and the Leaf icon stays pinned
    # inside it.
    leaf.click()
    expect(panel).to_have_attribute("data-lf-open", "threads")
    expect(leaf).to_have_attribute("aria-expanded", "true")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Close\b"))
    expect(page.locator(panel_view("threads"))).to_be_visible()
    settled(page)
    assert seat.evaluate("el => el.matches(':state(open)')")
    open_card = card.bounding_box()
    open_leaf = leaf.bounding_box()
    assert open_card and open_leaf
    assert open_card["y"] + open_card["height"] <= seat_box["y"]
    assert open_leaf["x"] == pytest.approx(seat_box["x"], abs=1.0)
    assert open_leaf["y"] == pytest.approx(seat_box["y"], abs=1.0)

    # Clicking the pinned Leaf icon again collapses straight back to the seat.
    leaf.click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(leaf).to_be_focused()
    assert not seat.evaluate("el => el.matches(':state(open)')")

    # Unfolded with `.`, the Leaf icon still opens Threads.
    page.locator("#icon-intro").click()
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Threads\b"))
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # `c` opens the comment field; one Escape collapses it, keeps words, and returns
    # focus to the page rather than stranding it on `.lf-fp-leaf`.
    page.locator("#icon-intro").click()
    page.keyboard.press("c")
    editor = page.locator(".lf-fp-field leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Keep this draft safe")
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(leaf).not_to_be_focused()

    # Reopening keeps the draft; a press elsewhere on the page folds the popped row.
    page.locator("#icon-intro").click()
    page.keyboard.press("c")
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.value") == "Keep this draft safe"
    page.locator("#icon-intro").click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Folded, the Leaf icon counts the unsent comment and opens on it.
    dot = leaf.locator(".lf-fp-news-dot")
    expect(dot).to_have_attribute("data-lf-drafts", "")
    expect(leaf).to_have_accessible_name(re.compile(r"^Threads\b.*1 draft unsent"))
    leaf.click()
    expect(panel).to_have_attribute("data-lf-open", "threads")
    expect(editor).to_have_js_property("value", "Keep this draft safe")
    expect(dot).to_be_hidden()
    leaf.click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    page.locator("#icon-intro").click()

    # Draw mode (`w`) keeps the row visible; pressing `.` must not claim it folded.
    page.keyboard.press("w")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(leaf).to_have_attribute("aria-label", re.compile(r"^Threads\b"))
    page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "row")
    assert "Folded" not in (
        page.locator(".lf-chrome [aria-live]").first.text_content() or ""
    )
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Opening/closing never overwrote the shared `lf-chrome-rest` preference.
    assert preferred_rest(page) == "row"


def test_leaf_icon_flips_below_wrapped_header_and_clamps_height(browser, serve):
    """A Leaf icon seated below a narrow top strip (such as a wrapped header at y=66)
    flips below instead of crushing Threads into the top strip, and stays inside the
    viewport."""
    url = serve(TOP_PAGE)
    for i in range(25):
        panel_comment(serve.page_dir, f"Long thread item number {i}", author="agent")
    page = open_page(browser, url)
    page.set_viewport_size({"width": 560, "height": 760})
    seat = page.locator("#icon-seat")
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

    # Downward-opening lists place row and controls above the stage (in both DOM and paint
    # order) so switching to a shorter view keeps them pinned to the fixed top edge.
    panel = page.locator(".lf-floating-panel")
    expect(panel).to_have_attribute("data-lf-flipped", "")
    row = page.locator(".lf-fp-row")
    controls = page.locator(".lf-fp-controls")
    row_threads = row.bounding_box()
    ctrl_threads = controls.bounding_box()
    assert row_threads and ctrl_threads
    assert row_threads["y"] < ctrl_threads["y"] < view_box["y"]
    assert page.evaluate(
        """() => {
            const inner = [...document.querySelector('.lf-fp-inner').children].map(e => e.className);
            const opened = [...document.querySelector('.lf-fp-opened').children].map(e => e.className);
            return inner[0] === 'lf-fp-row' && opened[0] === 'lf-fp-controls';
        }"""
    )

    page.locator(".lf-fp-controls button", has_text=re.compile(r"^Menu\b")).click()
    expect(page.locator(panel_view("menu"))).to_be_visible()
    settled(page)
    row_menu = row.bounding_box()
    ctrl_menu = controls.bounding_box()
    card_menu = card.bounding_box()
    assert row_menu and ctrl_menu and card_menu
    assert row_menu["y"] == pytest.approx(row_threads["y"], abs=1.0)
    assert ctrl_menu["y"] == pytest.approx(ctrl_threads["y"], abs=1.0)

    # Opening a thread keeps the reply field beneath its messages rather than inverting it.
    page.locator(".lf-fp-controls button", has_text=re.compile(r"^Threads\b")).click()
    expect(threads_view).to_be_visible()
    # Focusing the page comment field while flipped closes Threads without losing focus.
    editor = page.locator(".lf-fp-field leaf-text")
    editor.click()
    expect(threads_view).to_have_count(0)
    expect(editor).to_be_focused()
    page.keyboard.press("Escape")
    leaf.click()
    expect(threads_view).to_be_visible()
    page.get_by_text("Long thread item number 0").click()
    expect(page.locator(panel_view("thread"))).to_be_visible()
    settled(page)
    row_thread = row.bounding_box()
    stage_thread = page.locator(".lf-fp-stage").bounding_box()
    assert row_thread and stage_thread and row_thread["y"] > stage_thread["y"]


def test_a_long_draft_and_its_image_stay_beside_the_leaf_icon(browser, serve):
    """The panel stands on the side of its Leaf icon with more of the window, whatever
    it holds, so a draft growing past the room on the other side leaves the box and its
    first line where they stood. The fourth line narrows no line. An attached image hangs
    under a box that opens down, as an anchored comment's does, and inside the window,
    where a draft filling the room gives way to it and scrolls."""
    page = open_page(browser, serve(MIDDLE_PAGE))
    page.set_viewport_size({"width": 1200, "height": 760})
    seat = page.locator("#icon-seat").bounding_box()
    card = page.locator(".lf-fp-card")
    words = page.locator(".lf-fp-field leaf-text")
    page.locator("#intro").click()
    page.keyboard.press("c")
    expect(words).to_be_focused()
    page.keyboard.type("one")
    settled(page)
    first = words.bounding_box()
    assert first["y"] > seat["y"] + seat["height"], (first, seat)
    paste_image(words, solid_png(240, 120, (255, 128, 64)))
    picture = page.locator(".lf-fp-field .lf-compose-media-open")
    expect(picture.locator("img")).to_have_js_property("complete", True)
    for _ in range(30):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type("and more")
    settled(page)
    box, shown, held = (
        card.bounding_box(),
        picture.bounding_box(),
        words.bounding_box(),
    )
    for side in ("x", "y", "width"):
        assert held[side] == pytest.approx(first[side], abs=1), (side, first, held)
    assert held["y"] + held["height"] <= box["y"] + box["height"], (held, box)
    assert shown["y"] >= box["y"] + box["height"], (shown, box)
    assert shown["y"] + shown["height"] <= 760, shown


def test_an_answer_leaves_a_reply_the_user_is_in_where_it_stands(browser, serve):
    """A thread opened down from a Leaf icon keeps its reply under its messages, so its
    view has only the reply's side to grow on. With the user in the reply, the view holds
    its height, so the reply stays where it is, and one press on New reply shows the
    answer they waited for."""
    url = serve(TOP_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?")
    page = open_page(browser, url)
    page.set_viewport_size({"width": 900, "height": 760})
    page.locator("#intro").click()
    page.keyboard.press("t")
    view = page.locator(panel_view("thread"))
    expect(view.locator(".lf-msg")).to_have_count(1)
    reply = page.locator(".lf-fp-field leaf-text")
    reply.click()
    page.keyboard.type("And after")
    settled(page)
    written = reply.bounding_box()
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "parent": root,
            "revision": 1,
            "text": "The parser. " * 20,
        },
    )
    told(page)
    expect(view.locator(".lf-msg")).to_have_count(2)
    settled(page)
    assert reply.bounding_box() == written
    new_reply = view.get_by_role("button", name="New reply")
    new_reply.click()
    expect(new_reply).to_have_count(0)
    expect(view.locator(".lf-msg").last).to_be_in_viewport(ratio=1)


def test_leaf_icon_falls_back_on_hide_and_scroll_and_keeps_editor(browser, serve):
    """Hiding a Leaf icon's container restores ordinary placement while keeping an
    active comment editor open and focused even when `lf-chrome-rest` is `"mark"`;
    scrolling a non-sticky header off-screen falls back into the viewport instead of
    following it."""
    url = serve(RAIL_PAGE_WITH_TOGGLE)
    page = open_page(browser, url)
    prefer_rest(page, "mark")
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    card = page.locator(".lf-fp-card")
    editor = page.locator(".lf-fp-field leaf-text")

    page.locator("#icon-intro").click()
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
    prefer_rest(scroll_page, "mark")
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

    # Unfolding with `.` while unanchored (without focusing the editor) also carries a
    # visible draft back onto the seat instead of hiding it when scrolling back.
    scroll_page.keyboard.press("Escape")
    expect(s_panel).to_have_attribute("data-lf-rest", "mark")
    prefer_rest(scroll_page, "mark")
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    scroll_page.mouse.move(400, 300)
    scroll_page.mouse.wheel(0, 1000)
    rendered(scroll_page)
    expect(s_panel).not_to_have_attribute("data-lf-anchored", "")
    scroll_page.keyboard.press(".")
    expect(s_panel).to_have_attribute("data-lf-rest", "row")
    expect(s_editor).to_be_visible()
    scroll_page.mouse.wheel(0, -1000)
    rendered(scroll_page)
    expect(s_panel).to_have_attribute("data-lf-anchored", "")
    expect(s_panel).to_have_attribute("data-lf-rest", "row")
    expect(s_editor).to_be_visible()
    scroll_page.keyboard.press("c")
    expect(s_editor).to_be_focused()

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


def test_leaf_icon_ignores_one_rendered_in_a_reply(browser, serve):
    """A `<lf-leaf-icon>` rendered inside an agent message stays hidden in the DOM
    and never anchors the page's panel."""
    plain_url = serve(LONG_PAGE)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "id": "c-reply-icon",
            "author": "agent",
            "revision": 1,
            "title": "Leaf icon inside reply",
            "text": 'Ignore <lf-leaf-icon id="in-reply"></lf-leaf-icon> here.',
        },
    )
    plain = open_page(browser, plain_url, init_script=ROW_STANDS)
    plain.locator(".lf-fp-leaf").click()
    expect(plain.locator(panel_view("threads"))).to_be_visible()
    plain.get_by_text("Leaf icon inside reply").click()
    expect(plain.locator(panel_view("thread"))).to_be_visible()
    told(plain)
    in_reply = plain.locator(".lf-msg-body lf-leaf-icon")
    expect(in_reply).to_have_count(1)
    expect(in_reply).to_be_hidden()
    expect(in_reply.locator(".lf-fp-leaf")).to_have_count(0)
    expect(plain.locator(".lf-floating-panel")).not_to_have_attribute(
        "data-lf-anchored", ""
    )


def test_ordinary_pages_keep_cross_tab_fold_sync(browser, serve):
    """Pages without `<lf-leaf-icon>` never shadow the shared `lf-chrome-rest`
    preference: unfolding in tab A and folding in tab B still folds tab A once the
    reader comes back to it."""
    url = serve(LONG_PAGE)
    # Coming back to a tab folds it without a trusted input event in that tab, which
    # `shift_watch.js` treats as an uncredited move in headless Chromium.
    context = browser.unwatched.new_context()
    tab_a = context.new_page()
    tab_a.goto(url, wait_until="load")
    wait_until_ready(tab_a, fixed_server=True)
    prefer_rest(tab_a, "mark")
    wait_until_ready(tab_a, fixed_server=True)
    tab_b = context.new_page()
    tab_b.goto(url, wait_until="load")
    wait_until_ready(tab_b, fixed_server=True)
    panel_a = tab_a.locator(".lf-floating-panel")
    panel_b = tab_b.locator(".lf-floating-panel")
    expect(panel_a).to_have_attribute("data-lf-rest", "mark")
    expect(panel_b).to_have_attribute("data-lf-rest", "mark")

    tab_a.bring_to_front()
    tab_a.keyboard.press(".")
    expect(panel_a).to_have_attribute("data-lf-rest", "row")
    tab_b.bring_to_front()
    hide_and_show(tab_b)
    expect(panel_b).to_have_attribute("data-lf-rest", "row")

    tab_b.keyboard.press(".")
    expect(panel_b).to_have_attribute("data-lf-rest", "mark")
    tab_a.bring_to_front()
    hide_and_show(tab_a)
    expect(panel_a).to_have_attribute("data-lf-rest", "mark")


def test_leaf_icon_inherits_styles_tab_order_stacking_and_hands_off(browser, serve):
    """A seated `<lf-leaf-icon>` renders the real `.lf-fp-leaf` inside itself so
    `color-scheme`, custom properties, `border-radius`, `:hover`, inline Tab order, and
    ordinary stacking all inherit; a second visible seat stays dormant until the first
    hides, and `:state(open)` applies only to the winning seat."""
    html = leaf_page(
        "leaf-icon-lightdom",
        """<style>
  .row { display: flex; gap: 8px; align-items: center; }
  #seat-a {
    color-scheme: dark;
    --lf-muted: rgb(255, 0, 0);
    border-radius: 999px;
  }
  #cover { position: fixed; inset: 0; z-index: 9999; background: transparent; }
  @media (max-width: 700px) { #seat-a { display: none; } }
</style>
<main>
  <h1 id="title">Light-DOM inheritance</h1>
  <div class="row">
    <button id="before-seat" type="button">Before</button>
    <lf-leaf-icon id="seat-a"></lf-leaf-icon>
    <button id="after-seat" type="button">After</button>
  </div>
  <button id="show-cover" type="button">Show cover</button>
  <lf-leaf-icon id="seat-b"></lf-leaf-icon>
  <div id="cover" hidden></div>
</main>
<script>
  const cover = document.getElementById("cover");
  document.getElementById("show-cover").addEventListener("click", () => { cover.hidden = false; });
  cover.addEventListener("click", () => { cover.hidden = true; });
</script>""",
    )
    url = serve(html)
    panel_comment(serve.page_dir, "Unread message for dot check", author="agent")
    page = open_page(browser, url)
    panel = page.locator(".lf-floating-panel")
    seat_a = page.locator("#seat-a")
    seat_b = page.locator("#seat-b")
    leaf_a = seat_a.locator(".lf-fp-leaf")

    expect(panel).to_have_attribute("data-lf-anchored", "")
    expect(seat_a).to_have_attribute("data-lf-panel-seat", "")
    expect(seat_b).not_to_have_attribute("data-lf-panel-seat", "")
    expect(leaf_a).to_have_count(1)
    expect(seat_b.locator(".lf-fp-leaf")).to_have_count(0)
    expect(panel.locator(".lf-fp-leaf")).to_have_count(0)

    # Color scheme, custom tokens, and border-radius inherit straight into `.lf-fp-leaf`.
    styles = leaf_a.evaluate(
        """el => {
            const s = getComputedStyle(el);
            return { scheme: s.colorScheme, radius: s.borderTopLeftRadius, muted: s.getPropertyValue('--lf-muted').trim(), color: s.color };
        }"""
    )
    assert styles["scheme"] == "dark"
    assert styles["radius"] == "999px"
    assert styles["muted"] == "rgb(255, 0, 0)"
    assert styles["color"] == "rgb(255, 0, 0)"

    # Hover reaches the host `<lf-leaf-icon>` and opens the Leaf icon's tooltip.
    leaf_a.hover()
    assert seat_a.evaluate("el => el.matches(':hover')")
    tip = page.locator(".lf-preview")
    expect(tip).to_be_visible()
    page.keyboard.press("Escape")
    expect(tip).to_be_hidden()
    page.mouse.move(0, 0)

    # Tab walks directly from `#before-seat` into the seated Leaf icon, and
    # `:state(open)` applies only to the winning seat; Leaf-handled keys do not leak to
    # `body` bubble.
    page.evaluate(
        "() => { window.__leaked = []; document.body.addEventListener('keydown', e => window.__leaked.push(e.key)); }"
    )
    page.locator("#before-seat").focus()
    page.keyboard.press("Tab")
    expect(leaf_a).to_be_focused()
    page.keyboard.press("o")
    expect(panel).to_have_attribute("data-lf-open", "threads")
    assert seat_a.evaluate("el => el.matches(':state(open)')")
    assert not seat_b.evaluate("el => el.matches(':state(open)')")
    assert "o" not in page.evaluate("() => window.__leaked")
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # A non-`<dialog>` overlay above `<lf-leaf-icon>` intercepts hits and clicks.
    box = leaf_a.bounding_box()
    assert box
    page.locator("#show-cover").click()
    hit = page.evaluate(
        "([x, y]) => document.elementFromPoint(x, y)?.id ?? null",
        [box["x"] + box["width"] / 2, box["y"] + box["height"] / 2],
    )
    assert hit == "cover"
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Hiding the first seat hands the Leaf icon and anchor cleanly to the second seat.
    leaf_a.focus()
    expect(leaf_a).to_be_focused()
    page.set_viewport_size({"width": 640, "height": 720})
    rendered(page)
    expect(panel).to_have_attribute("data-lf-anchored", "")
    expect(seat_a).not_to_have_attribute("data-lf-panel-seat", "")
    expect(seat_b).to_have_attribute("data-lf-panel-seat", "")
    expect(seat_a.locator(".lf-fp-leaf")).to_have_count(0)
    expect(seat_b.locator(".lf-fp-leaf")).to_have_count(1)
    expect(seat_b.locator(".lf-fp-leaf")).to_be_focused()


def test_leaf_icon_is_stripped_from_static_export(browser, serve, tmp_path):
    """Static exports drop `<lf-leaf-icon>`, and interactive runtime exports render
    it hidden with no Leaf icon and no runtime errors."""
    serve(FIXTURE)
    out = tmp_path / "static.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    assert "<lf-leaf-icon" not in out.read_text(encoding="utf-8")

    rt_out = tmp_path / "runtime.html"
    exporting_model.cmd_export(serve.page_dir, rt_out, None, runtime=True)
    rt_html = rt_out.read_text(encoding="utf-8")
    page = browser.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.route(
        "https://export.leaf.local/page.html",
        lambda route: route.fulfill(body=rt_html, content_type="text/html"),
    )
    page.goto("https://export.leaf.local/page.html", wait_until="load")
    expect(page.locator("#icon-title")).to_be_visible()
    seat = page.locator("#icon-seat")
    expect(seat).to_be_hidden()
    expect(seat.locator(".lf-fp-leaf")).to_have_count(0)
    assert not errors


@pytest.mark.parametrize("phone", [False, True], ids=["desktop", "phone"])
@pytest.mark.parametrize("seated", [False, True], ids=["corner", "leaf-icon"])
def test_a_press_of_the_leaf_icon_always_opens_threads(browser, serve, seated, phone):
    """A press of the Leaf icon opens Threads, with the page's comment box under it and
    the caret left out of every text box, whatever the page holds: nothing waiting, a
    question on the user, an error unseen, words selected, or a drawing in Draw mode,
    which ends and keeps its ink. The next press closes it and gives back the fold and
    the words. The unseen error's dot leads on to the Menu tab, whose name says it."""
    url = serve(TOP_PAGE if seated else LONG_PAGE)
    page = open_page(
        browser,
        url,
        context=browser.new_context(
            viewport={"width": 390, "height": 844} if phone else None, has_touch=phone
        ),
        init_script=ROW_STANDS,
    )
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    threads = page.locator(panel_view("threads"))
    menu_tab = page.locator(".lf-fp-tab", has_text=re.compile(r"^Menu\b"))
    press = leaf.tap if phone else leaf.click

    @contextmanager
    def threads_open():
        rest = panel.get_attribute("data-lf-rest")
        press()
        panel_settled(page, view="threads")
        expect(threads).to_be_visible()
        expect(page.locator(".lf-fp-field leaf-text")).to_be_visible()
        assert not page.evaluate(
            "() => document.activeElement.matches('leaf-text, input, [contenteditable]')"
        )
        yield
        press()
        panel_settled(page, open=False)
        expect(panel).to_have_attribute("data-lf-rest", rest)

    def press_through():
        with threads_open():
            pass

    if not seated:
        press_through()
        page.keyboard.press(".")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    press_through()

    panel_comment(serve.page_dir, "Ready to ship?", author="agent", question=True)
    told(page)
    expect(leaf).to_have_accessible_name(re.compile(r"^Threads · 1 question"))
    press_through()

    raised_errors.raise_passed(page, "Link not copied")
    expect(leaf.locator(".lf-fp-error-dot")).to_be_visible()
    with threads_open():
        expect(menu_tab).to_have_accessible_name("Menu · unseen error")
        expect(menu_tab.locator(".lf-fp-error-dot")).to_be_visible()

    title = page.locator("#title" if seated else "main h1")
    if phone:
        # A finger's hold selects no words under emulation, so the tap's click does.
        title.evaluate(
            "node => node.addEventListener('click', () => getSelection().selectAllChildren(node))"
        )
        title.tap()
    else:
        title.select_text()
    words = page.evaluate("() => getSelection().toString()")
    with threads_open():
        expect(
            page.locator('.lf-fp-field leaf-text[data-lf-says="selection"]')
        ).to_be_visible()
    assert page.evaluate("() => getSelection().toString()") == words
    if phone:
        return
    page.evaluate("() => getSelection().removeAllRanges()")

    page.keyboard.press("w")
    box = title.bounding_box()
    page.mouse.move(box["x"] + 5, box["y"] + 5)
    page.mouse.down()
    page.mouse.move(box["x"] + 60, box["y"] + 15, steps=4)
    page.mouse.up()
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)
    press()
    panel_settled(page, view="threads")
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(page.locator(".lf-drawing-mark")).to_have_count(1)


@pytest.mark.parametrize(
    ("key", "mode"), [("s", "Select"), ("/", "Search page")], ids=["select", "search"]
)
def test_the_leaf_icon_ends_a_mode_that_takes_letters(browser, serve, key, mode):
    """Select mode and page search take every letter the user types. A press of the Leaf
    icon ends either as it opens Threads with the page's comment box under it, so letters
    typed into Threads' search narrow the threads, and Escape steps back to the page."""
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Restoring the feeders")
    page = open_page(browser, url)
    chip = page.locator(".lf-fp-mode")
    page.keyboard.press(key)
    expect(chip).to_have_text(mode)
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, view="threads")
    expect(chip).to_have_text("")
    expect(page.locator(".lf-fp-field leaf-text")).to_be_visible()
    page.get_by_role("button", name="Find a thread or message").click()
    search = page.get_by_role("combobox", name="Search threads")
    expect(search).to_be_focused()
    page.keyboard.type("restoring")
    expect(search).to_have_value("restoring")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_have_count(0)
    for _step in ("the words", "the search", "Threads"):
        page.keyboard.press("Escape")
        rendered(page)
    panel_settled(page, open=False)


def test_words_a_finger_selects_unfold_the_row_at_a_seated_leaf_icon(browser, serve):
    """Words a finger selects clear of a seated Leaf icon unfold the row to offer them,
    and pressing the Leaf icon opens Threads, then puts it away, and leaves them
    selected."""
    context = browser.new_context(
        has_touch=True, is_mobile=True, viewport={"width": 390, "height": 844}
    )
    page = open_page(browser, serve(MIDDLE_PAGE), context=context)
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    # A finger's hold selects no words under emulation, so the tap's click does.
    title = page.locator("#title")
    title.evaluate(
        "node => node.addEventListener('click', () => getSelection().selectAllChildren(node))"
    )
    title.tap()
    expect(panel).to_have_attribute("data-lf-rest", "row")

    words = page.evaluate("() => getSelection().toString()")
    assert words
    leaf.tap()
    panel_settled(page, view="threads")
    leaf.tap()
    panel_settled(page, open=False)
    assert page.evaluate("() => getSelection().toString()") == words


def test_leaf_icon_omits_fold_menu_row_while_anchored(browser, serve):
    """While `<lf-leaf-icon>` seats the panel, closing Menu already folds back to the
    seat, so `Fold to the Leaf icon` stays out of Menu and Menu search; hiding the seat
    restores the enabled row even without a resize or scroll."""
    page = open_page(browser, serve(RAIL_PAGE_WITH_TOGGLE))
    # Keep `lf-chrome-rest` at `"row"` so hiding the seat falls back to the open bar.
    prefer_rest(page, "row")
    panel = page.locator(".lf-floating-panel")
    leaf = page.locator(".lf-fp-leaf")
    seat = page.locator("#icon-seat")
    fold_row = page.locator('[data-lf-row="command:panel.floating.fold"]')

    expect(panel).to_have_attribute("data-lf-anchored", "")
    open_menu(page)
    expect(fold_row).to_have_count(0)
    expect(page.locator('[data-lf-row="keyboard"]')).to_be_visible()
    page.locator("input.lf-fp-search").fill("fold")
    expect(page.locator(".lf-rows-empty")).to_be_visible()
    expect(fold_row).to_have_count(0)
    leaf.click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Hiding the seat without resizing or scrolling falls back to the corner bar and
    # restores the working `Fold to the Leaf icon` row in Menu.
    seat.evaluate("el => { el.hidden = true; }")
    expect(panel).not_to_have_attribute("data-lf-anchored", "")
    rendered(page)
    open_menu(page)
    expect(fold_row).to_be_enabled()
    fold_row.click()
    expect(panel).to_have_attribute("data-lf-rest", "mark")


def test_leaf_icon_menu_comment_on_page_opens_field(browser, serve):
    """Menu, turned to by → from Threads, leads with `Comment on the page`, showing `c`
    once focus leaves Menu's search, which keeps every letter; clicking it or choosing it
    from Menu search closes Menu, opens the bare row above the seat, and focuses the page
    comment field cleanly. Over Draw mode, which locks `c`, Menu stands behind Versions,
    and the row advertises `g C` and exits Draw mode on click."""
    page = open_page(browser, serve(RAIL_PAGE_WITH_TOGGLE))
    panel = page.locator(".lf-floating-panel")
    editor = page.locator('.lf-fp-field leaf-text[name="comment"]')
    menu = page.locator(panel_view("menu"))
    comment_row = menu.locator('.lf-fp-item[data-lf-row="command:comment.page"]')

    page.keyboard.press("o")
    page.keyboard.press("ArrowRight")
    expect(menu).to_be_visible()
    expect(menu.locator(".lf-fp-item").first).to_have_attribute(
        "data-lf-row", "command:comment.page"
    )
    expect(comment_row.locator(".lf-fp-label")).to_have_text("Comment on the page")
    expect(comment_row.locator("kbd.lf-key-badge")).to_have_count(0)
    page.keyboard.press("Shift+Tab")
    expect(comment_row.locator("kbd.lf-key-badge")).to_have_text(["c"])

    comment_row.click()
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(editor).to_be_focused()
    write(editor, "Draft from menu")
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # Menu search ranks `Comment on the page` ahead of `About this page`, and Enter runs it
    # without handing that same Enter to the newly focused editor (`prevented: "stays"`),
    # which would otherwise send the restored draft immediately.
    open_menu(page)
    page.get_by_role("combobox", name="Search menu").fill("page")
    expect(menu.locator(".lf-fp-item").first).to_have_attribute(
        "data-lf-row", "command:comment.page"
    )
    page.keyboard.press("Enter")
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(panel).to_have_attribute("data-lf-rest", "row")
    expect(editor).to_be_focused()
    assert editor.evaluate("el => el.value") == "Draft from menu"
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")

    # While Draw mode locks `c`, Menu shows `g C` and clicking exits Draw mode into the field.
    page.locator("#icon-intro").click()
    page.keyboard.press("w")
    expect(page.locator("html")).to_have_attribute("data-lf-draw-mode", "")
    go_to_versions(page)
    page.keyboard.press("Escape")
    panel_settled(page, view="menu")
    page.get_by_role("combobox", name="Search menu").focus()
    page.keyboard.press("Shift+Tab")
    expect(comment_row.locator("kbd.lf-key-badge")).to_have_text(["g", "C"])
    comment_row.click()
    expect(page.locator("html")).not_to_have_attribute("data-lf-draw-mode", "")
    expect(panel).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(editor).to_be_focused()


def test_the_seated_leaf_says_only_what_the_page_and_leaf_do_not_show(browser, serve):
    """Folded onto its seat, the Leaf icon says over the page only what nothing there
    shows, and for no longer than a notice's time, since it draws no press to wait for.
    A Resolve leaves it silent, though a listener hears the words, since the thread
    closed under the user's press, and so does a control pressed again to take its own
    answer back. ⌘Z names the gesture it took, and a press that does nothing says why."""
    url = serve(
        FIXTURE.replace(
            "</main>",
            """<lf-group id="finish" label="Which finishes?"><h2 id="finish-h">Which finishes?</h2>
<lf-options id="finishes" multiple>
  <lf-option id="finish-oil" selected>Oil</lf-option>
  <lf-option id="finish-wax">Wax</lf-option>
</lf-options></lf-group></main>""",
        )
    )
    panel_comment(serve.page_dir, "Is the rail wide enough?")
    page = open_page(clocked(browser, native_frames=True), url)
    panel = page.locator(".lf-floating-panel")
    peek = page.locator(".lf-fp-peek")
    live = page.locator(".lf-live")

    page.keyboard.press("t")
    expect(page.locator(panel_view("thread"))).to_be_visible()
    with sending(page, "the resolve"):
        page.keyboard.press("r")
    expect(live).to_have_text("All threads resolved")
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    # Read once the fold has drawn, when the pill would stand, as the undo's does below.
    panel_settled(page, open=False)
    assert not peek.is_visible()

    done = page.get_by_role("button", name="Done")
    with sending(page, "the answer"):
        done.click()
    with sending(page, "taking the answer back"):
        done.click()
    expect(live).to_have_text(re.compile("^Undone: "))
    assert not peek.is_visible()

    page.keyboard.press("t")
    expect(peek).to_have_text("No open threads")
    with sending(page, "the undo"):
        page.keyboard.press("ControlOrMeta+z")
    expect(live).to_have_text(re.compile("^Undone: "))
    page.keyboard.press("Escape")
    expect(panel).to_have_attribute("data-lf-rest", "mark")
    expect(peek).to_have_text(re.compile("^Undone: "))
    page.clock.run_for(4000)
    expect(peek).to_be_hidden()
