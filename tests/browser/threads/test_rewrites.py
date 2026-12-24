"""Rewriting a message the user sent: opening the rewrite by keyboard or control, where
its box stands across readers, saving its exact words, and a rewrite that is refused or
overtaken."""

import io
import json
import re
import shutil

import pytest
from interact_support import append_carried_log_record, wait_for
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    THREAD_DIFF_PAGE,
    live_url,
    panel_comment,
)
from render_harness import (
    FEATURE_GALLERY,
    LONG_PAGE,
    consume_browser_errors,
    example_media,
    expect_panel_says,
    hold_routes,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    panel_control,
    resized,
    rgb_pixel,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    stored_draft_text,
    stored_drafts,
    told,
    wait_for_revision,
    write,
)

from browser.margin import MARGIN_EDITOR_ROOTS, open_long_thread
from browser.test_render_drawing import draw_over
from browser.threads import (
    LANDING_WORDS,
    PANEL_NEWS,
    PANEL_REPLY,
    dispatch_paste,
    open_panel_thread,
)
from leaf.log import event_log as events_model
from leaf.source.render_probes import one_frame, rendered, wait_until_ready
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


def _ring_gaps(page, target):
    """The sides of `target`'s focus ring the page does not show in its colour: those a
    clipping scroller or a box painted over them hides."""
    ring = target.evaluate(
        """el => {
          const s = getComputedStyle(el), r = el.getBoundingClientRect();
          const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth) / 2;
          return {color: s.outlineColor, left: r.left - out, right: r.right + out,
            top: r.top - out, bottom: r.bottom + out};
        }"""
    )
    # A ring stands on the middle of each side, where no corner rounds it.
    x, y = (ring["left"] + ring["right"]) / 2, (ring["top"] + ring["bottom"]) / 2
    points = {
        "left": (ring["left"], y),
        "right": (ring["right"], y),
        "top": (x, ring["top"]),
        "bottom": (x, ring["bottom"]),
    }
    color = tuple(int(c) for c in re.findall(r"\d+", ring["color"])[:3])
    gaps = []
    for side, (px, py) in points.items():
        shot = page.screenshot(
            clip={"x": px - 0.5, "y": py - 0.5, "width": 1, "height": 1}
        )
        seen = rgb_pixel(Image.open(io.BytesIO(shot)).convert("RGB"), (0, 0))
        if max(abs(a - b) for a, b in zip(seen, color, strict=True)) > 40:
            gaps.append(side)
    return gaps


def test_a_rewrite_of_a_comment_just_sent_is_the_reply_box(browser, serve):
    """A rewrite of a comment just sent stands at the card's padding, as far inside
    the reply box, which runs to the card's sides, as the box reaches past it, its
    words where the message's stood.

    The field's ring, drawn outside it, can lose its left and
    bottom sides to a transcript that scrolls it and keeps no room past its edges, and
    the card's actions can paint their ground over the right side of a focused Edit's
    or Save's ring. Each ring stands whole."""
    page = open_page(browser, serve(LONG_PAGE))
    resized(page, 1200, 900)
    page.locator("#p1").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    field.click()
    write(
        field,
        "Shorten this paragraph and keep its example, since the example is what "
        "readers remember once the rest of the section has gone by them.",
    )
    with sending(page, "the comment to rewrite"):
        page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    card = page.locator(".lf-margin-preview")
    message = card.locator(".lf-msg").first
    words = message.locator(".lf-msg-text")
    rendered(page)
    # Wait for the card's growth and the newly sent message's `@starting-style` rise to
    # settle before reading resting coordinates and focus rings.
    card.evaluate(
        "card => Promise.all(card.getAnimations({subtree: true})"
        ".filter(a => !(a instanceof CSSAnimation)).map(a => a.finished))"
    )
    before = message.bounding_box(), words.bounding_box()
    first_line = words.evaluate(FIRST_LINE)
    message.locator(".lf-msg-edit").focus()
    one_frame(page)
    assert _ring_gaps(page, message.locator(".lf-msg-edit")) == []
    message.locator(".lf-msg-edit").click()
    editor = message.locator(".lf-msg-editor")
    expect(editor.locator("leaf-text")).to_be_focused()
    rendered(page)
    field = editor.locator(".lf-compose-field")
    reply = card.locator(".lf-thread-reply .lf-compose-field")
    box, reply_box = field.bounding_box(), reply.bounding_box()
    padding = card.locator(".lf-margin-preview-card").evaluate(
        "face => parseFloat(getComputedStyle(face).paddingInlineStart)"
    )
    starts, ends = (
        box["x"] - reply_box["x"],
        reply_box["x"] + reply_box["width"] - box["x"] - box["width"],
    )
    for inside in (starts, ends):
        assert abs(inside - padding) < 0.5, (padding, box, reply_box)
    # Its words keep the lines the comment wrapped to, and the message its height.
    opened = message.bounding_box()
    for side in ("y", "height"):
        assert abs(opened[side] - before[0][side]) < 0.5, (side, opened, before[0])
    editing_line = editor.locator("leaf-text").evaluate(FIRST_LINE)
    for at in (0, 1):
        assert abs(editing_line[at] - first_line[at]) < 0.5, (editing_line, first_line)
    rendered(page)
    assert _ring_gaps(page, field) == []
    save = message.get_by_role("button", name="Save", exact=True)
    save.focus()
    one_frame(page)
    assert _ring_gaps(page, save) == []


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_rewrite_at_the_foot_of_a_card_that_scrolls_keeps_its_whole_ring(
    engine, request, serve
):
    """A rewrite of the user's last turn, at the foot of a card whose transcript
    scrolls, draws its frame's ring into the room the transcript keeps below its turns.
    Firefox leaves a grid scroller's end padding out of its scroll range while a box
    sticks in it, as New reply can, which would end the range at the frame's foot and
    cut the ring's bottom side away with the card scrolled to its end, so the
    transcript is a block. The ring stands whole there in each engine."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Opening turn. " + LANDING_WORDS * 3, {"element": "how-store"}
    )
    for author, text in (
        ("agent", "An answer. " + LANDING_WORDS * 12),
        ("user", "And keep the example."),
    ):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": author,
                **({"agent": "Indexer"} if author == "agent" else {}),
                "parent": root,
                "text": text,
            },
        )
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1200, 600)
    page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    text_field(card, name="Reply", exact=True).click()
    page.keyboard.press("ArrowUp")
    field = card.locator(".lf-msg-editor .lf-compose-field")
    expect(field.locator("leaf-text")).to_be_focused()
    transcript = card.locator(".lf-thread-transcript")
    assert transcript.evaluate("box => box.scrollHeight > box.clientHeight")
    transcript.evaluate(
        """box => {
          const end = box.scrollHeight - box.clientHeight;
          if (box.scrollTop < end) box.scrollTop = end;
        }"""
    )
    rendered(page)
    assert _ring_gaps(page, field) == []


def test_the_keyboard_walks_up_through_the_users_messages_to_rewrite_one(
    browser, serve, subtests
):
    """↑ from the thread's empty reply box opens the user's latest message, and ↑ from
    the start of an open rewrite opens their message before it; a held ↑ stops at the
    start, since its repeats are the one press that took the caret there. The Edit
    control is for a pointer or a finger, so it takes no Tab stop in the thread.

    A rewrite opened wherever the walk stood would, in a long thread, be above the
    panel's top or below its foot: the user would type into a box they could not see.
    Each one opened stands in the panel's view, clear of the reply row pinned at
    its foot.

    Were ↑ from the start of a rewrite, or opening another message's in the thread, to
    close it as Discard does, it would throw away words the user had changed. Changed
    words hold
    ↑ for the caret, as a reply box holding words does, and stay in their box when
    another rewrite opens beside it."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    first = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "rewritten",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
        },
    )
    long = " ".join(["The steel pair held through the frost of February."] * 12)
    mine = []
    for turn in range(3):
        answer = append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Indexer",
                "session": "worker-1",
                "parent": first["id"],
                "responds": mine[-1] if mine else first["id"],
                "text": long,
            },
        )
        said = append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "user",
                "parent": answer["id"],
                "text": f"And {turn}.",
            },
        )
        mine.append(said["id"])
    page = open_page(browser, url)
    resized(page, 1400, 600)
    thread = open_panel_thread(page, first["id"])
    expect(thread.locator(".lf-msg-edit").first).to_have_attribute("tabindex", "-1")

    def message(name):
        return thread.locator(f'.lf-msg[data-lf-event="{name}"]')

    def rewrite(name):
        return message(name).locator(".lf-msg-editor leaf-text")

    reply = page.locator(PANEL_REPLY)
    reply.focus()
    page.keyboard.press("ArrowUp")
    with subtests.test("each message opens in view"):
        expect(rewrite(mine[-1])).to_be_focused()
        # ↑ on the box's first line goes to its start, as in any box, and ↑ from there on.
        page.keyboard.down("ArrowUp")
        page.keyboard.down("ArrowUp")
        page.keyboard.up("ArrowUp")
        expect(rewrite(mine[-1])).to_be_focused()
        expect(rewrite(mine[-1])).to_have_js_property("selectionStart", 0)
        for name in [*reversed(mine), first["id"]]:
            editor = rewrite(name)
            expect(editor).to_be_focused()
            rendered(page)
            # The words' first line is what the hit test at its middle finds.
            seen = editor.evaluate(
                """n => {
                  const b = n.getBoundingClientRect();
                  let at = document.elementFromPoint(b.left + 4, b.top + 8);
                  while (at?.shadowRoot) {
                    const inner = at.shadowRoot.elementFromPoint(b.left + 4, b.top + 8);
                    if (!inner || inner === at) break;
                    at = inner;
                  }
                  return n === at || n.contains(at) || Boolean(n.shadowRoot?.contains(at))
                    || [at?.localName, at?.className, b.top, b.bottom].join(' ');
                }"""
            )
            assert seen is True, (name, seen)
            page.keyboard.press("Home")
            page.keyboard.press("ArrowUp")
        expect(thread.locator(".lf-msg-editor")).to_have_count(1)
        expect(rewrite(first["id"])).to_have_js_property(
            "value", "Fit the north bracket."
        )
    # Wherever the walk stopped: opening this rewrite closes an unchanged one.
    with subtests.test("changed words are not walked past"):
        reply.focus()
        page.keyboard.press("ArrowUp")
        editor = rewrite(mine[-1])
        expect(editor).to_be_focused()
        page.keyboard.type(" A careful addition.")
        page.keyboard.press("ControlOrMeta+Home")
        page.keyboard.press("ArrowUp")
        expect(editor).to_be_focused()
        expect(message(first["id"]).locator(".lf-msg-editor")).to_have_count(0)
        message(first["id"]).locator(".lf-msg-text").dblclick()
        expect(rewrite(first["id"])).to_be_focused()
        expect(editor).to_have_js_property("value", "And 2. A careful addition.")


