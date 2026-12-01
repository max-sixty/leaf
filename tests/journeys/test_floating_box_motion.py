"""How a floating box moves as the user edits its words: the margin card's reply, the
comment box beside a passage and the floating panel's field, which dom/box-motion.js moves.

Each change the user makes moves what it moves one way: on each axis, from one input to
the next, every painted part travels toward where it comes to rest, or stands. A part
drawn somewhere for a frame and then sent back, or one that keeps vibrating, is a jerk
the user sees. Several rules place these boxes at once, their placement against the
window's edges, their growth with the words and their motion, so the jerks hide in
the cases where those rules meet: a box whose foot is a line from the window's, a key
that lands while the last one's motion runs. Hypothesis draws those cases, and
`motion_frames.js` records where each part is drawn at every frame. The draw is the
same on every run, so a run's verdict is the code's; to look further, run it with
`derandomize` off.

Two explicit examples hold jerks it can catch: a margin card held at the window's foot
by a new line drawn part of a line lower for a frame as the line goes, which also has
its own test in `browser/margin/test_card_reply.py`; and a comment box scrolled to the
window's foot drawn where it stood before the scroll, hundreds of pixels away, for a
frame as a line goes."""

from itertools import pairwise

import pytest
from browser.margin import LONG_THREAD_ROOT, LOW_PASSAGE_PAGE
from browser_sources import browser_source
from hypothesis import HealthCheck, Phase, example, given, settings
from hypothesis import strategies as st
from render_cases_interaction import HOLD_MOTION
from render_harness import (
    consume_browser_errors,
    open_page,
    open_threads,
    resized,
    scroll_settled,
    sending,
    write,
)

from leaf.source.render_checks import rendered, wait_for_probe
from leaf_dev.browser import text_field
from leaf_dev.frames import SCRIPT as FRAMES_SCRIPT

pytestmark = pytest.mark.shifts_unsurveyed

MOTION_FRAMES = FRAMES_SCRIPT.read_text() + browser_source("motion_frames.js")

# Each box, what opens it with the caret in its field, and its parts (`motion_frames.js`).
COMPOSERS = {
    "card": {
        "box": ".lf-margin-preview",
        "ring": ".lf-margin-preview-ground > .lf-box-ring",
    },
    "comment": {"box": ".lf-fab-bar", "ring": ".lf-fab-ground > .lf-box-ring"},
    "panel": {"box": ".lf-floating-panel", "ring": ".lf-fp-ground > .lf-box-ring"},
}

# How far a part may travel past the line from where it stood to where it rests, in CSS
# pixels: layout rounds a box to a fraction of a pixel each frame.
SLACK = 1

WORDS = st.sampled_from(
    "the card holds a reply while its words wrap past the corner where Send waits".split()
)
EDITS = st.one_of(
    st.just(("Shift+Enter",)),
    st.tuples(st.just("Backspace"), st.integers(1, 3)),
    st.tuples(st.just("type"), st.lists(WORDS, min_size=1, max_size=8).map(" ".join)),
    st.tuples(
        st.just("paste"),
        st.lists(WORDS, min_size=1, max_size=4).map(" ".join),
        st.integers(2, 4),
    ),
)


def at_rest(page, composer):
    """Wait until what the last input set moving in the box has stopped."""
    rendered(page)
    box, ring = COMPOSERS[composer]["box"], COMPOSERS[composer]["ring"]
    wait_for_probe(page, "restingIn", box, ring.removesuffix(" > .lf-box-ring"))


def open_composer(page, composer):
    if composer == "card":
        page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
        text_field(page.locator(".lf-margin-preview"), name="Reply", exact=True).click()
    elif composer == "comment":
        page.locator("#open").click(modifiers=["Alt"])
    else:
        page.locator(".lf-fp-field leaf-text").click()
    return page.locator(f"{COMPOSERS[composer]['box']} leaf-text").first


def stand_foot(page, composer, gap):
    """Scroll the page so the box beside the passage stands with its foot `gap` pixels
    above where the window's foot holds it, or held by that foot where `gap` is less
    than nothing. The panel stands at the window's foot whatever the page does."""
    if composer == "panel":
        return

    def foot(by):
        page.evaluate("by => document.scrollingElement.scrollBy(0, by)", by)
        scroll_settled(page)
        at_rest(page, composer)
        box = page.locator(COMPOSERS[composer]["box"]).bounding_box()
        return box["y"] + box["height"]

    page.locator("#open").evaluate("node => node.scrollIntoView({block: 'end'})")
    held = foot(0)
    beside = foot(600)
    foot(-(held - gap - beside))


