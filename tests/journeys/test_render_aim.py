"""Modifier aiming and design-mode browser tests."""

import re

import pytest
from in_page import render_aim, shown_window
from interact_support import (
    append_carried_log_record,
    wait_for,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    SUGGESTION_PAGE,
    live_url,
)
from render_cases_layout import (
    AIM_POINT,
    AIMED,
    DRAFT_MARK,
    FOCUS_IN_PAGE,
    aim_targets,
)
from render_cases_widgets import (
    TYPED_PARTS_PAGE,
    TYPED_PARTS_V2,
)
from render_harness import (
    expect_comment_notes,
    judge_watches,
    leaf_page,
    open_page,
    resized,
    round_trip,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.example_data import named_source
from leaf_dev.in_page import control_name

pytestmark = pytest.mark.shifts_unsurveyed

TAB_AIM_PAGE = leaf_page(
    "tab aim",
    """
<h1>Review the route</h1>
<lf-tabs id="aim-tabs">
  <lf-tab id="aim-current" label="Current"><p>The current route is covered.</p></lf-tab>
  <lf-tab id="aim-context" label="Context"><p>Rain moved the route.</p></lf-tab>
</lf-tabs>
""",
)

AIM_PRESS_CASES = (
    (
        "tabs",
        TAB_AIM_PAGE,
        frozenset({"tab click"}),
    ),
    (
        "release-notes",
        named_source("release-notes"),
        frozenset({"draft mousedown", "suggestion margin control"}),
    ),
    (
        "ship-review",
        named_source("ship-review"),
        frozenset({"option click", "existing mark"}),
    ),
)

ANCHORED_COMMENT_BOX_ATTACHMENT_PAGE = leaf_page(
    "An open comment keeps its writer",
    """<lf-toc id="bg-contents" max-level="2"></lf-toc>
<h1 id="title">Resize an active comment</h1>
<h2 id="first">First section</h2><p id="ordinary" tabindex="0">An ordinary paragraph remains visible at both widths.</p>
<h2 id="second">Second section</h2><p>Another section gives the contents outline destinations.</p>
<details id="disclosure" open><summary>Disclosure</summary><p id="detail-word" tabindex="0">A comment target inside a disclosure.</p></details>
<section id="tabbed-section"><h2 id="views-title">A tabbed section</h2>
<lf-tabs id="views"><lf-tab id="active-view" label="First view"><p id="tab-word" tabindex="0">A comment target in the first view.</p></lf-tab>
<lf-tab id="other-view" label="Other view"><p>The other view can appear without closing a draft.</p></lf-tab></lf-tabs></section>
<p id="offscreen-word" tabindex="0">A comment target whose paragraph can scroll away.</p>
<p id="quote-holder" style="height:72px;overflow:auto">Quoted words stay attached to this paragraph.<br>
 More lines inside its reading region.<br> More lines inside its reading region.<br> More lines inside its reading region.<br>
 More lines inside its reading region.<br> More lines inside its reading region.<br> More lines inside its reading region.<br>
 More lines inside its reading region.<br> More lines inside its reading region.<br> More lines inside its reading region.</p>
<section id="reading-space" style="min-height:1400px"><h2 id="reading-title">Reading space</h2><p>Scroll downward while a comment remains open, then return.</p></section>
""",
    head="""<style>
@media (max-width: 800px) { #bg-contents {display:none} }
</style>""",
)


def open_compact_comment(page):
    """Read the in-place comment field after an aimed press."""
    bar = page.locator(".lf-anchored-comment-box")
    field = page.locator(".lf-response-control")
    anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
    expect(bar).to_be_visible()
    expect(field).to_be_visible()
    expect(field).to_be_focused()
    expect(anchored_comment_box).to_have_count(1)
    return field


def _draft_in_view(page, words, field=None):
    if field is None:
        field = page.locator(".lf-response-control")
    box = field.bounding_box()
    viewport = page.viewport_size
    return (
        field.is_visible()
        and field.evaluate("el => el.value") == words
        and field.evaluate("el => el.matches(':focus')")
        and (box is not None)
        and (
            box["x"] >= 0
            and box["y"] >= 0
            and (box["x"] + box["width"] <= viewport["width"])
            and (box["y"] + box["height"] <= viewport["height"])
        )
    )


def _open_attachment_draft(browser, url, target):
    page = open_page(browser, url)
    rendered(page)
    expect(page.locator(".lf-fp-field leaf-text")).not_to_have_attribute(
        "data-lf-says", "notice"
    )
    destination = page.locator(target).first
    for _ in range(50):
        if destination.evaluate("el => el.matches(':focus-within')"):
            break
        page.keyboard.press("Tab")
    assert destination.evaluate("el => el.matches(':focus-within')"), target
    page.keyboard.press("c")
    rendered(page)
    words = "A draft about " + target
    page.keyboard.type(words)
    rendered(page)
    judge_watches()
    return (page, words)


@pytest.mark.parametrize("placement, at", [("bottom-start", 0.15), ("top-start", 0.5)])
def test_typing_moves_the_comment_box_and_leaves_the_page_still(
    browser, serve, placement, at
):
    """A box under or over its passage that outgrows the room on its side moves inside
    the window, across the passage if it must, and the page stays where the user put it.
    A box that asked the page to make room for each new line would scroll the page under
    the user's keys as it grew."""
    words = "The reviewer weighs each claim against the evidence offered so far. " * 3
    paragraphs = "".join(f'<p id="p{n}">{words}</p>' for n in range(30))
    page = open_page(browser, serve(leaf_page("Typing room", paragraphs)))
    resized(page, 900, 700)
    passage = page.locator("#p12")
    passage.evaluate(
        f"""node => scrollBy({{
          top: node.getBoundingClientRect().top - innerHeight * {at},
          behavior: 'instant'
        }})"""
    )
    rendered(page)
    passage.click(modifiers=["Alt"], position={"x": 40, "y": 10})
    field = open_compact_comment(page)
    bar = page.locator(".lf-anchored-comment-box")
    assert bar.get_attribute("data-lf-placement") == placement
    window = {**shown_window.bounds(page, 8), "scroll": page.evaluate("scrollY")}
    start = bar.bounding_box()
    lines = [f"Line {n} of a comment that keeps growing" for n in range(22)]
    for line in lines:
        page.keyboard.type(line)
        page.keyboard.press("Shift+Enter")
        rendered(page)
        box = bar.bounding_box()
        assert page.evaluate("scrollY") == window["scroll"], (line, box)
        assert box["y"] >= window["top"] - 0.5, (line, box, window)
        assert box["y"] + box["height"] <= window["bottom"] + 0.5, (line, box, window)
    expect(field).to_have_js_property("value", "\n".join(lines) + "\n")
    assert bar.get_attribute("data-lf-placement") == placement
    grown = bar.bounding_box()
    # Grown past the room its side showed, so it moved rather than the page.
    room = (
        window["bottom"] - start["y"]
        if placement == "bottom-start"
        else start["y"] + start["height"] - window["top"]
    )
    assert grown["height"] > room, (start, grown, window)


@pytest.mark.parametrize(
    ("case_name", "example", "required_paths"),
    AIM_PRESS_CASES,
    ids=[case[0] for case in AIM_PRESS_CASES],
)
def test_an_aimed_press_does_only_what_the_outline_promised(
    browser, serve, case_name, example, required_paths
):
    """⌥-click takes the addressable element under the pointer, and that is the whole of what it does.

    Holding ⌥ outlines what a click would take, which is a promise about the next press.
    A runtime that reads that press on the way back up, after every handler out on the
    page has already had it, keeps the promise and does something else besides:
    ⌥-clicking an option card opens the anchored comment box *and* picks the option, sending Claude a
    decision the user never made, while ⌥-clicking a tab's name aims at the widget and
    switches the panel under it. Neither shows in the anchored comment box, which opens either way.

    So both halves are asserted together — the anchored comment box opens on the item that was
    outlined, the press does not focus the control beneath it, and the page's markup
    is as it was after the anchored comment box closes. The capture mechanism is layer-wide;
    these pages stand for their distinct downstream paths rather than every repetition
    of those paths.
    `required_paths` keeps that causal selection honest when an example changes.
    """
    url = serve(example)
    if case_name == "ship-review":
        # Seed a mark on one of the example's widgets so the aim crosses an existing
        # mark.
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "anchor": {"element": "off-workaround-review"},
                "text": "Keep the upstream dependency visible.",
            },
        )
    page = open_page(browser, url)
    # What the log already held. A shipped seed can carry a decision the user made
    # before this page was opened, and what an aim may not do is add one of its own —
    # so the reading below is against this rather than against nothing.
    seeded = [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ]
    # A suggestion's ✓/✗ stands in the margin layer, which is chrome and no aim target,
    # but a press there is one the page answers, so the sweep takes it as well.
    targets = (
        f"{aim_targets(serve.page_dir)}, "
        ".lf-margin-cluster :is([data-lf-margin-entry-key=accept], [data-lf-margin-entry-key=reject])"
    )
    total = page.locator(targets).count()
    pressed = aimed = 0
    reached_paths = set()
    for i in range(total):
        # A control inside a fold or behind an unopened tab is nowhere a user can aim,
        # which is the press sweep's reading of the same question, and a point the panel
        # or a neighbour covers is not this target's press at all.
        target = page.locator(targets).nth(i)
        if not target.is_visible():
            continue
        # A wrapper with no box of its own — one a page's style leaves
        # display: contents — is nowhere a user can aim (AIM_POINT finds no point
        # in it either), and
        # scroll_into_view can wait on its stability forever when it stands inside
        # a table box (a sample). Its slots are their own targets.
        if not target.evaluate("el => el.getClientRects().length"):
            continue
        target.scroll_into_view_if_needed()
        point = target.evaluate(AIM_POINT)
        if not point:
            continue
        target_paths = set(
            target.evaluate(
                """el => [
                  [el.matches('[role=tab]'), 'tab click'],
                  [el.matches('.lf-pick') || !!el.closest('lf-option'), 'option click'],
                  [el.matches('lf-draft') || !!el.closest('lf-draft'),
                   'draft mousedown'],
                  [el.matches('[data-lf-margin-entry-key=accept], [data-lf-margin-entry-key=reject]'),
                   'suggestion control'],
                ].filter(([reached]) => reached).map(([, name]) => name)"""
            )
        )
        reached_paths.update(target_paths - {"suggestion control"})
        label = control_name.named(target)
        before = render_aim.page_markup(page)
        page.mouse.move(*point)
        resting = render_aim.cursor_at(page, *point)["cursor"]
        page.keyboard.down("Alt")
        promised = page.evaluate(AIMED)
        # The cursor is the other half of the same promise, and it is derived from the
        # same value the outline is: the hand where a press takes something, the arrow
        # where it takes nothing. A control keeps its own cursor whether or not the key
        # is down, or shows the armed arrow where it states none.
        armed = render_aim.cursor_at(page, *point)
        expected = (
            {resting, "default"}
            if armed["control"]
            else {"pointer" if promised else "default"}
        )
        assert armed["cursor"] in expected, (
            f"holding ⌥ over {label} in {case_name} promised {promised} and pointed "
            f"a {armed['cursor']} cursor at it, expecting one of {expected}"
        )
        # An element an existing thread already stands on, by its margin entry, read
        # before the press makes it the draft's too.
        already_marked = bool(
            promised and page.locator(f'[data-lf-margin-for="{promised}"]').count()
        )
        page.mouse.click(*point)
        page.keyboard.up("Alt")
        assert not page.evaluate(FOCUS_IN_PAGE), (
            f"⌥-clicking {label} in {case_name} focused the control under the aim"
        )
        anchored_comment_box = page.locator(".lf-anchored-comment-box-draft")
        bar = page.locator(".lf-anchored-comment-box")
        if "suggestion control" in target_paths and promised:
            # A suggestion's ✓ Accept stands in the margin layer over the page, and a
            # press let through there would send Claude a decision. The aim takes it as
            # a press on the change it stands by, which the markup reading below holds.
            reached_paths.add("suggestion margin control")
        if promised is None:
            # Nothing outlined is nothing to aim at — no item encloses this point — and an
            # armed press then acts on nothing rather than falling back to the page.
            expect(bar).to_be_hidden()
            expect(anchored_comment_box).to_be_hidden()
        else:
            # The sequence promised Comment, so the press focuses its compact field.
            open_compact_comment(page)
            mark = page.evaluate(DRAFT_MARK)
            # An existing thread draws nothing on its element at rest, so a draft on an
            # element the log already marks wears the pending contour like any other.
            if already_marked:
                reached_paths.add("existing mark")
            assert mark == promised, (
                f"⌥-clicking {label} in {case_name} promised {promised} and "
                f"commented on {mark}"
            )
            # And the promise is kept where the user can see it kept. An outline needs
            # a box, and an item that draws none — every suggestion is display: contents —
            # would take the mark to 0x0 at the document's origin, showing nothing. The
            # anchored comment box places itself off this same record, so it would go to the top of
            # the window along with it, beside a passage it is no longer beside.
            unshown = page.evaluate(
                """() => [...document.querySelectorAll('[data-lf-mark~=pending]')]
                   .filter(e => { const b = e.getBoundingClientRect();
                                  return !(b.width && b.height); })
                   .map(e => e.tagName.toLowerCase())"""
            )
            assert not unshown, (
                f"⌥-clicking {label} in {case_name} outlined {unshown}, which draws "
                "no box, so the promise is invisible and the anchored comment box stands off a rect "
                "at the top of the document"
            )
            # Put the anchored comment box away before reading the page back: its own passage wears
            # the outline, which is the one mark an aim is supposed to leave.
            page.keyboard.press("Escape")
            expect(anchored_comment_box).to_be_hidden()
            # Closing the anchored comment box may hand focus back to its page subject. Release
            # that focus before comparing markup, which can carry focus-only badges.
            page.evaluate("() => document.activeElement.blur()")
            rendered(page)
            aimed += 1
        assert render_aim.page_markup(page) == before, (
            f"⌥-clicking {label} in {case_name} changed the page, so a press the aim "
            "had taken reached a widget as well"
        )
        pressed += 1
    assert pressed, f"{case_name} pressed nothing, so it asserts nothing"
    # And that the outline is still painted at all: a preview that stopped appearing would
    # leave every press above asserting only that nothing happened, which is the shape of
    # vacuous pass this sweep is most exposed to.
    assert aimed, f"{case_name} outlined nothing, so no press was held to a promise"
    assert reached_paths >= required_paths, (
        f"{case_name} no longer exercises the paths that earned its place in the "
        f"aim corpus: missing {sorted(required_paths - reached_paths)}, reached "
        f"{sorted(reached_paths)}"
    )
    # The other half of "did nothing else", and the half the markup cannot show: a widget
    # that acts tells Claude so, and a decision the user never made is worse in the log
    # than on the page. The wait is the page's own sends coming back, so a stray one is in
    # the log to be read rather than still in flight.
    round_trip(page)
    assert [
        e["id"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "action"
    ] == seeded, (
        f"⌥-clicking through {case_name} left a decision in the log that the aim "
        "never promised"
    )


def test_design_mode_comments_on_a_margin_action_without_performing_it(browser, serve):
    """A hoisted target control remains a design target, not a live action.

    Margin actions stand beside the readable column rather than inside the widget they
    act on. Design mode still has to name the underlying widget and take the pointer
    press before the action starts; otherwise Accept sends while the anchored comment box opens
    nowhere.
    """
    page = open_page(browser, serve(SUGGESTION_PAGE))
    resized(page, 1440, 900)
    page.keyboard.press("l")
    accept = page.locator(
        '[data-lf-margin-for="sug-refill"] [data-lf-margin-entry-key=accept]'
    )
    expect(accept).to_be_visible()

    accept.hover()
    expect(page.locator(".lf-inspect")).to_have_text(
        re.compile(r"^Accept .* · lf-suggestion · sug-refill$")
    )
    accept.click()

    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        re.compile(r"^design · Accept .* · lf-suggestion · sug-refill$")
    )
    assert page.locator("#sug-refill").get_attribute("aria-busy") is None, (
        "the margin entry action started while Design mode was opening its comment"
    )
    round_trip(page)
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action" and event["widget"] == "sug-refill"
    ], "the margin entry action reached the durable log despite Design mode"