def _feed_page(serve):
    """The feature gallery's package reader alone on a page, which in Feed mode draws
    each message of every conversation as a part of its own, and the selected one's
    reply box below them."""
    companion = FEATURE_GALLERY.parent / "feature-gallery.page"
    return serve(
        leaf_page(
            "Package reader",
            '<h1>Package reader</h1><p id="cd-q">The bracket notes.</p>'
            '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
            head='<style>@import url("/page/theme.css");</style>',
        ),
        layer_registry={
            "lf-conversation-workspace": json.loads(
                (companion / "registry.json").read_text()
            )["lf-conversation-workspace"]
        },
        layer_widgets={
            "lf-conversation-workspace.js": (
                companion / "widgets/lf-conversation-workspace.js"
            ).read_text()
        },
        page_files={"theme.css": (companion / "theme.css").read_text()},
    )


def _rewrite_surface(
    browser,
    serve,
    surface,
    size=(1400, 900),
    resolved=False,
    thanks=False,
    text="Fit the north bracket.",
    init_script=None,
    context=None,
    sent=None,
):
    """A thread holding the user's message and the agent's answer, drawn on `surface`:
    the floating panel's view of a thread about the whole page, the seat in the
    page's flow, the margin card, or a package reader's Feed mode; `resolved`, resolved;
    `thanks`, with the user's own reply after the answer; the user's message as of
    `sent`, or now. Returns the page, the thread, and the message as that surface draws
    it."""
    url = (
        serve(PANEL_PAGE)
        if surface == "card"
        else _feed_page(serve)
        if surface in ("feed", "shelf")
        else serve(THREAD_DIFF_PAGE)
    )
    anchor = "how-store" if surface == "card" else "cd-q"
    # The page holds each picture the words name, as an upload would have left it.
    for name in re.findall(r"/media/([\w.]+)", text):
        (serve.page_dir / "media").mkdir(exist_ok=True)
        shutil.copy(example_media() / name, serve.page_dir / "media" / name)
    mine = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": text,
            **({} if surface == "panel" else {"anchor": {"element": anchor}}),
            **({} if sent is None else {"ts": sent}),
        },
    )
    answer = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Indexer",
            "session": "worker-1",
            "parent": mine["id"],
            "responds": mine["id"],
            "text": "Fitted.",
        },
    )
    if thanks:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "user",
                "parent": answer["id"],
                "text": "Thanks.",
            },
        )
    if resolved:
        append_carried_log_record(
            serve.page_dir, {"kind": "resolve", "author": "user", "thread": mine["id"]}
        )
    page = open_page(browser, url, init_script=init_script, context=context)
    resized(page, *size)
    if surface == "panel":
        thread = open_panel_thread(page, mine["id"])
        message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    elif surface == "seat":
        thread = page.locator("#cd-q .lf-page-thread").first
        message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    elif surface == "feed":
        thread = page.locator("#workspace")
        thread.get_by_role("button", name="Feed", exact=True).click()
        message = thread.locator(
            f'.lf-primary-part .lf-msg[data-lf-event="{mine["id"]}"]'
        )
    elif surface == "shelf":
        thread = page.locator("#workspace")
        message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    else:
        page.locator(f'[data-lf-margin-for="{anchor}"] .lf-margin-marker').click()
        thread = page.locator(".lf-margin-preview")
        message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    expect(message).to_be_visible()
    rendered(page)
    return page, thread, message


def reply_row(page, thread):
    """The thread's reply row: the panel's field for a thread open in the panel, else
    the one the thread draws."""
    if thread.evaluate("node => node.matches('.lf-fp-view')"):
        return page.locator(".lf-fp-field .lf-thread-reply")
    return thread.locator(".lf-thread-reply")


# Where the first line of a node's words stands: its first text box's left and top.
FIRST_LINE = """n => {
  const root = n.shadowRoot ?? n;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    if (!t.data.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    const box = range.getClientRects()[0];
    return [box.left, box.top];
  }
  return null;
}"""


@pytest.mark.parametrize("surface", ["panel", "seat", "card", "feed"])
def test_a_rewrite_is_the_reply_box_where_the_words_stood(browser, serve, surface):
    """A rewrite opened with ↑ that swapped the message for a bordered box with Cancel
    on a row of its own would push every turn and the reply box below it down, and
    Escape would leave that room behind and the user located on the thread rather than
    in the box they pressed ↑ from. A box painted around the words, with no padding of
    its own, would move nothing but read as a thinner, narrower field than the reply box
    beside it; the reply box's own field would move the words down by its padding and,
    in Feed mode, across by its inset. The rewrite is a comment box whose
    frame and padding stand around the words, which keep their place, at the frame's
    padding; where the thread's reply box runs to the frame's edges under the message,
    in the panel and in a card, the rewrite takes the height of its field, less the
    frame's padding a card's box takes in around it. Discard and Save take the message's
    head. Discard and an unchanged Escape take back what opened the rewrite: after ↑ they
    step back up to the reply box, and after a double click or a press on Edit they
    return to the message's Edit control. A changed Escape keeps the words under "unsaved
    edit" and lands on the message's Edit control. Save leaves the user on the thread, as
    a send does, leaving the thread as it was.

    In the margin card, the reply box's growth-following reading a reply row the
    rewrite has none of would throw on each keystroke in the rewrite; the browser
    fixture fails on that error. A double click would put the caret before the words if
    clearing the word it selected took the caret the editor had just set. A package
    reader's Feed mode, drawing each message on its own, could offer no rewrite at all."""
    page, thread, message = _rewrite_surface(browser, serve, surface)
    reply = reply_row(page, thread).locator("leaf-text").first
    reply.click()
    rendered(page)
    words = message.locator(".lf-msg-text")
    first_line = words.evaluate(FIRST_LINE)
    rest = {"message": message.bounding_box(), "reply": reply.bounding_box()}

    def unmoved():
        now = {"message": message.bounding_box(), "reply": reply.bounding_box()}
        for name, box in rest.items():
            assert abs(now[name]["y"] - box["y"]) < 0.5, (name, box, now[name])
            assert abs(now[name]["height"] - box["height"]) < 0.5, (
                name,
                box,
                now[name],
            )

    page.keyboard.press("ArrowUp")
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    rendered(page)
    # The words keep their first line, and nothing around the message moves.
    editing_line = editor.evaluate(FIRST_LINE)
    assert editing_line == pytest.approx(first_line, abs=0.5), (
        editing_line,
        first_line,
    )
    unmoved()
    field = message.locator(
        ".lf-msg-editor leaf-composition-field > .lf-compose-field"
    ).bounding_box()
    reply_field = reply_row(page, thread).locator(".lf-compose-field").bounding_box()
    # The panel's and a card's reply box run to the frame's edges, so there the
    # rewrite takes its height alone; a card's box also takes in the card's padding
    # above and below its field, which the rewrite, standing clear of the card's edges,
    # leaves out. Feed draws its reply box at the part's edge, where the words' inset
    # leaves the rewrite's frame none of its sides.
    padding = (
        thread.evaluate(
            "node => parseFloat(getComputedStyle(node).getPropertyValue('--lf-thread-pad'))"
        )
        if surface in ("seat", "card")
        else 0
    )
    if surface in ("panel", "seat", "card"):
        height = reply_field["height"] - 2 * padding
        assert abs(field["height"] - height) < 0.5, (padding, field, reply_field)
    # In a card the rewrite's frame stands at the card's padding, that far inside the
    # reply box's start.
    if surface in ("seat", "card"):
        inside = field["x"] - reply_field["x"]
        assert abs(inside - padding) < 0.5, (padding, field, reply_field)
    head = message.locator(".lf-msg-head").bounding_box()
    for name in ("Discard", "Save"):
        control = message.get_by_role("button", name=name, exact=True)
        box = control.bounding_box()
        middle = box["y"] + box["height"] / 2
        assert head["y"] - 1 <= middle <= head["y"] + head["height"] + 1, (
            name,
            box,
            head,
        )
        # A pointer reaches it: a seat's first head could cut Save off at its end.
        control.click(trial=True)
    page.keyboard.press("Escape")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(reply).to_be_focused()
    rendered(page)
    unmoved()
    page.keyboard.press("ArrowUp")
    page.keyboard.type("Z")
    expect(editor).to_have_js_property("value", "Fit the north bracket.Z")
    page.keyboard.press("Escape")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-kept")).to_have_text("unsaved edit")
    expect(message.locator(".lf-msg-edit")).to_be_focused()
    message.locator(".lf-msg-edit").click()
    expect(editor).to_have_js_property("value", "Fit the north bracket.Z")
    message.get_by_role("button", name="Discard", exact=True).click()
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-kept")).to_have_count(0)
    rendered(page)
    unmoved()

    # A double click puts the caret after the words, as ↑ does.
    words.dblclick()
    expect(editor).to_be_focused()
    page.keyboard.type("Y")
    expect(editor).to_have_js_property("value", "Fit the north bracket.Y")
    # Escape on the rewrite's own controls closes and keeps it as in its words.
    message.get_by_role("button", name="Save", exact=True).focus()
    page.keyboard.press("Escape")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-kept")).to_have_text("unsaved edit")
    expect(thread).to_be_visible()
    expect(message.locator(".lf-msg-edit")).to_be_focused()
    # Saved, the new words take the box's place, and the user stands on the thread.
    words.dblclick()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("Fit the bracket.")
    page.keyboard.press("Enter")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(words).to_have_text("Fit the bracket.")
    landed = {
        "panel": thread,
        "seat": thread,
        "card": thread.locator(".lf-page-thread"),
        "feed": thread.locator(
            ".lf-primary-part",
            has=page.locator(
                f'.lf-msg[data-lf-event="{message.get_attribute("data-lf-event")}"]'
            ),
        ),
    }[surface]
    expect(landed).to_be_focused()
    round_trip(page)
    rendered(page)
    unmoved()
    # From there, `c` writes in the thread's reply box.
    page.keyboard.press("c")
    expect(reply).to_be_focused()

    # Editing an earlier message is still work in this thread; the reply being
    # composed keeps its own words while the rewrite opens and closes beside it.
    write(reply, "My unfinished reply.")
    message.get_by_role("button", name="Edit message", exact=True).click()
    expect(editor).to_be_focused()
    expect(reply).to_have_js_property("value", "My unfinished reply.")
    page.keyboard.press("Escape")
    expect(message.locator(".lf-msg-edit")).to_be_focused()
    expect(reply).to_have_js_property("value", "My unfinished reply.")