def jerks(frames, marks):
    """Each part an input moved two ways on an axis, from where it stood, farther than
    SLACK: drawn somewhere for a frame and then travelling back, turning back while it
    travels, or vibrating. `marks` holds the recorder's input count before each input, so
    a frame belongs to the input whose events it has seen. An input landing while a part
    moves starts its new motion from where that frame draws it, which may carry it on as
    far as it was going (dom/box-motion.js), so that step is not a turn."""
    found = []
    for at, start in enumerate(marks):
        end = marks[at + 1] if at + 1 < len(marks) else float("inf")
        before = [frame for frame in frames if frame["inputs"] <= start][-2:]
        after = [frame for frame in frames if start < frame["inputs"] <= end]
        for part in {key for frame in after for key in frame["parts"]}:
            path = [frame["parts"][part] for frame in after if part in frame["parts"]]
            was = [frame["parts"][part] for frame in before if part in frame["parts"]]
            if was:
                going = was[-1] - was[0]
                step = path[0] - was[-1]
                if not (step * going > 0 and abs(step) <= abs(going) + SLACK):
                    path = [was[-1], *path]
            travel = sum(abs(b - a) for a, b in pairwise(path))
            if travel > abs(path[-1] - path[0]) + SLACK:
                drawn = [path[0], *(b for a, b in pairwise(path) if b != a)]
                found.append(f"input {at}: {part} turned back, drawn at {drawn}")
    return found


def tweened_words(frames, marks):
    """Any typing input that carries words across multiple frames rather than landing
    them in place. Only an outer box edge that leaves the words stationary may glide
    after a key (dom/box-motion.js, browser/AGENTS.md)."""
    found = []
    for at, start in enumerate(marks):
        end = marks[at + 1] if at + 1 < len(marks) else float("inf")
        after = [frame for frame in frames if start < frame["inputs"] <= end]
        for part in {key for frame in after for key in frame["parts"]}:
            if not part.startswith("words "):
                continue
            path = [frame["parts"][part] for frame in after if part in frame["parts"]]
            stops = [path[0]]
            for value in path[1:]:
                if abs(value - stops[-1]) > SLACK:
                    stops.append(value)
            if len(stops) > 2:
                found.append(f"input {at}: {part} tweened through {stops}")
    return found


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_every_part_of_a_floating_box_moves_one_way_per_input(engine, request, serve):
    """Whatever the edit, wherever the box stands against the window's foot, and
    whether the next key waits for the last one's motion or lands while it runs, each
    painted part of the box travels one way per input on each axis: its outline's
    edges, its controls and its words (`motion_frames.js`). Words never tween across
    frames after a key: only a rising foot that leaves the words stationary glides."""
    browser = request.getfixturevalue(engine)

    # Each example serves its own page, so a failure is reported as drawn rather than
    # shrunk, and no example opens on another's leftovers: the page's server keeps a
    # field's words as its draft, and a comment box reopened with its draft beside the
    # low passage takes focus under the panel's row, which folds the panel.
    @settings(
        max_examples=20,
        derandomize=True,
        deadline=None,
        phases=[Phase.explicit, Phase.generate],
        suppress_health_check=[HealthCheck.too_slow],
    )
    @given(
        composer=st.sampled_from(sorted(COMPOSERS)),
        gap=st.integers(-40, 120),
        draft=st.lists(st.lists(WORDS, max_size=12).map(" ".join), max_size=3).map(
            "\n".join
        ),
        edits=st.lists(EDITS, min_size=1, max_size=4),
        quick=st.booleans(),
    )
    @example(
        composer="card",
        gap=10,
        draft="A first line.",
        edits=[("Shift+Enter",), ("Backspace", 1)],
        quick=False,
    )
    @example(
        composer="comment",
        gap=0,
        draft="A first line.\n",
        edits=[("Backspace", 1)],
        quick=False,
    )
    def moves_one_way(composer, gap, draft, edits, quick):
        url = serve(LOW_PASSAGE_PAGE, events=[LONG_THREAD_ROOT])
        page = open_page(browser, url, init_script=MOTION_FRAMES)
        page.emulate_media(reduced_motion="no-preference")
        resized(page, 1440, 900)
        field = open_composer(page, composer)
        write(field, draft)
        at_rest(page, composer)
        stand_foot(page, composer, gap)
        field.focus()
        page.evaluate("parts => lfMotionFrames.begin(parts)", COMPOSERS[composer])
        page.wait_for_function("() => lfMotionFrames.count() >= 2")
        marks = []
        for edit in edits:
            for press in [edit[0]] * (edit[1] if edit[0] == "Backspace" else 1):
                marks.append(page.evaluate("() => lfMotionFrames.inputs()"))
                if press == "type":
                    page.keyboard.type(" " + edit[1])
                elif press == "paste":
                    page.keyboard.insert_text("\n".join([edit[1]] * edit[2]))
                else:
                    page.keyboard.press(press)
                # Quick, the next key lands once this one's rendering is done,
                # while the motion it set going runs.
                if quick:
                    rendered(page)
                else:
                    at_rest(page, composer)
        at_rest(page, composer)
        # A few frames at rest, where a part still moving vibrates.
        page.wait_for_function(
            "count => lfMotionFrames.count() >= count",
            arg=page.evaluate("() => lfMotionFrames.count()") + 5,
        )
        frames = page.evaluate("() => lfMotionFrames.end()")
        # Each example's page closes once read, rather than every one standing until the
        # test ends, live and polling, which left Firefox on a starved runner answering
        # no call at all.
        page.close()
        assert sum("outline top" in frame["parts"] for frame in frames) > 3, (
            "no frame read the box"
        )
        found = jerks(frames, marks)
        assert not found, "\n".join(found[:8])
        drifted = tweened_words(frames, marks)
        assert not drifted, "\n".join(drifted[:8])

    moves_one_way()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("composer", sorted(COMPOSERS))