def test_a_declared_box_takes_its_comment_on_every_type_that_carries_an_id(
    browser, serve
):
    """A diagram's parts follow the ids the renderer carries, not one diagram type.

    State names, sequence participants, class names, and ER entities are written in the
    source the way a flowchart node is, so each addresses a box across a re-render. A
    composite state and a box inside it each take their own comment. An entity's box
    holds its whole attribute table, so the thread label stays the source name. A later
    version then inserts a state above the anchored one and rebuilds the SVG while the
    authored token remains stable.
    """
    page = open_page(browser, live_url(serve(TYPED_PARTS_PAGE)))

    expected_parts = {
        "life": {"Queued", "Working", "Fetch", "Build", "Done"},
        "shape": {"RUNNER", "JOB"},
        "path": {"A", "B"},
        "exchange": {"User", "Server"},
        "model": {"Job", "Runner"},
        "trend": set(),
    }
    parts = render_aim.part_marks.all(page.locator("lf-diagram"))
    assert {
        diagram: sorted(part[0] for part in held) for diagram, held in parts.items()
    } == {
        diagram: sorted(f"node:{name}" for name in parts)
        for diagram, parts in expected_parts.items()
    }

    def aim(target, **press):
        target.click(modifiers=["Alt"], **press)
        open_compact_comment(page)

    state = page.locator('#life g[data-id="Queued"]')
    aim(state)
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · Queued"
    )
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "how long does it sit here",
    )
    with sending(page, "the state comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#life", 1)

    # A box inside the composite state, declared in its own right.
    aim(page.locator('#life g[data-id="Build"]'))
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · Build"
    )
    page.keyboard.press("Escape")

    aim(page.locator('#life g[data-id="Working"]'), position={"x": 6, "y": 6})
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · Working"
    )
    page.keyboard.press("Escape")

    entity = page.locator('#shape g[data-id="RUNNER"]')
    aim(entity)
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · RUNNER"
    )
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"), "one runner or many"
    )
    with sending(page, "the entity comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#shape", 1)

    # A node's label is the words the box shows.
    aim(page.locator('#path g[data-id="A"]'))
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · Bold and plain"
    )
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), "explain this step")
    with sending(page, "the flowchart comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#path", 1)

    # The sent comment's card stands under its box, over the next diagram.
    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview-card")).to_be_hidden()
    aim(page.locator('#exchange g[data-id="User"]:not(.pele-actor-footer)'))
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · User"
    )
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "who starts the exchange",
    )
    with sending(page, "the participant comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#exchange", 1)

    page.keyboard.press("Escape")
    expect(page.locator(".lf-margin-preview-card")).to_be_hidden()
    aim(page.locator('#model g[data-id="Job"]'))
    expect(page.locator("#lf-anchored-comment-box-quote")).to_have_text(
        "§ diagram · Job"
    )
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"), "which job owns this"
    )
    with sending(page, "the class comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_comment_notes(page, "#model", 1)

    posted = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [event["anchor"] for event in posted] == [
        {"element": "life", "part": "node:Queued"},
        {"element": "shape", "part": "node:RUNNER"},
        {"element": "path", "part": "node:A"},
        {"element": "exchange", "part": "node:User"},
        {"element": "model", "part": "node:Job"},
    ]
    # Each thread stands on its node: its margin entry is the node's, and the diagram
    # has none of its own.
    queued = page.locator('[data-lf-margin-for="life"][aria-label*="Queued"]')
    expect(queued).to_have_count(1)
    expect(
        page.locator('[data-lf-margin-for="shape"][aria-label*="RUNNER"]')
    ).to_have_count(1)
    expect(page.locator('[data-lf-margin-for="life"]')).to_have_count(1)

    # v2 rebuilds the SVG around an inserted state. The thread follows the authored
    # token to the replacement box rather than retaining a detached renderer node: its
    # margin entry, pointed at, marks the new box.
    state.evaluate("el => { window.lfOldQueued = el; }")
    stamp_page(serve.page_dir, TYPED_PARTS_V2, "one state earlier")
    told(page)
    wait_for_revision(page, 2)
    # The diagram draws v2 after the revision lands, so the old box goes then.
    page.wait_for_function("() => !window.lfOldQueued.isConnected")
    queued.locator(".lf-margin-marker").hover()
    expect(
        page.locator(
            '#life g[data-id="Queued"][data-lf-mark~="hover"], '
            '#life g[data-id="Queued"] [data-lf-mark~="hover"]'
        )
    ).to_have_count(1)
    page.mouse.move(0, 0)

    page.reload()
    wait_until_ready(page)
    # Each thread's margin entry names its node by the words the box shows.
    for diagram, words in (
        ("life", "Queued"),
        ("shape", "RUNNER"),
        ("path", "Bold and plain"),
        ("exchange", "User"),
        ("model", "Job"),
    ):
        expect(
            page.locator(f'[data-lf-margin-for="{diagram}"][aria-label*="{words}"]')
        ).to_have_count(1)
        expect_comment_notes(page, f"#{diagram}", 1)


@pytest.mark.parametrize("reply", [False, True])
def test_open_draft_retains_words_when_responsive_layout_hides_its_target(
    browser, serve, reply
):
    url = serve(ANCHORED_COMMENT_BOX_ATTACHMENT_PAGE)
    contents = "#bg-contents a[href='#first']"
    for target in ("#ordinary", contents):
        page, words = _open_attachment_draft(browser, url, target)
        field = page.locator(".lf-response-control")
        if reply:
            with sending(page, "the responsive-target comment"):
                page.keyboard.press("ControlOrMeta+Enter")
            preview = page.locator(".lf-margin-preview")
            expect(preview).to_be_visible()
            rendered(page)
            page.keyboard.press("c")
            field = preview.locator("leaf-text").first
            expect(field).to_be_focused()
            words = "A reply about " + target
            write(field, words)
            page.keyboard.press("ArrowLeft")
            rendered(page)
        assert _draft_in_view(page, words, field)
        for width in (480, 1200):
            resized(page, width, 900)
            rendered(page)
            if reply and width == 480:
                # A phone-width window shows the thread in the floating panel, whether
                # or not the page draws its target, and the user goes on writing there
                # with their words and caret.
                panel_field = page.locator(".lf-fp-field leaf-text")
                expect(page.locator(".lf-fp-view")).to_have_count(1)
                expect(panel_field).to_be_focused()
                assert panel_field.evaluate("el => el.selectionStart") == len(words) - 1
                assert _draft_in_view(page, words, panel_field)
                continue
            if reply:
                # Show on page takes the thread to its card from the floating panel,
                # which took it on the narrow window.
                page.get_by_role("button", name="Show on page", exact=True).click()
            expect(field).to_have_js_property("value", words)
            if target == contents and width == 480:
                # Authored CSS hides the contents at this width. The box stands at the
                # window's corner with its native node, draft and the user in it until
                # the page gives the target room.
                expect(page.locator(target).first).not_to_be_visible()
                assert _draft_in_view(page, words, field)
            else:
                if not reply:
                    # The box stands on its target's plane: the page for a paragraph,
                    # the window for a link in the fixed contents map.
                    expect(page.locator(".lf-anchored-comment-box")).to_have_attribute(
                        "data-lf-plane", "window" if target == contents else "page"
                    )
                else:
                    # The thread shows once, and the user goes on writing in its card
                    # with their caret and undo history.
                    expect(page.locator(".lf-fp-view")).to_have_count(0)
                    expect(field).to_be_focused()
                    assert field.evaluate("el => el.selectionStart") == len(words) - 1
                assert _draft_in_view(page, words, field)


def test_resume_reveals_an_open_draft_when_its_existing_subject_hides(browser, serve):
    url = serve(ANCHORED_COMMENT_BOX_ATTACHMENT_PAGE)
    cases = (
        (
            "disclosure",
            "#detail-word",
            lambda page: page.evaluate(
                "document.getElementById('disclosure').open=false"
            ),
        ),
        (
            "inactive-tab",
            "#tab-word",
            lambda page: render_aim.reveal_view(page.locator("#other-view")),
        ),
        (
            "offscreen",
            "#offscreen-word",
            lambda page: page.evaluate(
                "scrollTo(0,document.documentElement.scrollHeight)"
            ),
        ),
    )
    results = []
    for name, target, hide in cases:
        page, words = _open_attachment_draft(browser, url, target)
        hide(page)
        rendered(page)
        expect(page.locator(".lf-response-control")).to_have_js_property("value", words)
        page.keyboard.press("Escape")
        page.keyboard.press("g")
        page.keyboard.press("i")
        expect(page.locator(".lf-response-control")).to_be_focused()
        results.append((name, "resumed", _draft_in_view(page, words)))
        wait_for(
            lambda page=page, words=words: _draft_in_view(page, words),
            bool,
            failure=f"Resume did not reveal {name}",
        )
        results[-1] = (name, "resumed", _draft_in_view(page, words))
        assert (
            page.locator(".lf-anchored-comment-box").get_attribute("data-lf-plane")
            == "page"
        )
    assert all((result for name, phase, result in results)), results