# Words that wrap on every surface, an empty ATX heading, and a picture under them.
PICTURED = (
    "Fit the north bracket first.  The south one hangs from it, and its "
    "two bolts take the weight of the shelf once both brackets stand level.\n\n"
    "##\n\n"
    "Tighten   both bolts after.\n\n"
    "![Attached image](/media/051bee487bfb5d13.png)"
)

# Measure every word, including those on the caret line. A line can keep both
# edges while words within it move. List markers occupy the inset beside the words.
WORD_BOXES = r"""message => {
  const host = message.querySelector('.lf-msg-editor leaf-text');
  const words = host
    ? window.marginEditorRoots.get(host).querySelector('.cm-content')
    : message.querySelector('.lf-msg-text');
  const walker = document.createTreeWalker(words, NodeFilter.SHOW_TEXT);
  const boxes = [];
  const range = document.createRange();
  for (let node; (node = walker.nextNode()); ) {
    if (node.parentElement.closest('.lf-md-unseen, .lf-md-mark')) continue;
    for (const {0: word, index} of node.data.matchAll(/\S+/g)) {
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      const {left, top, right} = range.getBoundingClientRect();
      boxes.push([word, left, top, right]);
    }
  }
  return boxes;
}"""


def message_as_drawn(thread, message):
    """Where a message's head, words and picture stand, once its picture has loaded,
    and the answer after it."""
    picture = message.locator("img")
    picture.evaluate("image => image.decode()")
    return {
        "head": message.locator(".lf-msg-head").bounding_box(),
        "says": message.locator(".lf-msg-meta").inner_text(),
        "words": message.evaluate(WORD_BOXES),
        "picture": picture.bounding_box(),
        "answer": thread.locator(".lf-msg[data-lf-author=agent]").first.bounding_box()[
            "y"
        ],
        "height": message.bounding_box()["height"],
    }


@pytest.mark.parametrize("surface", ["panel", "seat", "card", "feed", "shelf"])
def test_a_rewrite_keeps_the_message_as_it_stood(browser, serve, surface):
    """Opening a rewrite of words with a picture must not move the picture from under the
    words to a cropped thumbnail over the field, pushing the words down by its height,
    nor, in the panel, rewrap the words, the field ignoring the room the message keeps
    at their end, nor take the head's time and receipt. Every line of the words
    keeps its place and its breaks, the picture its place and size and the head its
    words, and the turns after it theirs: the field's frame stands in the room around
    the words and picture, and Discard, Save and the picture's removal mark are all a
    rewrite adds. The panel holds its view's height while the rewrite is open, and the
    view stands on its foot, so a height held a fraction of a pixel off, as a whole
    pixel's rounding leaves it, carries the message by that fraction: a device pixel on
    a screen of two to the CSS pixel. So nothing moves at all."""
    page, thread, message = _rewrite_surface(
        browser, serve, surface, text=PICTURED, init_script=MARGIN_EDITOR_ROOTS
    )
    shown = message_as_drawn(thread, message)
    assert len({top for _, _, top, _ in shown["words"]}) >= 2, shown
    message.locator(".lf-msg-text").dblclick()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    rendered(page)
    editing = message_as_drawn(thread, message)
    assert editing["says"] == shown["says"]
    for side in ("x", "y", "width", "height"):
        for part in ("head", "picture"):
            # A head beside its thread's Resolve takes the room Resolve leaves while a
            # rewrite is open.
            if (part, side) == ("head", "width") and surface in (
                "card",
                "seat",
                "shelf",
            ):
                continue
            assert editing[part][side] == shown[part][side], (
                part,
                shown[part],
                editing[part],
            )
    for side in ("answer", "height"):
        assert editing[side] == shown[side], (shown, editing)
    assert editing["words"] == shown["words"]
    expect(
        message.get_by_role("button", name="Remove image", exact=True)
    ).to_be_attached()
    page.keyboard.press("Escape")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    rendered(page)
    assert message.evaluate(WORD_BOXES) == shown["words"]


# Words with a list under them, which the message draws with bullets and its rewrite
# with the `-` it was typed with.
LISTED = (
    "Ready?  Three checks before the bracket goes up:\n\n"
    "- the wall  takes a plug\n"
    "- the level `reads  0` true\n"
    "- both bolts are to hand\n\n"
    "Then fit   the north one first."
)


@pytest.mark.parametrize("scaled_firefox", ["1.5", "2"], indirect=True)
def test_a_rewrite_keeps_its_words_where_a_scaled_screen_drew_them(
    scaled_firefox, serve
):
    """Where Firefox lays a CSS pixel out over device pixels, as at 150% zoom or on a
    screen of two device pixels to one, opening a rewrite moves none of its lines. It
    snaps a border to whole device pixels, so a field framed by one would move every
    line by the fraction, and a bullet that grew its item's line by a fraction would
    move each item under it. Paragraphs and code spans keep the spaces between
    words, while a list item's own words collapse them."""
    page, _, message = _rewrite_surface(
        scaled_firefox, serve, "panel", text=LISTED, init_script=MARGIN_EDITOR_ROOTS
    )
    shown = message.evaluate(WORD_BOXES)
    assert len({top for _, _, top, _ in shown}) >= 5, shown
    message.locator(".lf-msg-text").dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", LISTED)
    rendered(page)
    assert message.evaluate(WORD_BOXES) == shown
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    rendered(page)
    assert message.evaluate(WORD_BOXES) == shown


def test_a_package_feed_keeps_a_rewrite_where_a_card_would(browser, serve):
    """A package reader drawing each message on its own, as the feature gallery's Feed
    mode does, has no thread card to open a rewrite in, so it could offer the user's own
    words no rewrite, and Resume writing could take a kept rewrite to the Threads panel.
    The Edit control opens it there, Save sends it, and words kept through the page's
    going come back under Resume writing on the next visit, on the message where Feed
    draws it, the reader staying in Feed. (A reload returns the user to the rewrite
    itself: tests/e2e/browser/navigation/arrival-record.spec.ts.)"""
    page, workspace, message = _rewrite_surface(browser, serve, "feed")
    mine = message.get_attribute("data-lf-event")
    feed = workspace.get_by_role("button", name="Feed", exact=True)
    # Each of the reader's outlets holds the one part it offers.
    outlets = workspace.locator(".reader > div")
    expect(outlets).to_have_count(3)
    for outlet in outlets.all():
        expect(outlet.locator(".lf-primary-part")).to_have_count(1)
    expect(
        workspace.locator(".lf-msg[data-lf-author=agent] .lf-msg-edit")
    ).to_have_count(0)

    message.hover()
    message.get_by_role("button", name="Edit message").click()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("Fit the south bracket.")
    page.keyboard.press("Enter")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-text")).to_have_text("Fit the south bracket.")
    expect(message.locator(".lf-edited")).to_have_text("edited")
    round_trip(page)
    edits = [e for e in events_model.read_events(serve.page_dir) if e["kind"] == "edit"]
    assert [(e["message"], e["text"]) for e in edits] == [
        (mine, "Fit the south bracket.")
    ]

    message.locator(".lf-msg-text").dblclick()
    expect(editor).to_be_focused()
    page.keyboard.type(" Or the east.")
    page.goto(page.url)
    wait_until_ready(page)
    feed.click()
    expect(message.locator(".lf-msg-kept")).to_have_text("unsaved edit")
    page.locator("body").focus()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Fit the south bracket. Or the east.")
    expect(feed).to_have_attribute("aria-pressed", "true")
    message.get_by_role("button", name="Discard").click()
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-kept")).to_have_count(0)
    expect(message.locator(".lf-msg-text")).to_have_text("Fit the south bracket.")


def test_a_rewrite_opened_on_held_words_starts_from_the_words_as_they_stand(
    browser, serve
):
    """A rewrite another tab made, which Feed holds back behind its news notice, would
    stay under a rewrite opened here if the editor opened on the old words over the old
    revision: even a Save of words the user had not changed would be sent, and the log
    would refuse it. Until the user changes them, the editor's words follow the message,
    so it shows the other rewrite and is written over it."""
    page, workspace, message = _rewrite_surface(browser, serve, "feed")
    mine = message.get_attribute("data-lf-event")
    words = message.locator(".lf-msg-text")
    other = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": mine,
            "base": mine,
            "text": "Fit the west bracket.",
        },
    )
    round_trip(page)
    # Feed holds the other rewrite back while the user reads the message.
    expect(workspace.locator(".lf-primary-news").first).to_have_text("1 new")
    expect(words).to_have_text("Fit the north bracket.")
    words.dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Fit the west bracket.")
    page.keyboard.type(" Twice.")
    page.keyboard.press("Enter")
    expect(words).to_have_text("Fit the west bracket. Twice.")
    round_trip(page)
    edits = [e for e in events_model.read_events(serve.page_dir) if e["kind"] == "edit"]
    assert [(e["text"], e["base"]) for e in edits] == [
        ("Fit the west bracket.", mine),
        ("Fit the west bracket. Twice.", other["id"]),
    ]


