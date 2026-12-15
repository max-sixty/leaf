"""Motion studies share an inspectable clock across authored views and release it
when detached. Playback and seeking remain local presentation state."""

import json
import shutil

import pytest
from interact_support import element_declaration
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    example_media,
    leaf_page,
    open_page,
    reported_browser_errors,
    resized,
    scroll_settled,
    stamp_page,
    wait_for_revision,
)

from leaf.source.render_checks import wait_until_ready


def test_motion_views_seek_together_and_play_only_while_requested(browser, serve):
    travel_decl = element_declaration("lf-travel-sketch", upgrade=True)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Motion comparison",
                """<h1>Motion comparison</h1>
<div id="holder" style="min-height: 400px">
  <lf-motion id="study" duration="1000" aria-label="Two travel sketches">
    <lf-travel-sketch id="travel-sketch">
      <svg viewBox="0 0 300 80" role="img" aria-label="Forward travel">
        <circle id="forward" cx="20" cy="40" r="10" />
      </svg>
      <svg viewBox="0 0 300 80" role="img" aria-label="Return travel">
        <circle id="backward" cx="280" cy="40" r="10" />
      </svg>
    </lf-travel-sketch>
  </lf-motion>
</div>""",
            ),
            packages=("motion",),
            page_files={
                "registry.json": json.dumps({"lf-travel-sketch": travel_decl}),
                "widgets/lf-travel-sketch.js": """
import { Component, Effect, Html, Mount, Schema, Stream } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { keeps } from '/runtime/lib/keeps.js';
import { MotionClock } from '/widgets/lf-motion.js';

const SyncCircles = Mount.make(
  'test/TravelSketchSync',
  { args: { time: Schema.Number } },
  (node, initial, changes) => {
    const draw = (time) => {
      keeps(node.querySelector('#forward'), 'cx', 20 + 260 * time / 1000);
      keeps(node.querySelector('#backward'), 'cx', 280 - 260 * time / 1000);
    };
    return Effect.sync(() => draw(initial.time)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ time }) => Effect.sync(() => draw(time))),
      ),
      Effect.as(Component.noop),
    );
  },
);

const TravelSketch = Html.component({
  name: 'TravelSketch',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(SyncCircles({ time: h.reads.motion?.time ?? 0 }))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget('lf-travel-sketch', TravelSketch);
""",
            },
        ),
    )
    play = page.locator(".lf-motion-play")
    time = page.get_by_role("slider", name="Time", exact=True)
    forward = page.locator("#forward")
    backward = page.locator("#backward")
    expect(play).to_have_accessible_name("Play")
    expect(play).to_have_text("")
    expect(page.locator(".lf-motion-controls button")).to_have_count(1)

    # Native range keys seek both ways and repaint all compared views immediately.
    time.press("End")
    expect(forward).to_have_attribute("cx", "280")
    expect(backward).to_have_attribute("cx", "20")
    time.press("ArrowLeft")
    expect(time).to_have_value("999")
    assert float(forward.get_attribute("cx")) == pytest.approx(279.74)
    assert float(backward.get_attribute("cx")) == pytest.approx(20.26)

    # Returning to the page restores the chosen inspection without starting motion.
    speed = page.get_by_role("combobox", name="Speed")
    speed.select_option("0.25")
    page.reload()
    wait_until_ready(page)
    expect(time).to_have_value("999")
    expect(speed).to_have_value("0.25")
    expect(play).to_have_accessible_name("Play")
    assert float(forward.get_attribute("cx")) == pytest.approx(279.74)
    assert float(backward.get_attribute("cx")) == pytest.approx(20.26)
    page.clock.install(time=0)
    page.clock.pause_at(1)
    page.clock.run_for(160)
    expect(time).to_have_value("999")

    time.press("Home")
    expect(forward).to_have_attribute("cx", "20")
    expect(backward).to_have_attribute("cx", "280")

    play.click()
    expect(play).to_have_accessible_name("Pause")
    page.clock.run_for(160)
    current = float(time.input_value())
    assert current == pytest.approx(40, abs=4)
    assert float(forward.get_attribute("cx")) == pytest.approx(
        20 + 260 * current / 1000
    )
    assert float(backward.get_attribute("cx")) == pytest.approx(
        280 - 260 * current / 1000
    )
    play.click()
    page.clock.run_for(160)
    assert float(time.input_value()) == current

    time.press("End")
    play.click()
    page.clock.run_for(160)
    assert float(time.input_value()) == pytest.approx(40, abs=4)
    play.click()
    current = float(time.input_value())

    # A study a page's script takes out stops within a frame, and comes back paused
    # where it stopped.
    play.click()
    page.evaluate(
        "window.detachedStudy = document.getElementById('study'); detachedStudy.remove()"
    )
    page.clock.run_for(160)
    stopped = float(
        page.evaluate("detachedStudy.querySelector('input[name=\"time\"]').value")
    )
    assert stopped == pytest.approx(current, abs=4)
    page.evaluate("document.getElementById('holder').append(detachedStudy)")
    page.clock.run_for(160)
    expect(play).to_have_accessible_name("Play")
    assert float(time.input_value()) == stopped

    page.emulate_media(reduced_motion="reduce")
    expect(play).to_have_accessible_name("Show end")
    play.click()
    expect(time).to_have_value("1000")
    expect(forward).to_have_attribute("cx", "280")
    expect(backward).to_have_attribute("cx", "20")
    time.press("Home")
    expect(forward).to_have_attribute("cx", "20")
    expect(backward).to_have_attribute("cx", "280")