def test_a_line_removed_among_the_words_moves_only_what_layout_moved(
    composer, engine, request, serve
):
    """A line a key takes away from among the words lands every word at its new place in
    the frame the key lands, each part moving one way. The panel stands on its foot, so
    removing a line lowers the top edge and the words before it together in one frame
    with no tween (dom/box-motion.js). The comment box beside its passage and a card
    stand on their top, so the words before the line stay put, the words after it rise
    in the key's frame, and only the box's foot glides up behind them. The line
    Shift+Enter adds first also lands in one frame. The property test never puts words
    after the caret, so this one adds and takes away a line with two after it: by
    Backspace at the end of a line, where the change ends inside a line; at the start of
    the next, where it ends at a line's start; and, in the panel, from a field at its
    cap scrolled to its end, which the removal lets stop scrolling. The card's and the
    comment box's fields have no cap short of the window's edge."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(LOW_PASSAGE_PAGE, events=[LONG_THREAD_ROOT]),
        init_script=MOTION_FRAMES,
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    field = open_composer(page, composer)
    hold = "() => { window.__lfAnimate = Element.prototype.animate;" + HOLD_MOTION + "}"
    release = (
        "() => { Element.prototype.animate = window.__lfAnimate;"
        " __lfHeld.splice(0).forEach((motion) => motion.play()); }"
    )
    count = "() => lfMotionFrames.count()"
    frames_past = "count => lfMotionFrames.count() >= count"

    def removal(scrolled=False):
        """Press Shift+Enter, then Backspace, recording the box, holding any animation
        the Backspace starts while a few frames are read."""
        at_rest(page, composer)
        page.evaluate("parts => lfMotionFrames.begin(parts)", COMPOSERS[composer])
        page.wait_for_function(frames_past, arg=2)
        marks = [page.evaluate("() => lfMotionFrames.inputs()")]
        page.keyboard.press("Shift+Enter")
        at_rest(page, composer)
        if scrolled:
            # The line that takes the field to its cap goes unchecked: the field draws
            # the words after it a frame before its scroll takes them back up by what
            # overflows.
            marks = []
            assert field.evaluate("field => field.scrollHeight > field.clientHeight")
            field.evaluate("field => { field.scrollTop = field.scrollHeight; }")
            rendered(page)
        page.evaluate(hold)
        marks.append(page.evaluate("() => lfMotionFrames.inputs()"))
        page.keyboard.press("Backspace")
        if composer == "panel":
            rendered(page)
            page.wait_for_function(frames_past, arg=page.evaluate(count) + 3)
            assert page.evaluate("() => window.__lfHeld.length") == 0
        else:
            page.wait_for_function("() => window.__lfHeld.length > 0")
            page.wait_for_function(frames_past, arg=page.evaluate(count) + 3)
        page.evaluate(release)
        at_rest(page, composer)
        if scrolled:
            assert field.evaluate("field => field.scrollHeight <= field.clientHeight")
        page.wait_for_function(frames_past, arg=page.evaluate(count) + 5)
        frames = page.evaluate("() => lfMotionFrames.end()")
        found = jerks(frames, marks)
        assert not found, "\n".join(found[:8])
        stood = [frame for frame in frames if frame["inputs"] <= marks[-1]][-1]["parts"]
        first = next(frame for frame in frames if frame["inputs"] > marks[-1])["parts"]
        last = frames[-1]["parts"]
        words = [part for part in stood if part.startswith("words") and part in first]
        assert any(abs(last[part] - stood[part]) > SLACK for part in words), (
            "the removed line moved no words"
        )
        # In every box, the removal's first frame draws every word where layout puts it
        # to rest; only a top-anchored box's rising foot glides after the key.
        jumped = {
            part: (last[part], first[part])
            for part in words
            if abs(first[part] - last[part]) > SLACK
        }
        assert not jumped, jumped

    write(field, "waits waits while while\nwaits\nwaits waits while while\nwaits")
    page.keyboard.press("ControlOrMeta+Home")
    page.keyboard.press("ArrowDown")
    page.keyboard.press("End")
    removal()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Home")
    removal()
    if composer != "panel":
        return
    # As many lines as the field holds without scrolling, so one more takes it to its
    # cap, overflowing by less than the line.
    page.keyboard.press("ControlOrMeta+End")
    while field.evaluate("field => field.scrollHeight <= field.clientHeight"):
        page.keyboard.press("Shift+Enter")
        page.keyboard.insert_text("waits")
    for key in ("Shift+Home", "Backspace", "Backspace", "ArrowUp", "ArrowUp", "End"):
        page.keyboard.press(key)
    removal(scrolled=True)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize(
    "case",
    ["panel-uncapped", "panel-capped", "panel-more-room", "card"],
)
def test_sending_a_message_moves_every_part_one_way(engine, case, request, serve):
    """Sending a reply moves every painted part of the box one way on each axis without
    clipping an emptied-composer void at the scroller's foot or slicing the top turn under
    the header when a tall composer collapses. In a capped panel, the card holds its cap
    so the panel's top stays put while the view expands into the room the emptied field
    freed."""
    composer = "card" if case == "card" else "panel"
    root = (
        LONG_THREAD_ROOT
        if composer == "card"
        else {k: v for k, v in LONG_THREAD_ROOT.items() if k != "anchor"}
    )
    events = [root]
    if case == "panel-capped":
        events.extend(
            {
                "kind": "reply",
                "author": "agent" if turn % 2 == 0 else "user",
                **({"agent": "Claude"} if turn % 2 == 0 else {}),
                "parent": root["id"],
                "revision": 1,
                "text": f"Turn {turn}. "
                + "Forty-eight hours covers the first cohort. " * 6,
            }
            for turn in range(9)
        )
    page = open_page(
        request.getfixturevalue(engine),
        serve(LOW_PASSAGE_PAGE, events=events),
        init_script=MOTION_FRAMES,
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    if composer == "card":
        page.locator("#open").evaluate("node => node.scrollIntoView({block: 'center'})")
        scroll_settled(page)
        field = open_composer(page, "card")
    else:
        open_threads(page)
        page.locator(".lf-fp-thread").first.click()
        page.locator(".lf-fp-view[data-lf-route=thread]").wait_for()
        at_rest(page, "panel")
        field = page.locator(".lf-fp-field leaf-text").first
        field.click()
    if case == "panel-more-room":
        page.locator(".lf-fp-head-expand").click()
        page.locator(".lf-floating-panel[data-lf-expanded]").wait_for()
        at_rest(page, composer)
        field.click()
        # A tall composer collapsing to one line while sending a one-line trimmed reply
        # lowers the panel top without slicing the top turn under the header.
        write(field, "Short reply from expanded view.\n\n\n\n\n\n")
    else:
        write(field, "First reply line.\nSecond reply line.\nThird reply line.")
    at_rest(page, composer)
    count = "() => lfMotionFrames.count()"
    frames_past = "count => lfMotionFrames.count() >= count"
    page.evaluate("parts => lfMotionFrames.begin(parts)", COMPOSERS[composer])
    page.wait_for_function(frames_past, arg=2)
    marks = [page.evaluate("() => lfMotionFrames.inputs()")]
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    at_rest(page, composer)
    page.wait_for_function(frames_past, arg=page.evaluate(count) + 5)
    frames = page.evaluate("() => lfMotionFrames.end()")
    before = [frame for frame in frames if frame["inputs"] <= marks[0]]
    after = [frame for frame in frames if frame["inputs"] > marks[0]]
    assert before and after, (len(before), len(after))
    found = jerks(frames, marks)
    assert not found, "\n".join(found[:8])
    if case in ("panel-uncapped", "panel-capped"):
        clipped = [
            (idx, scroller, cut["bottom"])
            for idx, frame in enumerate(after)
            for scroller, cut in frame["cuts"].items()
            if cut["bottom"] >= SLACK
        ]
        assert not clipped, f"scroller clipped its bottom during send: {clipped[:5]}"
    if case == "panel-capped":
        stood_top = before[-1]["parts"]["outline top"]
        moved_top = [
            (idx, frame["parts"]["outline top"])
            for idx, frame in enumerate(after)
            if abs(frame["parts"]["outline top"] - stood_top) > SLACK
        ]
        assert not moved_top, (
            f"capped panel top shifted during send (stood={stood_top}): {moved_top[:5]}"
        )
    if case == "panel-more-room":
        stood_top = before[-1]["parts"]["outline top"]
        last_top = after[-1]["parts"]["outline top"]
        assert last_top > stood_top + 5, (
            f"More room send did not lower the panel top: {stood_top} -> {last_top}"
        )
        sliced = [
            (idx, scroller, cut["firstMsgTop"], cut["viewTop"])
            for idx, frame in enumerate(after)
            for scroller, cut in frame["cuts"].items()
            if cut["firstMsgTop"] is not None
            and cut["firstMsgTop"] < cut["viewTop"] - SLACK
        ]
        assert not sliced, f"first message sliced above view top: {sliced[:5]}"
        # Collapsing the expanded thread back to rest width while holding a wrapped
        # draft pushes the transcript upward (both edges rising) while narrowing it:
        # the scroller carries both its inline start edge and vertical shift so the
        # top turn is never sliced and never drifts sideways from the outline.
        field.click()
        write(
            field,
            "A wrapped draft long enough to take an extra line once the panel narrows back to rest width.",
        )
        at_rest(page, composer)
        page.evaluate("parts => lfMotionFrames.begin(parts)", COMPOSERS[composer])
        page.wait_for_function(frames_past, arg=2)
        collapse_mark = page.evaluate("() => lfMotionFrames.inputs()")
        page.locator(".lf-fp-head-expand").click()
        page.locator(".lf-floating-panel:not([data-lf-expanded])").wait_for()
        at_rest(page, composer)
        page.wait_for_function(frames_past, arg=page.evaluate(count) + 5)
        collapse_frames = page.evaluate("() => lfMotionFrames.end()")
        collapse_before = [f for f in collapse_frames if f["inputs"] <= collapse_mark]
        collapse_after = [f for f in collapse_frames if f["inputs"] > collapse_mark]
        assert collapse_before and collapse_after
        assert not jerks(collapse_frames, [collapse_mark])
        stood_left = collapse_before[-1]["parts"]["outline left"]
        last_left = collapse_after[-1]["parts"]["outline left"]
        assert last_left > stood_left + 5, (
            f"collapsing expanded thread did not narrow the panel: {stood_left} -> {last_left}"
        )
        collapse_stood_top = collapse_before[-1]["parts"]["outline top"]
        collapse_last_top = collapse_after[-1]["parts"]["outline top"]
        assert collapse_last_top < collapse_stood_top - 5, (
            f"collapsing with wrapped draft did not raise the panel top: {collapse_stood_top} -> {collapse_last_top}"
        )
        collapse_sliced = [
            (idx, scroller, cut["firstMsgTop"], cut["viewTop"])
            for idx, frame in enumerate(collapse_after)
            for scroller, cut in frame["cuts"].items()
            if cut["firstMsgTop"] is not None
            and cut["firstMsgTop"] < cut["viewTop"] - SLACK
        ]
        assert not collapse_sliced, (
            f"first message sliced above view top during collapse: {collapse_sliced[:5]}"
        )
        rest_offset = next(
            cut["firstMsgLeft"] - collapse_after[-1]["parts"]["outline left"]
            for cut in collapse_after[-1]["cuts"].values()
            if cut["firstMsgLeft"] is not None
        )
        drifted_x = [
            (
                idx,
                scroller,
                round(cut["firstMsgLeft"] - frame["parts"]["outline left"], 1),
                round(rest_offset, 1),
            )
            for idx, frame in enumerate(collapse_after)
            for scroller, cut in frame["cuts"].items()
            if cut["firstMsgLeft"] is not None
            and abs(
                (cut["firstMsgLeft"] - frame["parts"]["outline left"]) - rest_offset
            )
            > SLACK
        ]
        assert not drifted_x, (
            f"first message drifted sideways from outline during collapse: {drifted_x[:5]}"
        )
    if case == "panel-capped" and engine == "firefox_browser" and page.lf_errors:
        # Gecko flags the view's send ride as scroll-linked when the capped scroller
        # scrolls to the new turn in the same frame. The frame checks above verify the
        # resulting motion.
        consume_browser_errors(
            page, "This site appears to use a scroll-linked positioning effect."
        )