def test_one_unchanged_rewrite_stands_open_in_a_thread_across_its_readers(
    browser, serve, subtests
):
    """A rewrite opened on a message in Feed that stayed open there when the same
    message's rewrite was opened in another reader would stand two editors of one draft
    at once.
    Opening it in one reader closes it in the other, the message there reading as it
    stands. Opening a rewrite of one message closes a rewrite of another in the same
    thread whose words the user left as they were, in a thread card. A rewrite left open
    in Feed would stay open when another message's rewrite opened in another reader if
    each reader put aside only its own."""
    page, workspace, message = _rewrite_surface(
        browser, serve, "feed", size=(1408, 900), thanks=True
    )
    mine = message.get_attribute("data-lf-event")
    marker = page.locator('[data-lf-margin-for="cd-q"] .lf-margin-marker')

    def rewrite_in_feed():
        message.locator(".lf-msg-text").dblclick()
        expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
        marker.click()

    with subtests.test("the same message"):
        rewrite_in_feed()
        card = page.locator(f'.lf-margin-preview .lf-msg[data-lf-event="{mine}"]')
        card.locator(".lf-msg-text").dblclick()
        expect(card.locator(".lf-msg-editor leaf-text")).to_be_focused()
        expect(message.locator(".lf-msg-editor")).to_have_count(0)
        expect(message.locator(".lf-msg-text")).to_have_text("Fit the north bracket.")
    with subtests.test("another message"):
        rewrite_in_feed()
        said = page.locator(".lf-margin-preview .lf-msg[data-lf-author=user]").filter(
            has_text="Thanks."
        )
        # Named by its id, since an open rewrite holds its words in the box, not as text.
        thanks = page.locator(
            f'.lf-margin-preview .lf-msg[data-lf-event="{said.get_attribute("data-lf-event")}"]'
        )
        thanks.locator(".lf-msg-text").dblclick()
        expect(thanks.locator(".lf-msg-editor leaf-text")).to_be_focused()
        expect(workspace.locator(".lf-msg-editor")).to_have_count(0)
        expect(message.locator(".lf-msg-text")).to_have_text("Fit the north bracket.")
    with subtests.test("changed words follow when the card closes"):
        preview = page.locator(".lf-margin-preview")
        card = preview.locator(f'.lf-msg[data-lf-event="{mine}"]')
        close = preview.locator(".lf-margin-preview-close")
        card.locator(".lf-msg-text").dblclick()
        expect(card.locator(".lf-msg-editor leaf-text")).to_be_focused()
        close.click()
        expect(preview).to_be_hidden()
        expect(card).to_have_count(0)
        expect(message.locator(".lf-msg-editor")).to_have_count(0)

        marker.click()
        card.locator(".lf-msg-text").dblclick()
        expect(card.locator(".lf-msg-editor leaf-text")).to_be_focused()
        page.keyboard.type(" Changed.")
        close.click()
        expect(preview).to_be_hidden()
        expect(card).to_have_count(0)
        expect(message.locator(".lf-msg-editor leaf-text")).to_have_js_property(
            "value", "Fit the north bracket. Changed."
        )
        message.get_by_role("button", name="Discard").click()
        expect(message.locator(".lf-msg-editor")).to_have_count(0)


def test_a_rewrite_edited_back_to_its_message_s_words_gives_way_to_another(
    browser, serve
):
    """A rewrite whose words the user changed and then changed back to exactly what the
    message says holds nothing of theirs, so it closes when a rewrite of another message
    opens in its thread, as one never changed does, rather than standing open beside
    it."""
    page, thread, message = _rewrite_surface(browser, serve, "panel", thanks=True)
    message.locator(".lf-msg-text").dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    page.keyboard.type("!")
    page.keyboard.press("Backspace")
    expect(editor).to_have_js_property("value", "Fit the north bracket.")
    said = thread.locator(".lf-msg[data-lf-author=user]").filter(has_text="Thanks.")
    # Named by its id, since an open rewrite holds its words in the box, not as text.
    thanks = thread.locator(
        f'.lf-msg[data-lf-event="{said.get_attribute("data-lf-event")}"]'
    )
    thanks.locator(".lf-msg-text").dblclick()
    expect(thanks.locator(".lf-msg-editor leaf-text")).to_be_focused()
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    expect(message.locator(".lf-msg-text")).to_have_text("Fit the north bracket.")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_discarded_rewrite_comes_back(request, serve, engine):
    """Discard throws a rewrite's changed words away, so a stray press could lose a long
    rewrite for good. ⌘Z opens the message on those exact words again, without sending
    them. A rewrite opened on its message returns the user to its Edit control, where
    the discard's notice offers that Undo at once; one ↑ opened returns them to the
    reply box, which keeps ⌘Z for its own words until the caret leaves it. Save then
    sends the words as any rewrite. Each engine hands ⌘Z to the box's editor first."""
    page, _, message = _rewrite_surface(request.getfixturevalue(engine), serve, "panel")
    editor = message.locator(".lf-msg-editor leaf-text")
    edit = message.locator(".lf-msg-edit")
    reply = page.locator(PANEL_REPLY)
    rewritten = "  Fit both brackets and keep the longer explanation.  "

    def edits():
        return [
            e["text"]
            for e in events_model.read_events(serve.page_dir)
            if e["kind"] == "edit"
        ]

    def comes_back():
        expect(editor).to_be_focused()
        expect(editor).to_have_js_property("value", rewritten)
        expect(editor).to_have_js_property("selectionStart", len(rewritten))
        expect_panel_says(page, "Undone: discarded an edit of “Fit the north bracket.”")
        assert edits() == []

    message.locator(".lf-msg-text").dblclick()
    write(editor, rewritten)
    message.get_by_role("button", name="Discard").click()
    expect(editor).to_have_count(0)
    expect(message.locator(".lf-msg-text")).to_have_text("Fit the north bracket.")
    expect(edit).to_be_focused()
    expect_panel_says(page, "Edit discarded · Undo")
    page.keyboard.press("ControlOrMeta+z")
    comes_back()
    # Opened again on the message, the rewrite returns there again; reopening the
    # freshly discarded untouched box and pressing ⌘Z restores the discard too.
    message.get_by_role("button", name="Discard").click()
    expect(edit).to_be_focused()
    edit.click()
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Fit the north bracket.")
    page.keyboard.press("ControlOrMeta+z")
    comes_back()
    message.get_by_role("button", name="Discard").click()
    expect(edit).to_be_focused()

    reply.focus()
    page.keyboard.press("ArrowUp")
    write(editor, rewritten)
    message.get_by_role("button", name="Discard").click()
    expect(editor).to_have_count(0)
    expect(reply).to_be_focused()
    expect_panel_says(page, "Edit discarded · Undo", says=False)
    # In the reply box, ⌘Z is the box's own.
    page.keyboard.press("ControlOrMeta+z")
    expect(editor).to_have_count(0)
    page.keyboard.press("Escape")
    expect_panel_says(page, "Edit discarded · Undo")
    page.keyboard.press("ControlOrMeta+z")
    comes_back()
    message.get_by_role("button", name="Save", exact=True).click()
    round_trip(page)
    expect(editor).to_have_count(0)
    assert edits() == [rewritten]


def test_a_rewrite_saves_its_exact_words(browser, serve):
    """Saving the message's own words changes nothing, but a rewrite that changes only
    their leading or trailing space saves it: that space is part of what a rewrite
    sends, as a suggestion's newline is, and an editor comparing trimmed words would
    drop it as "No change to save"."""
    page, _, message = _rewrite_surface(browser, serve, "panel")
    editor = message.locator(".lf-msg-editor leaf-text")
    message.locator(".lf-msg-text").dblclick()
    expect(editor).to_be_focused()
    page.keyboard.press("Enter")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    message.locator(".lf-msg-text").dblclick()
    expect(editor).to_be_focused()
    page.keyboard.type(" ")
    page.keyboard.press("Enter")
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    round_trip(page)
    edits = [e for e in events_model.read_events(serve.page_dir) if e["kind"] == "edit"]
    assert [e["text"] for e in edits] == ["Fit the north bracket. "]


def test_a_double_click_on_a_message_s_copy_is_the_control_s(browser, serve):
    """A double click on the user's words opens them for rewriting. One on a code block's
    Copy belongs to Copy, though the click arrives retargeted to the control's host, and
    one on words that preview, as the message's time does, reads them."""
    page, _, message = _rewrite_surface(
        browser, serve, "panel", text="Fit it:\n\n```\nnorth\n```"
    )
    message.locator("pre").hover()
    copy = page.locator(".lf-code-copy")
    expect(copy).to_be_visible()
    copy.dblclick()
    rendered(page)
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    message.locator(".lf-msg-head time").dblclick()
    rendered(page)
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    message.locator(".lf-msg-text p").dblclick()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()


PICTURE = "![Attached image](/media/051bee487bfb5d13.png)"