def test_a_motion_failure_shows_beside_the_study_and_reaches_the_agent(browser, serve):
    breaking_decl = element_declaration("lf-breaking-sketch", upgrade=True)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Motion failures",
                """<h1>Motion failures</h1>
<lf-motion id="sketch" duration="1000" aria-label="A sketch that breaks past its start">
  <lf-breaking-sketch id="breaking">
    <figure id="sketch-study"><svg viewBox="0 0 300 80" role="img" aria-label="Travel">
      <circle id="dot" cx="20" cy="40" r="10" /></svg></figure>
  </lf-breaking-sketch>
</lf-motion>
<lf-motion id="recording" duration="1000" aria-label="A recording that cannot play">
  <figure><video muted playsinline width="160" height="90" aria-label="Clip"></video>
  </figure>
</lf-motion>""",
            ),
            packages=("motion",),
            page_files={
                "registry.json": json.dumps({"lf-breaking-sketch": breaking_decl}),
                "widgets/lf-breaking-sketch.js": """
import { Html, Schema, UiSchema } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { MotionClock, MotionClockMessage } from '/widgets/lf-motion.js';

const Msg = UiSchema.TaggedEnum({
  Frame: {},
});

const BreakingSketch = Html.component({
  name: 'BreakingSketch',
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ lastTime: Schema.Number, wasPlaying: Schema.Boolean }),
  message: Msg,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      onChange: () => Msg.Frame(),
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => ({ lastTime: 0, wasPlaying: false }),
  update: {
    Frame: ($) => {
      const motion = $.reads.motion;
      if (!motion) return $.model;
      const { time, playing } = motion;
      const next = $.evolve({ lastTime: time, wasPlaying: playing });
      if (time === 0) {
        return $.model.lastTime !== 0
          ? next.send(MotionClock, MotionClockMessage.Drew())
          : next;
      }
      if (time !== $.model.lastTime)
        return next.send(
          MotionClock,
          MotionClockMessage.FailedDraw({ message: 'the frame broke' }),
        );
      return next;
    },
  },
  view: (h) => drawRoot(h, (root) => root.children(drawAuthored(h, h.props.children ?? []))),
});

export default defineWidget('lf-breaking-sketch', BreakingSketch);
""",
            },
        ),
    )
    # A press the browser refuses to play says so in the clock's place, and the agent
    # hears why.
    page.evaluate(
        """() => { HTMLMediaElement.prototype.play = () =>
          Promise.reject(new DOMException('no source to play', 'NotSupportedError')); }"""
    )
    recording = page.locator("#recording")
    recording.locator(".lf-motion-play").click()
    expect(recording.locator(".lf-motion-clock")).to_have_text("Failed")
    expect(recording.locator(".lf-motion-play")).to_have_accessible_name("Play")
    reported_browser_errors(page, "Playback failed: no source to play")

    # A frame that throws shows the box beside the transport, leaves the study whole,
    # and stops the clock: the box stays one, however often the failure recurs.
    sketch = page.locator("#sketch")
    expect(sketch.locator(".lf-motion-play")).not_to_have_attribute(
        "aria-disabled", "true"
    )
    time = sketch.get_by_role("slider", name="Time", exact=True)
    time.press("End")
    box = sketch.locator(".lf-error")
    expect(box.locator(".lf-error-head")).to_have_text("<lf-motion> failed")
    expect(box.locator(".lf-error-reason")).to_have_text("the frame broke")
    time.press("ArrowLeft")
    sketch.locator(".lf-motion-play").click()
    expect(box).to_have_count(1)
    expect(sketch.locator(".lf-motion-controls")).to_be_visible()
    expect(page.locator("#sketch-study #dot")).to_be_visible()
    expect(sketch.locator(".lf-motion-play")).to_have_accessible_name("Play")
    # The agent hears each of the three draws that threw: End, ArrowLeft and Play.
    reported_browser_errors(page, *["the frame broke"] * 3)
    # A frame that draws again takes the box away.
    time.press("Home")
    expect(box).to_have_count(0)


