"""How a floating box moves as the user edits its words: the margin card's reply, the
comment box beside a passage and the floating panel's field.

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

from leaf.source.render_probes import rendered, wait_for_probe
from leaf_dev import ROOT
from leaf_dev.browser import text_field
from leaf_dev.frames import SCRIPT as FRAMES_SCRIPT
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

MOTION_FRAMES = (
    FRAMES_SCRIPT.read_text() + (ROOT / "tests/motion_frames.js").read_text()
)

# Chrome can resolve a new animation's start time after the frame that first draws it,
# which a loaded Mac does now and then. While `__lfLate.on` is set, each finite animation
# on the document timeline that a script starts is held before its start, and
# `__lfLate.from`/`__lfLate.last` count the frames recorded when the first and the latest
# hold began. `__lfLate.release()` starts the held animations at once and returns the
# frame counts between which every recorded frame fell before their start.
LATE_START = """(() => {
  const late = (window.__lfLate = { on: false, held: [], from: null, last: null });
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const played = animate.apply(this, args);
    if (
      late.on &&
      played.timeline === document.timeline &&
      played.effect?.getComputedTiming().endTime !== Infinity
    ) {
      played.startTime = document.timeline.currentTime + 1e9;
      late.held.push(played);
      late.last = lfMotionFrames.count();
      late.from ??= late.last;
    }
    return played;
  };
  late.release = () => {
    late.on = false;
    const now = document.timeline.currentTime;
    for (const played of late.held) played.startTime = now;
    return [late.from, lfMotionFrames.count()];
  };
})();"""

# Each box, what opens it with the caret in its field, and its visible frame (`motion_frames.js`).
COMMENT_BOXES = {
    "card": {
        "box": ".lf-margin-preview",
        "ring": ".lf-margin-preview-card",
    },
    "comment": {
        "box": ".lf-anchored-comment-box",
        "ring": ".lf-anchored-comment-box .lf-compose-field",
    },
    "panel": {"box": ".lf-floating-panel", "ring": ".lf-fp-card"},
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


def at_rest(page, comment_box):
    """Wait until what the last input set moving in the box has stopped."""
    rendered(page)
    wait_for_probe(page, "restingIn", COMMENT_BOXES[comment_box]["box"])


def open_comment_box(page, comment_box):
    if comment_box == "card":
        page.locator('[data-lf-margin-for="open"] .lf-margin-marker').click()
        text_field(page.locator(".lf-margin-preview"), name="Reply", exact=True).click()
    elif comment_box == "comment":
        page.locator("#open").click(modifiers=["Alt"])
    else:
        page.locator(".lf-fp-field leaf-text").click()
    return page.locator(f"{COMMENT_BOXES[comment_box]['box']} leaf-text").first


def stand_foot(page, comment_box, gap):
    """Scroll the page so the box beside the passage stands with its foot `gap` pixels
    above where the window's foot holds it, or held by that foot where `gap` is less
    than nothing. The panel stands at the window's foot whatever the page does."""
    if comment_box == "panel":
        return

    def foot(by):
        page.evaluate("by => document.scrollingElement.scrollBy(0, by)", by)
        scroll_settled(page)
        at_rest(page, comment_box)
        box = page.locator(COMMENT_BOXES[comment_box]["box"]).bounding_box()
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
    far as it was going, so that step is not a turn."""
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
    them in place: typing lands in one frame with no tween (browser/AGENTS.md)."""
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
        comment_box=st.sampled_from(sorted(COMMENT_BOXES)),
        gap=st.integers(-40, 120),
        draft=st.lists(st.lists(WORDS, max_size=12).map(" ".join), max_size=3).map(
            "\n".join
        ),
        edits=st.lists(EDITS, min_size=1, max_size=4),
        quick=st.booleans(),
    )
    @example(
        comment_box="card",
        gap=10,
        draft="A first line.",
        edits=[("Shift+Enter",), ("Backspace", 1)],
        quick=False,
    )
    @example(
        comment_box="comment",
        gap=0,
        draft="A first line.\n",
        edits=[("Backspace", 1)],
        quick=False,
    )
    def moves_one_way(comment_box, gap, draft, edits, quick):
        url = serve(LOW_PASSAGE_PAGE, events=[LONG_THREAD_ROOT])
        page = open_page(browser, url, init_script=MOTION_FRAMES)
        page.emulate_media(reduced_motion="no-preference")
        resized(page, 1440, 900)
        field = open_comment_box(page, comment_box)
        write(field, draft)
        at_rest(page, comment_box)
        stand_foot(page, comment_box, gap)
        field.focus()
        page.evaluate(
            "parts => lfMotionFrames.begin(parts)", COMMENT_BOXES[comment_box]
        )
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
                    at_rest(page, comment_box)
        at_rest(page, comment_box)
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
@pytest.mark.parametrize("comment_box", sorted(COMMENT_BOXES))
def test_a_line_removed_among_the_words_moves_only_what_layout_moved(
    comment_box, engine, request, serve
):
    """A line a key takes away from among the words lands every word and every outer edge
    at its new place in the frame the key lands, with no tween, each part moving one way.
    The line Shift+Enter adds first also lands in one frame. The property test never puts words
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
    field = open_comment_box(page, comment_box)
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
        at_rest(page, comment_box)
        page.evaluate(
            "parts => lfMotionFrames.begin(parts)", COMMENT_BOXES[comment_box]
        )
        page.wait_for_function(frames_past, arg=2)
        marks = [page.evaluate("() => lfMotionFrames.inputs()")]
        page.keyboard.press("Shift+Enter")
        at_rest(page, comment_box)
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
        rendered(page)
        page.wait_for_function(frames_past, arg=page.evaluate(count) + 3)
        assert page.evaluate("() => window.__lfHeld.length") == 0
        page.evaluate(release)
        at_rest(page, comment_box)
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
    if comment_box != "panel":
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
    ["panel-uncapped", "panel-capped", "panel-more-room", "panel-late-start", "card"],
)
def test_sending_a_message_moves_every_part_one_way(engine, case, request, serve):
    """Sending a reply moves every painted part of the box one way on each axis without
    clipping an emptied box's void at the scroller's foot or slicing the top turn under
    the header when a tall comment box collapses. In a capped panel, the card holds its cap
    so the panel's top stays put while the view expands into the room the emptied field
    freed. A motion whose start falls after the frame that first draws it still draws
    that frame at its first keyframe (`panel-late-start`)."""
    comment_box = "card" if case == "card" else "panel"
    root = (
        LONG_THREAD_ROOT
        if comment_box == "card"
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
        init_script=MOTION_FRAMES + LATE_START,
    )
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    if comment_box == "card":
        page.locator("#open").evaluate("node => node.scrollIntoView({block: 'center'})")
        scroll_settled(page)
        field = open_comment_box(page, "card")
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
        at_rest(page, comment_box)
        field.click()
        # A tall comment box collapsing to one line while sending a one-line trimmed reply
        # lowers the panel top without slicing the top turn under the header.
        write(field, "Short reply from expanded view.\n\n\n\n\n\n")
    else:
        write(field, "First reply line.\nSecond reply line.\nThird reply line.")
    at_rest(page, comment_box)
    count = "() => lfMotionFrames.count()"
    frames_past = "count => lfMotionFrames.count() >= count"
    page.evaluate("parts => lfMotionFrames.begin(parts)", COMMENT_BOXES[comment_box])
    page.wait_for_function(frames_past, arg=2)
    marks = [page.evaluate("() => lfMotionFrames.inputs()")]
    if case == "panel-late-start":
        page.evaluate("() => { window.__lfLate.on = true; }")
    with sending(page, "the reply"):
        page.keyboard.press("ControlOrMeta+Enter")
    if case == "panel-late-start":
        # Hold until the recorder has drawn two frames since the latest held animation
        # began, so every motion the send starts has frames drawn before its start.
        page.wait_for_function(
            "() => __lfLate.held.length && lfMotionFrames.count() >= __lfLate.last + 2"
        )
        held_from, held_to = page.evaluate("() => __lfLate.release()")
    at_rest(page, comment_box)
    page.wait_for_function(frames_past, arg=page.evaluate(count) + 5)
    frames = page.evaluate("() => lfMotionFrames.end()")
    before = [frame for frame in frames if frame["inputs"] <= marks[0]]
    after = [frame for frame in frames if frame["inputs"] > marks[0]]
    assert before and after, (len(before), len(after))
    if case == "panel-late-start":
        # A frame before a tween's start draws its first keyframe, which stands where the
        # panel stood before the send, rather than its destination.
        stood_top = before[-1]["parts"]["outline top"]
        held = [frame["parts"]["outline top"] for frame in frames[held_from:held_to]]
        assert held and all(abs(top - stood_top) <= SLACK for top in held), (
            f"panel drawn away from its first keyframe before the start "
            f"(stood={stood_top}): {held}"
        )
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
        at_rest(page, comment_box)
        page.evaluate(
            "parts => lfMotionFrames.begin(parts)", COMMENT_BOXES[comment_box]
        )
        page.wait_for_function(frames_past, arg=2)
        collapse_mark = page.evaluate("() => lfMotionFrames.inputs()")
        page.locator(".lf-fp-head-expand").click()
        page.locator(".lf-floating-panel:not([data-lf-expanded])").wait_for()
        at_rest(page, comment_box)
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


def _sample_panel_expand(page, trigger, *, wait_target=".lf-fp-card"):
    """Capture frame 0, stepped WAAPI frames at 10%/25%/50%, natural `.play()` rAF
    frames through `restingIn`, and final rest for one expand or collapse gesture."""
    sample_js = """() => {
      const host = document.querySelector('.lf-floating-panel');
      const card = host.querySelector('.lf-fp-card');
      const leaf = host.querySelector('.lf-fp-leaf');
      const openHead = Boolean(host.getAttribute('data-lf-open'));
      const expand = host.querySelector(openHead ? '.lf-fp-head-expand' : '.lf-fp-expand');
      const row = host.querySelector('.lf-fp-row');
      const key = host.querySelector('.lf-fp-field .lf-compose-key');
      const send = host.querySelector('.lf-fp-field .lf-compose-submit');
      const fieldText = host.querySelector('.lf-fp-field leaf-text');
      const h = host.getBoundingClientRect();
      const c = card.getBoundingClientRect();
      const l = leaf.getBoundingClientRect();
      const e = expand ? expand.getBoundingClientRect() : null;
      const r = row.getBoundingClientRect();
      return {
        host: { left: h.left, width: h.width },
        card: { top: c.top, bottom: c.bottom, height: c.height },
        row: { top: r.top, bottom: r.bottom, height: r.height },
        leaf: { left: l.left, top: l.top, bottom: l.bottom },
        expand: e ? { left: e.left, top: e.top, bottom: e.bottom } : null,
        scrollTop: fieldText ? fieldText.scrollTop : 0,
        keyOpacity: key ? Number(getComputedStyle(key).opacity) : null,
        sendOpacity: send ? Number(getComputedStyle(send).opacity) : null,
        corner: fieldText?.matches(':state(corner-taken)') ?? null,
        keyCorner: fieldText?.matches(':state(key-corner-taken)') ?? null,
        chipSeats: document.querySelectorAll('.lf-chip-seat').length,
      };
    }"""
    page.evaluate(
        "() => { if (!window.__lfAnimate) window.__lfAnimate = Element.prototype.animate; "
        + HOLD_MOTION
        + " }"
    )
    trigger.click()
    page.wait_for_function(
        """sel => {
          const el = document.querySelector(sel);
          return Boolean(el) && el.getAnimations().some(a => {
            const frames = a.effect?.getKeyframes?.() ?? [];
            return frames.some(k => 'width' in k || 'height' in k);
          });
        }""",
        arg=wait_target,
    )
    page.evaluate(
        "() => document.querySelector('.lf-floating-panel')"
        ".getAnimations({subtree: true}).forEach(a => { a.pause(); a.currentTime = 0; })"
    )
    samples = [page.evaluate(sample_js)]
    dur = page.evaluate(
        """() => Math.max(0, ...document.querySelector('.lf-floating-panel')
          .getAnimations({subtree: true})
          .filter(a => a.effect?.getKeyframes?.().some(k => 'width' in k || 'height' in k))
          .map(a => Number(a.effect.getComputedTiming().duration) || 0))"""
    )
    assert dur > 0, dur
    for frac in (0.1, 0.25, 0.5):
        page.evaluate(
            """ms => document.querySelector('.lf-floating-panel')
              .getAnimations({subtree: true}).forEach(a => {
                a.pause();
                a.currentTime = ms;
              })""",
            dur * frac,
        )
        samples.append(page.evaluate(sample_js))
    page.evaluate(f"() => lfFrames.begin({sample_js})")
    page.evaluate(
        """() => {
          if (window.__lfAnimate) {
            Element.prototype.animate = window.__lfAnimate;
            delete window.__lfAnimate;
          }
          const held = new Set((window.__lfHeld ?? []).splice(0));
          document.querySelector('.lf-floating-panel')
            .getAnimations({subtree: true}).forEach(a => {
              if (held.has(a) || a.playState === 'paused') a.play();
            });
        }"""
    )
    at_rest(page, "panel")
    samples.extend(frame["read"] for frame in page.evaluate("() => lfFrames.end()"))
    samples.append(page.evaluate(sample_js))
    return samples


def _assert_one_way_series(frames, label, pairs):
    for name, getter in pairs:
        values = [getter(frame) for frame in frames]
        start, end = values[0], values[-1]
        direction = 1 if end > start + SLACK else (-1 if end < start - SLACK else 0)
        if direction == 0:
            assert max(values) - min(values) <= SLACK, (
                f"{label} {name} bounced: {values}"
            )
            continue
        for prev, nxt in pairwise(values):
            assert (nxt - prev) * direction >= -SLACK, (
                f"{label} {name} reversed ({start} -> {end}): {values}"
            )


def _verify_panel_expand_motion(page):
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1280, 800)
    cm = page.locator(".lf-fp-field leaf-text").first
    row_expand = page.locator(".lf-fp-row > .lf-fp-expand")
    head_expand = page.locator(".lf-fp-head-expand")

    def set_cm(text):
        cm.click()
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        if text:
            page.keyboard.insert_text(text)
        at_rest(page, "panel")

    # 1) Bare-row wrapped draft shrinking on Expand and growing on Collapse while blurred
    # (`c` chip stays unclipped without detaching a `.lf-chip-seat`, `.lf-fp-leaf` stays on
    # `card.bottom`, width and height advance synchronously along the easing curve).
    set_cm(
        "\n".join(
            [
                "Paragraph that wraps past five hundred forty pixels so widening unwraps it to fewer lines and shorter card height when expanded.",
                "Another long sentence wrapping cleanly across multiple narrow lines before straightening out when the panel widens out wide.",
                "A third long line so narrow wraps past ten visual lines while wide fits cleanly under six or seven lines overall.",
                "Fourth line of text to widen the height contrast between narrow and wide card states across frames.",
                "Fifth long wrapped paragraph adding clear narrow wrapping height compared with wide layout.",
                "Sixth long wrapped paragraph ensuring height delta exceeds forty pixels in both Chromium and Firefox.",
                "End.",
            ]
        )
    )
    page.mouse.click(20, 20)
    at_rest(page, "panel")
    narrow = page.locator(".lf-fp-card").bounding_box()
    exp_frames = _sample_panel_expand(page, row_expand)
    wide = page.locator(".lf-fp-card").bounding_box()
    assert wide["height"] < narrow["height"] - 40, (narrow, wide)
    assert wide["width"] > narrow["width"] + 200, (narrow, wide)
    bare_pairs = [
        ("host.left", lambda f: f["host"]["left"]),
        ("host.width", lambda f: f["host"]["width"]),
        ("card.top", lambda f: f["card"]["top"]),
        ("card.height", lambda f: f["card"]["height"]),
        ("expand.top", lambda f: f["expand"]["top"]),
        ("expand.left", lambda f: f["expand"]["left"]),
        ("leaf.left", lambda f: f["leaf"]["left"]),
        ("leaf.bottom", lambda f: f["leaf"]["bottom"]),
    ]
    _assert_one_way_series(exp_frames, "bare expand", bare_pairs)
    w_prog = (exp_frames[1]["host"]["width"] - narrow["width"]) / (
        wide["width"] - narrow["width"]
    )
    h_prog = (exp_frames[1]["card"]["height"] - narrow["height"]) / (
        wide["height"] - narrow["height"]
    )
    assert 0.1 < w_prog < 0.9 and abs(w_prog - h_prog) < 0.05, exp_frames[:4]

    def check_controls(frames, *, check_row=False):
        for idx, f in enumerate(frames):
            assert f["chipSeats"] == 0, f
            if idx in (0, len(frames) - 1):
                assert not f["corner"] and not f["keyCorner"], f
                assert f["sendOpacity"] == 1 and f["keyOpacity"] == 1, f
            elif not f["keyCorner"]:
                assert f["keyOpacity"] == 1, f
            assert f["leaf"]["bottom"] <= f["card"]["bottom"] + SLACK, f
            if check_row:
                assert abs(f["row"]["bottom"] - f["card"]["bottom"]) <= SLACK, f

    check_controls(exp_frames, check_row=True)

    col_frames = _sample_panel_expand(page, row_expand)
    _assert_one_way_series(col_frames, "bare collapse", bare_pairs)
    cw_prog = (col_frames[1]["host"]["width"] - wide["width"]) / (
        narrow["width"] - wide["width"]
    )
    ch_prog = (col_frames[1]["card"]["height"] - wide["height"]) / (
        narrow["height"] - wide["height"]
    )
    assert 0.1 < cw_prog < 0.9 and abs(cw_prog - ch_prog) < 0.05, col_frames[:4]
    check_controls(col_frames)

    # 1b) Overflowing scrolled fenced-code draft: Frame 0 keeps `scrollTop` instead of
    # jumping to the top across the destination measurement pass.
    set_cm(
        "Headline comment above a long quoted code block that overflows at narrow width.\n\n```\n"
        + "Fixed-width line wrapping into two visual rows at 540 pixels and settling cleanly wide.\n"
        * 9
        + "```"
    )
    page.mouse.click(20, 20)
    at_rest(page, "panel")
    narrow_scroll = cm.evaluate("el => el.scrollTop")
    assert narrow_scroll > 5, narrow_scroll
    code_exp = _sample_panel_expand(page, row_expand)
    assert abs(code_exp[0]["scrollTop"] - narrow_scroll) <= 1, (
        narrow_scroll,
        code_exp[0],
    )
    _assert_one_way_series(code_exp, "code expand", bare_pairs)
    code_col = _sample_panel_expand(page, row_expand)
    _assert_one_way_series(code_col, "code collapse", bare_pairs)

    # 2) Equal-height wrapped draft (`6lh` at narrow via line wrap and at wide via
    # `min-height`): card height holds steady with no collapse-and-snap bounce.
    set_cm("a\nb\nc\nd\n" + "longword " * 9)
    eq_frames = _sample_panel_expand(page, row_expand, wait_target=".lf-floating-panel")
    _assert_one_way_series(
        eq_frames,
        "equal-height expand",
        [
            ("card.height", lambda f: f["card"]["height"]),
            ("card.top", lambda f: f["card"]["top"]),
            ("host.width", lambda f: f["host"]["width"]),
        ],
    )
    row_expand.click()
    at_rest(page, "panel")

    # 3) Tall open thread with a wrapped reply draft: expands from head without clipping
    # `.lf-fp-head-expand`, tweens `.lf-fp-row` height with width, and collapses without
    # Frame-0 headroom clamping.
    set_cm("")
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread").first.click()
    page.locator(".lf-fp-view[data-lf-route=thread]").wait_for()
    at_rest(page, "panel")
    set_cm("replyword " * 11)

    t_narrow = page.locator(".lf-fp-card").bounding_box()
    t_exp = _sample_panel_expand(page, head_expand)
    t_wide = page.locator(".lf-fp-card").bounding_box()
    assert t_wide["height"] > t_narrow["height"] + 40, (t_narrow, t_wide)
    thread_pairs = [
        ("host.width", lambda f: f["host"]["width"]),
        ("card.height", lambda f: f["card"]["height"]),
        ("row.height", lambda f: f["row"]["height"]),
        ("head_expand.top", lambda f: f["expand"]["top"]),
    ]
    _assert_one_way_series(t_exp, "thread expand", thread_pairs)
    for f in t_exp:
        assert f["expand"]["top"] >= f["card"]["top"] - SLACK, f

    t_col = _sample_panel_expand(page, head_expand)
    assert t_col[0]["card"]["height"] > t_narrow["height"] + 40, t_col[0]
    _assert_one_way_series(t_col, "thread collapse", thread_pairs)
    for f in t_col:
        assert f["expand"]["top"] >= f["card"]["top"] - SLACK, f

    # 3b) Open thread with a >50dvh reply draft (unheld row height): keeps `max-height: 50dvh`
    # during widen instead of growing past half the viewport and snapping back at rest.
    set_cm("\n".join(f"Reply line {i}" for i in range(25)))
    over_exp = _sample_panel_expand(page, head_expand)
    _assert_one_way_series(
        over_exp,
        "thread overflow-reply expand",
        [
            ("host.width", lambda f: f["host"]["width"]),
            ("card.height", lambda f: f["card"]["height"]),
            ("row.height", lambda f: f["row"]["height"]),
        ],
    )
    head_expand.click()
    at_rest(page, "panel")


def _tall_panel_events():
    return [
        LONG_THREAD_ROOT,
        *[
            {
                "kind": "reply",
                "author": "agent" if turn % 2 == 0 else "user",
                **({"agent": "Claude"} if turn % 2 == 0 else {}),
                "parent": LONG_THREAD_ROOT["id"],
                "revision": 1,
                "text": f"Turn {turn}. Additional detail so the thread fills past narrow headroom.",
            }
            for turn in range(18)
        ],
    ]


def test_widening_and_narrowing_the_panel_moves_edges_and_controls_in_one_motion(
    browser, serve
):
    """Widening and collapsing a wrapped bare draft or headroom-capped open thread moves
    every box edge, control, key badge, and reply row smoothly in one synchronized curve."""
    page = open_page(
        browser,
        serve(LOW_PASSAGE_PAGE, events=_tall_panel_events()),
        init_script=MOTION_FRAMES,
        context=browser.new_context(viewport={"width": 1280, "height": 800}),
    )
    _verify_panel_expand_motion(page)


@pytest.mark.parametrize("scaled_firefox", ["2"], indirect=True)
def test_widening_and_narrowing_the_panel_moves_edges_and_controls_in_one_motion_at_2x_firefox(
    scaled_firefox, serve
):
    """On 2x desktop Firefox (`devPixelsPerPx = 2`), panel widening and collapsing keeps
    width and height synchronized without pixel-snap drift, headroom clamping, or head slice."""
    page = open_page(
        scaled_firefox,
        serve(LOW_PASSAGE_PAGE, events=_tall_panel_events()),
        init_script=MOTION_FRAMES,
        context=scaled_firefox.new_context(viewport={"width": 1280, "height": 800}),
    )
    _verify_panel_expand_motion(page)