def test_a_rewrite_under_a_finger_keeps_its_message_head(browser, serve):
    """Under a finger a message's head holds the row its control stands in. An open
    rewrite's Discard and Save that took that row's height from the room they need
    across would grow a message below the first a tall head and push the reply box
    down. The
    head keeps its row, and the box's words take the floor a field's type needs on a
    phone, the one size that changes."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    first = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "rewritten",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
        },
    )
    answer = append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Indexer",
            "session": "worker-1",
            "parent": first["id"],
            "responds": first["id"],
            "text": "Fitted.",
        },
    )
    second = append_carried_log_record(
        d,
        {"kind": "reply", "author": "user", "parent": answer["id"], "text": "Thanks."},
    )
    context = browser.new_context(
        is_mobile=True, has_touch=True, viewport={"width": 390, "height": 844}
    )
    page = open_page(browser, url, context=context)
    thread = open_panel_thread(page, first["id"])
    message = thread.locator(f'.lf-msg[data-lf-event="{second["id"]}"]')
    expect(message).to_be_visible()
    rendered(page)
    head = message.locator(".lf-msg-head")
    rest = head.bounding_box()
    message.locator(".lf-msg-edit").tap()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    rendered(page)
    now = head.bounding_box()
    assert abs(now["height"] - rest["height"]) < 0.5, (rest, now)
    for name in ("Discard", "Save"):
        box = message.get_by_role("button", name=name, exact=True).bounding_box()
        assert (
            now["y"] - 1 <= box["y"] + box["height"] / 2 <= now["y"] + now["height"] + 1
        )


# Where an open rewrite's Discard and Save stand on their message's head, from the
# first's left to the last's right across the head's height, and the head's words
# under them.
UNDER_EDIT_ACTIONS = """message => {
  const head = message.querySelector(':scope > .lf-msg-head');
  const h = head.getBoundingClientRect();
  const controls = [...message.querySelectorAll('.lf-msg-edit-actions > button')]
    .map((b) => b.getBoundingClientRect());
  const words = [];
  const walk = document.createTreeWalker(head, NodeFilter.SHOW_TEXT);
  for (let t = walk.nextNode(); t; t = walk.nextNode()) {
    const range = document.createRange();
    range.selectNodeContents(t);
    for (const r of range.getClientRects())
      if (r.width) words.push({left: r.left, right: r.right, says: t.data.trim()});
  }
  const left = controls[0].left, right = controls.at(-1).right;
  return {
    box: {x: left, y: h.top, width: right - left, height: h.height},
    under: words.filter((w) => w.right > left && w.left < right),
  };
}"""


def test_a_cards_message_controls_cover_its_head(browser, serve):
    """The margin card draws no reactions, so a head that kept no room for a message's
    control would stand an open rewrite's Discard and Save over the head's time and
    receipt, the words and the controls reading through each other. The pair, two
    glyphs, stands among the head's controls in its Edit's place, and the head's labels
    give up its room: nothing of them shows under the pair while the rewrite is open,
    and opening it moves none of the head's words. The row is the rewrite's: the card's
    Resolve leaves it while the rewrite is open.

    Under a finger each glyph takes the aim floor, so on a card as narrow as the margin
    beside its words the pair reaches past the Edit's room into the head's labels,
    which it doesn't under a fine pointer. A touch screen 1440 wide stands the card in
    that margin, 336 px wide; a narrower window puts it under its words at the full
    measure, where the labels end clear of the pair."""
    context = browser.new_context(has_touch=True, is_mobile=True)
    page, card, message = _rewrite_surface(
        browser,
        serve,
        "card",
        size=(1440, 844),
        context=context,
        sent="2025-09-24T10:44:00+00:00",
    )
    # A saved rewrite marks the message edited, and the agent owes it an answer. With
    # an old message's date, the head carries its labels out to its end.
    message.locator(".lf-msg-edit").tap()
    page.keyboard.type(" Then the south one.")
    with sending(page, "the first rewrite"):
        message.get_by_role("button", name="Save", exact=True).tap()
    expect(message.locator(".lf-edited")).to_be_visible()
    head = message.locator(".lf-msg-head")
    rendered(page)
    words = head.evaluate(FIRST_LINE)
    message.locator(".lf-msg-edit").tap()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    rendered(page)
    assert head.evaluate(FIRST_LINE) == pytest.approx(words, abs=0.5)
    resolve = card.get_by_role("button", name="Resolve thread", exact=True)
    expect(resolve).to_be_hidden()
    pair = message.evaluate(UNDER_EDIT_ACTIONS)
    assert pair["under"], f"no words of the head reach under the pair: {pair}"
    shown = page.screenshot(clip=pair["box"])
    # The head's words go clear; hiding the head would hide the pair standing in it.
    head.evaluate(
        "head => head.querySelectorAll("
        "':scope > :not(.lf-msg-control-room), :scope > :not(.lf-msg-control-room) *')"
        ".forEach((e) => e.style.setProperty('color', 'transparent', 'important'))"
    )
    one_frame(page)
    assert page.screenshot(clip=pair["box"]) == shown, "the head shows under the pair"
    page.keyboard.press("Escape")
    expect(resolve).to_be_visible()


def test_a_card_s_edit_tapped_in_firefox_opens_its_rewrite(firefox_browser, serve):
    """Firefox focuses an Edit the user taps, and leaves it focused without a word as
    the rewrite takes its place: the card stays open, and the rewrite's box takes the
    user, as it does in Chromium, which blurs the button it takes away."""
    context = firefox_browser.new_context(has_touch=True)
    _page, card, message = _rewrite_surface(
        firefox_browser, serve, "card", size=(1440, 844), context=context
    )
    message.locator(".lf-msg-edit").tap()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    expect(card).to_be_visible()


@pytest.mark.parametrize(
    "previous", ["reply-after-empty-anchored-comment-box", "drawing"]
)
def test_a_discarded_rewrite_hands_resume_writing_back(browser, serve, previous):
    """Resume writing must not return to a rewrite Discard has thrown away, reopening
    it on the message's own words, ahead of the reply the user had been writing. A rewrite
    discarded hands Resume writing back to the place written in before it, including
    a drawing whose accompanying words are still empty. An emptied anchored comment box between
    the reply and rewrite has nothing to resume and must not take the reply's place."""
    page, _, message = _rewrite_surface(browser, serve, "panel")
    reply = page.locator(PANEL_REPLY)
    mine = message.get_attribute("data-lf-event")
    if previous == "drawing":
        page.keyboard.press("Escape")
        draw_over(page, page.locator("#cd-q"))
        resume = page.locator(".lf-response-control")
        expect(resume).to_be_focused()
        expect(page.locator(".lf-drawing-pending")).to_have_count(1)
        page.keyboard.press("Escape")
    else:
        resume = reply
        reply.click()
        page.keyboard.type("A reply in progress")
        page.keyboard.press("Escape")
        page.locator("#cd-lede").click(modifiers=["Alt"])
        field = page.locator(".lf-response-control")
        field.click()
        page.keyboard.type("x")
        page.keyboard.press("Backspace")
        expect(field).to_have_js_property("value", "")
        page.keyboard.press("Escape")
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(field).to_be_focused()
        expect(field).to_have_js_property("value", "")
        page.keyboard.press("Escape")
    open_panel_thread(page, mine)
    message.locator(".lf-msg-text").dblclick()
    page.keyboard.type(" and more")
    message.get_by_role("button", name="Discard").click()
    expect(message.locator(".lf-msg-edit")).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(resume).to_be_focused()
    expect(resume).to_have_js_property(
        "value", "" if previous == "drawing" else "A reply in progress"
    )
    if previous == "drawing":
        expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    expect(message.locator(".lf-msg-editor")).to_have_count(0)


def test_edit_restores_saved_caret_for_a_kept_rewrite_after_reload(browser, serve):
    """Opening Edit on a message with an unsent rewrite draft restores the saved caret
    after a reload, matching Resume writing, while discarding clears it so Edit starts
    at the end again."""
    page, _, message = _rewrite_surface(browser, serve, "panel")
    mine = message.get_attribute("data-lf-event")
    original = message.locator(".lf-msg-text").inner_text()
    caret = "field => [field.selectionStart, field.selectionEnd]"

    message.locator(".lf-msg-edit").click()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    assert editor.evaluate(caret) == [len(original), len(original)]

    page.keyboard.type(" edited")
    updated = f"{original} edited"
    for _ in range(4):
        page.keyboard.press("ArrowLeft")
    saved_at = len(updated) - 4
    assert editor.evaluate(caret) == [saved_at, saved_at]
    page.keyboard.press("Escape")
    wait_for(
        lambda: stored_draft_text(page, f"rewrite:{mine}"),
        lambda text: text == updated,
        failure="the rewrite draft never reached the server",
    )

    page.reload()
    wait_until_ready(page)
    open_panel_thread(page, mine)
    reopened = page.locator(f'.lf-msg[data-lf-event="{mine}"]')
    reopened.locator(".lf-msg-edit").click()
    editor = reopened.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    assert editor.evaluate(caret) == [saved_at, saved_at]
    page.keyboard.type("Z")
    expect(editor).to_have_js_property(
        "value", f"{updated[:saved_at]}Z{updated[saved_at:]}"
    )

    reopened.get_by_role("button", name="Discard").click()
    expect(reopened.locator(".lf-msg-edit")).to_be_focused()
    reopened.locator(".lf-msg-edit").click()
    expect(editor).to_be_focused()
    assert editor.evaluate(caret) == [len(original), len(original)]


def test_drawing_only_draft_and_earlier_caret_survive_reload(browser, serve):
    """A drawing-only anchored comment has a null selection; reloading keeps it at the
    top of the writing-place stack and preserves an earlier draft's saved caret."""
    page, _, message = _rewrite_surface(browser, serve, "panel")
    mine = message.get_attribute("data-lf-event")
    reply = page.locator(PANEL_REPLY)
    caret = "field => [field.selectionStart, field.selectionEnd]"

    reply.click()
    page.keyboard.type("Earlier reply")
    for _ in range(5):
        page.keyboard.press("ArrowLeft")
    assert reply.evaluate(caret) == [8, 8]
    wait_for(
        lambda: stored_draft_text(page, f"reply:{mine}"),
        lambda text: text == "Earlier reply",
        failure="the earlier reply draft never reached the server",
    )
    page.keyboard.press("Escape")

    draw_over(page, page.locator("#cd-q"))
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)
    page.keyboard.press("Escape")
    wait_for(
        lambda: any(
            (entry.get("payload") or {}).get("drawing")
            for entry in stored_drafts(page).values()
        ),
        bool,
        failure="the drawing draft never reached the server",
    )

    page.reload()
    wait_until_ready(page)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(".lf-response-control")).to_be_focused()
    expect(page.locator(".lf-drawing-pending")).to_have_count(1)

    page.keyboard.press("Escape")
    open_panel_thread(page, mine)
    expect(reply).to_have_js_property("value", "Earlier reply")
    assert reply.evaluate(caret) == [8, 8]