# Record each Play button's availability in the first frame after its widget defines
# itself: authored content precedes modules, and generated controls arrive with their
# behavior.
FIRST_PAINT_PLAY = """
window.firstPlay = {};
(() => {
  const seen = () => {
    const studies = [...document.querySelectorAll('lf-motion[data-lf-rendered]')];
    if (studies.length < 2) return false;
    requestAnimationFrame(() => {
      for (const study of studies)
        window.firstPlay[study.id] =
          study.querySelector('.lf-motion-play')?.getAttribute('aria-disabled') ?? null;
    });
    return true;
  };
  const observer = new MutationObserver(() => { if (seen()) observer.disconnect(); });
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-lf-rendered'],
  });
})();
"""


def test_play_arrives_available_only_where_there_is_something_to_play(browser, serve):
    context = browser.new_context()
    context.add_init_script(FIRST_PAINT_PLAY)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Play availability",
                """<h1>Play availability</h1>
<lf-motion id="recording" duration="1000" aria-label="A recording">
  <figure><video muted playsinline width="160" height="90" aria-label="Clip"></video>
  </figure>
</lf-motion>
<lf-motion id="sketch" duration="1000" aria-label="A sketch nothing draws">
  <figure><svg viewBox="0 0 300 80" role="img" aria-label="Travel"></svg></figure>
</lf-motion>""",
            ),
            packages=("motion",),
        ),
        context=context,
    )
    page.wait_for_function("Object.keys(window.firstPlay).length === 2")
    assert page.evaluate("window.firstPlay") == {"recording": None, "sketch": "true"}
    recording = page.locator("#recording .lf-motion-play")
    sketch = page.locator("#sketch .lf-motion-play")
    expect(recording).not_to_have_attribute("aria-disabled", "true")
    expect(sketch).to_have_attribute("aria-disabled", "true")
    # A study with nothing to play takes no press.
    sketch.click(force=True)
    expect(sketch).to_have_accessible_name("Play")