def test_a_long_rewrite_keeps_its_caret_in_view(browser, serve, subtests):
    """In a long message in the page's flow, each key in its rewrite aimed a landing at
    the whole box, pulling its top into view and then back to the caret. Typing keeps
    the view where the caret is. A message taller than the panel opened its rewrite with
    the caret, after its last word, far below the panel's foot, so the first key jumped
    the view. It opens with the line its caret stands on in view. A message taller than
    half the window opened a rewrite capped at that height, as a reply box is, so the
    box shrank and its words scrolled up under its top edge to the caret; the rewrite
    keeps the message's height, and its thread's view scrolls to the caret instead."""
    url = serve(THREAD_DIFF_PAGE)
    long = "\n\n".join(
        f"Paragraph {n}: the steel pair held through the frost of February."
        for n in range(30)
    )
    in_flow, in_panel = (
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": long,
                **place,
            },
        )["id"]
        for place in ({"anchor": {"element": "cd-q"}}, {})
    )
    page = open_page(browser, url)
    resized(page, 1400, 900)

    with subtests.test("typing in the page's flow"):
        thread = page.locator("#cd-q .lf-page-thread").first
        reply = thread.locator(".lf-thread-reply leaf-text").first
        reply.scroll_into_view_if_needed()
        reply.click()
        message = thread.locator(f'.lf-msg[data-lf-event="{in_flow}"]')
        height = message.bounding_box()["height"]
        page.keyboard.press("ArrowUp")
        editor = message.locator(".lf-msg-editor leaf-text")
        expect(editor).to_be_focused()
        rendered(page)
        assert message.bounding_box()["height"] == pytest.approx(height, abs=0.5)
        before = page.evaluate("() => document.scrollingElement.scrollTop")
        page.keyboard.type("Z")
        rendered(page)
        after = page.evaluate("() => document.scrollingElement.scrollTop")
        assert abs(after - before) < 30, (before, after)

    with subtests.test("opening in the panel"):
        thread = open_panel_thread(page, in_panel)
        page.locator(PANEL_REPLY).focus()
        message = thread.locator(f'.lf-msg[data-lf-event="{in_panel}"]')
        height = message.bounding_box()["height"]
        page.keyboard.press("ArrowUp")
        editor = message.locator(".lf-msg-editor leaf-text")
        expect(editor).to_be_focused()
        rendered(page)
        assert message.bounding_box()["height"] == pytest.approx(height, abs=0.5)
        last = editor.evaluate(
            """n => { const box = n.getBoundingClientRect();
              const line = parseFloat(getComputedStyle(n).lineHeight);
              const list = document.querySelector('.lf-fp-view[data-lf-route="thread"]')
                .getBoundingClientRect();
              const reply = document.querySelector('.lf-fp-field .lf-thread-reply')
                .getBoundingClientRect();
              return [box.bottom - line, box.bottom, list.top,
                Math.min(list.bottom, reply.top)]; }"""
        )
        assert last[2] <= last[0] and last[1] <= last[3] + 1, last


def _open_panel_rewrite(browser, serve):
    """The user's last turn in a panel thread opened for a rewrite by ↑ from the empty
    reply, its caret after its last word: the page, the thread's view (its scroller),
    the thread's id, and the rewrite's field."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Opening turn. " + LANDING_WORDS * 3)
    for author, text in (
        ("agent", "An answer. " + LANDING_WORDS * 4),
        ("user", "Then we need to never do things like that. " + LANDING_WORDS),
    ):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": author,
                **({"agent": "Indexer"} if author == "agent" else {}),
                "parent": root,
                "text": text,
            },
        )
    page = open_page(browser, url)
    resized(page, 1200, 700)
    view = open_panel_thread(page, root)
    page.locator(PANEL_REPLY).focus()
    page.keyboard.press("ArrowUp")
    field = view.locator(".lf-msg-editor .lf-compose-field")
    expect(field.locator("leaf-text")).to_be_focused()
    return page, view, root, field


def test_a_rewrite_growing_at_its_end_in_the_panel_keeps_its_frame_in_view(
    browser, serve
):
    """Lines typed after the last word of a rewrite in the panel's thread view grow its
    field past the view's foot. The view follows the whole message while it fits, from
    the line break on, so the field's frame stays in sight with no fade or jump to the
    end over it (`data-lf-more-below`). Following only the caret left the frame's foot
    below the view, under its fade. A key that adds no line leaves the view where the
    user scrolled it."""
    page, view, _, field = _open_panel_rewrite(browser, serve)

    def shows_its_frame():
        rendered(page)
        stands = field.evaluate(
            """field => {
              const view = field.closest('.lf-fp-view');
              return {
                frame: field.getBoundingClientRect().bottom,
                foot: view.getBoundingClientRect().bottom,
                more: view.hasAttribute('data-lf-more-below'),
              };
            }"""
        )
        assert stands["frame"] <= stands["foot"] and not stands["more"], stands

    for line in range(4):
        page.keyboard.press("Shift+Enter")
        shows_its_frame()
        page.keyboard.type(f"Line {line} of the words added at the end.")
        shows_its_frame()

    for _ in range(3):
        page.keyboard.press("ArrowUp")
    view.evaluate("view => { view.scrollTop -= 40; }")
    rendered(page)
    scrolled = view.evaluate("view => view.scrollTop")
    page.keyboard.type("x")
    rendered(page)
    assert view.evaluate("view => view.scrollTop") == scrolled


def test_a_rewrite_growing_over_new_reply_stands_clear_of_it(browser, serve):
    """While an answer waits past the view's foot, New reply sticks there and covers
    what passes under it. A rewrite growing at the foot keeps its frame above New reply,
    as above a pinned reply row."""
    page, view, root, field = _open_panel_rewrite(browser, serve)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Indexer",
            "parent": root,
            "text": "A long answer. " + LANDING_WORDS * 12,
        },
    )
    told(page)
    new_reply = view.locator(".lf-awaited")
    expect(new_reply).to_be_visible()
    for line in range(4):
        page.keyboard.press("Shift+Enter")
        page.keyboard.type(f"Line {line} of the words added at the end.")
        rendered(page)
        frame = field.evaluate("field => field.getBoundingClientRect().bottom")
        assert frame <= new_reply.evaluate(
            "foot => foot.getBoundingClientRect().top"
        ), line
    expect(field.locator("leaf-text")).to_be_focused()


def test_opening_a_rewrite_after_a_shortened_message_leaves_no_gap(browser, serve):
    """When an edit shortens an earlier message in the thread the user is in, the reply
    box stays where it stood with no empty band above it, and opening and closing a
    rewrite on the latest message keeps that message where it stood."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    mine = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
            "anchor": {"element": "cd-q"},
        },
    )
    long = " ".join(["The steel pair held through the frost of February."] * 12)
    agents = [
        append_carried_log_record(
            d,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Indexer",
                "session": "worker-1",
                "parent": mine["id"],
                "responds": mine["id"],
                "text": long,
            },
        )
        for _ in range(3)
    ]
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "user",
            "parent": agents[2]["id"],
            "text": "Thanks.",
        },
    )
    page = open_page(browser, url)
    resized(page, 1400, 1000)
    thread = page.locator("#cd-q .lf-page-thread").first
    reply = thread.locator(".lf-thread-reply leaf-text").first
    reply.scroll_into_view_if_needed()
    reply.click()
    rendered(page)

    def reply_gap():
        return thread.evaluate(
            """node => {
              const transcript = node.querySelector('.lf-thread-transcript');
              const row = node.querySelector('.lf-thread-reply');
              return row.getBoundingClientRect().top
                - transcript.getBoundingClientRect().bottom;
            }"""
        )

    resting_gap = reply_gap()
    before_reply_y = reply.bounding_box()["y"]
    append_carried_log_record(
        d,
        {
            "kind": "edit",
            "author": "agent",
            "agent": "Indexer",
            "session": "worker-1",
            "message": agents[1]["id"],
            "text": "Short.",
        },
    )
    told(page)
    edited = thread.locator(f'.lf-msg[data-lf-event="{agents[1]["id"]}"] .lf-msg-text')
    expect(edited).to_have_text("Short.")
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    assert reply.bounding_box()["y"] == pytest.approx(before_reply_y, abs=1)
    assert reply_gap() == pytest.approx(resting_gap, abs=0.5)
    reply.click()
    rendered(page)
    latest = thread.locator(".lf-msg").last
    held = latest.bounding_box()
    page.keyboard.press("ArrowUp")
    expect(latest.locator(".lf-msg-editor leaf-text")).to_be_focused()
    rendered(page)
    assert abs(latest.bounding_box()["y"] - held["y"]) < 0.5
    page.keyboard.press("Escape")
    rendered(page)
    assert abs(latest.bounding_box()["y"] - held["y"]) < 0.5


def test_undoing_a_tall_rewrite_in_a_margin_card_collapses_the_card(browser, serve):
    """Saving a taller rewrite in a margin card grows the card, and undoing that edit
    returns the card to its prior height with no empty band above the reply box."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Why this cap?", {"element": "how-cap"})
    page = open_page(browser, url)
    resized(page, 1400, 900)
    page.locator('[data-lf-margin-for="how-cap"] .lf-margin-marker').click()
    card = page.locator(".lf-margin-preview")
    opening = card.locator(f'.lf-msg[data-lf-message="{root}"]')
    expect(opening).to_be_visible()
    rendered(page)
    resting_height = card.bounding_box()["height"]
    opening.hover()
    opening.locator(".lf-msg-edit").click()
    editor = opening.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_visible()
    write(editor, "Line 1\n\nLine 2\n\nLine 3\n\nLine 4")
    with sending(page, "the tall edit"):
        page.keyboard.press("Enter")
    expect(opening.locator(".lf-msg-editor")).to_have_count(0)
    rendered(page)
    assert card.bounding_box()["height"] > resting_height + 40
    with sending(page, "undoing the tall edit"):
        page.keyboard.press("ControlOrMeta+z")
    expect(opening.locator(".lf-msg-text")).to_have_text("Why this cap?")
    rendered(page)
    assert card.bounding_box()["height"] == pytest.approx(resting_height, abs=0.5)


def test_a_version_lands_once_the_card_holding_an_unsent_reply_closes(browser, serve):
    """The user leaves words in a card's reply box, rewrites a message above it, and
    closes the card. They are writing nothing then, so the next version lands, and the
    reply's words are still in its box."""
    url = live_url(serve(PANEL_PAGE))
    root = panel_comment(serve.page_dir, "Why this cap?", {"element": "how-cap"})
    page = open_page(browser, url)
    resized(page, 1400, 900)
    marker = page.locator('[data-lf-margin-for="how-cap"] .lf-margin-marker')
    marker.click()
    card = page.locator(".lf-margin-preview")
    reply = card.locator('leaf-text[name="reply"]')
    write(reply, "Unsent words.")
    opening = card.locator(f'.lf-msg[data-lf-message="{root}"]')
    opening.locator(".lf-msg-text").dblclick()
    write(opening.locator(".lf-msg-editor leaf-text"), "Why this cap now?")
    with sending(page, "the rewrite"):
        page.keyboard.press("Enter")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    stamp_page(
        serve.page_dir,
        PANEL_PAGE.replace("</main>", "<p>New.</p></main>"),
        "add a line",
    )
    wait_for_revision(page, 2)
    marker.click()
    expect(reply).to_have_js_property("value", "Unsent words.")


def test_a_second_rewrite_lands_over_a_first_still_sending(browser, serve):
    """A rewrite opened while the one before it is still on its way names that one by
    the id the log gave it, once the log has answered. Named by its pending id, which
    the log never knew, it would be refused as stale."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    mine = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "rewritten",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
        },
    )
    page = open_page(browser, url)
    resized(page, 1200, 900)
    thread = open_panel_thread(page, mine["id"])
    message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    seen = False

    def hold_first(route):
        nonlocal seen
        if route.request.method == "POST" and not seen:
            seen = True
            return True
        return False

    with hold_routes(page, "**/api/event", when=hold_first) as held:
        editor = message.locator(".lf-msg-editor leaf-text")
        message.locator(".lf-msg-text").dblclick()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("First.")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the first rewrite")
        expect(message.locator(".lf-msg-text")).to_have_text("First.")
        message.locator(".lf-msg-text").dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("Second.")
        page.keyboard.press("Enter")
        held.pop(0).continue_()
        round_trip(page)
        edits = [e for e in events_model.read_events(d) if e["kind"] == "edit"]
        assert [(e["text"], e["base"]) for e in edits] == [
            ("First.", mine["id"]),
            ("Second.", edits[0]["id"]),
        ]
        expect(message.locator(".lf-msg-kept")).to_have_count(0)


def test_a_second_rewrite_over_a_refused_first_goes_with_it(browser, serve):
    """A rewrite written over one still sending names that one, by its pending id. When
    the log refuses the first, those written over it have nothing left to stand on: they
    go with it, the latest words back in the message's rewrite draft, rather than
    left on the message as unsent words over an id the log never took."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    mine = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "rewritten",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
        },
    )
    page = open_page(browser, url)
    resized(page, 1200, 900)
    thread = open_panel_thread(page, mine["id"])
    message = thread.locator(f'.lf-msg[data-lf-event="{mine["id"]}"]')
    held = []
    later = []

    def route(route):
        if route.request.method != "POST":
            route.continue_()
        elif not held:
            held.append(route)
        else:
            later.append(route.request.post_data_json)
            route.continue_()

    with hold_routes(page):
        page.route("**/api/event", route)
        editor = message.locator(".lf-msg-editor leaf-text")
        message.locator(".lf-msg-text").dblclick()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("First.")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the first rewrite")
        message.locator(".lf-msg-text").dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("Second.")
        page.keyboard.press("Enter")
        # A third over the second names only the second, so it goes by way of it.
        message.locator(".lf-msg-text").dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("Third.")
        page.keyboard.press("Enter")

        attempt = held[0].request.post_data_json["attempt"]
        with page.expect_response(lambda response: "/api/event" in response.url):
            held.pop(0).fulfill(
                status=400,
                json={
                    "ok": False,
                    "attempt": attempt,
                    "error": "refused before append",
                    "final": True,
                },
            )
        round_trip(page)
        assert [event for event in later if event.get("kind") == "edit"] == []
        assert not [e for e in events_model.read_events(d) if e["kind"] == "edit"]
        expect(message.locator(".lf-msg-text")).to_have_text("Fit the north bracket.")
        assert stored_draft_text(page, f"rewrite:{mine['id']}") == "Third."
        consume_browser_errors(page, http_error_console(400))


def test_a_card_at_the_windows_foot_grows_back_to_how_it_stood(
    browser, serve, subtests
):
    """A card whose target stands low in the window stands against the window's foot,
    where it grows no taller than the room under its top, or than it has stood. An open
    rewrite shorter than the message shrinks the card with it from the top, the
    window's foot keeping its foot; were the card to grow no taller than it then stood,
    saving a rewrite of its message unchanged, or discarding words shortened in the
    rewrite, would leave the message a scrolling box clipped mid-line, and so would
    shorter words saved and then the long ones again. It grows back to the tallest it
    stood while its line stays put. A rewrite of a message taller than half the window
    stopped there, as a reply box does, shrinking the card and scrolling its first lines
    away under the field's top; it keeps the message's height, as a shorter one does.

    A field that ended unchanged words further out than the message does would rewrap
    their lines as the rewrite opened. They end where the message's do."""
    url = serve(LONG_PAGE)
    held = (
        "/dispatch\n\nI think this makes sense, but we need to think about "
        "how to change our Todos first, to handle a tree structure.\n\nLay out "
        "options for our ontology.\n\nAlso, look first at how we can complete "
        "any existing clean-ups, given recent changes, as a precursor to "
        "embarking on adding this\n\nThen after that we can come back to this "
        "session and look at changing our implementation"
    )
    line = "The steel pair held through the frost of February, and the bracket with it."
    long = "\n\n".join([line] * 9)
    thread_at = {
        anchor: append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": {"element": anchor},
            },
        )["id"]
        for anchor, text in (("p30", held), ("p40", long))
    }
    page = open_page(browser, url)
    # Check where the card rests once it has moved, without container transitions.
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1512, 860)
    card = page.locator(".lf-margin-preview")

    def at_the_foot(anchor):
        """Open the card on `anchor` at the window's foot, and return its message, where
        the card stands and how to hold the card to it."""
        page.locator(f"#{anchor}").evaluate("n => n.scrollIntoView({block: 'end'})")
        rendered(page)
        page.locator(f'[data-lf-margin-for="{anchor}"] .lf-margin-marker').click()
        message = card.locator(f'.lf-msg[data-lf-event="{thread_at[anchor]}"]')
        words = message.locator(".lf-msg-text")
        expect(message).to_be_visible()
        rendered(page)
        assert card.get_attribute("data-lf-plane") == "window", (
            "the card does not stand against the window's foot, so this proves nothing"
        )

        def standing():
            editor = message.locator(".lf-msg-editor leaf-text")
            return {
                "scroll": page.evaluate("scrollY"),
                "card": card.bounding_box(),
                "words": (editor if editor.count() else words).evaluate(FIRST_LINE),
                "scrolls": card.locator(".lf-thread-transcript").evaluate(
                    "t => t.scrollHeight > t.clientHeight"
                ),
            }

        stood = standing()
        assert not stood["scrolls"]

        def as_it_stood():
            now = standing()
            assert now["scroll"] == stood["scroll"], (
                "editing a floating card scrolled its subject, resetting its held height",
                now,
                stood,
            )
            for side in ("y", "height"):
                assert abs(now["card"][side] - stood["card"][side]) < 0.5, (now, stood)
            assert abs(now["words"][1] - stood["words"][1]) < 0.5, (now, stood)
            assert not now["scrolls"], now

        return message, stood, as_it_stood

    with subtests.test("a rewrite its field holds whole"):
        message, _, as_it_stood = at_the_foot("p30")
        words = message.locator(".lf-msg-text")
        editor = message.locator(".lf-msg-editor leaf-text")
        column = """n => { const r = n.getBoundingClientRect(), s = getComputedStyle(n);
          return [r.left + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth),
                  r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth)]; }"""
        text_column = words.evaluate(column)
        words.dblclick()
        expect(editor).to_be_focused()
        rendered(page)
        for edge, at in zip(editor.evaluate(column), text_column, strict=True):
            assert abs(edge - at) < 0.5, (editor.evaluate(column), text_column)
        # Open, the rewrite takes the message's place exactly: the card neither grows nor
        # scrolls the rewrite's top under the message's head, and its words keep their line.
        as_it_stood()
        page.keyboard.press("Enter")
        expect(message.locator(".lf-msg-editor")).to_have_count(0)
        rendered(page)
        as_it_stood()

        words.dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("Short.")
        rendered(page)
        page.keyboard.press("Escape")
        expect(message.locator(".lf-msg-editor")).to_have_count(0)
        rendered(page)
        as_it_stood()

    # Its own thread, opened from its own marker, whatever the case above left open. It
    # writes to the log, so it comes last.
    with subtests.test("a rewrite taller than half the window"):
        message, _, as_it_stood = at_the_foot("p40")
        words = message.locator(".lf-msg-text")
        assert words.bounding_box()["height"] > 860 / 2, (
            "the words are no taller than half the window, so this proves nothing"
        )
        editor = message.locator(".lf-msg-editor leaf-text")
        words.dblclick()
        expect(editor).to_be_focused()
        rendered(page)
        as_it_stood()
        page.keyboard.press("Enter")
        expect(message.locator(".lf-msg-editor")).to_have_count(0)
        rendered(page)
        as_it_stood()
        words.dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.type("Short.")
        page.keyboard.press("Enter")
        expect(words).to_have_text("Short.")
        rendered(page)
        words.dblclick()
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.insert_text(long)
        rendered(page)
        page.keyboard.press("Enter")
        expect(message.locator(".lf-msg-editor")).to_have_count(0)
        rendered(page)
        as_it_stood()


def test_saving_one_of_two_open_rewrites_leaves_no_gap(browser, serve):
    """With a changed rewrite left open higher in the thread, saving a shorter one below
    it must follow the saved one and not the open one: following the open one, the reply
    box would jump back down and the room the shorter words gave back would stay as a
    gap."""
    url = serve(THREAD_DIFF_PAGE)
    d = serve.page_dir
    first = append_carried_log_record(
        d,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Fit the north bracket.",
            "anchor": {"element": "cd-q"},
        },
    )
    answer = append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Indexer",
            "session": "worker-1",
            "parent": first["id"],
            "responds": first["id"],
            "text": "Fitted.",
        },
    )
    long = " ".join(["The steel pair held through the frost of February."] * 4)
    second = append_carried_log_record(
        d, {"kind": "reply", "author": "user", "parent": answer["id"], "text": long}
    )
    page = open_page(browser, url)
    resized(page, 1400, 900)
    thread = page.locator("#cd-q .lf-page-thread").first
    earlier = thread.locator(f'.lf-msg[data-lf-event="{first["id"]}"]')
    latest = thread.locator(f'.lf-msg[data-lf-event="{second["id"]}"]')
    reply = thread.locator(".lf-thread-reply leaf-text").first
    earlier.scroll_into_view_if_needed()
    earlier.locator(".lf-msg-text").dblclick()
    page.keyboard.type(" And the east.")
    latest.locator(".lf-msg-text").dblclick()
    expect(latest.locator(".lf-msg-editor leaf-text")).to_be_focused()
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.type("Short.")
    rendered(page)
    typed = reply.bounding_box()["y"], latest.bounding_box()["height"]
    page.keyboard.press("Enter")
    expect(latest.locator(".lf-msg-text")).to_have_text("Short.")
    round_trip(page)
    rendered(page)
    # The reply box moves by what the message gave back as its box closed, and no more.
    given_back = latest.bounding_box()["height"] - typed[1]
    assert abs(reply.bounding_box()["y"] - (typed[0] + given_back)) < 0.5, (
        typed,
        given_back,
        reply.bounding_box(),
    )
    expect(earlier.locator(".lf-msg-editor leaf-text")).to_have_js_property(
        "value", "Fit the north bracket. And the east."
    )