def revised_study(added=""):
    """A study long enough to read inside, whose revision adds paragraphs at its top."""
    notes = "".join(
        f'<p id="note-{n}">Note {n} on the travel sketch.</p>' for n in range(40)
    )
    return leaf_page(
        "Motion revision",
        f"""<h1>Motion revision</h1>
<lf-motion id="study" duration="1000" aria-label="A travel sketch">
  <p>The sketch, introduced.</p>{added}
  <svg viewBox="0 0 300 80" role="img" aria-label="Travel">
    <circle cx="20" cy="40" r="10" /></svg>
  {notes}
</lf-motion>
<div style="height: 1200px"></div>""",
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_revision_inside_a_study_keeps_the_paragraph_read_where_it_stood(
    request, serve, engine
):
    """A study draws its transport above the authored previews through its seat and
    reads none of them, so a revision adding paragraphs above the one the reader
    reads inside it edits the study in place: the paragraph stays the node the browser's
    scroll anchoring holds, and stands where it stood. Replaced whole, the study took
    that node away."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(revised_study(), packages=("motion",))),
    )
    resized(page, 900, 600)
    read = page.locator("#note-20")
    read.evaluate(
        "el => { window.__read = el;"
        " scrollBy({top: el.getBoundingClientRect().top - 300, behavior: 'instant'}); }"
    )
    scroll_settled(page)
    before = read.evaluate("el => el.getBoundingClientRect().top")
    # The revision adds its paragraphs after this one, above the window.
    intro = page.locator("#study p").first
    assert intro.evaluate("el => el.getBoundingClientRect().bottom") < 0
    added = "".join(f"<p>Context {n} the revision adds.</p>" for n in range(5))
    stamp_page(serve.page_dir, revised_study(added), "add context to the study")
    wait_for_revision(page, 2)
    expect(page.locator("#study p", has_text="Context 4")).to_have_count(1)
    assert page.evaluate("window.__read === document.getElementById('note-20')"), (
        "the revision replaced the paragraph being read"
    )
    assert read.evaluate("el => el.getBoundingClientRect().top") == pytest.approx(
        before, abs=1
    )
    # The transport the study drew stays, where it sticks over the previews.
    expect(page.locator("#study .lf-motion-controls")).to_have_count(1)


def test_recordings_a_revision_adds_join_the_studys_clock(browser, serve):
    """A revision edits inside a study in place, so recordings it adds to a study the
    reader has already sought arrive into a clock that is running its course. Once
    their metadata loads they stand at the clock's time, rather than at their first
    frame, and Play has them to play."""

    def study(added=""):
        return leaf_page(
            "Recording revision",
            f"""<h1>Recording revision</h1>
<lf-motion id="study" duration="8000" aria-label="Two recordings">
  <p>The recordings follow.</p>{added}
</lf-motion>""",
        )

    page = open_page(browser, live_url(serve(study(), packages=("motion",))))
    play = page.locator("#study .lf-motion-play")
    expect(play).to_have_attribute("aria-disabled", "true")
    page.get_by_role("slider", name="Time", exact=True).evaluate(
        "el => { el.value = '2000'; el.dispatchEvent(new Event('input', { bubbles: true })); }"
    )
    # The recordings' file joins the page as `leaf page media` puts it there.
    (serve.page_dir / "media").mkdir(exist_ok=True)
    shutil.copy2(example_media() / "2930ad3df7819c50.mp4", serve.page_dir / "media")
    recordings = "".join(
        f'<video muted playsinline width="320" height="180" aria-label="{label}"'
        ' src="/media/2930ad3df7819c50.mp4"></video>'
        for label in ("Current", "Candidate")
    )
    stamp_page(serve.page_dir, study(recordings), "add the recordings")
    wait_for_revision(page, 2)
    page.wait_for_function(
        "[...document.querySelectorAll('#study video')].map(v => v.currentTime)"
        ".join() === '2,2'",
    )
    expect(play).not_to_have_attribute("aria-disabled", "true")


def test_a_nested_study_keeps_its_recordings_to_its_own_clock(browser, serve):
    """A study a preview of another study nests keeps its recordings: seeking the outer
    study moves its own recording and leaves the nested study's where its clock is."""
    recording = (
        '<video muted playsinline width="320" height="180" aria-label="{label}"'
        ' src="/media/2930ad3df7819c50.mp4"></video>'
    )
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Nested studies",
                    f"""<h1>Nested studies</h1>
<lf-motion id="outer" duration="8000" aria-label="The outer study">
  {recording.format(label="Outer")}
  <lf-motion id="inner" duration="8000" aria-label="The nested study">
    {recording.format(label="Inner")}
  </lf-motion>
</lf-motion>""",
                ),
                packages=("motion",),
                media={
                    "/media/2930ad3df7819c50.mp4": (
                        example_media() / "2930ad3df7819c50.mp4"
                    ).read_bytes()
                },
            )
        ),
    )
    times = """() => Object.fromEntries([...document.querySelectorAll('video')]
      .map(v => [v.getAttribute('aria-label'), v.currentTime]))"""
    page.wait_for_function(
        "[...document.querySelectorAll('video')].every(v => v.readyState >= 1)"
    )
    page.locator("#outer > .lf-motion-controls").get_by_role(
        "slider", name="Time", exact=True
    ).evaluate(
        "el => { el.value = '2000'; el.dispatchEvent(new Event('input', { bubbles: true })); }"
    )
    page.wait_for_function(f"() => ({times})().Outer === 2")
    assert page.evaluate(times)["Inner"] == 0