@pytest.mark.watch_shifts
def test_a_rewrite_saved_in_a_resolved_thread_goes_with_its_thread(browser, serve):
    """Saving a rewrite reopens its thread, which would drop the user's focus on the list
    the thread was read from. The save leaves them on the open thread, as a send does,
    with nothing moving after the key."""
    page, view, message = _rewrite_surface(browser, serve, "panel", resolved=True)
    settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    expect(settle).to_have_accessible_name("Reopen")
    reply = page.locator(PANEL_REPLY)
    with hold_routes(
        page, "**/api/event", when=lambda route: route.request.method == "POST"
    ) as held:
        message.locator(".lf-msg-text").dblclick()
        page.keyboard.press("End")
        page.keyboard.type(" Now.")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the rewrite")
        expect(settle).to_have_accessible_name("Resolve thread")
        expect(view).to_be_focused()
        held.pop().continue_()
        round_trip(page)
        expect(message.locator(".lf-msg-text")).to_have_text(
            "Fit the north bracket. Now."
        )
        expect(view).to_be_focused()
        expect(reply).to_be_visible()


@pytest.mark.watch_shifts
def test_a_refused_rewrite_puts_the_resolved_thread_back(browser, serve):
    """A refused rewrite saved in a resolved thread puts the thread back as it was,
    resolved, with the user on it, and its words wait on the message. The refusal lands
    after the input window, so nothing it puts back may move."""
    page, thread, message = _rewrite_surface(browser, serve, "panel", resolved=True)
    settle = page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
    with hold_routes(
        page, "**/api/event", when=lambda route: route.request.method == "POST"
    ) as held:
        message.locator(".lf-msg-text").dblclick()
        page.keyboard.press("End")
        page.keyboard.type(" Now.")
        page.keyboard.press("Enter")
        holding(page, held, 1, "the refused rewrite")
        expect(settle).to_have_accessible_name("Resolve thread")
        rendered(page)
        held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
        round_trip(page)
        expect(settle).to_have_accessible_name("Reopen")
        expect(thread).to_be_visible()
        expect(message.locator(".lf-msg-kept")).to_have_text("unsaved edit")
        expect_panel_says(page, "Edit not saved — Please retry.")


def test_a_rewrite_s_late_picture_leaves_a_transcript_the_user_scrolled_away(
    browser, serve
):
    """A picture pasted into a rewrite comes into view at the paste, and once only: its
    upload ending after the user scrolled the transcript elsewhere leaves the transcript
    where they put it."""
    page, card, transcript = open_long_thread(browser, serve)
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    root = card.locator(".lf-msg").first
    root.locator(".lf-msg-edit").click()
    editor = root.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    dispatch_paste(editor, (example_media() / "051bee487bfb5d13.png").read_bytes())
    holding(page, held, 1, "the picture's upload")
    transcript.hover()
    page.mouse.wheel(0, 4000)
    past_end = "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    page.wait_for_function(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop <= 1",
        arg=transcript.element_handle(),
    )
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    held[0].continue_()
    expect(editor).not_to_have_attribute("aria-busy", "true")
    expect(root.locator(".lf-msg-editor .lf-compose-media-item")).to_have_count(1)
    rendered(page)
    assert transcript.evaluate(past_end) <= 1


def test_a_rewrite_s_picture_comes_into_view_as_it_arrives(browser, serve):
    """A rewrite's pictures stand under its words, where the newest of those pasted can
    stand past the transcript's foot: it is the paste's result, so it comes into view as
    it draws."""
    page, card, transcript = open_long_thread(browser, serve, height=480)
    root = card.locator(".lf-msg").first
    root.locator(".lf-msg-edit").click()
    editor = root.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    pixels = (example_media() / "051bee487bfb5d13.png").read_bytes()
    # The paste is the user's newest input, as Mod+V's keydown makes it.
    page.keyboard.down("ControlOrMeta")
    dispatch_paste(editor, pixels, count=3)
    page.keyboard.up("ControlOrMeta")
    pictures = root.locator(".lf-msg-editor .lf-compose-media-item")
    expect(pictures).to_have_count(3)
    scroll_settled(page, ".lf-margin-preview .lf-thread-transcript")
    shown = transcript.bounding_box()
    newest = pictures.last.bounding_box()
    assert newest["y"] + newest["height"] <= shown["y"] + shown["height"] + 1, (
        newest,
        shown,
    )


def test_save_in_the_head_waits_for_a_picture_the_rewrite_is_uploading(browser, serve):
    """Save in the message's head is the rewrite's send key pressed from its box, so a
    press while a picture the rewrite took is still uploading waits for it, as Enter
    there does, and says so as the frame's own Send would: it leaves the rewrite open and
    sends nothing yet, and sends the words with the picture as it lands."""
    page, _thread, message = _rewrite_surface(browser, serve, "panel")
    message.locator(".lf-msg-text").dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    write(editor, "Fit the south bracket instead.")
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(editor, (example_media() / "051bee487bfb5d13.png").read_bytes())
    holding(page, held, 1, "the picture's upload")
    edits = len(events_model.read_events(serve.page_dir))
    save = message.locator(".lf-msg-edit-save")
    expect(save).to_have_attribute("aria-disabled", "false")
    save.click()
    expect(save).to_have_attribute("aria-busy", "true")
    expect(editor).to_have_count(1)
    assert len(events_model.read_events(serve.page_dir)) == edits
    with sending(page, "the rewrite saved with its picture"):
        held.pop().continue_()
    expect(editor).to_have_count(0)
    # They go as the picture lands, long after the press that asked for it.
    consume_browser_errors(page, {"code": "words-left-screen"})
    edit = events_model.read_events(serve.page_dir)[-1]
    assert edit["text"].startswith("Fit the south bracket instead."), edit
    assert "![" in edit["text"], edit


def test_a_picture_landing_after_its_rewrite_closed_keeps_the_message_s_words(
    browser, serve
):
    """A picture pasted into a rewrite whose words the user left as they were lands on
    the rewrite's draft though the user pressed Escape while it uploaded: the rewrite
    opened again shows the message's words with the picture after them. Those words are
    the message as it stood, so where another tab rewrote the message meanwhile, the
    rewrite opened again says what it says now, as kept words written over an older
    revision do, rather than letting a save go over that rewrite unseen."""
    page, _thread, message = _rewrite_surface(browser, serve, "panel")
    mine = message.get_attribute("data-lf-event")
    message.locator(".lf-msg-text").dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    held = []
    page.route("**/api/media", lambda route: held.append(route))
    dispatch_paste(editor, (example_media() / "051bee487bfb5d13.png").read_bytes())
    holding(page, held, 1, "the picture's upload")
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    with page.expect_response(lambda response: response.url.endswith("/api/media")):
        held.pop().continue_()
    rendered(page)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "edit",
            "author": "user",
            "message": mine,
            "base": mine,
            "text": "Fit the west bracket.",
        },
    )
    round_trip(page)
    # The panel holds the other rewrite back while the user reads the thread.
    page.locator(PANEL_NEWS).filter(has_text="1 new").click()
    expect(message.locator(".lf-msg-text")).to_have_text("Fit the west bracket.")
    message.locator(".lf-msg-text").dblclick()
    expect(editor).to_have_js_property("value", "Fit the north bracket.")
    expect(message.locator(".lf-msg-editor .lf-compose-media-item")).to_have_count(1)
    expect_panel_says(
        page,
        "This message changed since this edit began. "
        "It now says: “Fit the west bracket.”",
    )


def test_mod_s_saves_a_message_edit(browser, serve):
    """Mod+s saves and closes an open thread message edit and advertises the shortcut
    through ARIA on the editor, among the keys that run the box's commands there, its
    Escape included."""
    page, _thread, message = _rewrite_surface(browser, serve, "panel")
    message.locator(".lf-msg-text").dblclick()
    editor = message.locator(".lf-msg-editor leaf-text")
    expect(editor).to_be_focused()
    expect(editor).to_have_attribute(
        "aria-keyshortcuts", "Enter Meta+Enter Control+Enter Meta+s Control+s Escape"
    )
    write(editor, "Fit the south bracket instead.")
    with sending(page, "the Mod+s message rewrite"):
        page.keyboard.press("ControlOrMeta+s")
    expect(editor).to_have_count(0)
    expect(message.locator(".lf-msg-text")).to_have_text(
        "Fit the south bracket instead."
    )


def test_undo_on_a_phone_reopens_a_thread_resolved_after_a_discarded_rewrite(
    webkit_browser, iphone, serve
):
    """WebKit keeps the removed rewrite's caret at an offset its emptied container no
    longer has, and reading that caret as a range throws."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is seven years right?")
    page = open_page(webkit_browser, url, context=iphone)
    thread = open_panel_thread(page, root, touch=True)
    message = thread.locator(".lf-msg").first
    message.get_by_role("button", name="Edit message").tap()
    expect(message.locator(".lf-msg-editor leaf-text")).to_be_focused()
    page.keyboard.type("Or eight? ")
    message.get_by_role("button", name="Discard").tap()
    expect(message.locator(".lf-msg-editor")).to_have_count(0)
    with sending(page, "the resolution"):
        page.get_by_role("button", name="Resolve thread").tap()
    with sending(page, "the withdrawal"):
        panel_control(page, "command:history.undo").tap()
    expect(thread).to_be_visible()
    expect(page.get_by_role("button", name="Resolve thread")).to_be_visible()