def test_scrolling_over_motion_previews_keeps_playback_running(browser, serve):
    """Scrolling across stacked previews with a wheel or touch gesture reads them while
    they play instead of interrupting playback; clicking or typing inside a preview still
    pauses it."""
    dot_decl = element_declaration("lf-dot-sketch", upgrade=True)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Motion scroll",
                """<h1>Motion scroll</h1>
<lf-motion id="study" duration="1000" aria-label="Scrollable travel sketch">
  <lf-dot-sketch id="dot-sketch">
    <div id="preview-box" style="height: 900px; padding: 12px">
      <button type="button" id="preview-action">Inspect frame</button>
      <svg viewBox="0 0 300 80" role="img" aria-label="Travel">
        <circle id="dot" cx="20" cy="40" r="10" />
      </svg>
    </div>
  </lf-dot-sketch>
</lf-motion>
<div style="height: 1200px"></div>""",
            ),
            packages=("motion",),
            page_files={
                "registry.json": json.dumps({"lf-dot-sketch": dot_decl}),
                "widgets/lf-dot-sketch.js": """
import { Component, Effect, Html, Mount, Schema, Stream } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { keeps } from '/runtime/lib/keeps.js';
import { MotionClock } from '/widgets/lf-motion.js';

const SyncDot = Mount.make(
  'test/DotSketchSync',
  { args: { time: Schema.Number } },
  (node, initial, changes) => {
    const draw = (time) => keeps(node.querySelector('#dot'), 'cx', 20 + 260 * time / 1000);
    return Effect.sync(() => draw(initial.time)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ time }) => Effect.sync(() => draw(time))),
      ),
      Effect.as(Component.noop),
    );
  },
);

const DotSketch = Html.component({
  name: 'DotSketch',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(SyncDot({ time: h.reads.motion?.time ?? 0 }))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget('lf-dot-sketch', DotSketch);
""",
            },
        ),
    )
    resized(page, 900, 600)
    play = page.locator("#study .lf-motion-play")
    time = page.get_by_role("slider", name="Time", exact=True)
    preview = page.locator("#preview-box")
    page.clock.install(time=0)
    page.clock.pause_at(1)
    play.click()
    expect(play).to_have_accessible_name("Pause")

    # Wheel scrolling over the preview keeps playback running.
    preview.hover()
    page.mouse.wheel(0, 200)
    page.clock.run_for(120)
    expect(play).to_have_accessible_name("Pause")
    assert float(time.input_value()) > 80

    # A touch-scroll press (without click) also keeps playback running.
    preview.evaluate(
        """el => {
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
          el.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch' }));
        }"""
    )
    page.clock.run_for(80)
    expect(play).to_have_accessible_name("Pause")

    # A touch tap (touch pointerdown followed by click) pauses playback via `click`.
    page.locator("#preview-action").evaluate(
        """el => {
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
          el.click();
        }"""
    )
    expect(play).to_have_accessible_name("Play")

    # Explicit mouse press inside the preview also pauses playback.
    play.click()
    expect(play).to_have_accessible_name("Pause")
    page.locator("#preview-action").click()
    expect(play).to_have_accessible_name("Play")


def test_motion_infers_video_duration_and_drives_declared_sketch(browser, serve):
    """Omitting `duration` infers the maximum finite `<video>` duration once metadata
    loads (while explicit `duration` overrides), and a declared `MotionClock` drawing
    widget draws frame 0 and tracks seeking."""
    clip_bytes = (example_media() / "2930ad3df7819c50.mp4").read_bytes()
    dot_decl = element_declaration("lf-dot-sketch", upgrade=True)
    url = serve(
        leaf_page(
            "Inferred motion",
            """<h1>Inferred motion</h1>
<lf-motion id="inferred" aria-label="Inferred clip">
  <figure><video muted playsinline width="320" height="180" aria-label="Clip"
    src="/media/2930ad3df7819c50.mp4"></video></figure>
</lf-motion>
<lf-motion id="explicit" duration="500" aria-label="Explicit clip">
  <figure><video muted playsinline width="320" height="180" aria-label="Clip"
    src="/media/2930ad3df7819c50.mp4"></video></figure>
</lf-motion>
<lf-motion id="sketch" duration="1000" aria-label="Declared sketch">
  <lf-dot-sketch id="dot-sketch">
    <svg viewBox="0 0 300 80" role="img" aria-label="Travel">
      <circle id="dot" cx="0" cy="40" r="10" />
    </svg>
  </lf-dot-sketch>
</lf-motion>""",
        ),
        packages=("motion",),
        media={"/media/2930ad3df7819c50.mp4": clip_bytes},
        page_files={
            "registry.json": json.dumps({"lf-dot-sketch": dot_decl}),
            "widgets/lf-dot-sketch.js": """
import { Component, Effect, Html, Mount, Schema, Stream } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps, drawRoot } from '/runtime/effect-widget.js';
import { keeps } from '/runtime/lib/keeps.js';
import { MotionClock } from '/widgets/lf-motion.js';

const SyncDot = Mount.make(
  'test/InferredDotSync',
  { args: { time: Schema.Number } },
  (node, initial, changes) => {
    const draw = (time) => keeps(node.querySelector('#dot'), 'cx', 20 + 260 * time / 1000);
    return Effect.sync(() => draw(initial.time)).pipe(
      Effect.andThen(
        Stream.runForEach(Stream.drop(changes, 1), ({ time }) => Effect.sync(() => draw(time))),
      ),
      Effect.as(Component.noop),
    );
  },
);

const DotSketch = Html.component({
  name: 'InferredDotSketch',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    motion: {
      provider: MotionClock,
      optional: true,
      report: () => ({ ready: true }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) => root.children(h.div
      .style({ display: 'contents' })
      .onMount(SyncDot({ time: h.reads.motion?.time ?? 0 }))
      .children(drawAuthored(h, h.props.children ?? [])))),
});

export default defineWidget('lf-dot-sketch', DotSketch);
""",
        },
    )
    page = open_page(browser, url)

    # Inferred duration matches the video's loaded metadata duration in ms.
    video_ms = page.locator("#inferred video").evaluate(
        """v => new Promise(resolve => {
          const read = () => resolve(Math.round(v.duration * 1000));
          if (Number.isFinite(v.duration) && v.duration > 0) read();
          else v.addEventListener('loadedmetadata', read, { once: true });
        })"""
    )
    assert video_ms > 500
    expect(
        page.locator("#inferred").get_by_role("slider", name="Time", exact=True)
    ).to_have_attribute("max", str(video_ms))
    # Explicit `duration` overrides the video's duration.
    expect(
        page.locator("#explicit").get_by_role("slider", name="Time", exact=True)
    ).to_have_attribute("max", "500")

    # Declared sketch widget draws frame 0 and tracks seeking.
    sketch_slider = page.locator("#sketch").get_by_role(
        "slider", name="Time", exact=True
    )
    expect(page.locator("#dot")).to_have_attribute("cx", "20")
    sketch_slider.press("End")
    expect(page.locator("#dot")).to_have_attribute("cx", "280")
