"""The browser fixture fails the layout shifts "The page holds still under the user's aim" forbids
(`shift_watch.js`): a shift without input, and typing that carries its field."""

import http.server
import threading
from datetime import UTC, datetime
from html import escape
from urllib.parse import quote

import pytest
from in_page import diff_holds, render_shift_watch, widget_preparation
from interact_support import STATED_TIMEOUT, running_http_server
from playwright.sync_api import expect
from render_harness import (
    INPUT_WORK_WATCH_SOURCE,
    WATCH_PLATFORM_SOURCE,
    consume_browser_errors,
    holding,
    is_problem,
    judge_watches,
    leaf_page,
    open_page,
    place_step_matches,
    resized,
    take_browser_errors,
)

from leaf.source.render_probes import OUTSTANDING, rendered
from leaf_dev.browser import chromium_alone, devtools, slow_cpu

# A field below a box. A key landing in the field grows the box above it, carrying the
# field, or grows the field itself, as the page's `data-key` says.
FIELD = """<!doctype html><body style="margin:0">
<div id="above"></div><textarea id="field" rows="1" style="display: block"></textarea>
<script>
  const above = document.getElementById("above");
  const field = document.getElementById("field");
  field.addEventListener("beforeinput", () => {
    if (document.body.dataset.key === "carry") above.style.height = "59px";
    if (document.body.dataset.key === "grow") field.rows = 4;
  });
</script>"""


# Chrome reports no shift before a page first paints, and `load` can come before it.
PAINTED = """() => new Promise((done) => requestAnimationFrame(() =>
  requestAnimationFrame(done)))"""


def paint(page):
    """Let Chrome paint before sampling native layout shifts."""
    page.evaluate(PAINTED)
    page.screenshot()


def held_stretch(page):
    """Idle frames the sensor keeps unchanged readings for, on a CPU as slow as a CI
    runner's, so a credited move that follows is compared from a held frame
    (`shift_watch.js`, "Unchanged frames") with the frame timing CI has."""
    slow_cpu(page, 6)
    page.evaluate(
        """count => new Promise((done) => {
          const next = () => (--count ? requestAnimationFrame(next) : done());
          requestAnimationFrame(next);
        })""",
        60,
    )


def field_page(browser, key=""):
    page = browser.new_page()
    page.goto("data:text/html," + quote(FIELD))
    paint(page)
    page.evaluate("key => { document.body.dataset.key = key; }", key)
    return page


def within(node, place):
    """Whether a node the watch placed, by its steps innermost first, is the element
    `place` or inside it, as a text node in it (`["#text", "button#control"]`) or a
    node in its shadow tree (`["div.cm-line", "#shadow-root", "leaf-text#field"]`)."""
    return any(place_step_matches(step, place) for step in node)


def moved_within(place, by=None):
    """A report that a node at `place` or inside it moved without input, `by` far
    where given (`is_problem`)."""
    return lambda problem: (
        problem.code == "moved-without-input"
        and within(problem.values["node"], place)
        and by in (None, problem.values["by"])
    )


def names_move(errors, node, *, typing_in=None):
    """Whether the watch reported a node at `node` or inside it moving: without input,
    or carried by typing in the field `typing_in`."""
    expected = (
        {"code": "typing-moved", "field": [typing_in], "node": [node]}
        if typing_in
        else moved_within(node)
    )
    return any(is_problem(error, expected) for error in errors)


def shift_evidence(error):
    """Every reported credit is explained by the terms its owner accepted."""
    evidence = error.values["evidence"]
    assert evidence["comparisons"], evidence
    for comparison in evidence["comparisons"]:
        for axis in ["left", "top"]:
            for kind in ["scroll", "animation"]:
                terms = comparison[kind + "_terms"]
                assert all(term["branch"] and term["owner"] for term in terms), terms
                assert sum(
                    term["amount"] for term in terms if term["axis"] == axis
                ) == pytest.approx(comparison[kind + "_credit"][axis]), comparison
            assert comparison["residual"][axis] == pytest.approx(
                comparison["observed"][axis]
                - comparison["scroll_credit"][axis]
                - comparison["animation_credit"][axis]
            ), comparison
    return evidence


def test_typing_that_carries_its_field_fails_at_the_last_keystroke(browser):
    page = field_page(browser, "carry")
    page.locator("#field").fill("a")
    judge_watches()
    errors = consume_browser_errors(
        page,
        {
            "code": "typing-moved",
            "field": ["textarea#field"],
            "node": ["textarea#field"],
        },
    )
    evidence = shift_evidence(errors[0])
    assert evidence["kind"] == "typing"
    comparison = evidence["comparisons"][0]
    assert comparison["observed"] == {"left": 0, "top": 59}
    assert comparison["scroll_credit"] == {"left": 0, "top": 0}
    assert comparison["animation_credit"] == {"left": 0, "top": 0}
    assert comparison["residual"] == comparison["observed"]
    assert comparison["before"]["at"] < comparison["after"]["at"]


def test_two_letters_in_a_frame_are_read_from_where_the_field_last_showed(browser):
    """A field that grows its holder up from its foot, which a ResizeObserver then puts
    back, never shows out of place, though the second letter finds it there."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
          <div id="card" style="position:fixed; bottom:200px">
            <textarea id="field" style="display:block; height:40px"></textarea></div>
          <script>
            const card = document.querySelector('#card'), field = card.firstElementChild;
            field.addEventListener('input', () => {
              field.style.height = `${field.offsetHeight + 20}px`;
            });
            const tall = card.offsetHeight;
            new ResizeObserver(() => {
              card.style.bottom = `${200 - (card.offsetHeight - tall)}px`;
            }).observe(card);
          </script>""")
    )
    page.locator("#field").focus()
    paint(page)
    # One key that runs two editing commands, each a trusted edit with its own
    # `beforeinput`, which a script's `execCommand` doesn't fire.
    devtools(page).send(
        "Input.dispatchKeyEvent",
        {"type": "rawKeyDown", "key": "Enter", "commands": ["insertNewline"] * 2},
    )
    expect(page.locator("#field")).to_have_value("\n\n")
    judge_watches()
    assert page.lf_errors == []

    page.evaluate("document.querySelector('#card').style.bottom = '80px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field"))


def test_native_document_replacement_preserves_sensor_input_ownership(browser):
    """A parser replacement retains sensors, including their input listeners.

    A real click owns its movement; later passive movement and lost words still fail.
    The same realm replaces its document twice; application listeners retire normally.
    """
    page = browser.new_page()
    page.goto("data:text/html,<!doctype html><body>")
    page.evaluate("""() => {
      window.retiredClicks = 0;
      addEventListener('click', () => retiredClicks++);
    }""")
    source = """<!doctype html><body style="margin:0">
      <button id="press">Move the control</button><div id="above"></div>
      <button id="control">Keep this control usable</button><textarea id="field"></textarea>
      <script>
        document.querySelector('#press').addEventListener('click', () => {
          window.inputSource = lfInputWork.current()?.event.type ?? null;
          document.querySelector('#above').style.height = '40px';
        });
      </script>"""
    for _ in range(2):
        page.evaluate(
            "source => { document.open(); document.write(source); document.close(); }",
            source,
        )
    paint(page)
    page.locator("#press").click()
    paint(page)
    assert page.evaluate("inputSource") == "click"
    assert page.evaluate("retiredClicks") == 0
    assert page.locator("#above").bounding_box()["height"] == 40
    judge_watches()
    assert page.lf_errors == []

    page.locator("#control").evaluate("node => { node.style.marginTop = '30px'; }")
    paint(page)
    judge_watches()
    consume_browser_errors(page, {"code": "moved-without-input"})

    page.locator("#field").fill("Half a thought")
    page.locator("#field").evaluate("node => { node.value = ''; }")
    judge_watches()
    consume_browser_errors(page, {"code": "words-left-screen"})


@pytest.mark.parametrize("cause", ["press", "passive"])
def test_a_press_its_host_carries_into_an_opaque_frame_owns_what_it_moves(
    browser, cause
):
    """An opaque frame cannot hear its host's input, as a live sample cannot hear the
    gallery's presets; the press reaches it as the work its port carries, which moves
    the frame's controls as the press's own response. The same work sent passively
    still moves them without input."""
    child = """<div id=above></div><button id=reply>Reply</button><script>
      const script = document.currentScript;
      addEventListener('message', event => {
        const port = event.ports[0];
        script.lfDocumentPort = port;
        port.onmessage = () => {
          above.style.height = '40px';
          port.postMessage({ type: 'grown' });
        };
        port.postMessage({ type: 'ready' });
      });
    </script>"""
    parent = """<button id=grow>Grow</button><script>
      const channel = new MessageChannel();
      const port = channel.port1;
      document.currentScript.lfDocumentPort = port;
      window.passive = lfInputWork.capture(() => port.postMessage({ type: 'grow' }));
      port.onmessage = event => { window[event.data.type] = true; };
      frame.onload = () => frame.contentWindow.postMessage(null, '*', [channel.port2]);
      grow.onclick = () => port.postMessage({ type: 'grow' });
    </script>"""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html>"
            f'<iframe id=frame sandbox="allow-scripts" srcdoc="{escape(child, quote=True)}"></iframe>'
            + parent
        )
    )
    page.wait_for_function("window.ready === true")
    paint(page)
    judge_watches()
    if cause == "passive":
        page.evaluate("passive()")
    else:
        page.locator("#grow").click()
    page.wait_for_function("window.grown === true")
    judge_watches()
    if cause == "passive":
        consume_browser_errors(page, moved_within("button#reply", by=[0, 40]))


def test_a_frame_its_embedding_page_resizes_owns_the_move_before_its_resize_event(
    browser,
):
    """A frame's viewport changing size is its presentation changing, whoever resized
    it, as a sample's host fits the frame to the height the sample reports. Chrome
    lays the frame out and paints it at its new size before the frame hears its resize
    event, so a box standing on the frame's foot moves in a paint that only the frame's
    own reading of its size, not the event, can own."""
    child = """<button id=reply style="position:fixed;bottom:0">Reply</button>"""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<iframe sandbox="allow-scripts" style="height:300px"'
            f' srcdoc="{escape(child, quote=True)}"></iframe>'
        )
    )
    expect(page.frame_locator("iframe").locator("#reply")).to_be_visible()
    paint(page)
    judge_watches()
    page.locator("iframe").evaluate("frame => { frame.style.height = '284px'; }")
    paint(page)
    judge_watches()


@pytest.mark.parametrize("nested", [False, True])
def test_hidden_opaque_frames_drain_without_waiting_for_suppressed_paint(
    browser, nested
):
    """An opaque frame learns from its own intersection with the viewport that its
    owner, or an ancestor above it, hides it."""
    child = '<p id="reading">An isolated document.</p>'
    embedded = f'<iframe sandbox="allow-scripts" srcdoc="{escape(child, quote=True)}"></iframe>'
    if nested:
        embedded = f'<iframe hidden srcdoc="{escape(embedded, quote=True)}"></iframe>'
    else:
        embedded = embedded.replace("<iframe ", "<iframe hidden ", 1)
    page = browser.new_page()
    page.goto("data:text/html," + quote(f"<!doctype html><body>{embedded}</body>"))
    frame = page.frame_locator("iframe")
    if nested:
        frame = frame.frame_locator("iframe")
    expect(frame.locator("#reading")).to_have_text("An isolated document.")
    assert frame.locator("#reading").evaluate(
        "() => !document.hidden && window.frameElement === null"
    )
    judge_watches()

    page.locator("iframe").evaluate("element => { element.hidden = false; }")
    expect(frame.locator("#reading")).to_be_visible()
    frame.locator("#reading").evaluate(PAINTED)
    judge_watches()

    # Hide an ancestor after the driver starts a drain whose native paint is held.
    # Completion must follow the frame leaving the screen, not its state at the start.
    page.evaluate("""() => {
      window.hiddenDuringDrain = false;
      window.hideDrainingFrame = event => {
        if (event.data !== 'sensor-draining') return;
        document.querySelector('iframe').hidden = true;
        hiddenDuringDrain = true;
      };
      addEventListener('message', hideDrainingFrame);
    }""")
    frame.locator("#reading").evaluate("""() => {
      const nativeFrame = lfWatchPlatform.frame;
      window.restoreFrames = () => { lfWatchPlatform.frame = nativeFrame; };
      lfWatchPlatform.frame = () => {
        if (window.lfWatchJudgement && !lfWatchJudgement.complete)
          top.postMessage('sensor-draining', '*');
      };
    }""")
    reading = frame.locator("#reading").element_handle()
    child_frame = reading.owner_frame()
    reading.dispose()
    try:
        judge_watches()
        assert page.evaluate("hiddenDuringDrain") is True
    finally:
        child_frame.evaluate("restoreFrames()")
        page.evaluate("removeEventListener('message', hideDrainingFrame)")


def test_hidden_returns_protect_only_the_resumed_reading(browser, serve):
    """The return boundary ends at presentation, including two rapid absences."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Return boundary",
                '<div id="above"></div><p id="reading">Read here.</p>',
            )
        ),
    )
    held = []
    page.route("**/api/news", lambda route: held.append(route))
    render_shift_watch.return_and_grow(page.locator("#above"), 40)
    paint(page)
    judge_watches()
    # Before its completion frames run, another absence opens another return.
    render_shift_watch.complete_return(page, True)
    paint(page)
    page.evaluate("document.getElementById('above').style.height = '80px'")
    paint(page)
    judge_watches()
    render_shift_watch.complete_return(page, False)
    paint(page)
    page.evaluate("document.getElementById('above').style.height = '120px'")
    paint(page)
    judge_watches()
    consume_browser_errors(page, {"code": "moved-without-input"})


@pytest.mark.parametrize("cause", ["typing", "passive"])
def test_editcontext_growth_keeps_input_credit_with_its_actual_field(
    chromium_browser, serve, cause
):
    """Native EditContext growth is typing; carrying its field still violates stability.
    The editor takes EditContext in Chrome on Android, which the user agent claims;
    Firefox has no EditContext, so the test runs in Chromium."""
    context = chromium_browser.new_context(
        user_agent="Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36"
    )
    page = open_page(
        chromium_browser,
        serve(
            leaf_page(
                "Native typing geometry", '<h1>Edit a reply</h1><div id="above"></div>'
            )
        ),
        context=context,
    )
    page.evaluate(
        """cause => {
      const field = document.createElement('leaf-text'); field.id = 'field';
      field.style.cssText = 'display:block;width:300px';
      document.querySelector('main').append(field);
      field.addEventListener('input', () => {
        const source = lfInputWork.current();
        window.nativeGeometryInput = {type:source.event.type,
          trusted:source.event.isTrusted,field:source.node === field};
        if(cause === 'typing') document.getElementById('above').style.height = '40px';
      });
    }""",
        cause,
    )
    field = page.locator("#field")
    field.focus()
    paint(page)
    before = field.bounding_box()
    page.keyboard.insert_text("First line\nSecond line\nThird line")
    expect(field).to_have_js_property("value", "First line\nSecond line\nThird line")
    assert page.evaluate("window.nativeGeometryInput") == {
        "type": "textupdate",
        "trusted": True,
        "field": True,
    }
    paint(page)
    assert field.bounding_box()["height"] > before["height"]
    judge_watches()
    if cause == "typing":
        assert field.bounding_box()["y"] == pytest.approx(before["y"] + 40)
        consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["leaf-text#field"],
                "node": ["leaf-text#field"],
            },
        )
    else:
        assert field.bounding_box()["y"] == pytest.approx(before["y"])
        page.evaluate("document.getElementById('above').style.height = '40px'")
        judge_watches()
        consume_browser_errors(page, moved_within("leaf-text#field"))


@pytest.mark.parametrize(
    "compensate,holder",
    [(True, "inert"), (False, "inert"), (True, "region"), (True, "painted")],
)
def test_typing_protects_subjects_through_a_coordinate_carrier_rebase(
    browser, compensate, holder
):
    """Carrier coordinates are disposable; controls and declared regions are not."""
    page = browser.new_page()
    declared = 'data-lf-reflow="controls"' if holder == "region" else ""
    background = (
        "background:white;border:1px solid black;box-shadow:0 1px 3px #888"
        if holder == "painted"
        else ""
    )
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="margin:0">
<div id="carrier" {declared} style="position:relative;width:300px;height:100px;{background}">
  <div id="inside" style="position:relative"><textarea id="field" rows="1"></textarea></div>
</div><script>
  field.addEventListener('beforeinput', () => {{
    carrier.style.left = '20px';
    inside.style.left = '{-20 if compensate else 0}px';
  }});
</script></body>""")
    )
    paint(page)
    read = """() => Object.fromEntries(['carrier','field'].map(id =>
      [id, document.getElementById(id).getBoundingClientRect().x]))"""
    before = page.evaluate(read)
    page.locator("#field").fill("a")
    paint(page)
    after = page.evaluate(read)
    assert after["carrier"] - before["carrier"] == 20
    assert after["field"] - before["field"] == (0 if compensate else 20)
    judge_watches()
    if not compensate:
        consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["textarea#field"],
                "node": ["textarea#field"],
            },
        )
    elif holder != "inert":
        consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["textarea#field"],
                "node": ["div#carrier"],
            },
        )


def test_a_shift_without_input_fails(browser):
    page = field_page(browser)
    page.evaluate("document.getElementById('above').style.height = '6px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field", by=[0, 6]))


# Words under a box, and a button holding its label centred. A script animates the
# box's height, carrying the words; the button's, re-centring its label; or the words'
# own `translate`. `#press` begins the box's animation from a press instead. For
# `arrives`, a spinner keeps the page moving while words arrive, and then slide; for
# `scrolling`, the words slide while a pane beside them scrolls; for `anchored`, a
# button fixed to the window slides while scroll anchoring holds the page as the
# spacer above it grows, by 2 px a frame: Firefox stops anchoring a scroller whose
# run of adjustments averages less, and says so in the console.
STEPPED_MOTION = """<!doctype html><body style="margin:0">
<div id="spacer" style="height:10px"></div>
<div id="box" style="height:24px"></div>
<p id="below">Words under the box</p>
<button id="centred" style="position:absolute;top:0;left:200px;height:24px">
Centred</button>
<button id="press" style="position:absolute;top:0;left:300px">Press</button>
<div id="spinner" style="position:absolute;top:0;left:400px;width:10px;height:10px">
</div>
<div id="pane" style="position:absolute;top:40px;left:400px;width:60px;height:40px;
overflow:auto"><div style="height:400px">Pane</div></div>
<button id="fixed" style="position:fixed;bottom:0;left:0">Fixed</button>
<div style="height:3000px"></div>
<script>
  const late = document.createElement("p");
  late.id = "late";
  late.textContent = "Words that arrive";
  const motions = {
    grows: [box, [{height: "24px"}, {height: "40px"}]],
    centres: [centred, [{height: "24px"}, {height: "40px"}]],
    slides: [below, [{translate: "0 0"}, {translate: "0 16px"}]],
    arrives: [late, [{translate: "0 0"}, {translate: "0 16px"}]],
    scrolling: [below, [{translate: "0 0"}, {translate: "0 16px"}]],
    anchored: [fixed, [{translate: "0 0"}, {translate: "16px 0"}]],
  };
  // Draws `motion` to its end `step` px of the box's growth a frame, as a fast host
  // draws a slow animation in small steps and a starved host a fast one in large steps.
  window.animateBy = (motion, step) => new Promise((done) => {
    const [target, keyframes] = motions[motion];
    if (motion === "anchored") scrollTo(0, 400);
    if (motion === "arrives") {
      spinner.animate([{rotate: "0deg"}, {rotate: "360deg"}],
        {duration: 1000, iterations: Infinity});
      below.after(late);
    }
    const effect = target.animate(keyframes, {duration: 16, fill: "forwards"});
    effect.pause();
    let at = 0;
    const next = () => {
      at = Math.min(16, at + step);
      effect.currentTime = at;
      if (motion === "scrolling") pane.scrollTop += 4;
      if (motion === "anchored") spacer.style.height = `${10 + 4 * at}px`;
      requestAnimationFrame(at < 16 ? next : done);
    };
    requestAnimationFrame(next);
  });
  press.addEventListener("click", () => {
    window.pressed = animateBy("grows", 0.5);
  });
</script>"""


@pytest.mark.parametrize(
    "motion,step,moving",
    [
        ("grows", 0.5, "p#below"),
        ("grows", 16, "p#below"),
        ("centres", 0.5, "button#centred"),
        ("slides", 0.5, "p#below"),
        ("arrives", 0.5, "p#late"),
        ("scrolling", 0.5, "p#below"),
        ("anchored", 0.5, "button#fixed"),
        ("press", 0.5, None),
    ],
)
def test_motion_without_input_fails_at_any_frame_rate(browser, motion, step, moving):
    """An animation no input began fails whether its frames step it half a pixel or
    16 px at a time. At 60 frames a second a slow animation moves the words less than
    the 3 px a frame Chrome reports as a layout shift, and less than a pixel, so the
    watch judges how far they have moved since the motion began rather than each
    frame's step, words that arrive while other motion goes on included, and words
    beside a box that scrolls meanwhile, or a button fixed to the window while scroll
    anchoring moves the page under it. It reads transforms too, which Chrome never
    reports. The same growth begun by a press is
    credited across every one of its frames."""
    page = browser.new_page()
    page.goto("data:text/html," + quote(STEPPED_MOTION))
    paint(page)
    if motion == "press":
        page.locator("#press").click()
        page.evaluate("() => pressed")
        judge_watches()
        assert take_browser_errors(page) == []
    else:
        page.evaluate("([motion, step]) => animateBy(motion, step)", [motion, step])
        judge_watches()
        consume_browser_errors(page, moved_within(moving))


def test_a_permitted_step_permits_nothing_after_it(browser):
    """A declaration permits the step it measured: a card that widened, as a thread
    card does once when a long message arrives, doesn't excuse its control moving later
    in the same run of motion, which a spinner keeps going."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0"><div data-lf-runtime>'
            '<div id="card" data-lf-widens style="width:120px">'
            "<p>Words that take the card's new width once it widens.</p>"
            '<button id="act">Act</button></div></div>'
            '<div id="spinner" style="position:absolute;top:0;right:0;width:10px;'
            'height:10px"></div></body>'
        )
    )
    paint(page)
    page.evaluate(
        """() => new Promise((done) => {
          spinner.animate([{rotate: "0deg"}, {rotate: "360deg"}],
            {duration: 1000, iterations: Infinity});
          card.style.width = "240px";
          let frames = 4;
          const next = () => {
            if (--frames) return requestAnimationFrame(next);
            act.style.translate = "20px 0";
            requestAnimationFrame(done);
          };
          requestAnimationFrame(next);
        })"""
    )
    judge_watches()
    consume_browser_errors(page, moved_within("button#act"))


# How a card's transcript changes as the card widens and its padding lifts its head,
# and whether the watch credits that rise.
RISES = {
    "a-message-joins": ("log.append(answer)", True),
    "the-reply-grows": ("log.lastElementChild.append(answer.textContent)", True),
    "nothing-joins": ("card.style.paddingTop = '120px'", False),
    "a-hidden-child-joins": (
        "answer.hidden = true; log.append(answer); card.style.paddingTop = '120px'",
        False,
    ),
    "the-transcript-pads": ("log.style.paddingBottom = '120px'", False),
    "a-short-message-joins-past-it": (
        "answer.textContent = 'Yes.'; log.append(answer);"
        " card.style.paddingTop = '120px'",
        False,
    ),
}


@pytest.mark.parametrize("change", list(RISES))
def test_a_card_standing_on_its_foot_rises_as_it_widens_only_as_far_as_its_transcript_grew(
    browser, change
):
    """A card over its subject stands on its foot (`data-lf-rises`), so the long message
    that widens it once (`data-lf-widens`) lifts its head in the same frame, carrying
    its controls up and sideways, whether the message joins its transcript or grows
    the reply streaming into it. A card whose head rises further than what joined its
    transcript, as with no message, a hidden one, padding or a short one with padding
    past it, is reported."""
    script, credited = RISES[change]
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0"><div data-lf-runtime>'
            '<div id="card" data-lf-widens data-lf-rises style="position:fixed;'
            'bottom:40px;right:40px;width:160px">'
            '<button id="close">Close</button>'
            '<div id="log" data-lf-reflow="append">'
            "<p data-lf-append-tail>A short question.</p></div>"
            "</div></div></body>"
        )
    )
    paint(page)
    page.evaluate(
        """script => new Promise((done) => {
          const answer = document.createElement("p");
          answer.textContent = "An answer long enough to stand taller than wide. ".repeat(12);
          card.style.width = "320px";
          new Function("answer", script)(answer);
          requestAnimationFrame(() => requestAnimationFrame(done));
        })""",
        script,
    )
    judge_watches()
    if not credited:
        consume_browser_errors(
            page, moved_within("button#close"), moved_within("div#log")
        )


def test_the_document_moves_what_it_painted_half_parsed_without_a_finding(browser):
    """Chrome may paint a document the parser has only partly added, as a slow
    runner's parser yields mid-page: a select before its option and the taller box
    beside it, which then widen it and push it down. That is the page's first
    presentation, not a shift; a move once the parser has finished still fails."""
    head = b'<!doctype html><body><div id="above"></div><p><select id="pick">'
    tail = b'<option>One longer option</option></select><svg width="20" height="40">'
    released = threading.Event()

    class Halves(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            # A declared charset lets Firefox parse the first half as it arrives
            # rather than hold it to sniff the encoding.
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(head) + len(tail)))
            self.end_headers()
            self.wfile.write(head)
            self.wfile.flush()
            released.wait(STATED_TIMEOUT)
            self.wfile.write(tail)

        def log_message(self, format, *_):
            pass

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Halves)
    with running_http_server(httpd):
        page = browser.new_page()
        page.goto(f"http://127.0.0.1:{httpd.server_port}/", wait_until="commit")
        expect(page.locator("#pick")).to_be_attached()
        # Its frames alone paint the half-parsed page: a screenshot waits for
        # `document.fonts.ready`, which Firefox resolves only once the page has loaded.
        page.evaluate(PAINTED)
        narrow = page.locator("#pick").bounding_box()
        released.set()
        page.wait_for_function("document.readyState === 'complete'")
        paint(page)
    wide = page.locator("#pick").bounding_box()
    assert wide["width"] > narrow["width"] and wide["y"] > narrow["y"], (narrow, wide)
    judge_watches()
    errors = take_browser_errors(page)
    assert errors == [], errors
    page.evaluate("document.getElementById('above').style.height = '6px'")
    judge_watches()
    consume_browser_errors(page, moved_within("select#pick"), moved_within("svg"))


@pytest.mark.parametrize(
    "fault", ["", "unchanged-label", "neighbor", "control", "region"]
)
def test_replaced_control_labels_do_not_retain_their_recycled_fragments(browser, fault):
    """A reused suffix belongs to the new label; surviving controls still hold still."""
    page = browser.new_page()
    source = """<!doctype html><body style="margin:0">
<style>#file, button { display:block; width:240px; height:40px; text-align:left;
  font:16px monospace; white-space:nowrap; }</style>
<button id="file"><span id="stem">importer.</span><span id="extension">py</span></button>
<button id="neighbor">Keep this control here</button></body>"""
    if fault == "region":
        source = source.replace(
            '<button id="file">', '<div id="file" role="tree">'
        ).replace("</span></button>", "</span></div>")
    page.goto("data:text/html," + quote(source))
    paint(page)
    before = page.locator("#extension").evaluate("""node => {
      window.originalSuffix = node.firstChild;
      return node.getBoundingClientRect().x;
    }""")
    page.evaluate(
        """fault => {
      if (fault === 'unchanged-label') extension.style.marginLeft = '20px';
      else stem.firstChild.data = 'reader.';
      if (fault === 'neighbor') neighbor.style.marginLeft = '20px';
      if (fault === 'control') file.style.marginLeft = '20px';
    }""",
        fault,
    )
    paint(page)
    after = page.locator("#extension").evaluate("""node => ({
      x: node.getBoundingClientRect().x, retained: node.firstChild === originalSuffix,
    })""")
    assert after["retained"] is True
    if not fault:
        assert after["x"] < before
    judge_watches()
    if fault:
        target = {
            "unchanged-label": "span#extension",
            "neighbor": "button#neighbor",
            "control": "button#file",
            "region": "span#extension",
        }[fault]
        consume_browser_errors(page, moved_within(target))


PASSIVE_LABELS = """<!doctype html><body class="lf-chrome" style="margin:0; font:12px monospace">
<div id="row" data-lf-reflow="text" style="display:flex; align-items:baseline; width:360px; line-height:24px">
  <div id="header" style="display:flex; align-items:baseline">
    <b>You</b><span id="labels" style="display:flex; gap:8px; margin-left:8px">
      <time id="age">just now</time><span id="receipt">Sent</span>
    </span>
  </div>
</div>
<p id="reading">Read this paragraph.</p>
<textarea id="field" rows="1"></textarea>
</body>"""


PASSIVE_FAULTS = [
    ("", None),
    ("informational_group", None),
    ("stationary_control", None),
    ("boxless_header", None),
    ("nested_stable_region", None),
    ("nested_unstable_region", "span#receipt"),
    ("nested_boxless_region", "span#receipt"),
    ("moving_region", "div#row"),
    ("contained_aria_control", "span#receipt"),
    ("tabbable_group", "span#receipt"),
    ("outside_runtime", "span#receipt"),
    ("undeclared", "span#receipt"),
    ("adjacent_control", "button#action"),
    ("contained_control", "button#action"),
    ("growing_header", "p#reading"),
    ("escaping_label", "span#receipt"),
]


# The owner kind changes only how the region declares itself the runtime's, so the inline
# owner runs the faults that read that declaration rather than the whole list.
@pytest.mark.parametrize(
    "fault, protected, owner_kind",
    [(*case, "chrome") for case in PASSIVE_FAULTS]
    + [
        (fault, protected, "inline")
        for fault, protected in PASSIVE_FAULTS
        if fault in {"", "outside_runtime", "moving_region"}
    ],
)
def test_passive_motion_is_confined_to_a_runtime_owned_region(
    browser, fault, protected, owner_kind
):
    """A real label shift passes; a moved control, reading line or escaped label fails."""
    page = browser.new_page()
    source = PASSIVE_LABELS
    if owner_kind == "inline":
        source = source.replace('class="lf-chrome"', "").replace(
            'id="row"', 'id="row" data-lf-runtime'
        )
    page.goto("data:text/html," + quote(source))
    if fault in {
        "boxless_header",
        "nested_stable_region",
        "nested_unstable_region",
        "nested_boxless_region",
    }:
        page.locator("#header").evaluate(
            """(node, fault) => {
              if (fault !== 'boxless_header') node.setAttribute('data-lf-reflow', 'text');
              if (fault === 'boxless_header' || fault === 'nested_boxless_region')
                node.style.display = 'contents';
              if (fault === 'nested_stable_region') node.style.width = '180px';
            }""",
            fault,
        )
    if fault == "stationary_control":
        page.locator("#row").evaluate(
            """row => {
              const control = document.createElement('button');
              control.id = 'action'; control.textContent = 'Resolve';
              control.style.marginInlineStart = 'auto'; row.append(control);
            }"""
        )
    if fault in {"informational_group", "contained_aria_control", "tabbable_group"}:
        page.locator("#receipt").evaluate(
            """(node, fault) => {
              node.setAttribute('role', fault === 'contained_aria_control' ? 'button' : 'group');
              if (fault === 'tabbable_group') node.tabIndex = 0;
            }""",
            fault,
        )
    if fault == "outside_runtime":
        if owner_kind == "chrome":
            page.evaluate("document.body.className = ''")
        else:
            page.locator("[data-lf-runtime]").evaluate(
                "node => node.removeAttribute('data-lf-runtime')"
            )
    if fault == "undeclared":
        page.locator("[data-lf-reflow]").evaluate(
            "node => node.removeAttribute('data-lf-reflow')"
        )
    if fault in {"adjacent_control", "contained_control"}:
        page.evaluate(
            """fault => {
              const button = document.createElement('button');
              button.id = 'action';
              button.textContent = 'Act';
              document.querySelector(fault === 'contained_control' ? '#labels' : '#row')
                .append(button);
            }""",
            fault,
        )
    page.evaluate(PAINTED)
    receipt = page.locator("#receipt")
    before = receipt.bounding_box()
    owner_before = page.locator("#row").bounding_box()
    control_before = (
        page.locator("#action").bounding_box()
        if fault == "stationary_control"
        else None
    )
    page.evaluate(
        """fault => {
          document.getElementById('age').textContent = '1m ago';
          const metadata = document.getElementById('age').parentElement;
          if (fault === 'growing_header') metadata.style.paddingBlockStart = '20px';
          if (fault === 'moving_region') document.getElementById('row').style.marginLeft = '6px';
          if (fault === 'escaping_label') metadata.style.paddingInlineStart = '420px';
        }""",
        fault,
    )
    judge_watches()
    assert receipt.bounding_box()["x"] != before["x"]
    if not protected:
        assert page.locator("#row").bounding_box() == owner_before
    if control_before:
        assert page.locator("#action").bounding_box() == control_before
    if protected:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


@pytest.mark.parametrize(
    "fault, protected",
    [
        ("", None),
        ("text_only", "button#action"),
        ("enclosing_text", "button#action"),
        ("enclosing_controls", None),
        ("escaping_outer", "button#action"),
        ("moving_outer", "div#outer"),
        ("undeclared", "button#action"),
        ("outside_runtime", "button#action"),
        ("boxless_region", "button#action"),
        ("moving_region", "div#region"),
        ("growing_region", "p#reading"),
        ("escaping_control", "button#action"),
        ("moving_neighbour", "button#neighbour"),
    ],
)
def test_control_reflow_stays_inside_its_runtime_region(browser, fault, protected):
    """Adaptive commands may repack; their box, outside controls and content may not."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace">'
            '<div id="region" data-lf-reflow="controls" '
            'style="display:flex;align-items:center;gap:8px;width:240px;height:40px">'
            '<span id="hint">Short hint</span><button id="action">More</button></div>'
            '<p id="reading">Read this paragraph.</p><button id="neighbour">Outside</button>'
            "</body>"
        )
    )
    if fault in {
        "enclosing_text",
        "enclosing_controls",
        "escaping_outer",
        "moving_outer",
    }:
        page.locator("#region").evaluate(
            """(region, fault) => {
              const outer = document.createElement('div');
              outer.id = 'outer';
              outer.setAttribute('data-lf-reflow', fault === 'enclosing_text' ? 'text' : 'controls');
              outer.style.cssText = 'width:360px;height:40px';
              if (fault === 'escaping_outer') {
                const action = region.querySelector('#action').getBoundingClientRect();
                outer.style.width = `${action.right - region.getBoundingClientRect().left + 1}px`;
              }
              region.replaceWith(outer); outer.append(region);
              if (fault === 'moving_outer')
                region.style.cssText += ';position:fixed;left:0;top:0';
            }""",
            fault,
        )
    if fault == "text_only":
        page.locator("#region").evaluate(
            "node => node.setAttribute('data-lf-reflow', 'text')"
        )
    if fault == "undeclared":
        page.locator("#region").evaluate(
            "node => node.removeAttribute('data-lf-reflow')"
        )
    if fault == "outside_runtime":
        page.evaluate("document.body.className = ''")
    if fault == "boxless_region":
        page.locator("#region").evaluate("node => node.style.display = 'contents'")
    page.evaluate(PAINTED)
    before = page.locator("#action").bounding_box()
    region_before = page.locator("#region").bounding_box()
    outer_before = (
        page.locator("#outer").bounding_box()
        if page.locator("#outer").count()
        else None
    )
    page.evaluate(
        """fault => {
          document.getElementById('hint').textContent = 'A longer hint';
          const region = document.getElementById('region');
          if (fault === 'moving_region') region.style.marginLeft = '6px';
          if (fault === 'moving_outer') document.getElementById('outer').style.marginLeft = '6px';
          if (fault === 'growing_region') region.style.height = '60px';
          if (fault === 'escaping_control') region.style.gap = '300px';
          if (fault === 'moving_neighbour')
            document.getElementById('neighbour').style.marginLeft = '6px';
        }""",
        fault,
    )
    judge_watches()
    action_after = page.locator("#action").bounding_box()
    assert action_after["x"] != before["x"]
    if fault == "escaping_outer":
        assert outer_before is not None
        assert (
            before["x"] + before["width"] <= outer_before["x"] + outer_before["width"]
        )
        assert (
            action_after["x"] + action_after["width"]
            > outer_before["x"] + outer_before["width"]
        )
    if not protected or fault == "moving_outer":
        assert page.locator("#region").bounding_box() == region_before
    if outer_before and not protected:
        assert page.locator("#outer").bounding_box() == outer_before
    if protected:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


@pytest.mark.parametrize(
    "fault, protected",
    [
        ("", None),
        ("sticky_tail", None),
        ("tail_growth", None),
        ("tail_unfold", None),
        ("tail_unfold_with_drift", "button#reply"),
        ("tail_then_arrival", None),
        ("tail_with_drift", "button#reply"),
        ("undeclared_tail_growth", "button#reply"),
        ("tail_replaced", None),
        ("undeclared_tail_replaced", "button#reply"),
        ("region_growth", "button#reply"),
        ("tail_and_region_growth", "button#reply"),
        ("growing_port", None),
        ("clipped_port", None),
        ("clipped_extra", "button#later"),
        ("overgrown_port", "button#later"),
        ("sticky_extra", "button#reply"),
        ("prepend", "p#old"),
        ("old_growth", "button#reply"),
        ("extra_carry", "button#later"),
        ("moving_port", "button#reply"),
        ("outside", "button#outside"),
        ("outside_runtime", "button#reply"),
        ("port_outside_runtime", "button#reply"),
        ("enclosing_text", "button#reply"),
    ],
)
def test_append_reflow_credits_only_its_measured_suffix_growth(
    browser, fault, protected
):
    """An arrival, or a last child declared the growing tail growing where none
    arrives or giving way to what arrives in its place, may move its reply and later
    cards, preserving the transcript; so may a port sized to what it holds that grows at
    its foot with it, as a floating card does, and no further. The tail growing and a
    child arriving in the next frame are each permitted, though no one transition from
    the first frame to the last would be, and a drift beside the growth, under a pixel
    each frame, stays the reply's own."""
    # A floating port: nothing follows it in flow, so its foot is free to grow.
    floating = (
        "position:fixed;top:0;left:0;"
        if fault in {"growing_port", "overgrown_port", "clipped_port", "clipped_extra"}
        else ""
    )
    overflow = "clip" if fault.startswith("clipped_") else "auto"
    reply_position = "static" if fault.startswith("clipped_") else "sticky"
    tail = (
        " data-lf-append-tail"
        if fault
        in {
            "tail_growth",
            "tail_unfold",
            "tail_unfold_with_drift",
            "tail_then_arrival",
            "tail_with_drift",
            "region_growth",
            "tail_and_region_growth",
            "tail_replaced",
        }
        else ""
    )
    hidden = (
        '<div id="hidden" hidden>Earlier progress.</div>'
        if fault.endswith("tail_replaced")
        else ""
    )
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            f'<div id="port" data-lf-runtime style="{floating}width:360px;height:300px;'
            f'padding:5px;box-sizing:border-box;overflow:{overflow};overflow-anchor:none">'
            '<section style="overflow:clip">'
            '<div id="source" data-lf-reflow="append">'
            f'{hidden}<p id="old"{tail} style="margin:0;height:40px">Already reading.</p></div>'
            f'<button id="reply" style="display:block;position:{reply_position};bottom:0">Reply</button></section>'
            '<article><p style="margin:0">Another conversation.</p>'
            '<button id="later">Later thread</button></article></div>'
            '<button id="outside">Outside the panel</button></body>'
        )
    )
    if fault in {"outside_runtime", "port_outside_runtime"}:
        page.locator("#port").evaluate(
            "node => node.removeAttribute('data-lf-runtime')"
        )
    if fault == "port_outside_runtime":
        page.locator("#source").evaluate(
            "node => node.setAttribute('data-lf-runtime', '')"
        )
    if fault == "enclosing_text":
        page.locator("#port > section").evaluate(
            "node => node.setAttribute('data-lf-reflow', 'text')"
        )
    paint(page)
    before = page.locator("#old").bounding_box()
    reply_before = page.locator("#reply").bounding_box()
    page.evaluate(
        """fault => {
          const source = document.getElementById('source');
          const next = document.createElement('p');
          next.textContent = 'The newly appended reply.';
          next.style.cssText = `margin:0;height:${fault.startsWith('sticky_') ? 400 : 40}px`;
          if (fault === 'prepend') source.prepend(next);
          else if (fault.endsWith('tail_replaced')) {
            // Completing the tail removes its boxless progress checkpoint too.
            document.getElementById('hidden').remove();
            next.style.height = '80px';
            document.getElementById('old').replaceWith(next);
            next.id = 'old';
          }
          else if (fault.endsWith('tail_growth'))
            document.getElementById('old').style.height = '80px';
          else if (fault === 'tail_unfold' || fault === 'tail_unfold_with_drift') {
            next.setAttribute('data-lf-append-tail', '');
            next.style.cssText = 'margin:24px 0 0;height:40px';
            source.append(next);
            const anim = next.animate(
              [
                { blockSize: '0px', marginBlockStart: '0px', overflow: 'clip' },
                { blockSize: '40px', marginBlockStart: '24px', overflow: 'clip' },
              ],
              { duration: 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
            );
            if (fault === 'tail_unfold_with_drift') {
              const reply = document.getElementById('reply');
              let step = 0;
              const drift = () => {
                if (anim.playState !== 'running') return;
                reply.style.marginTop = `${++step}px`;
                requestAnimationFrame(drift);
              };
              requestAnimationFrame(drift);
            }
            return anim.finished.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
          }
          else if (fault === 'tail_with_drift') {
            // Each frame the tail grows 4 px, and the reply drifts half a pixel more.
            const old = document.getElementById('old');
            const reply = document.getElementById('reply');
            let steps = 16;
            return new Promise((done) => {
              const next = () => {
                old.style.height = `${parseFloat(getComputedStyle(old).height) + 4}px`;
                reply.style.marginTop = `${(16 - steps + 1) / 2}px`;
                requestAnimationFrame(--steps ? next : done);
              };
              requestAnimationFrame(next);
            });
          }
          else if (fault === 'tail_then_arrival') {
            document.getElementById('old').style.height = '80px';
            return new Promise((done) => requestAnimationFrame(() => {
              source.append(next);
              requestAnimationFrame(done);
            }));
          }
          else if (fault === 'region_growth') source.style.paddingBottom = '40px';
          else if (fault === 'tail_and_region_growth') {
            document.getElementById('old').style.height = '60px';
            source.style.paddingBottom = '40px';
          }
          else source.append(next);
          if (fault === 'growing_port') document.getElementById('port').style.height = '340px';
          if (fault === 'overgrown_port') document.getElementById('port').style.height = '350px';
          if (fault === 'old_growth') document.getElementById('old').style.height = '60px';
          if (fault === 'extra_carry' || fault === 'clipped_extra') document.getElementById('later').style.marginTop = '7px';
          if (fault === 'sticky_extra') document.getElementById('reply').style.bottom = '7px';
          if (fault === 'moving_port') document.getElementById('port').style.marginTop = '7px';
          if (fault === 'outside') document.getElementById('outside').style.marginTop = '7px';
        }""",
        fault,
    )
    judge_watches()
    if not protected:
        grown = page.locator("#old").bounding_box()
        if fault in {"tail_growth", "tail_replaced", "tail_then_arrival"}:
            assert grown == {**before, "height": before["height"] + 40}
        else:
            assert grown == before
        if fault == "sticky_tail":
            port = page.locator("#port").bounding_box()
            assert page.locator("#reply").bounding_box()["y"] == (
                port["y"] + port["height"] - 5 - reply_before["height"]
            )
        else:
            carried = (
                80
                if fault == "tail_then_arrival"
                else 64
                if fault == "tail_unfold"
                else 40
            )
            assert page.locator("#reply").bounding_box()["y"] == (
                reply_before["y"] + carried
            )
    else:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


@pytest.mark.parametrize(
    "on, protected",
    [
        ("#thread", None),
        ("#act", None),
        ("#resolve", None),
        ("#reply", "button#reply"),
        ("#other", "button#reply"),
        (None, "button#reply"),
    ],
)
def test_news_grows_the_page_down_only_in_the_thread_the_user_is_on(
    browser, on, protected
):
    """A thread drawn in the page's flow, here in code that scrolls sideways, may push
    its reply box and the page after it down where the user is on it or on a control of
    it above the news. With the user in its reply box, on another thread or nowhere, the
    same growth is a fault."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            '<div style="overflow:auto hidden">'
            '<div id="thread" tabindex="-1" data-lf-thread="one" data-lf-runtime>'
            '<button id="resolve">Resolve</button>'
            '<div id="source" data-lf-reflow="append">'
            '<div id="old" style="height:40px">Already reading. '
            '<button id="act">Copy</button></div></div>'
            '<div class="lf-thread-reply" style="position:sticky;left:0">'
            '<button id="reply">Reply</button></div></div></div>'
            '<div id="other" tabindex="-1" data-lf-thread="two" data-lf-runtime>'
            "Another conversation.</div><p>The page goes on.</p></body>"
        )
    )
    if on:
        page.locator(on).focus()
    paint(page)
    before = page.locator("#old").bounding_box()
    page.evaluate(
        """() => {
          const next = document.createElement('div');
          next.textContent = 'The newly appended reply.';
          next.style.height = '40px';
          document.getElementById('source').append(next);
        }"""
    )
    judge_watches()
    assert page.locator("#old").bounding_box() == before
    if protected:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


@pytest.mark.parametrize(
    "taken_down, spinning", [(True, False), (False, False), (True, True)]
)
def test_a_control_shown_again_elsewhere_is_no_move(browser, taken_down, spinning):
    """A control taken off the page and later shown again where the page has since
    moved, as a thread's news notice is, appears there; one standing while the page
    moves under it is carried. A spinner turning meanwhile keeps the page in one run
    of motion, which still reads the notice's return as new."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="above" style="height:100px"></div>'
            '<div id="seat"><button id="notice">1 new</button></div>'
            # A box with nothing to read, which the notice's return moves, so Chrome
            # reports a shift in the frame it returns in.
            '<div style="height:20px;background:gray"></div>'
            '<div id="spinner" style="position:absolute;top:0;right:0;width:10px;'
            'height:10px"></div></body>'
        )
    )
    paint(page)
    if spinning:
        page.evaluate("""() => spinner.animate([{rotate: "0deg"}, {rotate: "360deg"}],
          {duration: 1000, iterations: Infinity})""")
    page.evaluate(
        """takenDown => {
          const notice = document.getElementById('notice');
          if (takenDown) notice.remove();
          document.getElementById('above').style.height = '200px';
          window.__notice = notice;
        }""",
        taken_down,
    )
    paint(page)
    if taken_down:
        page.evaluate("() => document.getElementById('seat').append(window.__notice)")
        paint(page)
        judge_watches()
        return
    judge_watches()
    errors = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(errors, "button#notice"), errors


@pytest.mark.parametrize(
    "fault, protected",
    [
        ("", None),
        ("carried_words", None),
        ("undeclared", "button#head"),
        ("unstanding", "button#head"),
        ("extra_head", "button#head"),
        ("overrisen_port", "button#head"),
        ("outside_runtime", "button#head"),
    ],
)
def test_append_growth_may_raise_a_port_standing_on_its_foot(browser, fault, protected):
    """A scrollport declared to stand on its foot (`data-lf-rises`), as the floating
    panel's thread view stands on its row, may rise at its head with its append source's growth, carrying all it holds
    and its head up by that rise while the row beneath stays put; and no further. A text
    it carries may change its words as it goes, as a message's state does."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            '<section id="stand" data-lf-runtime style="position:fixed;bottom:0;left:0;'
            'width:360px"><header><button id="head">Close</button></header>'
            '<div id="port" data-lf-rises '
            'style="max-height:300px;overflow:auto;overflow-anchor:none">'
            '<div id="source" data-lf-reflow="append">'
            '<p id="old" style="margin:0;height:40px">Already reading.</p></div></div>'
            '<button id="field">Comment</button></section></body>'
        )
    )
    if fault == "undeclared":
        page.locator("#source").evaluate(
            "node => node.removeAttribute('data-lf-reflow')"
        )
    if fault == "unstanding":
        page.locator("#port").evaluate("node => node.removeAttribute('data-lf-rises')")
    if fault == "outside_runtime":
        page.locator("#stand").evaluate(
            "node => node.removeAttribute('data-lf-runtime')"
        )
    paint(page)
    boxes = """() => Object.fromEntries(['head', 'old', 'field'].map((id) =>
      [id, document.getElementById(id).getBoundingClientRect().top]))"""
    before = page.evaluate(boxes)
    page.evaluate(
        """fault => {
          const next = document.createElement('p');
          next.textContent = 'The answer.';
          next.style.cssText = 'margin:0;height:40px';
          document.getElementById('source').append(next);
          if (fault === 'carried_words')
            document.getElementById('old').firstChild.data = 'Read, and longer than it was.';
          if (fault === 'extra_head')
            document.querySelector('header').style.marginBottom = '7px';
          if (fault === 'overrisen_port')
            document.getElementById('port').style.paddingTop = '7px';
        }""",
        fault,
    )
    judge_watches()
    after = page.evaluate(boxes)
    assert after["field"] == before["field"]
    if not protected:
        assert after["head"] == before["head"] - 40
        assert after["old"] == before["old"] - 40
    else:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


def test_a_box_s_height_tween_is_no_carry(browser):
    """A ResizeObserver that tweens a wrapper's height to its content's new height, as
    an auto-height disclosure does, carries the line below with it: news moved that
    line, and no carry draws its way back, so it fails as it would at once."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            '<div id="wrap" style="overflow:hidden"><div id="source">'
            '<p style="margin:0;height:40px">Already reading.</p></div></div>'
            '<p id="after" style="margin:0">Reading below.</p>'
            """<script>
            let height = null;
            new ResizeObserver(() => {
              const now = source.getBoundingClientRect().height;
              if (height !== null && now !== height)
                window.tween = wrap.animate(
                  [{ height: `${height}px` }, { height: `${now}px` }], { duration: 300 });
              height = now;
            }).observe(source);
            </script></body>"""
        )
    )
    paint(page)
    page.evaluate(
        """() => document.getElementById('source').append(
          Object.assign(document.createElement('p'), {style: 'margin:0;height:40px'}))"""
    )
    page.wait_for_function("window.tween?.playState === 'finished'")
    paint(page)
    judge_watches()
    errors = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(errors, "p#after"), errors


@pytest.mark.parametrize(
    "fault, protected",
    [
        ("", None),
        ("overgrown_port", "button#head"),
        ("extra_field", "button#field"),
    ],
)
def test_append_growth_may_grow_a_standing_port_down_then_raise_it(
    browser, fault, protected
):
    """A port standing on its foot whose growth outruns the room beneath it, as a
    margin card held by its top does when an answer grows it past the window's foot
    (margin-card.js, `rises`), grows down to that foot and rises for the rest in one
    frame: its head and what it holds rise by the rise, what stands below it moves down
    by the rest, and the two together come to no more than the growth."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            '<section id="port" data-lf-runtime data-lf-rises style="position:fixed;'
            'top:500px;left:0;width:360px"><header><button id="head">Close</button>'
            '</header><div id="source" data-lf-reflow="append">'
            '<p id="old" style="margin:0;height:40px">Already reading.</p></div>'
            '<button id="field">Comment</button></section></body>'
        )
    )
    paint(page)
    boxes = """() => Object.fromEntries(['head', 'old', 'field'].map((id) =>
      [id, document.getElementById(id).getBoundingClientRect().top]))"""
    before = page.evaluate(boxes)
    page.evaluate(
        """fault => {
          const next = document.createElement('p');
          next.textContent = 'The answer.';
          next.style.cssText = 'margin:0;height:40px';
          document.getElementById('source').append(next);
          document.getElementById('port').style.top = '485px';
          if (fault === 'overgrown_port')
            document.getElementById('port').style.paddingTop = '7px';
          if (fault === 'extra_field')
            document.getElementById('field').style.marginTop = '7px';
        }""",
        fault,
    )
    judge_watches()
    after = page.evaluate(boxes)
    if not protected:
        assert after["head"] == before["head"] - 15
        assert after["old"] == before["old"] - 15
        assert after["field"] == before["field"] + 25
    else:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, protected), errors


def test_boxless_overflow_does_not_hide_carried_reading(browser):
    """Overflow on a display:contents wrapper cannot clip its visible descendants."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="wrapper" style="display:contents;overflow:auto;padding:10%">'
            '<div id="above" style="height:40px"></div>'
            '<button id="target">Reading control</button></div></body>'
        )
    )
    paint(page)
    assert (
        page.locator("#wrapper").evaluate("node => node.getClientRects().length") == 0
    )
    assert page.locator("#target").bounding_box()["y"] == 40
    page.locator("#above").evaluate("node => node.style.height = '80px'")
    judge_watches()
    assert page.locator("#target").bounding_box()["y"] == 80
    errors = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(errors, "button#target"), errors


@pytest.mark.parametrize("clip", ["inset(50%)", "none"])
def test_words_a_clip_path_hides_move_unseen(browser, clip):
    """Words a clip-path leaves nothing of, as a visually hidden heading's `inset(50%)`
    leaves nothing of its box, paint nowhere, so their move is no shift; the same words
    unclipped are carried."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="above" style="height:40px"></div>'
            f'<p id="words" style="clip-path:{clip}">Words for assistive tech</p>'
            "</body>"
        )
    )
    paint(page)
    page.locator("#above").evaluate("node => node.style.height = '80px'")
    judge_watches()
    if clip == "none":
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, "p#words"), errors


@pytest.mark.parametrize("bounded", [False, True])
@pytest.mark.parametrize("position", ["static", "sticky"])
def test_append_uses_an_actual_scrollport_past_boxless_overflow(
    browser, bounded, position
):
    """A boxless ancestor cannot own append growth; an actual outer scrollport can."""
    page = browser.new_page()
    contents = (
        '<div data-lf-runtime style="display:contents;overflow:auto;padding:10%;'
        f'position:{position};bottom:0">'
        '<div id="source" data-lf-reflow="append">'
        '<p style="height:40px;margin:0">Earlier message.</p></div>'
        '<button id="target">Reply</button></div>'
    )
    if bounded:
        contents = (
            '<div data-lf-runtime style="width:360px;height:300px;overflow:auto">'
            + contents
            + "</div>"
        )
    page.goto(
        "data:text/html," + quote('<!doctype html><body style="margin:0">' + contents)
    )
    paint(page)
    assert page.locator("#target").bounding_box()["y"] == 40
    page.evaluate("""() => {
      const message = document.createElement('p');
      message.style.cssText = 'height:400px;margin:0';
      message.textContent = 'The new message.';
      document.getElementById('source').append(message);
    }""")
    judge_watches()
    assert page.locator("#target").bounding_box()["y"] == 440
    if not bounded:
        errors = consume_browser_errors(page, {"code": "moved-without-input"})
        assert names_move(errors, "button#target"), errors


def test_append_reflow_preserves_nested_text_reflow(browser):
    """A stationary old header may still repack inside its own declared boundary."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;font:16px monospace">'
            '<div data-lf-runtime style="width:360px;height:300px;overflow:auto">'
            '<div id="source" data-lf-reflow="append">'
            '<div style="height:40px"><div data-lf-reflow="text" '
            'style="display:flex;width:360px;height:24px">'
            '<span id="receipt">Waiting</span><span id="time">Today</span>'
            '</div></div></div><button id="reply">Reply</button></div>'
        )
    )
    paint(page)
    before = page.locator("#time").bounding_box()
    page.evaluate("""() => {
      document.getElementById('receipt').textContent = 'Responded just now';
      const next = document.createElement('p'); next.textContent = 'New reply';
      next.style.cssText = 'margin:0;height:40px';
      document.getElementById('source').append(next);
    }""")
    judge_watches()
    assert page.locator("#time").bounding_box()["x"] > before["x"]


def test_append_reflow_does_not_credit_typing_that_carries_its_editor(browser):
    """The append permission does not weaken the independently retained typing pose."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div data-lf-runtime style="width:360px;height:300px;overflow:auto">'
            '<div id="source" data-lf-reflow="append">'
            '<p style="margin:0;height:40px">Already reading.</p></div>'
            '<textarea id="field"></textarea></div>'
            '<script>document.getElementById("field").addEventListener("beforeinput", () => {'
            'const next = document.createElement("p"); next.textContent = "New reply";'
            'next.style.cssText = "margin:0;height:40px";'
            'document.getElementById("source").append(next); });</script>'
        )
    )
    paint(page)
    page.locator("#field").fill("a")
    judge_watches()
    consume_browser_errors(
        page,
        {
            "code": "typing-moved",
            "field": ["textarea#field"],
            "node": ["textarea#field"],
        },
    )


CAPPED_METADATA = "".join(
    '<div data-lf-reflow="text" style="display:flex;width:360px;height:30px;align-items:baseline">'
    '<b>You</b><span class="lf-msg-meta" style="display:flex;gap:8px;margin-left:8px">'
    f'<time>just now</time><span id="receipt{n}" style="width:150px">Sent</span>'
    "</span></div>"
    for n in range(6)
)


@pytest.mark.parametrize(
    "motion",
    [
        "",
        "control",
        "resize",
        "hidden",
        "clipped",
        "scroll",
        "sticky",
        "visible_child",
        "revealed",
        "moving_offscreen",
        "withdrawn",
        "withdrawn_with_control",
        "moved_then_withdrawn",
        "moved_then_hidden",
        "moved_then_removed",
    ],
)
def test_metadata_at_the_source_cap_cannot_hide_a_control(chromium_browser, motion):
    """Five receipt sources pass only when an omitted control also holds still. The
    cap is Chrome's: its layout-shift entries name at most five sources, and Firefox
    reports no layout-shift entries, so the test runs in Chromium."""
    rows = CAPPED_METADATA
    page = chromium_browser.new_page(viewport={"width": 1400, "height": 900})
    button = (
        '<button id="action" style="font-size:8px;padding:0;width:40px;height:12px;'
        + ("visibility:hidden;" if motion == "hidden" else "")
        + ("margin-top:40px;" if motion == "clipped" else "")
        + ("position:sticky;top:0;" if motion == "sticky" else "")
        + ("visibility:visible;" if motion == "visible_child" else "")
        + (
            "visibility:hidden;position:absolute;left:-9999px;top:220px;"
            if motion == "revealed"
            else ""
        )
        + (
            "position:absolute;left:400px;top:220px;"
            if motion.startswith("moved_then_") or motion == "moving_offscreen"
            else ""
        )
        + '">Act</button>'
    )
    if motion == "clipped":
        button = '<div style="height:10px;overflow:hidden">' + button + "</div>"
    if motion == "visible_child":
        button = '<div style="visibility:hidden">' + button + "</div>"
    if motion == "withdrawn_with_control":
        button += '<button id="survivor" style="position:absolute;left:400px;top:220px;font-size:8px;padding:0;width:40px;height:12px">Stay</button>'
    if motion in {"scroll", "sticky"}:
        rows = (
            '<div id="scroller" style="height:200px;overflow:auto">'
            + (button if motion == "sticky" else "")
            + rows
            + '<div style="height:400px"></div></div>'
        )
        if motion == "sticky":
            button = ""
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace">'
            + rows
            + button
            + "</body>"
        )
    )
    if motion == "sticky":
        page.evaluate("document.getElementById('scroller').scrollTop = 30")
    page.evaluate(PAINTED)
    page.evaluate(
        """motion => {
          window.sources = [];
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              window.sources.push(entry.sources.map(source => source.node?.id));
              if (motion.startsWith('moved_then_')) {
                const button = document.getElementById('action');
                window.paintedControl = button.getBoundingClientRect().toJSON();
                if (motion === 'moved_then_withdrawn') button.style.display = 'none';
                if (motion === 'moved_then_hidden') button.style.visibility = 'hidden';
                if (motion === 'moved_then_removed') button.remove();
              }
            }
          }).observe({type: 'layout-shift'});
          for (const age of document.querySelectorAll('time')) age.textContent = '1m ago';
          const button = document.getElementById('action');
          if (['control', 'hidden', 'clipped', 'visible_child'].includes(motion))
            button.style.marginTop = motion === 'clipped' ? '46px' : '6px';
          if (motion === 'resize') {
            button.style.marginLeft = '6px'; button.style.width = '34px';
          }
          if (motion === 'scroll') document.getElementById('scroller').scrollTop = 6;
          if (motion === 'sticky') document.getElementById('scroller').scrollTop = 36;
          if (motion === 'revealed') {
            button.style.left = '400px'; button.style.visibility = 'visible';
          }
          if (motion === 'moving_offscreen') button.style.left = '1406px';
          if (motion.startsWith('withdrawn')) button.style.display = 'none';
          if (motion === 'withdrawn_with_control')
            document.getElementById('survivor').style.left = '406px';
          if (motion.startsWith('moved_then_')) button.style.left = '406px';
        }""",
        motion,
    )
    judge_watches()
    sources = page.evaluate("window.sources")
    assert len(sources) == 1 and len(sources[0]) == 5, sources
    assert all(source.startswith("receipt") for source in sources[0]), sources
    if motion == "revealed":
        expect(page.locator("#action")).to_be_visible()
        assert page.locator("#action").bounding_box()["x"] == 400
    if motion == "moving_offscreen":
        assert page.locator("#action").bounding_box()["x"] == 1406
    if motion.startswith("withdrawn"):
        assert page.locator("#action").bounding_box() is None
    if motion.startswith("moved_then_"):
        assert page.evaluate("window.paintedControl.x") == 406
        assert page.evaluate("window.paintedControl.width") == 40
    if motion == "moved_then_withdrawn":
        assert page.locator("#action").bounding_box() is None
    if motion == "moved_then_hidden":
        expect(page.locator("#action")).to_be_hidden()
    if motion == "moved_then_removed":
        expect(page.locator("#action")).to_have_count(0)
    if motion in {
        "control",
        "resize",
        "visible_child",
        "moving_offscreen",
        "withdrawn_with_control",
        "moved_then_withdrawn",
        "moved_then_hidden",
        "moved_then_removed",
    }:
        consume_browser_errors(page, {"code": "moved-without-input"})


@pytest.mark.parametrize("outer_mode", ["text", "controls"])
@pytest.mark.parametrize(
    "shadow_mode, departure",
    [("open", ""), ("closed", ""), ("open", "reparent"), ("open", "remove")],
)
def test_nested_shadow_regions_keep_enclosing_guarantees_at_source_cap(
    chromium_browser, outer_mode, shadow_mode, departure
):
    """Omitted shadow controls keep the region guarantees under which they painted,
    at the five-source cap of Chrome's layout-shift entries, which Firefox doesn't
    report, so the test runs in Chromium."""
    page = chromium_browser.new_page(viewport={"width": 1400, "height": 900})
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body class="lf-chrome" style="margin:0;font:12px monospace">'
            + CAPPED_METADATA
            + f'<div id="outer" data-lf-reflow="{outer_mode}" style="width:400px;height:80px">'
            '<div id="host" style="width:240px;height:40px"></div></div></body>'
        )
    )
    page.evaluate(
        """mode => {
          window.nestedRoot = document.getElementById('host').attachShadow({mode});
          nestedRoot.innerHTML = '<div id="inner" data-lf-runtime data-lf-reflow="controls" '
            + 'style="width:240px;height:40px;display:flex;align-items:center;gap:8px">'
            + '<span id="hint">Short hint</span><button id="action">More</button></div>';
        }""",
        shadow_mode,
    )
    page.evaluate(PAINTED)
    read = """() => Object.fromEntries(['outer', 'inner', 'action'].map(id => [id,
      (document.getElementById(id) ?? nestedRoot.getElementById(id))
        .getBoundingClientRect().toJSON()]))"""
    before = page.evaluate(read)
    page.evaluate(
        """departure => {
          window.sources = [];
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) {
              sources.push(entry.sources.map(source => source.node?.id));
              const control = nestedRoot.getElementById('action');
              if (!control) continue;
              window.paintedControl = control.getBoundingClientRect().toJSON();
              if (departure === 'remove') control.remove();
              if (departure === 'reparent') {
                control.style.position = 'fixed';
                control.style.left = paintedControl.x + 'px';
                control.style.top = paintedControl.y + 'px';
                document.body.append(control);
              }
            }
          }).observe({type: 'layout-shift'});
          for (const age of document.querySelectorAll('time')) age.textContent = '1m ago';
          nestedRoot.getElementById('hint').textContent = 'A longer hint';
        }""",
        departure,
    )
    judge_watches()
    sources = page.evaluate("window.sources")
    assert len(sources) == 1 and len(sources[0]) == 5, sources
    assert all(source.startswith("receipt") for source in sources[0]), sources
    assert page.evaluate("window.paintedControl.x") != before["action"]["x"]
    after = page.evaluate(
        """() => Object.fromEntries(['outer', 'inner'].map(id => [id,
          (document.getElementById(id) ?? nestedRoot.getElementById(id))
            .getBoundingClientRect().toJSON()]))"""
    )
    assert after == {key: before[key] for key in after}
    if outer_mode == "text":
        consume_browser_errors(page, {"code": "moved-without-input"})


@pytest.mark.shifts_unsurveyed
@pytest.mark.watch_shifts
def test_a_marked_page_watches_typing_and_unasked_shifts(browser):
    """An unsurveyed module's opt-in uses the same sensor: growing a field is allowed, carrying it
    without input is reported, and typing that carries it is reported too."""
    page = field_page(browser, "grow")
    page.locator("#field").fill("a")
    judge_watches()
    assert page.lf_errors == []
    page.evaluate("document.getElementById('above').style.height = '40px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field"))

    carried = field_page(browser, "carry")
    carried.locator("#field").fill("a")
    judge_watches()
    consume_browser_errors(
        carried,
        {
            "code": "typing-moved",
            "field": ["textarea#field"],
            "node": ["textarea#field"],
        },
    )


# An anchored comment box pinned to the viewport's foot, standing partly past its right edge and
# painting a shadow to its left, whose field grows up as a key lands in it: what Chrome
# reports of it is clipped and shadowed, not its box.
FOOT = """<!doctype html><body style="margin:0">
<div id="foot" style="position: fixed; bottom: 0; right: -300px; width: 400px;
  box-shadow: -60px 0 40px black">
  <textarea id="field" rows="1" style="display: block; width: 100%"></textarea>
</div>
<script>
  const field = document.getElementById("field");
  field.addEventListener("beforeinput", () => { field.rows += 2; });
</script>"""


def foot_page(browser):
    page = browser.new_page()
    page.goto("data:text/html," + quote(FOOT))
    return page


def test_typing_may_grow_a_field_whose_holder_paints_past_the_viewport(browser):
    page = foot_page(browser)
    page.locator("#field").fill("a")
    judge_watches()


def test_typing_into_a_holder_still_sliding_in_is_the_slide_s(browser):
    page = foot_page(browser)
    page.evaluate("""() => {
      const opener = document.createElement('button');
      opener.id = 'open-slide'; opener.textContent = 'Open'; document.body.append(opener);
      opener.addEventListener('click', () => {
        window.slideMotion = document.getElementById('foot').animate(
          [{ transform: 'translateX(-200px)' }, { transform: 'none' }], 3000);
        slideMotion.playbackRate = 0;
        slideMotion.currentTime = 150;
      });
    }""")
    paint(page)
    page.locator("#open-slide").click()
    assert page.evaluate("slideMotion.playState") == "running"
    page.locator("#field").fill("a")
    page.locator("#field").fill("ab")
    page.evaluate(
        "() => { slideMotion.playbackRate = 1; slideMotion.finish(); return slideMotion.finished; }"
    )
    judge_watches()


def test_a_shift_without_input_after_typing_fails(browser):
    page = field_page(browser)
    page.locator("#field").fill("a")
    page.evaluate(
        """() => new Promise((done) => requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(done))))"""
    )
    page.evaluate("document.getElementById('above').style.height = '40px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field"))


def test_an_input_owns_its_counted_rendering_until_it_settles(browser, serve):
    """Counted input work can cross frames; its completion ends movement credit. Each
    step of the work takes ten times an ordinary frame's, so credit that lapsed on a
    clock rather than on the work's completion would fail here."""
    work_ms = 300
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Counted input rendering",
                '<button id="press">Move the control</button><div id="above"></div>'
                '<button id="control">Keep this control usable</button>',
            )
        ),
    )
    render_shift_watch.counted_work_on_press(page.locator("#press"), "above", work_ms)
    control = page.locator("#control")
    before = control.bounding_box()["y"]
    page.locator("#press").click()
    rendered(page)
    assert control.bounding_box()["y"] == pytest.approx(before + 80, abs=1)
    judge_watches()
    assert page.lf_errors == []

    # A later passive move has the same native input in its history, but none
    # of the counted work that input began remains outstanding.
    control.evaluate("node => node.style.marginTop = '40px'")
    rendered(page)
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))


# The first readiness fact the page has yet to state, through presentation: `presented`
# while a widget's drawing still holds it.
PRESENTED = {"held": None, "through": "presented"}


def test_an_input_owns_the_landing_of_a_widget_preparation_it_began(browser, serve):
    """A press's declared widget preparation is its result, however late it lands, and
    the press owns nothing while it waits.

    Opening a closed lf-diff file loads its evidence in a promise the widget presents
    (`present`). Holding the renderer keeps complete rendering pending while its
    counted queue rests, as a loaded machine does."""
    patch = "".join(
        f"diff --git a/{name}.md b/{name}.md\n--- a/{name}.md\n+++ b/{name}.md\n"
        "@@ -1 +1 @@\n-old\n+new\n"
        for name in ("first", "second")
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Preparation",
                f'<lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>'
                '<button id="control">Keep this control usable</button>',
            )
        ),
    )
    held = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: held.append(route))
    first = page.locator("#patch .lf-diff-file").first
    control = page.locator("#control")
    first.locator(".lf-diff-head").click()
    holding(page, held, 1, "the renderer")
    rendered(page, facts=("updatesSettled",))
    assert not widget_preparation.preparations_settled(page)
    assert page.evaluate(OUTSTANDING, PRESENTED) == "presented"
    # While the preparation waits, the press owns no other movement on the page, since
    # its rendering closes without waiting for the preparation. The press still owns
    # the first frame that reads the loop settled, which can paint after `rendered`
    # returns, so the move waits for the watch to close the press's rendering.
    page.wait_for_function("() => !lfInputRenderingOpen()")
    control.evaluate("node => node.style.marginTop = '40px'")
    rendered(page, facts=("updatesSettled",))
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))

    # Its landing moves the files and the control after it, for the press.
    before = control.bounding_box()["y"]
    held[0].continue_()
    expect(first.locator("[data-line]").last).to_contain_text("new")
    rendered(page)
    assert control.bounding_box()["y"] > before
    judge_watches()
    assert page.lf_errors == []

    # Once it has landed, the press owns nothing further. (The watch names each node
    # once, so this move is the diff's own, which the landing moved for the press.)
    page.wait_for_function("() => !lfInputRenderingOpen()")
    page.locator("#patch").evaluate("node => node.style.marginTop = '40px'")
    rendered(page)
    judge_watches()
    moved = consume_browser_errors(page, {"code": "moved-without-input"})
    # The watch names a box by its steps up to the first with an id or a class, so a
    # box the diff draws goes by its own name.
    diff_boxes = page.locator("#patch").evaluate(
        "(diff) => [diff, ...diff.querySelectorAll('*')].map((node) => lfPlace(node))"
    )
    assert any(error.values["node"] in diff_boxes for error in moved), moved


def _far_sample(sample_id, after_id):
    """A live sample whose page is shorter than the frame's placeholder, with a control
    after it that its fit moves."""
    return (
        f'<lf-sample id="{sample_id}"><template id="{sample_id}-source" data-sample>'
        f'<p>Practice</p><div style="height: 100px"></div></template></lf-sample>'
        f'<p><button id="{after_id}">After the sample</button></p>'
    )


@pytest.mark.parametrize("retired_at", ["click", "resolve-remove", "remove-resolve"])
def test_a_retired_widget_preparation_cannot_credit_a_passive_landing(
    browser, serve, retired_at
):
    """A removed renderer's late completion cannot credit unrelated page movement.

    A declaration retires with its owner even when its promise reaction precedes
    delivery of the removal's mutation record.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Retired preparation",
                '<button id="press">Press</button>'
                '<lf-group id="choice-q" label="Which?">'
                '<lf-options id="choice"><lf-option id="a">A</lf-option></lf-options></lf-group>'
                '<button id="control" style="display:block">Control</button>',
            )
        ),
    )
    # Said from inside the widget, the work is the widget's preparation.
    render_shift_watch.prepare_on_press(
        page.locator("#choice"), "press", "late", retired_at == "click"
    )
    render_shift_watch.watch_preparation(page)
    page.locator("#press").click()
    rendered(page, facts=("updatesSettled",))
    judge_watches()
    assert page.lf_errors == []
    render_shift_watch.land_then_move(
        page.locator("#control"), "choice", "late", retired_at
    )
    rendered(page)
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))


@pytest.mark.parametrize("first_outcome", ["rejected", "pending"])
def test_each_capable_preparation_keeps_its_own_input_landing(
    browser, serve, first_outcome
):
    """A sibling can land after another fails or before another completes.

    Semantic presentation aggregates both promises, but each actual producer owns
    its own mechanical landing. Neither an early aggregate rejection nor a pending
    sibling may lose the successful producer's input attribution.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Sibling preparation",
                '<button id="press">Press</button>'
                '<lf-group id="choice-q" label="Which?">'
                '<lf-options id="choice"><lf-option id="a">A</lf-option></lf-options></lf-group>'
                '<button id="control" style="display:block">Control</button>',
            )
        ),
    )
    # Said from inside the widget, each work is the widget's preparation.
    choice = page.locator("#choice")
    render_shift_watch.prepare_siblings_on_press(choice, "press")
    page.locator("#press").click()
    judge_watches()
    assert page.lf_errors == []
    if first_outcome == "rejected":
        widget_preparation.fail(page, "first", "deliberate preparation failure")
        judge_watches()
        consume_browser_errors(page, "deliberate preparation failure")
    assert not widget_preparation.preparations_settled(page)
    widget_preparation.finish(page, "second")
    page.wait_for_function("document.querySelector('#choice').style.height === '120px'")
    judge_watches()
    assert page.lf_errors == []
    if first_outcome == "pending":
        assert not widget_preparation.preparations_settled(page)
        widget_preparation.finish(page, "first")
    rendered(page)
    judge_watches()
    assert page.lf_errors == []


@pytest.mark.parametrize(
    "input_at",
    ["outside", "same-widget", "same-disclosure-attr-node"],
)
def test_a_preparation_no_input_began_lands_passive(browser, serve, input_at):
    """Overlapping an input's rendering or widget does not make its preparation input's.

    A press outside the diff, on its second file's header, or a prevented press on the
    first keeps counted work running until a response requested before the press opens
    the first file. Its passive landing moves the control once the press settles."""
    patch = "diff --git a/first.md b/first.md\n--- a/first.md\n+++ b/first.md\n"
    patch += "@@ -1 +1 @@\n-old\n+new\n"
    patch += (
        "diff --git a/second.txt b/second.txt\n--- a/second.txt\n+++ b/second.txt\n"
    )
    patch += "@@ -1 +1 @@\n-old\n+new\n"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Passive preparation",
                '<button id="press">Elsewhere</button>'
                f'<lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>'
                '<button id="control">Keep this control usable</button>',
            )
        ),
    )
    answer = []
    page.route("**/held-answer", lambda route: answer.append(route))
    render_shift_watch.open_late_with_work(page.locator("#patch"), input_at)
    holding(page, answer, 1, "the page's own request")
    if input_at == "outside":
        page.locator("#press").click()
    else:
        page.locator("#patch .lf-diff-head").nth(
            1 if input_at == "same-widget" else 0
        ).click()
    if input_at.startswith("same-disclosure"):
        assert not page.locator("#patch details").first.evaluate("node => node.open")
    if input_at == "same-widget":
        # The press's own file is drawn, so only the late one waits.
        expect(page.locator("#patch [data-line]")).to_have_count(2)
    diff_holds.hold_diffs(page)
    answer[0].fulfill(status=204)
    diff_holds.holds.wait(page, 1)
    rendered(page, facts=("updatesSettled",))
    judge_watches()
    assert page.lf_errors == []

    diff_holds.release_diffs(page)
    expect(
        page.locator("#patch .lf-diff-file").first.locator("[data-line]").last
    ).to_contain_text("new")
    rendered(page)
    judge_watches()
    moved = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(moved, "button#control"), moved


@pytest.fixture
def input_work_page(browser):
    """Isolate the source sensor from subscriber listeners; the browser owns contexts."""
    errors = []

    def open_page(markup):
        context = browser.unwatched.new_context()
        page = context.new_page()
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on(
            "console",
            lambda message: (
                errors.append(message.text)
                if message.type in {"error", "warning"}
                else None
            ),
        )
        page.add_init_script(
            script=f"{WATCH_PLATFORM_SOURCE.read_text()}\n"
            "window.nativeWatchListen = EventTarget.prototype.addEventListener;\n"
            f"{INPUT_WORK_WATCH_SOURCE.read_text()}"
        )
        page.goto("data:text/html," + quote(markup))
        return page

    yield open_page
    assert errors == [], errors


@pytest.mark.parametrize("route", ["pointer", "keyboard", "passive"])
def test_disclosure_dispatch_carries_source_without_click_listeners(
    input_work_page, route
):
    """Native activation and callback forms share the dispatch's exact source."""
    page = input_work_page(
        """<button id="press">Open</button>
      <details ontoggle="window.inlineSource = lfInputWork.current()?.event.type ?? null">
      <summary>Fold</summary>Content</details>"""
    )
    page.evaluate("""() => {
      document.querySelector('details').addEventListener('toggle', () => {
        window.registeredSource = lfInputWork.current()?.event.type ?? null;
      });
      document.querySelector('#press').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        document.querySelector('summary').click();
      });
    }""")
    if route == "pointer":
        page.locator("summary").click()
    elif route == "keyboard":
        page.locator("#press").focus()
        page.keyboard.press("Enter")
    else:
        page.evaluate("document.querySelector('summary').click()")
    page.wait_for_function(
        "window.registeredSource !== undefined && window.inlineSource !== undefined"
    )
    source = {"pointer": "click", "keyboard": "keydown", "passive": None}[route]
    assert page.evaluate("[window.inlineSource, window.registeredSource]") == [
        source,
        source,
    ]


@pytest.mark.parametrize("kind", ["synthetic-click", "native-toggle"])
def test_redispatching_an_event_uses_the_new_dispatch_source(input_work_page, kind):
    """An Event object can be reused; its old dispatch cannot own passive work."""
    page = input_work_page(
        '<button id="press">Dispatch</button>'
        '<button id="result">Result</button>'
        "<details><summary>Fold</summary>Content</details>"
    )
    page.evaluate(
        """kind => {
      window.readings = [];
      const details = document.querySelector('details');
      const result = document.querySelector('#result');
      const native = kind === 'native-toggle';
      window.dispatchOwner = native ? details : result;
      window.reusedEvent = native ? null : new MouseEvent('click', {bubbles:true, composed:true});
      dispatchOwner.addEventListener(native ? 'toggle' : 'click', event => {
        reusedEvent ??= event;
        readings.push(lfInputWork.current()?.event.type ?? null);
      });
      document.querySelector('#press').addEventListener('keydown', event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        if (native) details.querySelector('summary').click();
        else result.dispatchEvent(reusedEvent);
      });
    }""",
        kind,
    )
    page.locator("#press").focus()
    page.keyboard.press("Enter")
    page.wait_for_function("window.readings.length === 1")
    page.evaluate("dispatchOwner.dispatchEvent(reusedEvent)")
    assert page.evaluate("readings") == ["keydown", None]


def test_a_delivered_disclosure_toggle_releases_its_input_source(input_work_page):
    """Native delivery retires input ownership even without a wrapped page listener."""
    page = input_work_page("<details><summary>Open</summary>Content</details>")
    page.evaluate("""() => {
      window.nativeToggles = 0;
      nativeWatchListen.call(document.querySelector('details'), 'toggle', () => nativeToggles++);
    }""")
    page.locator("summary").click()
    page.wait_for_function("window.nativeToggles === 1")
    page.evaluate("""() => {
      const details = document.querySelector('details');
      details.ontoggle = () => {
        window.propertyToggleSource = lfInputWork.current()?.event.type ?? null;
      };
      details.addEventListener('toggle', () => {
        window.passiveToggleSource = lfInputWork.current()?.event.type ?? null;
      });
      details.attributes.removeNamedItem('open');
    }""")
    page.wait_for_function("window.passiveToggleSource !== undefined")
    assert page.evaluate(
        "[window.passiveToggleSource, window.propertyToggleSource]"
    ) == [None, None]


@pytest.mark.parametrize("cancelled", [True, False], ids=["cancelled", "closed again"])
def test_an_activation_that_opens_nothing_leaves_a_later_open_passive(
    browser, serve, cancelled
):
    """A summary press that leaves its file shut gives a later opening no input.

    Enter on a file's header either has its click cancelled, so no toggle comes, or
    has the click's own listener open the file before the activation shuts it again,
    so the one toggle that comes announces it closed. A script opening the file after
    either is no input's, and its landing moves the control after it passively."""
    patch = "diff --git a/first.md b/first.md\n--- a/first.md\n+++ b/first.md\n"
    patch += "@@ -1 +1 @@\n-old\n+new\n"
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Shut activation",
                f'<lf-diff id="patch" collapsed><pre>{escape(patch)}</pre></lf-diff>'
                '<button id="control">Keep this control usable</button>',
            )
        ),
    )
    renderer = []
    page.route("**/vendor/pierre-diffs.esm.js", lambda route: renderer.append(route))
    page.evaluate(
        """cancelled => {
      const details = document.querySelector('#patch details');
      window.toggles = [];
      details.addEventListener('toggle', (event) => toggles.push(event.newState));
      details.querySelector('summary').addEventListener('click', (event) => {
        if (cancelled) event.preventDefault();
        else details.open = true;
      }, {once: true});
    }""",
        cancelled,
    )
    head = page.locator("#patch .lf-diff-head")
    head.focus()
    head.press("Enter")
    if not cancelled:
        page.wait_for_function("toggles.length === 1")
        assert page.evaluate("toggles") == ["closed"]
    rendered(page)
    assert page.locator("#patch details").get_attribute("open") is None
    judge_watches()
    assert page.lf_errors == []

    page.evaluate("document.querySelector('#patch details').open = true")
    holding(page, renderer, 1, "the renderer")
    paint(page)
    renderer[0].continue_()
    expect(page.locator("#patch [data-line]").last).to_contain_text("new")
    rendered(page)
    judge_watches()
    moved = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(moved, "button#control"), moved


def test_shift_judgement_waits_for_paint_instead_of_a_time_cap(browser):
    """A held native frame keeps judgment pending; release still reports the fault."""
    page = field_page(browser)
    page.evaluate("""() => {
      const nativeFrame = window.lfWatchPlatform.frame;
      const held = [];
      window.lfWatchPlatform.frame = callback => { held.push(callback); return 0; };
      window.releaseFrames = () => {
        window.lfWatchPlatform.frame = nativeFrame;
        for (const callback of held.splice(0)) nativeFrame(callback);
      };
      document.getElementById('above').style.height = '40px';
      window.shiftJudged = false;
      window.lfShiftsJudged().then(() => window.shiftJudged = true);
      // This callback proves a 500ms time cap would have run, without
      // assuming the machine completes any work within a particular duration.
      setTimeout(() => window.pastFormerCap = true, 600);
    }""")
    try:
        page.wait_for_function("window.pastFormerCap === true", polling=100)
        assert page.evaluate("window.shiftJudged") is False
    finally:
        page.evaluate("window.releaseFrames()")
    page.wait_for_function("window.shiftJudged === true", polling=100)
    consume_browser_errors(page, moved_within("textarea#field", by=[0, 40]))


@pytest.mark.parametrize(
    "when, opaque",
    [
        pytest.param("already-hidden", False, id="already-hidden"),
        pytest.param("below-the-fold", True, id="opaque-below-the-fold"),
        pytest.param("hidden-during-drain", False, id="hidden-during-drain"),
        pytest.param("resize-during-drain", False, id="resize-during-drain"),
        pytest.param("resize-during-drain", True, id="opaque-resize-during-drain"),
        pytest.param("cssom-during-drain", False, id="cssom-during-drain"),
        pytest.param("scrolled-during-drain", True, id="opaque-scrolled-during-drain"),
    ],
)
def test_a_frame_off_screen_judges_existing_records_without_awaiting_paint(
    browser, when, opaque
):
    """A child frame its embedding page hides or scrolls out of the viewport paints
    nothing on screen, and Chrome stops rendering an opaque one there, as it does a
    live sample scrolled out of the window. The frame learns it is off screen itself,
    across origins, and its judgement ends on that fact rather than awaiting paint."""
    page = field_page(browser)
    page.set_viewport_size({"width": 900, "height": 600})
    page.evaluate(
        """({when, opaque}) => {
      const style = document.createElement('style');
      style.textContent = '@media(max-width:600px){iframe{display:none}}';
      document.head.append(style);
      const frame = document.createElement('iframe');
      if (when === 'already-hidden') frame.style.display = 'none';
      if (when === 'below-the-fold') frame.style.marginTop = '2000px';
      if (when === 'scrolled-during-drain') document.body.style.paddingBottom = '3000px';
      if (opaque) frame.setAttribute('sandbox', 'allow-scripts');
      frame.srcdoc = '<!doctype html><body><button>Hidden control</button></body>';
      document.body.append(frame);
    }""",
        {"when": when, "opaque": opaque},
    )
    page.frame_locator("iframe").locator("button").wait_for(state="attached")
    frame = page.frames[1]
    on_screen = page.locator("iframe").evaluate(
        """frame => frame.checkVisibility()
          && frame.getBoundingClientRect().top < innerHeight"""
    )
    assert on_screen is (when not in ("already-hidden", "below-the-fold"))
    frame.evaluate(
        """async onScreen => {
      const nativeFrame = window.lfWatchPlatform.frame;
      const held = [];
      window.lfWatchPlatform.frame = callback => { held.push(callback); return 0; };
      window.restoreFrame = () => {
        window.lfWatchPlatform.frame = nativeFrame;
        for (const callback of held.splice(0)) nativeFrame(callback);
      };
      window.readHeldFrame = () => {
        for (const callback of held.splice(0)) callback(performance.now());
      };
      // Holding future registrations leaves previously requested callbacks live.
      // Let them enter the hold before forcing the next reading to verify itself.
      if (onScreen) await new Promise(nativeFrame);
      window.offScreenJudged = false;
      window.lfShiftsJudged().then(() => window.offScreenJudged = true);
    }""",
        on_screen,
    )
    try:
        if on_screen:
            # The frame's first intersection reading arrives on screen: the
            # judgement awaits its held paint.
            frame.wait_for_function(
                """() => new Promise(resolve => new IntersectionObserver(
                  (entries, observer) => {
                    observer.disconnect();
                    resolve(entries[0].isIntersecting);
                  }).observe(document.documentElement))"""
            )
            assert frame.evaluate("window.offScreenJudged") is False
            if when == "resize-during-drain":
                page.set_viewport_size({"width": 500, "height": 600})
            elif when == "cssom-during-drain":
                page.evaluate(
                    "document.querySelector('style').sheet.insertRule('iframe{display:none}', 0)"
                )
            elif when == "scrolled-during-drain":
                page.mouse.wheel(0, 2000)
            else:
                page.evaluate("document.querySelector('iframe').style.display = 'none'")
        # A native callback may run after the owner leaves the screen but before
        # the frame hears of it. Child frames retain complete readings because the
        # embedding page's changes do not announce themselves here.
        frame.evaluate("window.readHeldFrame()")
        frame.wait_for_function("window.offScreenJudged === true", polling=100)
    finally:
        frame.evaluate("window.restoreFrame()")


def test_a_frame_on_screen_awaits_paint_with_its_root_scrolled_away(browser):
    """A live page's root is one viewport tall and scrolls with its content
    (base.css), so once read past its first screen the root's box has left the
    frame's viewport while the frame itself is on screen. Its judgement still awaits
    the frame's paint."""
    child = (
        "<style>html{height:100%;overflow-y:scroll}</style>"
        '<div style="height:3000px"></div><button>Reply</button>'
    )
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<iframe sandbox="allow-scripts" style="height:300px"'
            f' srcdoc="{escape(child, quote=True)}"></iframe>'
        )
    )
    frame = page.frames[1]
    frame.locator("button").wait_for(state="attached")
    frame.evaluate("scrollTo(0, 2 * innerHeight)")
    assert frame.evaluate(
        "document.documentElement.getBoundingClientRect().bottom < 0"
    ), "the root has left the frame's viewport"
    frame.evaluate(
        """async () => {
      const nativeFrame = window.lfWatchPlatform.frame;
      const held = [];
      window.lfWatchPlatform.frame = callback => { held.push(callback); return 0; };
      window.restoreFrame = () => {
        window.lfWatchPlatform.frame = nativeFrame;
        for (const callback of held.splice(0)) nativeFrame(callback);
      };
      await new Promise(nativeFrame);
      window.judged = false;
      window.lfShiftsJudged().then(() => window.judged = true);
    }"""
    )
    try:
        # The watch's first intersection reading lands with this one.
        assert frame.evaluate(
            """() => new Promise(resolve => {
              const box = document.createElement('div');
              box.style.cssText = 'position:fixed;inset:0;visibility:hidden';
              document.documentElement.append(box);
              new IntersectionObserver((entries, observer) => {
                observer.disconnect();
                box.remove();
                resolve(entries[0].isIntersecting);
              }).observe(box);
            })"""
        )
        assert frame.evaluate("window.judged") is False
    finally:
        frame.evaluate("window.restoreFrame()")
    frame.wait_for_function("window.judged === true", polling=100)


@pytest.mark.parametrize(
    "detached", [False, True], ids=["targetless", "target-removed"]
)
@pytest.mark.parametrize("method", ["play", "reverse"])
def test_motion_instrumentation_preserves_targetless_native_effects(
    browser, detached, method
):
    """A native effect may have no target and still be played or reversed."""
    page = field_page(browser)
    assert page.evaluate(
        """async ({detached, method}) => {
          const effect = new KeyframeEffect(detached ? field : null,
            [{transform:'none'},{transform:'translateX(20px)'}],100);
          const animation = new Animation(effect, document.timeline);
          if(detached){
            animation.play();animation.playbackRate=0;animation.currentTime=0;
            await new Promise(done=>lfWatchPlatform.frame(()=>lfWatchPlatform.frame(done)));
            effect.target=null;animation.playbackRate=1;
          }
          animation[method]();
          const running = animation.playState === 'running';
          animation.finish();
          await animation.finished;
          return running && animation.playState === 'finished';
        }""",
        {"detached": detached, "method": method},
    )
    judge_watches()


def test_native_shift_evidence_survives_a_controlled_timer_clock(browser):
    """Advancing product timers cannot put native paint outside the sensor ledger."""
    context = browser.new_context()
    context.clock.set_fixed_time(datetime(2026, 10, 3, tzinfo=UTC).timestamp())
    page = field_page(context)
    page.clock.run_for(5000)
    page.evaluate("document.getElementById('above').style.height = '40px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field", by=[0, 40]))


def test_a_media_change_announces_its_reading_before_its_event(browser):
    """A media preference can change clipping without moving an outer box or
    delivering a layout-shift entry. Its current value must refresh the reading even
    before the query's change event reaches the watch."""
    context = browser.new_context(forced_colors="none")
    context.add_init_script("""(() => {
      window.mediaHoldFirst = window.lfShiftsJudged === undefined;
      const original = window.matchMedia;
      window.matchMedia = function (...args) {
        const query = original.apply(this, args);
        query.addEventListener('change', event => event.stopImmediatePropagation());
        return query;
      };
    })()""")
    page = context.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>button {box-sizing:border-box;width:100px;"
            "height:40px;border:0 solid transparent}"
            "@media (forced-colors:active) {button {border-width:2px}}"
            '</style><button id="control">Control</button>'
        )
    )
    paint(page)
    assert page.evaluate("mediaHoldFirst")
    before = page.locator("#control").bounding_box()
    page.emulate_media(forced_colors="active")
    assert page.locator("#control").evaluate("node => node.clientLeft") == 2
    assert page.locator("#control").bounding_box() == before
    judge_watches()
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("presentation", ["resize", "print", "color-scheme"])
def test_a_native_presentation_change_seals_typing_before_its_layout(
    browser, presentation
):
    """Browser presentation owns its layout; subsequent passive carry still fails."""
    context = browser.new_context(color_scheme="light")
    context.clock.set_fixed_time(datetime(2026, 10, 3, tzinfo=UTC).timestamp())
    page = context.new_page()
    page.set_viewport_size({"width": 900, "height": 600})
    page.goto(
        "data:text/html,"
        + quote(
            FIELD.replace(
                '<div id="above">',
                '<div style="width:60%;margin:auto"><div id="above">',
            )
            + "</div><style>@media print, (prefers-color-scheme:dark) "
            "{body > div {margin-left:0!important}}</style>"
        )
    )
    paint(page)
    page.clock.run_for(5000)
    page.locator("#field").fill("Typed before presentation changes")
    before = page.locator("#field").bounding_box()
    if presentation == "resize":
        page.set_viewport_size({"width": 500, "height": 600})
    elif presentation == "print":
        page.emulate_media(media="print")
    else:
        page.emulate_media(color_scheme="dark")
    paint(page)
    assert page.locator("#field").bounding_box()["x"] < before["x"] - 40
    judge_watches()
    assert take_browser_errors(page) == []
    page.evaluate("document.getElementById('above').style.height = '40px'")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field", by=[0, 40]))


def test_a_resize_cannot_own_a_passive_shift_painted_before_dispatch(chromium_browser):
    """Delayed health sampling cannot let a later resize excuse existing paint that
    Chrome's layout-shift entry reports. Firefox reports no such entries, so the test
    runs in Chromium."""
    page = field_page(chromium_browser)
    page.set_viewport_size({"width": 900, "height": 600})
    page.locator("#field").fill("x")
    judge_watches()
    page.evaluate("""() => {
      const original = lfWatchPlatform.frame;
      const held = [];
      window.paintNative = () => new Promise(done => original(() => original(done)));
      lfWatchPlatform.frame = callback => held.push(callback);
      window.releaseHealth = () => {
        lfWatchPlatform.frame = original;
        held.splice(0).forEach(callback => original(callback));
      };
      window.queuedPaint = [];
      new PerformanceObserver(list => queuedPaint.push(...list.getEntries().map(entry => entry.startTime)))
        .observe({type:'layout-shift'});
    }""")
    try:
        page.evaluate("paintNative()")
        page.evaluate("above.style.height='40px'")
        page.evaluate("paintNative()")
        page.wait_for_function("queuedPaint.length > 0", polling=100)
        page.set_viewport_size({"width": 500, "height": 600})
        page.evaluate("paintNative()")
    finally:
        page.evaluate("releaseHealth()")
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field", by=[0, 40]))


# A context script, so it registers ahead of the page's health sensors and a held
# `resize` reaches no listener until it is dispatched again. Playwright does not promise
# that order, so the script records whether the shift watch was already installed.
HOLD_RESIZE = """window.resizeHoldFirst = window.lfShiftsJudged === undefined;
addEventListener("resize", (event) => {
  if (!window.resizesHeld || !event.isTrusted) return;
  event.stopImmediatePropagation();
  resizesHeld.push(event.type);
});"""


def test_a_resize_owns_its_layout_before_its_event_dispatches(chromium_browser):
    """Chrome lays out a resized viewport before it dispatches `resize`, and on a busy
    machine a layout-shift record can reach the observer in between, its fresh pose
    already at the new size. The size is the input; the event is late news of it.
    Holding both the event and the health frames puts the record in that gap: the
    column's reflow gives Chrome a record, and the button it does not name is carried.
    Firefox reports no layout-shift records, so the test runs in Chromium."""
    context = chromium_browser.new_context(viewport={"width": 900, "height": 600})
    context.add_init_script(HOLD_RESIZE)
    page = context.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<p style="width:60%;margin:auto">A column the width follows.</p>'
            '<button style="display:block;width:120px;margin-left:auto">Right</button>'
        )
    )
    paint(page)
    assert page.evaluate("resizeHoldFirst")
    page.evaluate("""() => {
      const original = lfWatchPlatform.frame;
      const frames = [];
      window.paintNative = () => new Promise(done => original(() => original(done)));
      lfWatchPlatform.frame = callback => frames.push(callback);
      window.resizesHeld = [];
      window.recorded = 0;
      new PerformanceObserver(list => { recorded += list.getEntries().length; })
        .observe({type: "layout-shift"});
      window.release = () => {
        lfWatchPlatform.frame = original;
        frames.splice(0).forEach(callback => original(callback));
        const events = resizesHeld.splice(0);
        window.resizesHeld = null;
        events.forEach(type => dispatchEvent(new Event(type)));
      };
    }""")
    # The health frame already requested runs before the resize, so none runs between
    # the resized layout and its record.
    page.evaluate("paintNative()")
    try:
        page.set_viewport_size({"width": 500, "height": 600})
        page.evaluate("paintNative()")
        # The resized layout's record has reached every observer, the watch's first,
        # while its event waits.
        page.wait_for_function("recorded > 0", polling=100)
        assert page.evaluate("resizesHeld.length") == 1
    finally:
        page.evaluate("release()")
    judge_watches()
    assert take_browser_errors(page) == []
    # A passive move after the resize still fails.
    page.evaluate("document.querySelector('button').style.marginTop = '40px'")
    judge_watches()
    consume_browser_errors(page, {"code": "moved-without-input", "by": [0, 40]})


# News three frames after a press, as a reply lands just after a click: the page adopts
# a server reading. A stand-in for the runtime never settles its rendering, so the
# press's rendering is still open when the news lands. What moves the line is the
# page's `data-motion`: the news growing a box above it (none), the news beginning a
# bar's slide above it once the reading is stamped (`news`) or as it draws, before the
# stamp (`news draws`), or the press beginning that slide, which runs on past news that
# moves nothing: as the press lands (`press`), or in the frame the news lands in, just
# before it (`before news`). The translation arms slide the line itself instead of
# flowing it: by its margin, or by a registered property its translate reads. `data-retarget` has the news cancel the slide and begin its replacement in the
# task that adopts the reading: from where it is drawn to the same end (`drawn`) or a
# farther one (`farther`), or from where it began (`restart`). A translation paints no
# layout shift, which every passive verdict starts from, so a box no reader reads slides
# in the window meanwhile, as a panel's controls redrawn by the reading shift.
NEWS = """<!doctype html><body style="margin:0">
<style>@property --carry { syntax: '<length>+'; inherits: false; initial-value: 0px 0px; }</style>
<script data-lf-entry>document.currentScript.lfRenderingState = () => ({updatesSettled: false, preparationsSettled: true});</script>
<button id="press">Press</button>
<div id="bar"></div><div id="above"></div><div id="below">Below.</div>
<div id="beat" style="position:fixed;left:0;bottom:0;width:8px;height:8px;background:gray"></div>
<script>
  const frames = (n, then) => requestAnimationFrame(() => n > 1 ? frames(n - 1, then) : then());
  const arm = () => document.body.dataset;
  const keyframes = (from, to = 300) => arm().translation === 'carry'
    ? [{ '--carry': `0px ${from}px` }, { '--carry': `0px ${to}px` }]
    : [{ marginTop: `${from}px` }, { marginTop: `${to}px` }];
  const slide = () => {
    if (arm().translation === 'carry') below.style.translate = 'var(--carry)';
    window.sliding = arm().translation
      ? below.animate(keyframes(0), { duration: 400, fill: 'forwards' })
      : bar.animate([{ height: '0px' }, { height: '300px' }], { duration: 400, fill: 'forwards' });
  };
  const retarget = () => {
    const style = getComputedStyle(below);
    const drawn = arm().translation === 'carry'
      ? style.getPropertyValue('--carry').split(' ')[1] : style.marginTop;
    const left = 400 - sliding.currentTime;
    sliding.cancel();
    window.sliding = below.animate(
      arm().retarget === 'restart' ? keyframes(0)
        : keyframes(parseFloat(drawn), arm().retarget === 'farther' ? 400 : 300),
      { duration: left, fill: 'forwards' });
  };
  document.getElementById("press").addEventListener("pointerdown", (event) => {
    if (arm().motion === "press") slide();
    if (arm().retarget)
      beat.animate([{ left: '0px' }, { left: '400px' }], { duration: 1000 });
    const until = performance.now() + Number(arm().work);
    while (performance.now() < until) {}
    frames(3, () => {
      arm().inputHeld = String(!document.querySelector('script[data-lf-entry]').lfRenderingState().updatesSettled);
      if (arm().motion === "before news") slide();
      // The news is no work of the press's, as a server's message is not.
      lfWatchPlatform.microtask(() => {
        if (arm().motion === "news draws") slide();
        document.body.setAttribute("data-lf-reading", "news");
        if (arm().motion === "news") slide();
        if (!arm().motion) document.getElementById("above").style.height = "40px";
        // Once the watch has heard the reading, as the runtime's renderers follow it.
        if (arm().retarget) queueMicrotask(retarget);
        arm().newsFromTrustedPress = String(event.isTrusted);
      });
    });
  });
</script>"""


def news_page(browser, motion="", work_ms=65, *, translation="", retarget=""):
    page = browser.new_page()
    page.goto("data:text/html," + quote(NEWS))
    # The stand-in's page has presented, so its shifts are judged.
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.evaluate(
        "arm => Object.assign(document.body.dataset, arm)",
        {
            "motion": motion,
            "work": work_ms,
            "translation": translation,
            "retarget": retarget,
        },
    )
    page.locator("#press").click()
    page.wait_for_function("document.body.dataset.newsFromTrustedPress !== undefined")
    # News follows the trusted press while its declared rendering is still held.
    # Execution speed and Chrome's recent-input duration do not decide ownership.
    assert page.evaluate("document.body.dataset.newsFromTrustedPress") == "true"
    assert page.evaluate("document.body.dataset.inputHeld") == "true"
    return page


@pytest.mark.parametrize(
    "motion",
    ["", "news", "news draws"],
    ids=["grows a box", "begins a slide", "begins a slide as it draws"],
)
@pytest.mark.parametrize("work_ms", [65, 650], ids=["ordinary", "ten-times-slower"])
def test_news_just_after_a_press_moves_nothing(browser, motion, work_ms):
    page = news_page(browser, motion, work_ms)
    judge_watches()
    consume_browser_errors(page, moved_within("div#below"))


@pytest.mark.parametrize("motion", ["press", "before news"])
def test_press_owned_native_height_flow_is_credited(browser, motion):
    """A press-owned size animation carries a later box in the same flow, even where
    news lands before any frame has read the motion."""
    page = news_page(browser, motion)
    page.wait_for_function("parseFloat(getComputedStyle(bar).height) > 0")
    assert (
        page.locator("#below").bounding_box()["y"]
        > page.locator("#bar").bounding_box()["y"]
    )
    judge_watches()
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("seated", [True, False], ids=["in-its-line", "in-the-window"])
def test_press_owned_size_flow_crosses_a_shadow_boundary(browser, seated):
    """A press-owned fold inside a widget's shadow root carries the page's reading after
    the widget's host, and a control absolutely positioned in a later line of that root,
    after the press's own rendering has ended. A control positioned against the window isn't
    carried by that flow, so a script moving it by the fold's travel still fails."""
    line = "position:relative" if seated else ""
    seat = "top:0" if seated else "top:400px"
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start">Start</button>'
            '<div id="widget"></div><p id="below">Below the widget.</p>'
            '<script>const root = widget.attachShadow({mode: "open"});'
            'root.innerHTML = \'<div id="fold" style="height:300px"></div>'
            f'<div style="{line}">A later line'
            f'<button id="seated" style="position:absolute;left:200px;{seat}">'
            "Seated</button></div>';"
            'start.addEventListener("pointerdown", () => {'
            'window.effect = root.getElementById("fold").animate('
            '[{height:"300px"}, {height:"0px"}], {duration:400, fill:"forwards"});'
            "effect.playbackRate = 0; effect.currentTime = 0;});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate(
        """seated => {
      effect.currentTime = 400;
      if (!seated) widget.shadowRoot.getElementById('seated').style.top = '100px';
    }""",
        seated,
    )
    judge_watches()
    if seated:
        assert take_browser_errors(page) == []
    else:
        consume_browser_errors(page, moved_within("button#seated"))


@pytest.mark.parametrize("placement", ["carried", "preceding", "absolute"])
@pytest.mark.parametrize("boxless", [False, True], ids=["direct", "boxless-parent"])
def test_fold_reparenting_keeps_only_its_original_flow_credit(
    browser, placement, boxless
):
    """A fold can reach its endpoint and join closed history in one task. Its old
    following control is carried; a preceding or newly out-of-flow control's move
    is independent even when it matches the fold's travel."""
    follows = placement != "preceding"
    control = (
        '<button id="control" style="position:relative;display:block">Control</button>'
    )
    fold = '<div id="fold" style="height:100px"></div>'
    if boxless:
        fold = '<div style="display:contents">' + fold + "</div>"
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0;padding-top:200px"><button id="start">Start</button>'
            + (fold + control if follows else control + fold)
            + '<details id="stash"><summary>History</summary></details>'
            + """<script>
            start.addEventListener('pointerdown', () => {
              window.effect = fold.animate([{height:'100px'}, {height:'0px'}],
                {duration:400, fill:'forwards'});
              effect.playbackRate = 0;
              effect.currentTime = 0;
            });
            </script>"""
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate(
        """placement => {
          if (placement === 'preceding') control.style.top = '-100px';
          if (placement === 'absolute') {
            const {top, height} = control.getBoundingClientRect();
            const room = document.createElement('div');
            room.style.height = `${height}px`;
            control.before(room);
            control.style.position = 'absolute';
            control.style.top = `${top - 100}px`;
          }
          effect.currentTime = 400;
          stash.append(fold);
        }""",
        placement,
    )
    judge_watches()
    if placement == "carried":
        assert take_browser_errors(page) == []
    else:
        errors = consume_browser_errors(page, moved_within("button#control"))
        motions = [
            animation
            for error in errors
            for comparison in shift_evidence(error)["comparisons"]
            for animation in comparison["animations"]
            if within(animation["target"], "div#fold")
        ]
        assert motions, errors
        assert any(
            motion["selected"]
            and "height" in motion["properties"]
            and motion["before"]
            and motion["after"]
            and "height" in motion["before"]["values"]
            and "height" in motion["after"]["values"]
            for motion in motions
        ), motions


@pytest.mark.parametrize("holder", ["disclosure", "tab", "auto"])
def test_a_control_drawn_out_of_skipped_content_is_watched(browser, holder):
    """The watch leaves out what the browser skips: a closed disclosure's content, a shut
    tab's panel, an off-screen `content-visibility: auto` box's contents. Once the page
    draws such a control, a script moving it is reported as anywhere else."""
    inside = '<button id="inside" style="position:relative">Inside</button>'
    markup, reveal = {
        "disclosure": (
            f'<details id="holder"><summary>Fold</summary>{inside}</details>',
            "holder.open = true",
        ),
        "tab": (
            f'<div id="holder" hidden="until-found">{inside}</div>',
            "holder.hidden = false",
        ),
        # Firefox scrolls a skipped box into view at the size it has skipped, none, and
        # then draws it there, so at the window's edge its control would stand just
        # outside the window; centred, with room after it, it stands inside.
        "auto": (
            '<div style="height:3000px"></div>'
            f'<div id="holder" style="content-visibility:auto">{inside}</div>'
            '<div style="height:3000px"></div>',
            "holder.scrollIntoView({block: 'center'})",
        ),
    }[holder]
    page = browser.new_page()
    page.goto(
        "data:text/html," + quote(f'<!doctype html><body style="margin:0">{markup}')
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    drawn = "() => inside.checkVisibility({contentVisibilityAuto: true})"
    assert not page.evaluate(drawn)
    page.evaluate(reveal)
    page.wait_for_function(drawn)
    paint(page)
    page.evaluate("inside.style.top = '40px'")
    judge_watches()
    consume_browser_errors(page, moved_within("button#inside"))


def test_words_a_fold_closes_over_in_place_paint_no_move(browser):
    """Words that lay out in a fold's own box through `display: contents` go into
    skipped content as the fold closes, while that box stays drawn. A layout change in
    the same task moves them only where nothing draws them, so the watch reports no
    move, as a widget's revision that folds an option it keeps finds."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0"><div id="fold">'
            '<div style="display:contents"><span id="mark" '
            'style="display:inline-block;width:60px"></span>Folded words</div></div>'
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    page.evaluate("fold.hidden = 'until-found'; mark.remove()")
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []


def test_a_box_the_browser_stops_drawing_without_a_scroll_leaves_no_stale_reading(
    browser,
):
    """A `content-visibility: auto` box just below the window is drawn; a write above
    it that pushes it far down, with no scroll, makes the browser stop drawing it a
    frame or more later. The watch reads the box as it goes and then without it, so
    the verdict's own complete reading finds no change the watch missed."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div style="height:100vh">Top</div><div id="spacer"></div>'
            '<div id="holder" style="content-visibility:auto">'
            '<button id="inside">Inside</button></div>'
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    drawn = "() => inside.checkVisibility({contentVisibilityAuto: true})"
    assert page.evaluate(drawn)
    page.evaluate("spacer.style.height = '5000px'")
    page.wait_for_function(f"!({drawn})()")
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("barrier", ["absolute", "bounded-ancestor", "movement"])
def test_size_animation_rejection_retains_its_geometry(browser, barrier):
    """Rejected reflow keeps the source, receiver and first failing geometry check."""
    source = '<div id="size" style="height:0;width:20px"></div>'
    if barrier == "absolute":
        source = source.replace("height:0", "position:absolute;height:0")
    elif barrier == "bounded-ancestor":
        source = '<div id="bound" style="height:100px">' + source + "</div>"
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start">Start</button>'
            + source
            + '<button id="control" style="position:relative">Control</button>'
            '<script>start.addEventListener("pointerdown", () => {'
            'window.effect = size.animate([{height:"0px"}, {height:"120px"}],'
            '{duration:400, fill:"forwards"});'
            "effect.playbackRate = 0; effect.currentTime = 0;});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate(
        """barrier => {
      effect.currentTime = 400;
      control.style.top = barrier === 'movement' ? '60px' : '120px';
    }""",
        barrier,
    )
    judge_watches()
    errors = consume_browser_errors(page, moved_within("button#control"))
    proofs = [
        proof
        for error in errors
        for comparison in shift_evidence(error)["comparisons"]
        for proof in comparison["size_propagation"]
        if within(proof["target"], "div#size") and proof["axis"] == "top"
    ]
    assert proofs, errors
    reason = {
        "absolute": "source-out-of-flow",
        "bounded-ancestor": "ancestor-size-mismatch",
        "movement": "receiver-movement-mismatch",
    }[barrier]
    proof = next(proof for proof in proofs if proof["rejection"]["reason"] == reason)
    assert proof["after"]["height"] - proof["before"]["height"] == 120
    assert proof["last"]["top"] - proof["first"]["top"] == (
        180 if barrier == "movement" else 120
    )
    if barrier == "bounded-ancestor":
        rejection = proof["rejection"]
        assert within(rejection["node"], "div#bound")
        assert rejection["before"]["height"] == rejection["after"]["height"] == 100
    elif barrier == "absolute":
        assert within(proof["rejection"]["node"], "div#size")


def test_flex_row_size_animation_cannot_credit_independent_vertical_move(browser):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start">Start</button>'
            '<div style="display:flex;align-items:start">'
            '<div id="size" style="height:0;width:20px"></div>'
            '<button id="control" style="position:relative">Control</button>'
            '</div><script>start.addEventListener("pointerdown", () => {'
            'window.effect = size.animate([{height:"0px"}, {height:"120px"}],'
            '{duration:400, fill:"forwards"});'
            "effect.playbackRate = 0; effect.currentTime = 0;});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate("""() => {
      effect.currentTime = 400;
      control.style.top = '120px';
    }""")
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))


def test_inline_siblings_cannot_credit_independent_vertical_move(browser):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start">Start</button>'
            '<div style="display:block">'
            '<div id="size" style="display:inline-block;vertical-align:top;height:0;width:20px"></div>'
            '<button id="control" style="position:relative;vertical-align:top">Control</button>'
            '</div><script>start.addEventListener("pointerdown", () => {'
            'window.effect = size.animate([{height:"0px"}, {height:"120px"}],'
            '{duration:400, fill:"forwards"});'
            "effect.playbackRate = 0; effect.currentTime = 0;});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate("""() => {
      effect.currentTime = 400;
      control.style.top = '120px';
    }""")
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))


def test_width_animation_cannot_credit_a_script_height_change(browser):
    """A native effect cannot claim a size change on an axis it does not animate."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start">Start</button>'
            '<div id="size" style="display:block;height:0;width:20px"></div>'
            '<button id="control" style="display:block">Control</button>'
            '<script>start.addEventListener("pointerdown", () => {'
            'window.effect = size.animate([{width:"20px"}, {width:"40px"}],'
            '{duration:400, fill:"forwards"});'
            "effect.playbackRate = 0; effect.currentTime = 0;});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    paint(page)
    page.evaluate(
        """() => { effect.currentTime = 400; size.style.height = '120px'; }"""
    )
    judge_watches()
    consume_browser_errors(page, moved_within("button#control"))


# A box holding its words centred, as a button holds its label, standing on its head
# or, placed by `bottom`, on its foot. A press begins a native animation of its
# height, or of the unrelated `#other`'s, paused at its start.
CENTRED = """<!doctype html><body style="margin:0">
<button id="start">Start</button>
<div style="position:relative;height:300px">
  <div id="box" style="display:flex;align-items:center;height:20px;{place}">
    <span id="words" style="position:relative">Words</span></div>
  <div id="other" style="position:absolute;top:0;right:0;width:20px;height:20px"></div>
</div>
<script>
  start.addEventListener("pointerdown", () => {{
    window.effect = (document.body.dataset.animates === "other" ? other : box)
      .animate([{{height: "20px"}}, {{height: "120px"}}], {{duration: 400, fill: "forwards"}});
    effect.playbackRate = 0;
    effect.currentTime = 0;
  }});
</script>"""


@pytest.mark.parametrize("arm", ["head", "foot", "further", "unanimated"])
def test_a_size_animation_carries_what_its_box_lays_out(browser, arm):
    """A box a press's animation grows re-centres its words between its edges,
    whichever edge holds. The test seeks the animation to its end in one frame, as a
    starved host's long frames do. Words a script carries farther than
    the box grew still fail, and so do words re-centred by a size change that no
    animation of their box makes."""
    place = "position:absolute;bottom:0;left:0;right:0" if arm == "foot" else ""
    page = browser.new_page()
    page.goto("data:text/html," + quote(CENTRED.format(place=place)))
    if arm == "unanimated":
        page.evaluate("document.body.dataset.animates = 'other'")
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate(
        """arm => {
      effect.currentTime = 400;
      if (arm === 'further') words.style.top = '150px';
      if (arm === 'unanimated') box.style.height = '120px';
    }""",
        arm,
    )
    judge_watches()
    if arm in ("head", "foot"):
        assert take_browser_errors(page) == []
    else:
        consume_browser_errors(page, moved_within("span#words"))


@pytest.mark.parametrize("drift", [False, True])
def test_a_resizing_card_and_its_growing_tail_carry_the_reply_once(browser, drift):
    """A reply follows the growing message while the card opens. At the end of
    the unfold each step is under a pixel and the append rule can credit it too.
    A reply moving beyond the card's growth still fails."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0">
            <button id="start">Start</button>
            <div id="card" data-lf-runtime style="position:fixed;height:100px">
              <div data-lf-reflow="append">
                <div id="tail" data-lf-append-tail style="height:40px">Answer</div>
              </div>
              <button id="reply">Reply</button>
            </div>
            <script>
              start.addEventListener("pointerdown", () => {
                window.effect = card.animate([{height:"100px"}, {height:"200px"}],
                  {duration:100, fill:"forwards"});
                effect.playbackRate = 0;
                effect.currentTime = 0;
              });
            </script>"""
        )
    )
    page.locator("#start").click()
    paint(page)
    reply = page.locator("#reply")
    top = reply.bounding_box()["y"]
    page.evaluate(
        """async drift => {
          for (const growth of [80, 80.5, 81, 81.5, 82]) {
            await new Promise(requestAnimationFrame);
            effect.currentTime = growth;
            tail.style.height = 40 + growth + "px";
          }
          if (drift) reply.style.translate = "0 10px";
        }""",
        drift,
    )
    assert reply.bounding_box()["y"] == top + (92 if drift else 82)
    judge_watches()
    if drift:
        consume_browser_errors(page, moved_within("button#reply"))
    else:
        assert take_browser_errors(page) == []


# A frame standing on its foot, sized by the card in it, with a mark pinned over its top
# corner. A press begins a native animation of the card's height, paused at its start.
FRAMED = """<!doctype html><body style="margin:0">
<button id="start">Start</button>
<div id="frame" style="position:fixed;bottom:0;left:40px;width:200px">
  <div id="card" style="height:20px"></div>
  <button id="mark" style="position:absolute;top:-10px;right:-10px">Mark</button>
</div>
<script>
  start.addEventListener("pointerdown", () => {
    window.effect = card.animate([{height: "20px"}, {height: "120px"}],
      {duration: 400, fill: "forwards"});
    effect.playbackRate = 0;
    effect.currentTime = 0;
  });
</script>"""


@pytest.mark.parametrize(
    "script", ["", "mark.style.top = '-40px'"], ids=["edge", "off"]
)
def test_a_size_animation_carries_a_mark_pinned_to_its_frame(browser, script):
    """A card a press's animation grows takes its frame's edge with it, and the mark
    pinned to that edge, though the mark stands outside the card. A mark a script moves
    off the edge in the same frame still fails."""
    page = browser.new_page()
    page.goto("data:text/html," + quote(FRAMED))
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate("script => { effect.currentTime = 400; eval(script); }", script)
    judge_watches()
    if script:
        consume_browser_errors(page, moved_within("button#mark"))
    else:
        assert take_browser_errors(page) == []


# A card standing on its foot, whose scroller fills it and follows its words' end as the
# card's size reaches it. A press begins a native animation of the card's height, paused
# at its start, where the words fit.
SHRINKING = """<!doctype html><body style="margin:0">
<button id="start">Start</button>
<div id="card" style="position:fixed;bottom:0;left:40px;width:200px;height:200px">
  <div id="port" style="height:100%;overflow:auto">
    <p id="words" style="margin:0;height:200px">Words</p>
  </div>
</div>
<script>
  new ResizeObserver(() => {
    const below = port.scrollHeight - port.clientHeight - port.scrollTop;
    if (below) port.scrollTop += below;
  }).observe(port);
  start.addEventListener("pointerdown", () => {
    window.effect = card.animate([{height: "200px"}, {height: "100px"}],
      {duration: 100, fill: "forwards"});
    effect.playbackRate = 0;
    effect.currentTime = 0;
  });
  // One step of the shrink before each of three frames running, `script` in the second.
  // A step lands between frames, as a playing animation's does, so each frame's
  // callbacks find the new size and the scroll that followed the last one.
  window.shrink = script => new Promise(done => {
    const steps = [10, 50, 60];
    const step = () => {
      effect.currentTime = steps.shift();
      if (steps.length === 1) eval(script);
      requestAnimationFrame(() => setTimeout(steps.length ? step : done));
    };
    step();
  });
</script>"""


@pytest.mark.parametrize(
    "script",
    ["", "words.style.boxSizing = 'border-box'; words.style.paddingTop = '30px'"],
    ids=["follows", "pushed"],
)
def test_a_size_animation_carries_words_its_scroller_follows(browser, script):
    """A card a press's animation shrinks carries the words in it, while their scroller
    scrolls to keep their end in view after each size reaches it. Words a script pushes
    down in the same frame still fail."""
    page = browser.new_page()
    page.goto("data:text/html," + quote(SHRINKING))
    page.locator("#start").click()
    assert page.evaluate("effect.playState") == "running"
    paint(page)
    page.evaluate("script => shrink(script)", script)
    judge_watches()
    if script:
        chromium_alone(page, "a move during a scroll needs a layout-shift entry")
        consume_browser_errors(page, moved_within("p#words"))
    else:
        assert take_browser_errors(page) == []


@pytest.mark.parametrize(
    "motion,translation,retarget",
    [
        ("press", "margin", ""),
        ("news", "margin", ""),
        ("press", "carry", "drawn"),
        ("press", "carry", "restart"),
        ("press", "carry", "farther"),
    ],
)
def test_sampled_native_translation_distinguishes_press_from_news(
    browser, motion, translation, retarget
):
    """Identical native motion survives news only when the trusted press began it.
    News may retarget the press's motion: a replacement begun from where the cancelled
    slide is drawn, toward its end, carries it on; one begun from its start jumps, and
    one sent farther moves the line by news."""
    page = news_page(browser, motion, translation=translation, retarget=retarget)
    page.evaluate("sliding.finished.then(() => {})")
    judge_watches()
    if motion == "press" and retarget in ("", "drawn"):
        assert take_browser_errors(page) == []
    else:
        consume_browser_errors(page, moved_within("div#below"))


@pytest.mark.parametrize("motion", ["scroll", "stalled", "finite", "unbounded"])
def test_completed_input_does_not_own_an_effects_unrelated_passive_motion(
    browser, motion
):
    """An effect's lifetime cannot extend its creator's whole-page input credit."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body><button id="attach">Attach moving surface</button>
<div id="source" style="height:80px;width:200px;overflow:auto"><div style="height:400px">Scroll source</div></div>
<div id="attachment" style="position:absolute;left:250px;top:130px">Moving attachment</div>
<textarea id="field" style="position:absolute;left:250px;top:250px"></textarea>
<script>attach.addEventListener('click',()=>{
  const options=window.motionKind==='scroll'
    ? {timeline:new ScrollTimeline({source:source,axis:'y'}),duration:'auto',fill:'both'}
    : {duration:1000000,iterations:window.motionKind==='unbounded'?Infinity:1,fill:'both'};
  window.attachmentMotion=attachment.animate(
    [{transform:'translateY(0px)'},{transform:'translateY(-300px)'}],options);
  if(window.motionKind==='stalled')attachmentMotion.playbackRate=0;
});</script></body>""")
    )
    paint(page)
    page.evaluate("kind=>window.motionKind=kind", motion)
    page.locator("#attach").click()
    assert page.evaluate("attachmentMotion.playState") == "running"
    judge_watches()
    assert take_browser_errors(page) == []
    before = page.locator("#field").bounding_box()
    page.evaluate("field.style.left='330px'")
    paint(page)
    after = page.locator("#field").bounding_box()
    assert after["x"] - before["x"] == 80
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field", by=[80, 0]))


@pytest.mark.parametrize(
    "creation,timeline,scale,property",
    [
        ("startup", "scroll", 1, "transform"),
        ("startup", "view", 1, "transform"),
        ("press", "scroll", 1, "transform"),
        ("startup", "scroll", 0.5, "transform"),
        ("startup", "scroll", 0.5, "top"),
        ("press", "document", 0.5, "transform"),
    ],
)
@pytest.mark.parametrize("local_motion", [False, True])
def test_native_attachment_keeps_only_its_measured_displacement(
    browser, creation, timeline, scale, property, local_motion
):
    """Native effects retain viewport travel without owning their field's own move."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body><button id="attach">Attach moving surface</button>
<div id="source" style="height:80px;width:200px;overflow:auto"><div style="height:400px">Scroll source</div></div>
<div style="position:absolute;left:0;top:0;transform:scale(HOLDER_SCALE);transform-origin:0 0">
<div id="attachment" style="position:absolute;left:250px;top:130px;zoom:TARGET_ZOOM"><textarea id="field"></textarea></div></div>
<svg id="evidence" aria-hidden="true" style="position:absolute;left:0;top:400px;width:300px;height:30px;background:gray"></svg>
<script>function attachMotion(){
  const timeline=TIMELINE;
  const from=timeline instanceof ViewTimeline ? timeline.startOffset.value : 0;
  const to=timeline instanceof ViewTimeline ? timeline.endOffset.value : 320;
  const frames='PROPERTY'==='top'
    ? [{top:`${130-from}px`},{top:`${130-to}px`}]
    : [{transform:`translateY(${-from}px)`},{transform:`translateY(${-to}px)`}];
  window.attachmentMotion=attachment.animate(
    frames,
    {timeline:timeline,duration:timeline===document.timeline?32000000:'auto',fill:'both'});
  if(timeline===document.timeline)attachmentMotion.playbackRate=0;
}
attach.addEventListener('click',attachMotion);
STARTUP</script></body>""".replace(
                "STARTUP", "attachMotion();" if creation == "startup" else ""
            )
            .replace("HOLDER_SCALE", str(scale if property == "transform" else 1))
            .replace("TARGET_ZOOM", str(scale if property == "top" else 1))
            .replace("PROPERTY", property)
            .replace(
                "TIMELINE",
                "new ViewTimeline({subject:source.firstElementChild,axis:'y'})"
                if timeline == "view"
                else "document.timeline"
                if timeline == "document"
                else "new ScrollTimeline({source:source,axis:'y'})",
            )
        )
    )
    paint(page)
    if creation == "press":
        page.locator("#attach").click()
    assert page.evaluate("attachmentMotion.playState") == "running"
    judge_watches()
    assert take_browser_errors(page) == []
    before = page.locator("#field").bounding_box()
    page.evaluate(
        """({carry,scale,timeline})=>{
          source.scrollTop=20;
          if(timeline==='document')attachmentMotion.currentTime+=2000000;
          if(carry){if(scale===1)field.style.marginLeft='80px';else field.style.marginTop='-20px'}
          evidence.style.left='20px';
        }""",
        {"carry": local_motion, "scale": scale, "timeline": timeline},
    )
    paint(page)
    after = page.locator("#field").bounding_box()
    assert page.evaluate("source.scrollTop") == 20
    assert after["y"] - before["y"] == pytest.approx(
        -20 * scale * (2 if local_motion and scale != 1 else 1), abs=0.5
    )
    assert after["x"] - before["x"] == (80 if local_motion and scale == 1 else 0)
    judge_watches()
    if local_motion:
        errors = consume_browser_errors(page, moved_within("textarea#field"))
        evidence = shift_evidence(errors[0])
        assert any(
            term["branch"]
            == ("animation" if timeline == "document" else "scroll_animation")
            and term["owner"] == ["div#attachment"]
            and term["axis"] == "top"
            and term["amount"] < 0
            for comparison in evidence["comparisons"]
            for term in comparison["animation_terms"]
        ), evidence
    else:
        assert take_browser_errors(page) == []


@pytest.mark.parametrize(
    "change",
    ["rebase", "retarget", "range", "layout", "unscrolled", "faster", "sideways"],
)
def test_native_scroll_credit_requires_its_retained_translation_trajectory(
    browser, change
):
    """Uniform placement rebases retain scroll; changed trajectories cannot borrow it."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body>
<div id="source" style="height:80px;width:200px;overflow:auto"><div style="height:400px">Scroll source</div></div>
<div id="attachment" style="position:absolute;left:250px;top:130px"><textarea id="field"></textarea></div>
<svg id="evidence" aria-hidden="true" style="position:absolute;left:0;top:400px;width:300px;height:30px;background:gray"></svg>
<script>
window.attachmentMotion=attachment.animate(
  [{transform:'translateY(0px)'},{transform:'END_TRANSLATION'}],
  {timeline:new ScrollTimeline({source:source,axis:'y'}),duration:'auto',fill:'both'});
</script></body>""".replace(
                "END_TRANSLATION",
                "translateX(-320px)"
                if change == "sideways"
                else "translateY(-640px)"
                if change == "faster"
                else "translateY(-320px)",
            )
        )
    )
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []
    before = page.locator("#field").bounding_box()
    page.evaluate(
        """change=>{
      if(change!=='unscrolled')source.scrollTop=20;
      if(['rebase','retarget','unscrolled'].includes(change)){
        attachmentMotion.effect.setKeyframes([
          {transform:'translateY(20px)'},
          {transform:`translateY(${change==='retarget'?-280:-300}px)`}]);
        if(change!=='unscrolled')attachment.style.top='110px';
      }
      if(change==='range')attachmentMotion.rangeEnd='640px';
      if(change==='layout')source.firstElementChild.style.height='720px';
      evidence.style.left='20px';
    }""",
        change,
    )
    paint(page)
    after = page.locator("#field").bounding_box()
    assert after["y"] - before["y"] == pytest.approx(
        {
            "rebase": -20,
            "retarget": -18.75,
            "range": -10,
            "layout": -10,
            "unscrolled": 20,
            "faster": -40,
            "sideways": 0,
        }[change],
        abs=0.5,
    )
    assert after["x"] - before["x"] == pytest.approx(
        -20 if change == "sideways" else 0, abs=0.5
    )
    judge_watches()
    if change == "rebase":
        assert take_browser_errors(page) == []
    else:
        consume_browser_errors(page, moved_within("textarea#field"))


# Rows in a box that clips without scrolling, as a diff's file does, and a box among
# them that grows by script. Above the window, the root's scroll anchoring holds the rows
# where they stand, though Chrome measures them against the clipping box and reports
# them moved by the anchoring's amount. In view, the rows below it move.
CLIPPED = """<!doctype html><body style="margin:0">
<div style="overflow: clip">
  <div id="grows" style="height: 100px"></div>
  {rows}
</div>
<div style="height: 3000px"></div>"""


@pytest.mark.parametrize("where", ["above the window", "in view"])
def test_a_row_moved_only_where_its_box_moves_on_screen(browser, where):
    rows = "".join(
        f'<div id="r{n}" style="height: 15px">Row {n}</div>' for n in range(60)
    )
    page = browser.new_page()
    page.goto("data:text/html," + quote(CLIPPED.format(rows=rows)))
    if where == "above the window":
        page.evaluate("scrollTo(0, document.getElementById('r8').offsetTop)")
    page.evaluate(PAINTED)
    page.evaluate("document.getElementById('grows').style.height = '300px'")
    judge_watches()
    if where == "in view":
        consume_browser_errors(page, {"code": "moved-without-input", "by": [0, 200]})


# A frame nested in the page, whose button grows a box above a paragraph in that frame.
NESTED = """<!doctype html><body style="margin:0">
<div id="above"></div><p id="below">Below.</p>
<button id="grow" onclick="document.getElementById('above').style.height = '40px'">
  Grow</button>"""


def test_a_press_in_a_nested_frame_is_input(browser):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f'<iframe src="data:text/html,{quote(NESTED)}"></iframe>')
    )
    page.frame_locator("iframe").locator("#grow").click()
    judge_watches()


def test_a_press_in_the_page_holding_a_frame_is_input_to_it(browser):
    page = browser.new_page()
    child = '<div id="above"></div><p id="below">Below.</p>'
    page.goto(
        "data:text/html,"
        + quote(
            f"<iframe srcdoc='{child}'></iframe><button id='grow' onclick=\""
            "frames[0].document.getElementById('above').style.height = '40px'"
            '">Grow</button>'
        )
    )
    page.locator("#grow").click()
    judge_watches()


# A control a gesture is made on, below a box and above room to scroll into. Its press
# or its `x` key does what the page's `data-how` says: scroll the window 9px; grow the
# box above it 60px and scroll by as much, holding it still; grow the box 40px and
# scroll 31px, taking back part of that; announce a command that travels and scroll
# 9px; add a history entry, or rename the one it is on, and scroll 9px; scroll 9px for
# a key the page leaves to the browser; or scroll by nothing while a frame loop no
# input began scrolls 9px within the gesture's rendering, as a test's script may.
AIMED = """<!doctype html><body style="margin:0">
<div style="height: 100px"></div><div id="above"></div>
<button id="control">Control</button><div style="height: 3000px"></div>
<script>
  const above = document.getElementById("above");
  let passive = false;
  const loop = () => {
    if (passive) scrollBy(0, 9);
    passive = false;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  const act = () => {
    const how = document.body.dataset.how;
    if (how === "travels")
      document.dispatchEvent(
        new CustomEvent("lf-command-invoked", { detail: { travels: true } }),
      );
    if (how === "adds an entry") history.pushState(null, "", "#elsewhere");
    if (how === "renames its entry") history.replaceState(null, "", "#renamed");
    if (how === "holds") above.style.height = "60px";
    if (how === "takes back") above.style.height = "40px";
    passive = how === "passive";
    scrollBy(0, { holds: 60, "takes back": 31, passive: 0 }[how] ?? 9);
  };
  control.addEventListener("click", act);
  control.addEventListener("keydown", (event) => {
    if (event.key !== "x") return;
    if (document.body.dataset.how !== "native") event.preventDefault();
    act();
  });
</script>"""


@pytest.mark.parametrize(
    ("how", "gesture"),
    [
        ("scrolls", "press"),
        ("scrolls", "key"),
        ("holds", "press"),
        ("takes back", "press"),
        ("travels", "key"),
        ("adds an entry", "press"),
        ("renames its entry", "press"),
        ("native", "key"),
        ("passive", "press"),
    ],
)
def test_a_scroll_during_a_gesture_may_not_carry_its_control(browser, how, gesture):
    """Only a gesture that takes the user somewhere, by a command that declares it or
    the history entry it adds, may scroll the control it was made on across the screen
    (`shift_watch.js`, "Scrolls a gesture makes"). Layout coordinates remove scrolling,
    so a watch comparing the scrolled control's page position with itself would find
    nothing."""
    page = browser.new_page()
    # Served from an origin, which a data: URL lacks, so it has a history to write.
    page.route(
        "http://aimed.test/",
        lambda route: route.fulfill(body=AIMED, content_type="text/html"),
    )
    page.goto("http://aimed.test/")
    paint(page)
    page.evaluate("how => { document.body.dataset.how = how; }", how)
    if gesture == "press":
        page.locator("#control").click()
    else:
        page.locator("#control").focus()
        page.keyboard.press("x")
    page.wait_for_function("scrollY > 0")
    paint(page)
    judge_watches()
    if how == "passive":
        # The gesture's own scroll moves nothing, which is this case's point and a
        # scroll write the write watch reports.
        consume_browser_errors(
            page, {"code": "unmoved-scroll", "node": ["html"], "how": "scrollBy"}
        )
    if how in ("scrolls", "renames its entry"):
        consume_browser_errors(
            page,
            {
                "code": "gesture-scrolled",
                "node": ["button#control"],
                "input": "click" if gesture == "press" else "keydown x",
                "by": [0, -9],
            },
        )


# A tab 40px past what its strip shows, the strip's 10px scroll-padding included: its
# press scrolls the strip by what `data-by` says.
STRIP = """<!doctype html><body style="margin:0">
<div id="strip" style="width:200px;overflow-x:auto;white-space:nowrap;
  scroll-padding:0 10px;margin:20px"><span style="display:inline-block;width:170px"
  ></span><button id="tab"
  style="width:60px;box-sizing:border-box">Tab</button><span
  style="display:inline-block;width:400px"></span></div>
<script>
  tab.addEventListener("click", () => strip.scrollBy(+document.body.dataset.by, 0));
</script>"""


@pytest.mark.parametrize(("by", "found"), [(40, False), (80, True)])
def test_a_press_may_bring_its_control_whole_into_its_scroller(browser, by, found):
    """A scroll may bring the control a press lands on whole into the scroller that
    showed only part of it, as the browser's own focus does, and no further
    (`shift_watch.js`, "Scrolls a gesture makes")."""
    page = browser.new_page()
    page.goto("data:text/html," + quote(STRIP))
    paint(page)
    page.evaluate("by => { document.body.dataset.by = by; }", str(by))
    # Press the part the strip shows; a locator's click would scroll the tab in first.
    strip = page.locator("#strip").bounding_box()
    page.mouse.click(strip["x"] + 190, strip["y"] + strip["height"] / 2)
    page.wait_for_function("strip.scrollLeft > 0")
    paint(page)
    judge_watches()
    if found:
        consume_browser_errors(
            page,
            {"code": "gesture-scrolled", "node": ["button#tab"], "by": [-by, 0]},
        )


# The strip's first tab, scrolled 14px under the strip's 30px start padding, as a strip
# stands just short of its start with its edge press over the tab: its press scrolls
# the strip by what `data-by` says, back to the start where the padding can't be
# cleared.
CLAMPED = """<!doctype html><body style="margin:0">
<div id="strip" style="width:200px;overflow-x:auto;white-space:nowrap;
  scroll-padding:0 30px;margin:20px"><button id="tab"
  style="width:60px;box-sizing:border-box">Tab</button><span
  style="display:inline-block;width:400px"></span></div>
<script>
  strip.scrollLeft = 14;
  tab.addEventListener("click", () => strip.scrollBy(+document.body.dataset.by, 0));
</script>"""


@pytest.mark.parametrize(("by", "found"), [(-14, False), (20, True)])
def test_a_press_may_bring_its_control_to_its_scrollers_start(browser, by, found):
    """A scroller's padding bounds no reveal on a side it has reached the end of: a
    press bringing a tab back to the strip's start shows it as far as any scroll can,
    though the start padding still covers it, while a scroll carrying it further under
    the padding is still the gesture's (`shift_watch.js`, "Scrolls a gesture makes")."""
    page = browser.new_page()
    page.goto("data:text/html," + quote(CLAMPED))
    paint(page)
    page.evaluate("by => { document.body.dataset.by = by; }", str(by))
    # Press the part the strip shows; a locator's click would scroll the tab in first.
    strip = page.locator("#strip").bounding_box()
    page.mouse.click(strip["x"] + 40, strip["y"] + strip["height"] / 2)
    page.wait_for_function(f"strip.scrollLeft === {14 + by}")
    paint(page)
    judge_watches()
    if found:
        consume_browser_errors(
            page,
            {"code": "gesture-scrolled", "node": ["button#tab"], "by": [-by, 0]},
        )


def test_editor_caret_navigation_may_scroll_but_an_edit_may_not(browser, serve):
    """Editors implement the platform's caret keys themselves, preventing their
    defaults. Their navigation may scroll, while an ordinary edit still holds aim."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Editor navigation",
                '<div id="port" style="height:180px;overflow:auto">'
                '<div id="editor" contenteditable="true" style="height:3000px">Words</div>'
                "</div>",
            )
        ),
    )
    page.locator("#editor").focus()
    page.evaluate("""() => {
      document.getElementById('editor').addEventListener('keydown', event => {
        event.preventDefault();
        document.getElementById('port').scrollBy(0, 9);
      });
    }""")
    page.keyboard.press("PageDown")
    rendered(page)
    assert page.locator("#port").evaluate("port => port.scrollTop") == 9
    judge_watches()
    assert not take_browser_errors(page)

    page.keyboard.press("x")
    rendered(page)
    judge_watches()
    consume_browser_errors(page, {"code": "gesture-scrolled", "input": "keydown x"})


def test_disposing_a_frame_releases_parent_input_without_unwatching_its_sibling(
    browser, serve
):
    """Removed documents stop reading parent edits; live siblings retain their sensor."""
    child = """<div id="above"></div><p id="below">Below.</p><script>
      const owner = parent, id = frameElement.id;
      lfInputWork.subscribeEdits(() => owner.editCounts[id]++);
    </script>"""
    embedded = escape(child, quote=True)
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Frame lifetime",
                '<script type="module">window.editCounts = {gone: 0, live: 0};</script>'
                f'<iframe id="gone" srcdoc="{embedded}"></iframe>'
                f'<iframe id="live" srcdoc="{embedded}"></iframe>'
                '<textarea id="field"></textarea>'
                "<button onclick=\"document.getElementById('gone').remove()\">Remove</button>",
            )
        ),
    )
    expect(page.frame_locator("#gone").locator("#below")).to_be_visible()
    expect(page.frame_locator("#live").locator("#below")).to_be_visible()
    page.locator("#field").fill("Before disposal.")
    before = page.evaluate("editCounts")
    assert before["gone"] > 0 and before["live"] > 0
    page.get_by_role("button", name="Remove", exact=True).click()
    expect(page.locator("#gone")).to_have_count(0)
    page.locator("#field").fill("Still editing.")
    judge_watches()
    after = page.evaluate("editCounts")
    assert after["gone"] == before["gone"]
    assert after["live"] > before["live"]

    # Input attribution must still reach a sibling. Its passive shift must also
    # remain visible; dropping every child subscription would conceal that fault.
    live = page.frame_locator("#live").locator("#above")
    live.evaluate("element => { element.style.height = '40px'; }")
    judge_watches()
    consume_browser_errors(
        page, {"code": "moved-without-input", "node": ["#text", "p#below"]}
    )


@pytest.mark.parametrize(
    "fault, protected",
    [
        ("growth", None),
        ("words", "span#words"),
        ("action", "button#action"),
        ("words-hidden", "span#words"),
        ("action-hidden", "button#action"),
    ],
)
def test_reading_and_controls_keep_their_place_inside_a_stationary_parent(
    browser, fault, protected
):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<div style="width:300px;height:150px;position:relative">
  <span id="words" style="position:absolute;left:10px;top:10px">Read these words.</span>
  <button id="action" style="position:absolute;left:10px;top:50px">Act</button>
  <div id="free" style="position:absolute;left:100px;bottom:0;width:50px;height:20px;background:gray"></div>
</div></body>""")
    )
    page.evaluate(PAINTED)
    page.evaluate(
        """fault => {
      if (fault === 'growth') document.querySelector('#free').style.height = '50px';
      else document.getElementById(fault.split('-')[0]).style.left = '30px';
    }""",
        fault,
    )
    page.evaluate(PAINTED)
    if fault.endswith("-hidden"):
        page.locator("#" + fault.split("-")[0]).evaluate(
            "node => node.style.visibility = 'hidden'"
        )
    judge_watches()
    if protected:
        consume_browser_errors(page, moved_within(protected))


def test_an_unpainted_roundtrip_keeps_the_visible_control_in_place(browser):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body>
<button id="action" style="position:absolute;left:10px;top:50px">Act</button></body>""")
    )
    page.evaluate(PAINTED)
    page.evaluate("""() => {
      const action = document.querySelector('#action');
      const box = action.getBoundingClientRect;
      action.getBoundingClientRect = function() {
        action.getBoundingClientRect = box;
        action.style.left = '30px';
        const transient = box.call(action);
        action.style.left = '10px';
        return transient;
      };
    }""")
    page.evaluate(PAINTED)
    judge_watches()


@pytest.mark.parametrize("axis", [None, "left", "top"])
def test_scrolling_a_sticky_owner_does_not_credit_its_controls_local_motion(
    chromium_browser, axis
):
    """A control's own move in the frame its sticky owner's scroller scrolls still
    fails. A move in a frame that scrolls stands only on Chrome's report of painting it
    (`shift_watch.js`, "Runs of motion"), which Firefox doesn't give, so the test runs
    in Chromium."""
    page = chromium_browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<div id="scroller" style="height:300px;overflow:auto;width:400px">
  <div style="height:50px"></div>
  <header style="position:sticky;top:0;height:50px">
    <button id="action" style="position:absolute;left:10px;top:10px">Act</button>
  </header>
  <div style="height:700px">Following reading</div>
</div></body>""")
    )
    page.evaluate("document.querySelector('#scroller').scrollTop = 70")
    page.evaluate(PAINTED)
    page.evaluate(
        """axis => {
      document.querySelector('#scroller').scrollTop = 76;
      if (axis) document.querySelector('#action').style[axis] = '30px';
    }""",
        axis,
    )
    page.evaluate(PAINTED)
    judge_watches()
    if axis:
        consume_browser_errors(page, moved_within("button#action"))


def test_typing_keeps_its_field_when_chrome_reports_only_larger_sources(browser):
    rows = "".join(
        f'<div style="position:absolute;left:10px;top:{100 + i * 80}px;'
        f'width:400px;height:60px;background:gray" data-large>Source {i}</div>'
        for i in range(6)
    )
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0">
<textarea id="field" style="position:absolute;left:10px;top:10px;width:40px;height:12px;font:8px monospace;padding:0"></textarea>"""
            + rows
            + """<script>field.addEventListener('beforeinput', () => {
          for (const node of document.querySelectorAll('[data-large]')) node.style.left = '80px';
          field.style.left = '16px';
        });</script></body>"""
        )
    )
    paint(page)
    page.locator("#field").fill("a")
    page.screenshot()
    judge_watches()
    consume_browser_errors(
        page,
        {
            "code": "typing-moved",
            "field": ["textarea#field"],
            "node": ["textarea#field"],
        },
    )


@pytest.mark.parametrize("subject", ["button", "span"])
def test_a_retained_landmark_keeps_its_pose_when_a_new_sticky_owner_adopts_it(
    browser, subject
):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="margin:0">
<{subject} id="action" style="position:absolute;left:10px;top:10px">Act</{subject}>
<p id="other" style="position:absolute;left:10px;top:150px">Following reading</p></body>""")
    )
    page.evaluate(PAINTED)
    page.evaluate("""() => {
      const owner = document.createElement('header');
      owner.style.cssText = 'position:sticky;top:0;margin-left:40px;width:200px;height:100px';
      owner.append(document.querySelector('#action'));
      document.body.append(owner);
      // Chrome treats the reparented control as inserted; another changed reading
      // admits this painted frame, whose retained landmarks still need their history.
      document.querySelector('#other').style.left = '30px';
    }""")
    page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    assert any(within(error.values["node"], f"{subject}#action") for error in errors), (
        errors
    )
    assert {error.code for error in errors} == {"moved-without-input"}, errors


@pytest.mark.parametrize("decoration", ["aria-hidden", "presentation", None])
def test_decorative_media_is_not_an_independent_reading_landmark(browser, decoration):
    declaration = 'aria-hidden="true"' if decoration == "aria-hidden" else ""
    role = 'role="presentation"' if decoration == "presentation" else ""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="margin:0">
<p>Stationary reading.</p>
<div {declaration}>
  <svg id="picture" {role} style="position:absolute;left:10px;top:100px;width:100px;height:60px">
    <rect width="100" height="60" fill="blue" />
  </svg>
</div></body>""")
    )
    page.evaluate(PAINTED)
    page.locator("#picture").evaluate("node => node.style.left = '30px'")
    page.evaluate(PAINTED)
    judge_watches()
    if decoration is None:
        consume_browser_errors(page, moved_within("svg#picture"))


def test_a_wheel_gesture_does_not_own_later_passive_carry(browser):
    page = field_page(browser)
    page.evaluate("""() => addEventListener('wheel', () => {
      document.querySelector('#above').style.height = '20px';
    }, {once:true})""")
    page.mouse.wheel(0, 100)
    page.wait_for_function("document.querySelector('#above').style.height === '20px'")
    paint(page)
    judge_watches()
    page.evaluate(PAINTED)
    page.evaluate("document.querySelector('#above').style.height = '40px'")
    page.screenshot()
    judge_watches()
    consume_browser_errors(page, moved_within("textarea#field"))


def test_native_modality_keeps_its_exposed_controls_in_place(browser, serve):
    """Only the top modal's controls are exposed, whichever dialog opened last: under
    each opening order each control moves in turn, and only the current one's move is
    reported. Each order names its controls afresh, since the watch reports a message
    once."""
    from render_harness import leaf_page, open_page

    page = open_page(
        browser,
        serve(
            leaf_page(
                "Native layers",
                """
<button id="background" style="position:absolute;left:10px;top:10px">Background</button>
<dialog id="first" style="width:250px;height:150px"><button style="position:absolute;left:10px;top:10px">First action</button></dialog>
<dialog id="second" style="width:250px;height:150px"><button style="position:absolute;left:10px;top:10px">Second action</button></dialog>
""",
            )
        ),
    )
    for order, reverse in enumerate((False, True)):
        page.evaluate(
            """([reverse, order]) => {
          const dialogs = [document.querySelector('#first'), document.querySelector('#second')];
          for (const dialog of dialogs) dialog.close();
          if (reverse) dialogs.reverse();
          dialogs[0].showModal(); dialogs[1].showModal();
          dialogs[0].querySelector('button').id = `older-${order}`;
          dialogs[1].querySelector('button').id = `current-${order}`;
        }""",
            [reverse, order],
        )
        page.screenshot()
        judge_watches()
        assert take_browser_errors(page) == [], reverse
        for subject in ("background", f"older-{order}", f"current-{order}"):
            page.locator("#" + subject).evaluate(
                "node => node.style.left = `${parseFloat(node.style.left) + 20}px`"
            )
            page.screenshot()
            judge_watches()
            if subject.startswith("current"):
                consume_browser_errors(page, moved_within(f"button#{subject}"))
            else:
                assert take_browser_errors(page) == [], (reverse, subject)


@pytest.mark.parametrize("sticky", [False, True])
@pytest.mark.parametrize("carry", [False, True])
@pytest.mark.parametrize("slotted", [False, True])
def test_typing_keeps_native_scroll_ownership_without_crediting_local_carry(
    browser, sticky, carry, slotted
):
    position = "position:sticky;top:0" if sticky else ""
    reading = f"""<div style="height:150px"></div>
<header style="{position};height:50px">
<textarea id="field" style="position:relative;top:0;display:block" rows="1"></textarea>
</header><div style="height:700px">Following reading</div>"""
    if slotted:
        reading = f"""<div id="host"><section slot="reading">{reading}</section></div>
<script>host.attachShadow({{mode:'open'}}).innerHTML =
  '<div id="scroller" style="height:300px;overflow:auto;width:400px"><slot name="reading"></slot></div>';
const scroller=host.shadowRoot.getElementById('scroller');</script>"""
    else:
        reading = f'<div id="scroller" style="height:300px;overflow:auto;width:400px">{reading}</div>'
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="margin:0">
{reading}
<p id="evidence" style="position:absolute;left:10px;top:400px">Painted source</p>
<script>field.addEventListener('beforeinput', () => {{
  scroller.scrollTop += 6;
  evidence.style.left = "30px";
  {'field.style.top = "20px";' if carry else ""}
}})</script></body>""")
    )
    page.evaluate("amount => scroller.scrollTop = amount", 170 if sticky else 100)
    page.screenshot()
    page.locator("#field").fill("a")
    page.screenshot()
    judge_watches()
    if carry:
        errors = consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["textarea#field"],
                "node": ["textarea#field"],
            },
        )
        evidence = shift_evidence(errors[0])
        if sticky:
            assert any(
                term["branch"] == "sticky_scroll"
                and term["axis"] == "top"
                and any(
                    source["after"]["top"] - source["before"]["top"] == 6
                    for source in term["inputs"]["sources"]
                )
                for comparison in evidence["comparisons"]
                for term in comparison["scroll_terms"]
            ), evidence


@pytest.mark.parametrize("carry", [False, True])
def test_typing_root_scroll_keeps_a_fixed_field_but_not_its_local_carry(browser, carry):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="height:2000px;margin:0">
<textarea id="field" style="position:fixed;left:10px;top:10px" rows="1"></textarea>
<p id="evidence" style="position:fixed;left:10px;top:200px">Painted source</p>
<script>field.addEventListener('beforeinput', () => {{
  scrollBy(0,20);
  evidence.style.left = "30px";
  {'field.style.left = "30px";' if carry else ""}
}})</script></body>""")
    )
    page.evaluate("scrollTo(0,100)")
    page.screenshot()
    before = page.locator("#field").bounding_box()
    page.locator("#field").fill("a")
    page.screenshot()
    assert page.evaluate("scrollY") == 120
    if not carry:
        assert page.locator("#field").bounding_box() == before
    judge_watches()
    if carry:
        consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["textarea#field"],
                "node": ["textarea#field"],
            },
        )


# The clean case runs under each declaration; each fault runs under one, since where
# the insets are written changes how the credit is found, not what an extra move is.
# A popover shown with its anchor as `source` is anchored with no name, its insets an
# offset from a custom property under a rule leaving them `auto` and a guard rolling
# every property back, as Leaf's preview is. An offset summed from several terms, as a
# heading's link centers on its first line, follows its anchor as a single one does.
# Rules disagreeing need the insets in rules, and an important rule over an inline
# inset needs the inset inline. A transform above the scroller changes the geometry of
# a credit, so it runs on the cases that move something, and not on those about which
# declaration is in force, which the cascade settles whatever the transform.
TURNED = "scale(.8) rotate(10deg)"
ANCHOR_SCROLL_CASES = [
    ("", "inline", "none"),
    ("", "inline", TURNED),
    ("", "fallbacks", "none"),
    ("", "offset_sum", "none"),
    ("anchor_y", "offset_sum", "none"),
    ("", "logical", "none"),
    ("portal_y", "logical", "none"),
    ("", "scoped_rule", "none"),
    ("portal_x", "inline", "none"),
    ("portal_x", "inline", TURNED),
    ("portal_y", "scoped_rule", "none"),
    ("portal_y", "scoped_rule", TURNED),
    ("anchor_x", "scoped_rule", "none"),
    ("anchor_x", "scoped_rule", TURNED),
    ("anchor_y", "inline", "none"),
    ("anchor_y", "inline", TURNED),
    ("declared_unused", "inline", "none"),
    ("rule_unused", "scoped_rule", "none"),
    ("important_rule", "inline", "none"),
    ("important_rule", "logical", "none"),
    ("important_logical_rule", "inline", "none"),
    ("", "implicit", "none"),
    ("offset_y", "implicit", "none"),
]


@pytest.mark.parametrize("fault, declared, transform", ANCHOR_SCROLL_CASES)
def test_native_anchor_scroll_retains_local_motion_proof(
    browser, fault, declared, transform
):
    """A portal following its anchor's scroll is credited whether its insets are
    written inline, with or without a fallback, or stated in its tree's stylesheet, and
    whether its anchor's name is unique or repeated under `anchor-scope`, and whether
    they are physical or logical insets; moving either
    independently still fails.
    A direct anchor inset that a more specific rule overrides credits nothing, even
    where a later rule in sheet order states it, and neither does an inline one an
    important rule overrides, though one of the two is physical and the other logical.
    A popover's implicit anchor, the `source` it was shown with, is credited the same
    way, and a script changing the offset its insets add still fails."""
    field_style = "position:fixed;position-anchor:--target;left:calc(anchor(left) + 100px);top:calc(anchor(top) + 10px)"
    if fault == "declared_unused":
        field_style = "position:fixed;position-anchor:--target;left:100px;top:50px"
    if declared == "fallbacks":
        # Floating placement's form, the fallback a far edge's written back from 100%.
        field_style = "position:fixed;position-anchor:--target;left:calc(anchor(left, 8px) + 100px);top:calc(anchor(top, calc(100% - 300px)) + 10px)"
    if declared == "offset_sum":
        field_style = "position:fixed;position-anchor:--target;--a:80px;--b:120px;left:calc(anchor(left) + var(--a) + (var(--b) - var(--a)) / 2);top:calc(anchor(top, -9999px) + var(--a) - var(--b) + 50px)"
    if declared == "logical":
        # Thread controls' form: logical insets, which a horizontal page maps to its
        # left and top.
        field_style = "position:fixed;position-anchor:--target;inset-inline-start:calc(anchor(left) + 100px);inset-block-start:calc(anchor(top) + 10px)"
    sheet, scope, decoy = "", "", ""
    if declared == "scoped_rule":
        sheet = f"<style>#field {{ {field_style} }}</style>"
        field_style = ""
        scope = "anchor-scope:--target"
        decoy = '<div style="anchor-scope:--target"><div style="anchor-name:--target">Another</div></div>'
    if declared == "implicit":
        # Under a guard rolling every property back first, as Leaf's chrome guard does.
        sheet = (
            "<style>#field { all:revert-layer }"
            "#field { position:fixed;inset:auto;margin:0;position-anchor:auto }"
            "#field.f { left:calc(anchor(left) + var(--x));top:calc(anchor(top) + var(--y)) }"
            "</style>"
        )
        field_style = "--x:100px;--y:10px"
    if fault == "important_rule":
        # The inline inset stays anchored; the important rule holds the field still,
        # whether the inline inset names the side it sets or its logical alias.
        sheet = "<style>#field { top:50px !important }</style>"
    if fault == "important_logical_rule":
        sheet = "<style>#field { inset-block-start:50px !important }</style>"
    if fault == "rule_unused":
        # The id's static inset wins on specificity; the anchored rule comes last.
        sheet = """<style>#field { position:fixed;position-anchor:--target;left:100px;top:50px }
.down #field { top:30px }
.f { left:calc(anchor(left) + 100px);top:calc(anchor(top) + 10px) }</style>"""
    change = {
        "": "",
        "portal_x": 'field.style.left="calc(anchor(left) + 110px)"',
        "portal_y": 'field.style.top="calc(anchor(top) + 20px)"',
        "anchor_x": 'target.style.marginLeft="10px"',
        "anchor_y": 'target.style.marginTop="70px"',
        "declared_unused": 'field.style.top="40px"',
        "rule_unused": 'document.body.classList.add("down")',
        "important_rule": 'field.style.marginTop="-20px"',
        "important_logical_rule": 'field.style.marginTop="-20px"',
        "offset_y": 'field.style.setProperty("--y","20px")',
    }[fault]
    classed = fault == "rule_unused" or declared == "implicit"
    name = "textarea#field.f" if classed else "textarea#field"
    shown = "field.showPopover({source: target})" if declared == "implicit" else ""
    page = browser.new_page()
    if transform != "none":
        # The field follows its anchor through the transform only where `anchor()`
        # reads the transformed box (browser/browser-support.md, "An anchor's
        # transforms in Firefox").
        chromium_alone(page, "anchor() follows its anchor's transformed box")
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html>{sheet}<body style="margin:0"><div style="{scope}">
<div style="transform:{transform};transform-origin:left top">
<div id="scroller" style="height:140px;width:300px;overflow:auto">
<div style="width:600px;height:300px"><div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">The target</div></div></div></div>
<textarea id="field" class="{"f" if classed else ""}" style="{field_style}" {"popover=manual" if shown else ""}></textarea></div>{decoy}
<p id="evidence" style="position:absolute;left:10px;top:400px">Independent painted source</p>
<script>{shown};field.addEventListener('beforeinput',()=>{{scroller.scrollLeft+=20;scroller.scrollTop+=20;evidence.style.left='30px';{change}}})</script></body>""")
    )
    # Chrome moves the field after its anchor's scroll a frame late. The watch
    # credits that catch-up to the scroll only from a pose taken before the scroll.
    # A scroll that lands before the watch's first frame leaves it none, and Chrome
    # reports the catch-up as a layout shift of the field. The watch's frame callback
    # runs ahead of any the page registers, so a painted frame here gives it that pose.
    paint(page)
    page.evaluate("scroller.scrollLeft=20;scroller.scrollTop=20")
    paint(page)
    before = page.locator("#field").bounding_box()
    page.locator("#field").fill("a")
    page.screenshot()
    page.evaluate(PAINTED)
    after = page.locator("#field").bounding_box()
    assert page.evaluate("[scroller.scrollLeft,scroller.scrollTop]") == [40, 40]
    assert before != after
    judge_watches()
    errors = take_browser_errors(page)
    if fault:
        assert names_move(errors, name, typing_in=name), (
            fault,
            before,
            after,
            errors,
        )
    else:
        assert errors == [], (before, after, errors)


# A row in a carrier anchored to words the document scrolls, as Leaf's margin carries a
# row whose target scrolls in a box short of the document. As margin-layout.js does,
# `place` writes the carrier at the window's origin as it measures the anchor, and the
# row level with the anchor's top, `by` pixels lower.
CARRIED_ROW = """<!doctype html><body style="margin:0;height:3000px">
<p id="anchor" style="position:absolute;top:1000px;left:40px;width:200px;margin:0;anchor-name:--words">Words the row marks</p>
<div id="carrier" style="position:fixed;position-anchor:--words;left:0;top:0;width:0;height:0;display:grid;grid-template:0px/0px;position-visibility:always">
<button id="row" style="grid-area:1/1;align-self:start;justify-self:start;margin-left:260px">Row</button></div>
<script>function place(by = 0) {
  const at = anchor.getBoundingClientRect().top;
  carrier.style.top = `calc(anchor(top) - ${at}px)`;
  row.style.marginTop = `${at + by}px`;
}
scrollTo(0, 600);
place();</script>"""
# The same row, its words in a shadow tree that a document `::part()` rule names,
# as the runtime names a widget's box from the document (dom/css-anchors.js).
CARRIED_ROW_IN_PART = CARRIED_ROW.replace(
    '<p id="anchor" style="position:absolute;top:1000px;left:40px;width:200px;margin:0;anchor-name:--words">Words the row marks</p>',
    """<style>::part(words){anchor-name:--words}</style><div id="host"></div>
<script>host.attachShadow({mode:'open'}).innerHTML = '<p part="words" style="position:absolute;top:1000px;left:40px;width:200px;margin:0">Words the row marks</p>';
var anchor = host.shadowRoot.firstElementChild;</script>""",
)
# The document's row and words, beside a shadow tree whose own style gives a box that
# exposes a part, for styling alone, a private anchor of the same name.
CARRIED_ROW_BESIDE_PRIVATE = CARRIED_ROW.replace(
    '<div id="carrier"',
    '''<div id="host"></div>
<script>host.attachShadow({mode:'open'}).innerHTML = '<style>p{anchor-name:--words}</style><p part="label">Private words</p>';</script>
<div id="carrier"''',
    1,
)
# The same row carried through an inner scroll box, whose wheel scroll moves its
# anchor one frame ahead of Chrome's anchor-positioned carrier. The pulse's transition
# keeps a run of motion going until the test finishes it.
CARRIED_ROW_IN_SCROLLER = """<!doctype html><body style="margin:0">
<div id="scroller" style="height:160px;width:300px;overflow:auto">
<div style="height:600px"><p id="anchor" style="margin-top:40px;anchor-name:--words">Words</p></div></div>
<div id="carrier" style="position:fixed;position-anchor:--words;left:0;top:0;width:0;height:0;display:grid;grid-template:0px/0px;position-visibility:always">
<button id="row" style="grid-area:1/1;align-self:start;justify-self:start;margin-left:320px">Row</button></div>
<div id="pulse" style="position:fixed;left:0;top:220px;width:10px;height:10px;transition:transform 1000s linear"></div>
<script>function place(by = 0) {
  const at = anchor.getBoundingClientRect().top;
  carrier.style.top = `calc(anchor(top) - ${at}px)`;
  row.style.marginTop = `${at + by}px`;
}
place();
scroller.scrollTop = 200;</script>"""


@pytest.mark.parametrize(
    ("scroll", "fault", "tree"),
    [
        ("step", "", "document"),
        ("step", "row", "document"),
        ("twice", "", "document"),
        ("twice", "row", "document"),
        ("smooth", "", "document"),
        ("smooth", "row", "document"),
        ("long_run", "", "scroller"),
        ("long_run", "row", "scroller"),
        ("late_callbacks", "", "scroller"),
        ("late_callbacks", "row", "scroller"),
        ("step", "", "part"),
        ("step", "row", "part"),
        ("twice", "", "part"),
        ("twice", "row", "part"),
        ("step", "", "private"),
        ("step", "row", "private"),
    ],
)
def test_a_carried_row_keeps_its_anchor_s_lagging_scroll(browser, scroll, fault, tree):
    """Chrome carries a box anchored to scrolled words a frame after the scroll, so a
    frame callback can read the words moved and the row not yet. A row its script places
    again in that frame, by the same offset from the words, a row whose words scroll
    again before it catches up, a row through a smooth scroll no input makes, and a
    carried row whose inner-scroller catch-up stays inside a multi-frame run past paint
    checkpoints, even when its frames' callbacks run late, are credited, whether the
    words stand in the document or in a shadow tree the document names through
    `::part()`, and beside a shadow tree's private anchor of the same name; a row placed
    elsewhere still fails."""
    page = browser.new_page()
    fixture = {
        "document": CARRIED_ROW,
        "scroller": CARRIED_ROW_IN_SCROLLER,
        "part": CARRIED_ROW_IN_PART,
        "private": CARRIED_ROW_BESIDE_PRIVATE,
    }[tree]
    page.goto("data:text/html," + quote(fixture))
    paint(page)
    paint(page)
    moved = "5" if fault else "0"
    if scroll == "step":
        page.evaluate(f"scrollBy(0, -9); place({moved})")
    elif scroll == "twice":
        # A second scroll from another script, as `scrollIntoView` and then `scrollBy`
        # make, in the task after the frame that carries the row to the first. A
        # user-blocking task posted from that frame's callbacks runs ahead of the
        # delivery of its painted shifts, so the watch's reading of that paint finds
        # the words moved by the second scroll and the row caught up to the first.
        page.evaluate(
            """by => new Promise((done) => {
              scrollBy(0, -9);
              place();
              requestAnimationFrame(() => scheduler.postTask(() => {
                scrollBy(0, -40);
                place(by);
                done();
              }, {priority: 'user-blocking'}));
            })""",
            int(moved),
        )
    elif scroll == "long_run":
        # A wheel scroll in an inner scroller leaves the carried row behind its anchor
        # on the input-owned frame (`run.from`), while a wheel-owned transition keeps
        # the subsequent non-input `run` open past paint checkpoints (`retire`);
        # retaining the frame before `run.from` preserves the one-frame lag credit.
        # The row moves on its own once the wheel's rendering has closed, which a
        # slow machine reaches later than any fixed delay, and the watch judges a
        # checkpoint before the test finishes the transition that holds the run open.
        page.evaluate(
            """() => scroller.addEventListener('wheel', () => {
              pulse.style.transform = 'translateX(40px)';
            }, {once: true})"""
        )
        page.mouse.move(50, 50)
        page.mouse.wheel(0, -200)
        page.wait_for_function(
            "() => pulse.getAnimations().length > 0 && !lfInputRenderingOpen()"
        )
        if fault:
            page.evaluate(f"place({moved})")
        judge_watches()
        page.evaluate(
            "() => { const [motion] = pulse.getAnimations(); motion.finish();"
            " return motion.finished; }"
        )
    elif scroll == "late_callbacks":
        # A busy page runs a frame's callbacks long after the frame's start, so the
        # frame before a run can have started before poses whose predecessors the watch
        # has already dropped. The scroller takes a pose, a checkpoint passes it, and a
        # run opens; the scroll then asks where the words stood before it.
        page.evaluate(
            """() => {
              const frame = lfWatchPlatform.frame;
              lfWatchPlatform.frame = (callback) =>
                frame((time) => callback(time - 1000));
            }"""
        )
        paint(page)
        page.evaluate("scroller.style.opacity = '.99'; lfShiftsJudged()")
        page.evaluate("lfShiftsJudged()")
        page.evaluate(
            """() => {
              scroller.style.opacity = '.98';
              pulse.style.transform = 'translateX(40px)';
              return lfShiftsJudged();
            }"""
        )
        page.evaluate(f"scroller.scrollBy(0, -180); place({moved})")
        paint(page)
        page.evaluate("pulse.getAnimations()[0].finish()")
    else:
        page.evaluate(
            """by => new Promise((done) => {
              addEventListener('scrollend', done, {once: true});
              scrollBy({top: -300, behavior: 'smooth'});
              setTimeout(() => place(by), 80);
            })""",
            int(moved),
        )
    paint(page)
    page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    if fault:
        assert names_move(errors, "button#row"), errors
    else:
        assert errors == [], errors


@pytest.mark.parametrize(
    "fault", ["", "passive", "finished", "local", "ancestor_x", "ancestor_y"]
)
def test_owned_animation_retains_local_motion_through_next_gesture(browser, fault):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<button id="open">Open</button><button id="other">Another gesture</button>
<div id="panel" style="margin-left:350px"><textarea id="field"></textarea><p>Retained reading</p></div>
<script>function move(){window.motion=panel.animate([{marginLeft:'350px'},{marginLeft:'0px'}],{duration:700,fill:'forwards'});motion.playbackRate=0;motion.currentTime=150}document.getElementById('open').addEventListener('click',move)</script>""")
    )
    paint(page)
    if fault == "passive":
        page.evaluate("move()")
    else:
        page.locator("#open").click()
    page.wait_for_function("window.motion && motion.playState === 'running'")
    if fault == "local":
        page.evaluate(
            "field.addEventListener('beforeinput',()=>field.style.marginLeft='10px')"
        )
    page.locator("#field").fill("Type during opening")
    page.locator("#other").click()
    page.evaluate(PAINTED)
    assert page.evaluate("motion.playState") == "running"
    if fault == "ancestor_x":
        page.evaluate("panel.style.position='relative';panel.style.left='80px'")
    if fault == "ancestor_y":
        page.evaluate("panel.style.marginTop='80px'")
    page.evaluate(
        "() => { motion.playbackRate = 1; motion.finish(); return motion.finished; }"
    )
    page.screenshot()
    page.evaluate(PAINTED)
    if fault == "finished":
        judge_watches()
        assert not take_browser_errors(page)
        page.evaluate("field.style.marginLeft='10px'")
        page.screenshot()
        page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    if fault:
        assert names_move(
            errors,
            "textarea#field",
            typing_in="textarea#field" if fault == "local" else None,
        ), errors
    else:
        assert not errors, errors


@pytest.mark.parametrize("begun", ["press", "script"])
@pytest.mark.parametrize(
    ("property", "moved"),
    [
        ("transform", "translateX(-600px)"),
        ("translate", "-600px 0"),
        ("translate", "-300% 0%"),
    ],
)
def test_a_pressed_transition_owns_its_travel_whichever_property_carries_it(
    browser, property, moved, begun
):
    """A press beginning a transition of a box's translation owns the travel it
    samples, by the transform or by the individual `translate` property, in pixels
    or in percentages of the box, as the floating panel's menu slides in. A later
    press moving the layout has that travel judged with its own rendering: credited
    where the press began it, and a move without input where a script did."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><body style="margin:0">
<button id="slide">Slide</button><button id="grow">Grow</button>
<div id="menu" style="margin-left:650px;width:200px;transition:{property} 3s linear"><button>Row</button><p>Menu reading</p></div>
<div id="room"></div><p>Below</p>
<script>function slideIn(){{window.from=menu.getBoundingClientRect().left;menu.style.{property}='{moved}'}}
slide.addEventListener('click',slideIn);
grow.addEventListener('click',()=>room.style.height='40px')</script>""")
    )
    paint(page)
    if begun == "press":
        page.locator("#slide").click()
    else:
        page.evaluate("slideIn()")
    page.wait_for_function("from - menu.getBoundingClientRect().left > 20")
    page.locator("#grow").click()
    page.evaluate(PAINTED)
    assert page.evaluate("menu.getAnimations()[0].playState") == "running"
    judge_watches()
    if begun == "press":
        assert take_browser_errors(page) == []
    else:
        consume_browser_errors(page, moved_within("div#menu"))


def test_registered_property_translation_credits_the_box_it_carries(browser):
    """A native animation can move translate through a registered property."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><style>
@property --slide { syntax: '<length>'; inherits: false; initial-value: 0px; }
</style><body style="margin:0">
<button id="start">Start</button>
<div id="panel" style="translate:var(--slide) 0px"><p>Reading</p></div>
<div id="room"></div><p id="below">Below</p>
<script>start.onclick=()=>{
  window.motion=panel.animate([{'--slide':'200px'},{'--slide':'0px'}], {duration:3000});
}</script></body>""")
    )
    paint(page)
    page.locator("#start").click()
    page.wait_for_function("panel.getBoundingClientRect().left < 180")
    assert page.evaluate("motion.playState") == "running"
    before = page.locator("#panel").bounding_box()["x"]
    page.evaluate("() => { room.style.height = '40px'; }")
    paint(page)
    assert before - page.locator("#panel").bounding_box()["x"] > 1
    judge_watches()
    errors = take_browser_errors(page)
    assert not names_move(errors, "div#panel"), errors
    assert names_move(errors, "p#below"), errors


@pytest.mark.parametrize("mode", ["static", "fallback"])
def test_unused_anchor_cannot_bank_an_earlier_scroll(browser, mode):
    page = browser.new_page()
    style = (
        "position:static;position-anchor:--target;top:calc(anchor(top) + 10px)"
        if mode == "static"
        else "position:fixed;position-anchor:--target;--fixed:200px;top:var(--fixed,calc(anchor(top) + 10px));left:0px"
    )
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0"><div id="scroller" style="height:140px;width:300px;overflow:auto"><div style="height:400px"><div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">Target</div></div></div><textarea id="field" style="FIELD_STYLE"></textarea><p id="evidence" style="position:absolute;left:10px;top:400px">Paint evidence</p></body>""".replace(
                "FIELD_STYLE", style
            )
        )
    )
    paint(page)
    before = page.locator("#field").bounding_box()
    page.evaluate("scroller.scrollTop=20")
    paint(page)
    assert page.locator("#field").bounding_box() == before
    change = "field.style.marginTop='-20px'"
    page.evaluate(
        "field.addEventListener('beforeinput',()=>{"
        + change
        + ";evidence.style.left='30px'})"
    )
    page.locator("#field").fill("a")
    page.screenshot()
    page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "textarea#field", typing_in="textarea#field"), (
        before,
        page.locator("#field").bounding_box(),
        errors,
    )


GESTURE_MOTION = """<!doctype html><body style="margin:0"><button id="open">Open</button><button id="other">Another gesture</button><div id="panel" style="margin-left:350px"><textarea id="field"></textarea><button id="control">Retained control</button><p>Retained reading</p></div><script>function slide(){window.motion=panel.animate([{transform:'translateX(-200px)'},{transform:'none'}],{duration:900,fill:'forwards'});motion.playbackRate=0;motion.currentTime=150}document.getElementById('open').addEventListener('click',slide)</script></body>"""


def gesture_motion_page(browser):
    page = browser.new_page()
    page.goto("data:text/html," + quote(GESTURE_MOTION))
    paint(page)
    return page


@pytest.mark.parametrize(
    "fault,finish",
    [
        ("", False),
        ("child", False),
        ("consumer", False),
        ("", True),
        ("child", True),
        ("underlying", True),
    ],
)
def test_a_direct_custom_property_translation_keeps_only_its_own_motion(
    browser, fault, finish
):
    """A native custom-property tween carries its directly bound translation. It
    cannot excuse an independent child move or replacement of that binding."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><style>
@property --travel { syntax: '<length>+'; inherits: false; initial-value: 0px 0px; }
</style><body style="margin:0"><button id="start">Start</button>
<div id="panel" style="margin-left:350px;translate:var(--travel)">
<button id="control">Retained control</button></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>start.onclick=()=>{
window.motion=panel.animate([{'--travel':'-200px 0px'},{'--travel':'0px 0px'}],
  {duration:1000,fill:'both'});
motion.pause();motion.currentTime=150;
}</script></body>""")
    )
    paint(page)
    page.locator("#start").click()
    paint(page)
    judge_watches()
    assert not take_browser_errors(page)
    page.evaluate(
        """({fault, finish}) => {
          if (fault === 'child') control.style.marginLeft = '55px';
          if (fault === 'consumer') panel.style.translate = '80px 0px';
          if (finish) {
            motion.finish();
            // Cleanup retires the temporary consumer before releasing the effect.
            panel.style.translate = fault === 'underlying' ? '80px 0px' : '';
            motion.cancel();
          }
          else motion.currentTime = 800;
          trigger.style.left = '40px';
        }""",
        {"fault": fault, "finish": finish},
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "p#trigger"), errors
    assert names_move(errors, "button#control") == bool(fault), errors
    if fault == "child":
        finding = next(
            error
            for error in errors
            if is_problem(error, moved_within("button#control"))
        )
        comparisons = shift_evidence(finding)["comparisons"]
        motions = [
            animation
            for comparison in comparisons
            for animation in comparison["animations"]
            if within(animation["target"], "div#panel")
        ]
        assert motions, comparisons
        assert any(
            motion["selected"]
            and "translate" in motion["properties"]
            and motion["before"]
            and motion["after"]
            and "translate" in motion["before"]["values"]
            and "translate" in motion["after"]["values"]
            for motion in motions
        ), motions


@pytest.mark.parametrize("ending", ["finish", "cancel"])
def test_a_replayed_animation_reports_no_ending_of_its_earlier_run(browser, ending):
    """Replaying an ended effect reuses its Animation. A finding during the replay
    reports the replay's beginning and no ending, never the earlier run's."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<button id="start">Start</button><button id="end">End</button>
<button id="replay">Replay</button>
<div id="panel" style="margin-left:350px">
<button id="control">Retained control</button></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>
const hold = () => { motion.pause(); motion.currentTime = 150; };
start.onclick = () => {
  window.motion = panel.animate([{translate:'-200px 0px'},{translate:'0px 0px'}],
    {duration:1000,fill:'both'});
  hold();
};
end.onclick = () => motion[end.dataset.how]();
replay.onclick = () => { motion.play(); hold(); };
</script></body>""")
    )
    page.locator("#end").evaluate("(end, how) => (end.dataset.how = how)", ending)
    paint(page)
    for control in ("#start", "#end", "#replay"):
        page.locator(control).click()
        paint(page)
    judge_watches()
    assert not take_browser_errors(page)
    page.evaluate(
        """() => {
          control.style.marginLeft = '55px';
          motion.currentTime = 800;
          trigger.style.left = '40px';
        }"""
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    finding = next(
        error for error in errors if is_problem(error, moved_within("button#control"))
    )
    motions = [
        animation
        for comparison in shift_evidence(finding)["comparisons"]
        for animation in comparison["animations"]
        if within(animation["target"], "div#panel")
    ]
    assert motions, finding
    assert all(
        motion["began"] is not None and motion["ended"] is None for motion in motions
    ), motions


def test_an_owned_animation_that_ended_unsampled_reports_no_ending(browser):
    """A press can retain a CSS animation before any frame samples it. If the
    animation is gone by the next sample, the finding still lists it, with neither
    a beginning nor an ending recorded."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><style>
@keyframes slide { from { translate: -200px 0px } to { translate: 0px 0px } }
.sliding { animation: slide 1s }
</style><body style="margin:0"><button id="start">Start</button>
<div id="panel" style="margin-left:350px">
<button id="control">Retained control</button></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>
start.onpointerup = () => panel.classList.add('sliding');
start.onclick = () => panel.classList.remove('sliding');
</script></body>""")
    )
    paint(page)
    page.locator("#start").click()
    # Move before a checkpoint retires the press's rendering, which keeps the
    # animation it retained.
    page.wait_for_function("!window.lfInputRenderingOpen()")
    page.evaluate(
        """() => {
          control.style.marginLeft = '55px';
          trigger.style.left = '40px';
        }"""
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    finding = next(
        error for error in errors if is_problem(error, moved_within("button#control"))
    )
    motions = [
        animation
        for comparison in shift_evidence(finding)["comparisons"]
        for animation in comparison["animations"]
        if within(animation["target"], "div#panel")
    ]
    assert motions, finding
    assert all(
        motion["owned"] and motion["began"] is None and motion["ended"] is None
        for motion in motions
    ), motions


@pytest.mark.parametrize(
    "fault,finish",
    [
        ("", False),
        ("child", False),
        ("consumer", False),
        ("coincidence", False),
        ("all", False),
        ("", True),
        ("underlying", True),
    ],
)
def test_inherited_custom_translation_credits_only_its_bound_consumer(
    browser, fault, finish
):
    """A shadow stylesheet can carry a field's words through its host's animation.
    Neither another descendant's layout nor a replacement translate inherits credit.
    The coincidence's own translate stands in the markup, so the carrier first paints
    where it holds it."""
    carrier = ' style="translate:-170px 0px"' if fault == "coincidence" else ""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><style>
@property --travel { syntax: '<length>+'; inherits: true; initial-value: 0px 0px; }
</style><body style="margin:0"><button id="start">Start</button>
<div id="panel" style="margin-left:350px"></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>
const root = panel.attachShadow({mode:'open'});
root.innerHTML = '<style>#carrier {translate:var(--travel)}</style>' +
  '<div id="carrier"CARRIER><button id="control">Retained control</button></div>';
const carrier = root.getElementById('carrier'), control = root.getElementById('control');
start.onclick=()=>{
window.motion=panel.animate([{'--travel':'-200px 0px'},{'--travel':'0px 0px'}],
  {duration:1000});
motion.pause();motion.currentTime=150;
};
</script></body>""".replace("CARRIER", carrier)
        )
    )
    paint(page)
    page.locator("#start").click()
    paint(page)
    judge_watches()
    assert not take_browser_errors(page)
    page.evaluate(
        """({fault, finish}) => {
      const root=panel.shadowRoot;
      if(fault==='all') root.getElementById('carrier').style.all='initial';
      if(fault==='child') root.getElementById('control').style.marginLeft='55px';
      if(fault==='consumer' || fault==='coincidence')
        root.getElementById('carrier').style.translate='-40px 0px';
      if (fault==='underlying') panel.style.setProperty('--travel', '80px 0px');
      if(finish) motion.finish(); else motion.currentTime=800;
      trigger.style.left="40px";
    }""",
        {"fault": fault, "finish": finish},
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "p#trigger"), errors
    assert names_move(errors, "button#control") == bool(fault), errors


# `implicit` is Leaf's preview: a popover shown with its anchor as `source`, under the
# chrome guard's rollback, its insets an offset from a custom property under a rule
# leaving them `auto` (chrome.css, `.lf-preview`), as the Leaf icon carries it
# through a fold. `reshown` asks it to show again with another `source` while it stands
# open, which the browser ignores, keeping the first; that other element's travel then
# explains nothing of an equal independent move.
@pytest.mark.parametrize(
    ("guard", "fault"),
    [
        ("none", False),
        ("none", True),
        ("nested", False),
        ("nested", True),
        ("loses", False),
        ("loses", True),
        ("wins", True),
        ("lower", True),
        ("implicit", False),
        ("implicit", True),
        ("reshown", True),
    ],
)
def test_native_anchor_follows_owned_translation_but_not_an_independent_offset(
    chromium_browser, fault, guard
):
    """A box anchored to a box an owned animation translates follows it and is
    credited that far, and an offset of its own still fails. Firefox's `anchor()`
    leaves out its anchor's transforms (browser/browser-support.md, "An anchor's
    transforms in Firefox"), so nothing follows there and the test runs in Chromium."""
    anchored = (
        "position:fixed;position-anchor:--source;left:anchor(left);top:anchor(bottom)"
    )
    # The guard rules stand in the document, so the surface is never restyled after
    # it first presents: a restyle that moved the control would spend the watch's one
    # report for it before the fault it is here to catch.
    guards = {
        "none": "",
        # A rule nested in another places the surface, as every chrome rule does.
        "nested": """:where(body) { #tip { position:fixed;position-anchor:--source;
          @media all { left:anchor(left);top:anchor(bottom) } } }""",
        # A rollback followed by the surface's own rule retains native anchoring.
        # The independent margin fault must still report with that reset present.
        "loses": f"#tip {{ all: revert-layer }} #tip {{ {anchored} }}",
        # Keep the named anchor, but let the rollback remove its insets.
        "wins": f"""#tip {{ all: revert-layer }} #tip {{ {anchored} }}
          #tip {{ all:revert-layer;position:fixed;position-anchor:--source }}""",
        # An important rollback exposes normal insets, not the losing anchor.
        "lower": f"""#tip {{ all: revert-layer }} #tip {{ {anchored} }}
          @layer fallback {{
            #tip {{position:fixed;position-anchor:--source;left:350px;top:100px}}
          }}
          #tip {{left:anchor(left)!important;top:anchor(bottom)!important}}
          #tip {{all:revert-layer!important}}""",
    }.get(guard, "")
    implicit = guard in {"implicit", "reshown"}
    if implicit:
        guards = """#tip { all: revert-layer }
          #tip { position:fixed;inset:auto;margin:0;padding:0;border:0;
            position-anchor:auto }
          #tip.below { left:calc(anchor(left) + var(--x));
            top:calc(anchor(bottom) + var(--y)) }"""
    mover = "other" if guard == "reshown" else "source"
    page = chromium_browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(f"""<!doctype html><style>{guards}</style><body style="margin:0">
<button id="start">Start</button>
<button id="source" style="position:absolute;left:350px;top:100px;anchor-name:--source">Anchor</button>
{'<button id="other" style="position:absolute;left:350px;top:200px">Other</button>' if guard == "reshown" else ""}
<div id="tip" {'popover=manual class=below style="--x:0px;--y:0px"' if implicit else f'style="{anchored if guard == "none" else ""}"'}>
<button id="control">Attached control</button></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>{"tip.showPopover({source});" if implicit else ""}
{"try {tip.showPopover({source: other})} catch {}" if guard == "reshown" else ""}
start.onclick=()=>{{
window.motion={mover}.animate([{{translate:'-200px 0px'}},{{translate:'0px 0px'}}],
  {{duration:1000,fill:'forwards'}});
motion.pause();motion.currentTime=150;
}}</script></body>""")
    )
    paint(page)
    page.locator("#start").click()
    paint(page)
    judge_watches()
    assert not take_browser_errors(page)
    before = page.locator("#control").bounding_box()
    page.evaluate(
        """({fault, guard}) => {
          motion.currentTime = 800;
          // A removed anchor must not own an equal independent displacement.
          // The important rollback must not cancel the injected margin itself.
          if (fault) tip.style.setProperty('margin-left',
            ['wins', 'lower', 'reshown'].includes(guard) ? '130px' : '55px',
            guard === 'lower' ? 'important' : '');
          trigger.style.left = '40px';
        }""",
        {"fault": fault, "guard": guard},
    )
    paint(page)
    after = page.locator("#control").bounding_box()
    expected = (130 if guard in {"wins", "lower", "reshown"} else 185) if fault else 130
    assert after["x"] - before["x"] == pytest.approx(expected)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "p#trigger"), errors
    assert names_move(errors, "button#control") == fault, errors


# Leaf's preview, warm, moves to the next target the pointer reaches by closing and
# showing again in one task, so no frame reads it gone.
@pytest.mark.parametrize("reopened", [True, False])
def test_a_popover_shown_again_by_another_anchor_arrives_there(browser, reopened):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><style>
#tip { position:fixed;inset:auto;margin:0;position-anchor:auto;
  left:anchor(left);top:anchor(bottom) }</style><body style="margin:0">
<button id="first" style="position:absolute;left:100px;top:100px">First</button>
<button id="second" style="position:absolute;left:300px;top:100px">Second</button>
<div id="tip" popover=manual><button id="control">Attached control</button></div>
<p id="trigger" style="position:absolute;left:10px;top:400px">Paint checkpoint</p>
<script>tip.showPopover({source: first})</script></body>""")
    )
    paint(page)
    judge_watches()
    assert not take_browser_errors(page)
    before = page.locator("#control").bounding_box()
    page.evaluate(
        """(reopened) => {
          if (reopened) {
            tip.hidePopover();
            tip.showPopover({source: second});
          } else tip.style.marginLeft = '200px';
          trigger.style.left = '40px';
        }""",
        reopened,
    )
    paint(page)
    after = page.locator("#control").bounding_box()
    assert after["x"] - before["x"] == pytest.approx(200)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "p#trigger"), errors
    assert names_move(errors, "button#control") != reopened, errors


def test_immediate_native_opening_and_typing(browser):
    page = gesture_motion_page(browser)
    page.evaluate(
        "document.getElementById('open').addEventListener('keydown',event=>{if(event.key==='a'){slide();field.focus()}})"
    )
    page.locator("#open").focus()
    page.keyboard.press("a")
    page.keyboard.insert_text("b")
    page.evaluate(
        "() => { motion.playbackRate = 1; motion.finish(); return motion.finished; }"
    )
    page.screenshot()
    page.evaluate(PAINTED)
    judge_watches()
    assert not take_browser_errors(page)


@pytest.mark.parametrize("fault", ["late_unowned", "local"])
def test_gesture_close_does_not_own_future_or_local_motion(browser, fault):
    page = gesture_motion_page(browser)
    page.locator("#open").click()
    page.locator("#other").click()
    paint(page)
    if fault == "late_unowned":
        page.evaluate(
            "() => { motion.playbackRate = 1; motion.finish(); return motion.finished; }"
        )
        paint(page)
        page.evaluate(
            "window.late = panel.animate([{marginTop:'0px'},{marginTop:'80px'}],{duration:250,fill:'forwards'})"
        )
        page.evaluate("() => late.finished")
    else:
        assert page.evaluate("motion.playState") == "running"
        page.evaluate("control.style.marginTop='80px'")
        page.evaluate(
            "() => { motion.playbackRate = 1; motion.finish(); return motion.finished; }"
        )
    page.screenshot()
    page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "button#control"), errors


# Native containing blocks, not DOM ancestry, decide which overflow clips apply. The
# watch reads the containing block from `offsetParent` and the clip from the computed
# style (`clippingAxes`), so one case stands for each way Chrome answers either: a
# transform for every property that makes a fixed box's containing block, and paint
# containment for `contain: strict`.
CLIPPING_CASES = (
    # name, outer, inner, field, hit, painted, delta
    (
        "viewport-fixed",
        "width:100px;height:100px;overflow:hidden",
        "",
        "position:fixed;left:200px;top:200px",
        True,
        True,
        20,
    ),
    (
        "transformed",
        "width:100px;height:100px;overflow:hidden;transform:translateX(0)",
        "",
        "position:fixed;left:200px;top:200px",
        False,
        False,
        20,
    ),
    (
        "transparent",
        "width:100px;height:100px;overflow:hidden;opacity:0",
        "",
        "position:fixed;left:200px;top:200px",
        True,
        False,
        20,
    ),
    (
        "absolute-outer",
        "position:relative;width:500px;height:400px",
        "width:100px;height:100px;overflow:hidden",
        "position:absolute;left:200px;top:200px",
        True,
        True,
        20,
    ),
    (
        "absolute-inner",
        "position:relative;width:500px;height:400px",
        "position:relative;width:100px;height:100px;overflow:hidden",
        "position:absolute;left:200px;top:200px",
        False,
        False,
        20,
    ),
    (
        "scaled",
        "width:100px;height:100px;overflow:hidden;transform:scale(2);transform-origin:0 0",
        "",
        "position:fixed;left:75px;top:20px",
        True,
        True,
        3,
    ),
    (
        "paint-contained",
        "width:100px;height:100px;overflow:visible;contain:paint",
        "",
        "position:fixed;left:200px;top:200px",
        False,
        False,
        20,
    ),
    (
        "content-visibility",
        "width:100px;height:100px;overflow:visible;content-visibility:auto",
        "",
        "position:fixed;left:200px;top:200px",
        False,
        False,
        20,
    ),
    (
        "visible-y",
        "position:relative;width:100px;height:100px;overflow-x:clip;overflow-y:visible",
        "",
        "position:absolute;left:20px;top:200px",
        True,
        True,
        20,
    ),
    (
        "zero-height-x",
        "position:relative;width:100px;height:0;overflow-x:clip;overflow-y:visible",
        "",
        "position:absolute;left:20px;top:200px",
        True,
        True,
        20,
    ),
)


@pytest.mark.parametrize("mode", ["typing", "passive"])
def test_new_anchor_relation_cannot_credit_scroll_before_activation(browser, mode):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0"><div id="scroller" style="height:140px;width:300px;overflow:auto"><div style="height:400px"><div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">Target</div></div></div><textarea id="field" style="position:fixed;position-anchor:--target;left:0;top:200px"></textarea><div id="evidence" style="position:absolute;left:10px;top:400px;width:300px;height:60px;background:red"></div></body>"""
        )
    )
    paint(page)
    before = page.locator("#field").bounding_box()
    page.evaluate("scroller.scrollTop=20")
    paint(page)
    assert page.locator("#field").bounding_box() == before
    page.evaluate("field.style.top='calc(anchor(top) + 160px)'")
    paint(page)
    assert page.locator("#field").bounding_box() == before
    if mode == "typing":
        page.evaluate(
            "field.addEventListener('beforeinput',()=>{field.style.marginTop='-20px';evidence.style.left='50px'})"
        )
        page.locator("#field").fill("a")
    else:
        page.keyboard.press("Shift")
        paint(page)
        page.evaluate("()=>{field.style.marginTop='-20px';evidence.style.left='50px'}")
    page.screenshot()
    page.evaluate(PAINTED)
    judge_watches()
    errors = take_browser_errors(page)
    assert page.locator("#field").bounding_box()["y"] == before["y"] - 20
    typing_in = "textarea#field" if mode == "typing" else None
    assert names_move(errors, "textarea#field", typing_in=typing_in), errors


# Each fault runs the clean placement and its quiet judgement first, which is the
# control a separate faultless case would add.
@pytest.mark.parametrize("fault", ["holder", "child"])
def test_real_factory_invalidates_nonwindow_and_stopped_tenure(browser, serve, fault):
    source = leaf_page(
        "Floating tenure",
        """<p id="subject" style="position:fixed;left:100px;top:100px;width:40px;height:20px;margin:0">Anchor</p><div id="host" style="position:fixed;left:0;top:0;width:600px;height:500px"><div id="holder" style="position:fixed;left:140px;top:100px;width:100px;height:60px"><textarea id="field" style="width:80px;height:20px"></textarea></div></div><div id="evidence" style="position:fixed;left:10px;top:400px;width:300px;height:60px;background:red"></div>""",
        layout=None,
    )
    page = open_page(browser, serve(source))
    initial = page.locator("#holder").bounding_box()
    state = render_shift_watch.place_through_tenures(page)
    assert state == {
        "absentUnsupported": True,
        "unchanged": True,
        "nativeNonwindow": True,
        "window": "window",
        "newTenure": True,
        "sameSubject": True,
        "sameAnchor": True,
        "absentStopped": True,
        "newStoppedTenure": True,
        "sameStoppedSubject": True,
    }, state
    paint(page)
    assert page.locator("#holder").bounding_box() == initial
    judge_watches()
    assert take_browser_errors(page) == []
    page.keyboard.press("Shift")
    paint(page)
    page.evaluate(
        """fault=>{document.querySelector(fault==='child'?'#field':'#holder').style.marginLeft='80px';document.querySelector('#evidence').style.marginLeft='40px'}""",
        fault,
    )
    page.screenshot()
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "textarea#field"), errors


@pytest.mark.parametrize(
    "mode, fault",
    [("pointer", "late"), ("keyboard", "late"), ("script", "synthetic")],
)
def test_native_activation_owns_its_release_not_later_motion(browser, mode, fault):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0"><button id="open" style="position:fixed;left:400px;top:0">Open</button><div id="above"></div><textarea id="field"></textarea><script>document.querySelector('#open').addEventListener('click',()=>document.querySelector('#above').style.height='40px')</script></body>"""
        )
    )
    paint(page)
    before = page.locator("#field").bounding_box()
    if fault == "synthetic":
        page.locator("#open").evaluate("n=>n.click()")
    else:
        if mode == "pointer":
            button = page.locator("#open").bounding_box()
            page.mouse.move(button["x"] + 5, button["y"] + 5)
            page.mouse.down()
        else:
            page.locator("#open").focus()
            page.keyboard.down("Space")
        paint(page)
        if mode == "pointer":
            page.mouse.up()
        else:
            page.keyboard.up("Space")
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    assert page.locator("#field").bounding_box()["y"] - before["y"] == 40
    if fault == "synthetic":
        assert names_move(errors, "textarea#field"), errors
    else:
        assert errors == [], errors
        paint(page)
        page.evaluate("document.querySelector('#above').style.height='80px'")
        paint(page)
        judge_watches()
        errors = take_browser_errors(page)
        assert names_move(errors, "textarea#field"), errors


@pytest.mark.parametrize("pressed", [True, False])
def test_native_pointer_motion_owns_only_an_active_drag(browser, pressed):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            """<!doctype html><body style="margin:0"><button id="grip" style="position:fixed;left:400px;top:0">Drag</button><div id="above"></div><textarea id="field"></textarea></body>"""
        )
    )
    paint(page)
    page.mouse.move(405, 5)
    if pressed:
        page.mouse.down()
    paint(page)
    page.evaluate(
        "document.addEventListener('pointermove',()=>document.querySelector('#above').style.height='40px')"
    )
    page.mouse.move(410, 10)
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    assert page.locator("#field").bounding_box()["y"] == 40
    if pressed:
        assert errors == [], errors
        page.mouse.up()
    else:
        assert names_move(errors, "textarea#field"), errors


@pytest.mark.parametrize(
    ("fault", "close"),
    [(False, False), (True, False), (True, True)],
    ids=["stationary", "active-carry", "closed-carry"],
)
def test_a_delayed_native_frame_keeps_the_typing_origins_camera(
    chromium_browser, fault, close
):
    """Frame association precedes its delayed pose, but typing keeps its own origin.

    Hold callbacks with their actual native frame timestamps, then type before they
    sample. The declared rendering stays open across a real paint checkpoint. An
    ancestor changes paint without moving the field, so the field's later comparison
    still needs that ancestor's original camera; the matched carry must still fail,
    including when typing closes after the fault paints but before judgment drains.
    What associates a paint with its frame is Chrome's layout-shift entry, which
    Firefox doesn't report, so the test runs in Chromium.
    """
    page = chromium_browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<script data-lf-entry>document.currentScript.lfRenderingState = () => ({updatesSettled: false, preparationsSettled: true});</script>
<div id="bar"><div id="above"></div><textarea id="field"></textarea></div>
<p id="evidence" style="position:absolute;top:200px">Paint evidence</p>
<script>field.addEventListener('beforeinput', () => {
  window.typingObservedAt = lfWatchPlatform.performance.now();
  bar.style.opacity = '.99';
});</script></body>""")
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    page.evaluate("""() => {
      const frame = lfWatchPlatform.frame;
      window.delayedSamples = [];
      window.holdSamples = () => {
        lfWatchPlatform.frame = callback =>
          frame(time => delayedSamples.push([callback, time]));
      };
      window.releaseSamples = () => {
        lfWatchPlatform.frame = frame;
        for (const [callback, time] of delayedSamples.splice(0)) callback(time);
      };
      holdSamples();
      window.cameraPaints = [];
      new PerformanceObserver(list => cameraPaints.push(...list.getEntries()))
        .observe({type: 'layout-shift'});
    }""")
    try:
        page.wait_for_function("delayedSamples.length >= 2", polling=50)
        page.locator("#field").fill("Keep this field's place.")
        assert page.evaluate(
            "delayedSamples.every(([, start]) => start < typingObservedAt)"
        )
    finally:
        page.evaluate("releaseSamples()")
    paint(page)
    page.evaluate("lfShiftsJudged()")
    if close:
        page.evaluate("holdSamples()")
        page.wait_for_function("delayedSamples.length >= 2", polling=50)
    try:
        page.evaluate(
            """fault => {
              cameraPaints.length = 0;
              window.cameraFaultAt = lfWatchPlatform.performance.now();
              bar.style.opacity = '.9';
              evidence.style.marginLeft = '20px';
              if (fault) above.style.height = '40px';
            }""",
            fault,
        )
        paint(page)
        page.wait_for_function(
            "cameraPaints.some(entry => entry.startTime >= cameraFaultAt)", polling=50
        )
        if close:
            page.keyboard.press("Shift")
    finally:
        if close:
            page.evaluate("releaseSamples()")
    paint(page)
    judge_watches()
    expect(page.locator("#field")).to_have_value("Keep this field's place.")
    assert page.locator("#field").bounding_box()["y"] == (40 if fault else 0)
    if fault:
        consume_browser_errors(
            page,
            {
                "code": "typing-moved",
                "field": ["textarea#field"],
                "node": ["textarea#field"],
            },
        )


@pytest.mark.parametrize("fault", [False, True])
def test_long_held_native_anchor_keeps_complete_history(browser, fault):
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<div id="scroller" style="height:140px;width:300px;overflow:auto">
  <div id="ancestor" style="height:500px">
    <div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">Target</div>
  </div>
</div>
<textarea id="field" style="position:fixed;position-anchor:--target;top:calc(anchor(top) + 10px);left:400px"></textarea>
<p id="evidence" style="position:absolute;left:10px;top:400px">Paint evidence</p></body>""")
    )
    paint(page)
    initial = page.locator("#field").bounding_box()
    # The anchor stays put across completed evidence-retirement checkpoints.
    # Each checkpoint drains native observer records; no elapsed window defines it.
    page.evaluate("ancestor.style.opacity='.99'")
    page.evaluate(PAINTED)
    page.evaluate("() => window.lfShiftsJudged()")
    page.evaluate("ancestor.style.opacity='.9'")
    paint(page)
    page.evaluate(
        "fault=>{scroller.scrollTop=20;if(fault){field.style.marginTop='10px';evidence.style.left='30px'}}",
        fault,
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    after = page.locator("#field").bounding_box()
    assert after["y"] == initial["y"] - 20 + (10 if fault else 0)
    assert after["x"] == initial["x"]
    assert after["width"] == initial["width"] and after["height"] == initial["height"]
    if fault:
        error = next(
            e
            for e in errors
            if is_problem(
                e, {"code": "moved-without-input", "node": ["textarea#field"]}
            )
        )
        evidence = shift_evidence(error)
        comparisons = evidence["comparisons"]
        assert any(
            term["branch"] == "native_anchor"
            and term["owner"] == ["textarea#field"]
            and term["inputs"]["anchor"] == ["div#target"]
            and term["inputs"]["after"]["top"] - term["inputs"]["before"]["top"] == -20
            and term["inputs"]["layout_stable"]
            and term["axis"] == "top"
            and term["amount"] == -20
            for comparison in comparisons
            for term in comparison["scroll_terms"]
        ), comparisons
        assert {error.code for error in errors} == {"moved-without-input"}, errors
    else:
        assert not errors, errors


@pytest.mark.parametrize("fault", ["", "child", "target"])
@pytest.mark.parametrize("fill", ["none", "forwards", "replay"])
def test_owned_native_finish_records_the_applied_endpoint(browser, fault, fill):
    """Native cleanup cannot erase final translation or credit a child's own move."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<button id="open">Open</button><button id="other">Another gesture</button>
<div id="panel" style="margin-left:350px"><textarea id="field"></textarea><p>Retained words</p></div>
<svg id="evidence" aria-hidden="true" style="position:absolute;left:0;top:300px;width:400px;height:60px;background:gray"></svg>
<script>document.getElementById('open').addEventListener('click',()=>{
  if(window.endpointReplay){panel.style.marginLeft='430px';motion.play();}
  else window.motion=panel.animate([{marginLeft:'550px'},{marginLeft:'350px'}],{duration:700,fill:window.endpointFill});
  motion.playbackRate=0;motion.currentTime=150;
  motion.finished.then(()=>queueMicrotask(()=>motion.cancel()));
})</script></body>""")
    )
    paint(page)
    page.evaluate(
        "fill => window.endpointFill = fill", "none" if fill == "replay" else fill
    )
    page.locator("#open").click()
    page.evaluate(PAINTED)
    if fill == "replay":
        page.evaluate("motion.playbackRate=1;motion.finish()")
        paint(page)
        assert page.evaluate("motion.playState") == "idle"
        page.evaluate("window.endpointReplay=true")
        page.locator("#open").click()
        paint(page)
    page.locator("#other").click()
    paint(page)
    before = page.evaluate(
        """fault => {
      const origin = window.endpointReplay ? 430 : 350;
      const before={state:motion.playState,field:field.getBoundingClientRect().toJSON(),
        translation:parseFloat(getComputedStyle(panel).marginLeft)-origin};
      if(fault === 'child')field.style.marginLeft='80px';
      if(fault === 'target')panel.style.marginLeft=(origin+80)+'px';
      evidence.style.left='20px';
      motion.playbackRate=1;
      motion.finish();
      return before;
    }""",
        fault,
    )
    assert before["state"] == "running"
    assert before["translation"] > 1
    paint(page)
    after = page.locator("#field").bounding_box()
    assert (
        abs(
            after["x"]
            - before["field"]["x"]
            + before["translation"]
            - (80 if fault else 0)
        )
        < 0.5
    )
    assert page.evaluate("motion.playState") == "idle"
    judge_watches()
    errors = take_browser_errors(page)
    if fault:
        error = next(
            e
            for e in errors
            if is_problem(
                e, {"code": "moved-without-input", "node": ["textarea#field"]}
            )
        )
        evidence = shift_evidence(error)
        if fault == "child":
            assert any(
                abs(comparison["animation_credit"]["left"]) >= 1
                and any(
                    term["owner"] == ["div#panel"]
                    and term["inputs"]["before"]["values"]
                    != term["inputs"]["after"]["values"]
                    for term in comparison["animation_terms"]
                )
                for comparison in evidence["comparisons"]
            ), evidence
        assert {error.code for error in errors} == {"moved-without-input"}, errors
    else:
        assert not errors, errors


@pytest.mark.parametrize(
    "property,fault",
    [("marginLeft", False), ("marginLeft", True), ("translate", False)],
    ids=["layout-native", "layout-authored", "translate-native"],
)
def test_cancelled_native_translation_credits_its_return_to_layout(
    browser, property, fault
):
    """Cancelling a no-fill effect returns its subject to the underlying layout."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<button id="start">Start</button>
<div id="panel" style="margin-left:350px"><p>Retained words</p></div>
<script>start.onclick=()=>{
  const keyframes = window.effectProperty === 'translate'
    ? [{translate:'200px 0px'},{translate:'0px 0px'}]
    : [{marginLeft:'550px'},{marginLeft:'350px'}];
  window.motion=panel.animate(keyframes, {duration:1000});
  motion.playbackRate=0;
  motion.currentTime=500;
}</script></body>""")
    )
    paint(page)
    page.evaluate("property => window.effectProperty = property", property)
    page.locator("#start").click()
    paint(page)
    before = page.locator("#panel p").bounding_box()
    assert before["x"] > 400
    page.evaluate(
        """fault => {
          if (fault) panel.style[window.effectProperty] =
            window.effectProperty === 'translate' ? '80px 0px' : '430px';
          motion.cancel();
        }""",
        fault,
    )
    paint(page)
    after = page.locator("#panel p").bounding_box()
    assert after["x"] == (430 if fault else 350)
    judge_watches()
    errors = take_browser_errors(page)
    if fault:
        assert names_move(errors, "div#panel"), errors
    else:
        assert not errors, errors


@pytest.mark.parametrize("ending", ["cancel", "finish"])
def test_ending_an_animation_after_its_target_detaches(browser, ending):
    """A removed surface has no presentation for the motion watch to sample. The
    page's own script seeks the animation as the document parses, so the words first
    paint where it holds them."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><section id="surface"><div id="words">Words</div>
</section><script>
  window.motion = words.animate(
    [{translate: "20px 0px"}, {translate: "0px 0px"}], {duration: 1000});
  motion.pause();
  motion.currentTime = 500;
</script>""")
    )
    paint(page)
    page.evaluate(
        """ending => {
      surface.remove();
      motion[ending]();
    }""",
        ending,
    )
    paint(page)
    judge_watches()


FRAMES = """count => new Promise((done) => {
  const next = () => (--count ? requestAnimationFrame(next) : done());
  requestAnimationFrame(next);
})"""


# Each case restyles its own words, without moving them, through a change no DOM
# write announces, and names the words and the style it settles on, if it settles.
RESTYLES = {
    "popover": ("tip.showPopover()", "#tip", ("display", "block")),
    "custom state": ("custom.internals.states.add('on')", "#custom", None),
    "sheet text": ("sheet.replaceSync('#replaced{opacity:.5}')", "#replaced", None),
    "adopted sheet": (
        "document.adoptedStyleSheets = [sheet, rules, other]",
        "#adopted",
        None,
    ),
    "checked": ("box.checked = true", "#checked", None),
    "paused animation": ("fade.currentTime = 500", "#faded", None),
    "form reset": ("form.reset()", "#named", None),
    "range text": ("ranged.setRangeText('', 0, 1)", "#ranged", None),
    # Still running when the sensor checks: shadow trees hold their own animations.
    "shadow transition": ("inner.style.opacity = '.2'", "#host", ("opacity", "1")),
    # A rule's own declaration, which the sensor does not hear: only its check can
    # find the change.
    "unannounced": ("rules.cssRules[0].style.opacity = '.5'", "#unheard", None),
}


def restyle_page(browser):
    """The words RESTYLES changes, once the frames that load announced are read."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><style>
#box:checked ~ #checked, custom-words:state(on), :placeholder-shown { opacity: .5 }
</style><input type="checkbox" id="box"><p id="checked">Checked</p>
<p id="replaced">Replaced</p><p id="adopted">Adopted</p><p id="faded">Faded</p>
<p id="unheard">Unheard</p><custom-words id="custom">Custom</custom-words>
<div id="tip" popover>Tip</div><div id="host"></div>
<form id="form"><input id="named" placeholder="Name"></form>
<textarea id="ranged" placeholder="Text">x</textarea>
<script>
customElements.define("custom-words", class extends HTMLElement {
  constructor() { super(); this.internals = this.attachInternals(); }
});
window.sheet = new CSSStyleSheet();
window.other = new CSSStyleSheet();
window.rules = new CSSStyleSheet();
other.replaceSync("#adopted { opacity: .5 }");
rules.replaceSync("#unheard { opacity: 1 }");
document.adoptedStyleSheets = [sheet, rules];
window.fade = faded.animate([{opacity: 1}, {opacity: 0}], {duration: 1000, fill: "both"});
fade.pause();
named.value = "Ada";
host.attachShadow({ mode: "open" }).innerHTML =
  '<p id="inner" style="transition: opacity 3s linear">Inner</p>';
window.inner = host.shadowRoot.getElementById("inner");
</script>""")
    )
    paint(page)
    page.evaluate(FRAMES, 10)
    return page


def test_unavailable_computed_padding_keeps_an_unchanged_reading(browser):
    """A native media source has no computed padding, even while connected. The
    element loads nothing (`preload="none"`), so no failed load reaches the console."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><audio preload="none">'
            '<source id="source" src="data:audio/wav,"></audio>'
        )
    )
    assert page.locator("#source").evaluate("""node => {
      const style = getComputedStyle(node);
      return [style.paddingTop, style.paddingBottom];
    }""") == ["", ""]
    paint(page)
    page.evaluate(FRAMES, 4)
    judge_watches()


def test_the_verdict_checks_a_change_the_test_ends_on(browser):
    """A test that ends before the periodic check still has its last unannounced
    change found (`shift_watch.js`, "Unchanged frames")."""
    page = restyle_page(browser)
    page.evaluate(RESTYLES["unannounced"][0])
    judge_watches()
    consume_browser_errors(
        page,
        {
            "code": "shift-watch-missed",
            "node": ["#text", "p#unheard"],
            "changed": ["opacity"],
        },
    )


# What the tap lands on: the control itself, or a door whose press shows the control
# over it, under the finger, before the tap lands, as a heading's tap shows its link.
PRESSES = {
    "control": "",
    "shown under the finger": (
        '<button id="door" style="position: absolute; inset: 0 auto auto 0; width: 9em"'
        ' onpointerdown="control.hidden = false">Door</button>'
    ),
}


@pytest.mark.parametrize("press", PRESSES)
def test_a_tap_s_press_letting_go_is_heard(browser, press):
    """A tap leaves `:active` on the browser's timer after its last event, on what stood
    under the finger as the browser took the tap: the control tapped, or one the press
    showed there first. The press feedback letting go restyles that control with no
    event, and the sensor still reads it (`shift_watch.js`, "Unchanged frames")."""
    context = browser.new_context(has_touch=True)
    page = context.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>button:active {transform: scale(.9875)}</style>"
            + PRESSES[press]
            + '<button id="control" style="position: absolute; inset: 0 auto auto 0;'
            f' width: 9em"{" hidden" if PRESSES[press] else ""}>Control</button>'
        )
    )
    paint(page)
    page.locator("#door" if PRESSES[press] else "#control").tap()
    expect(page.locator("#control")).to_be_visible()
    page.wait_for_function("() => !document.querySelector(':active')")
    page.evaluate(FRAMES, 4)
    judge_watches()
    assert take_browser_errors(page) == []


# Each case moves the words below #field's holder with a change the sensor may not
# announce; the shift Chrome paints still has its verdict.
UNHEARD_SHIFTS = {
    "shadow transition": "grow.style.height = '200px'",
    "form reset": "form.reset()",
    "range text": "sized.setRangeText(LINES.slice(0, 4), 0, 0)",
    "unheard rule": "rules.cssRules[0].style.height = '24px'",
}


@pytest.mark.parametrize("change", UNHEARD_SHIFTS)
def test_a_shift_is_judged_on_complete_readings(browser, change):
    """A layout-shift entry makes the reading that judges it complete
    (`shift_watch.js`, "Unchanged frames"), so no announcement list decides whether
    a shift without input is found."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote("""<!doctype html><body style="margin:0">
<div id="host"></div><div id="ruled"></div>
<form id="form"><textarea id="sized" style="field-sizing:content;display:block">
</textarea></form>
<p id="below">Words below</p>
<script>
host.attachShadow({ mode: "open" }).innerHTML =
  '<div id="grow" style="height:10px;transition:height 450ms linear"></div>';
window.grow = host.shadowRoot.getElementById("grow");
window.rules = new CSSStyleSheet();
rules.replaceSync("#ruled { height: 10px }");
document.adoptedStyleSheets = [rules];
window.LINES = String.fromCharCode(10).repeat(6);
sized.value = LINES;
</script>""")
    )
    paint(page)
    page.evaluate(FRAMES, 10)
    page.evaluate(UNHEARD_SHIFTS[change])
    page.evaluate(FRAMES, 40)
    judge_watches()
    errors = take_browser_errors(page)
    assert any(error.code == "moved-without-input" for error in errors), errors
    # The unheard rule is also the sensor's own finding when its periodic check
    # happens to fall on the frame after the change, before the paint is heard.
    allowed = {"moved-without-input"} | (
        {"shift-watch-missed"} if change == "unheard rule" else set()
    )
    assert {error.code for error in errors} <= allowed, errors


@pytest.mark.parametrize(
    "fault, guard_mode, destination",
    [
        ("", "typing", "window"),
        ("", "passive", "page"),
        ("holder_x", "typing", "window"),
        ("child_y", "typing", "window"),
        ("inset_y", "passive", "page"),
    ],
)
def test_real_floating_plane_retains_local_motion(
    browser, serve, fault, guard_mode, destination
):
    """Owned plane changes excuse their placement, never extra holder/child motion.

    The two planes belong to the shared placement factory. An editing presenter need
    not use both: its following policy is independent of this guard's attribution.
    """
    source = leaf_page(
        "Plane evidence",
        '<p id="subject" style="position:fixed;left:100px;top:280px;'
        'width:80px;height:30px;margin:0">Exact subject</p>'
        '<div id="holder" style="visibility:hidden;position:fixed;width:220px;height:90px;'
        'padding:12px;border:1px solid;box-sizing:border-box;background:white">'
        '<textarea id="field" style="display:block;width:160px;height:36px;'
        'box-sizing:border-box;resize:none"></textarea></div>',
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 600)
    # An unplaced surface has dimensions for its solver, but no reading to move.
    paint(page)
    expect(page.locator("#field")).to_be_hidden()
    initial = "page" if destination == "window" else "window"
    first = render_shift_watch.stand_in_plane(page, initial, fault)
    assert first["plane"] == initial
    field, holder = page.locator("#field"), page.locator("#holder")
    field.fill("Keep these words.")
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []
    if guard_mode == "passive":
        page.keyboard.press("Shift")
        paint(page)
    held_stretch(page)
    before, holder_before = field.bounding_box(), holder.bounding_box()
    page.evaluate("window.beforeField=document.querySelector('#field')")
    page.evaluate(
        """() => {
          window.planeChanges=0;
          const holder=document.querySelector('#holder');
          let previous=holder.dataset.lfPlane;
          new MutationObserver(()=>{
            if(holder.dataset.lfPlane===previous) return;
            previous=holder.dataset.lfPlane;
            planeChanges++;
          }).observe(holder,{attributes:true,attributeFilter:['data-lf-plane']});
        }"""
    )
    if guard_mode == "typing":
        render_shift_watch.move_to_plane_on_typing(field, destination)
        page.keyboard.insert_text("x")
    else:
        render_shift_watch.move_to_plane(page, destination)
    render_shift_watch.plane_is.wait(page, destination)
    paint(page)
    state = render_shift_watch.plane_reading(page)
    assert state["sameSubject"] and state["sameAnchor"] and state["sameTenure"], state
    assert page.evaluate("planeChanges") == 1
    judge_watches()
    errors = take_browser_errors(page)
    after, holder_after = field.bounding_box(), holder.bounding_box()
    assert page.evaluate("beforeField===document.querySelector('#field')")
    assert after["width"] == before["width"]
    assert after["height"] == before["height"]
    assert holder_after["width"] == holder_before["width"]
    assert holder_after["height"] == holder_before["height"]
    assert state["expected"] != {axis: holder_before[axis] for axis in ["x", "y"]}
    for axis in ["x", "y"]:
        shifted = 80 if fault.endswith("_" + axis) else 0
        assert holder_after[axis] == pytest.approx(
            state["expected"][axis]
            + (shifted if fault.startswith("holder") or fault == "inset_y" else 0),
            abs=1,
        )
        assert after[axis] == pytest.approx(
            state["expected"][axis] + before[axis] - holder_before[axis] + shifted,
            abs=1,
        )
    expected = {"node": ["textarea#field"]} | (
        {"code": "typing-moved", "field": ["textarea#field"]}
        if guard_mode == "typing"
        else {"code": "moved-without-input"}
    )
    if fault:
        error = next(error for error in errors if is_problem(error, expected))
        evidence = shift_evidence(error)
        assert evidence["kind"] == guard_mode
        comparisons = evidence["comparisons"]
        assert comparisons
        terms = [
            term for comparison in comparisons for term in comparison["scroll_terms"]
        ]
        assert any(
            term["branch"] == "floating_plane"
            and term["owner"] == ["div#holder"]
            and term["inputs"]["before"]["plane"] == initial
            and term["inputs"]["after"]["plane"] == destination
            and term["inputs"]["same_attachment"]
            and not term["inputs"]["crosses_fixed"]
            and term["inputs"][
                "before_origin" if initial == "page" else "after_origin"
            ]["camera"]["left"]
            is not None
            for term in terms
        ), terms
        assert any(
            abs(comparison["scroll_credit"][axis]) >= 1
            for comparison in comparisons
            for axis in ["left", "top"]
        ), comparisons
    else:
        assert errors == [], errors


@pytest.mark.parametrize("display", ["block", "grid", "flex", "inline"])
def test_a_native_closure_carries_each_box_after_it(browser, display):
    """A closing disclosure's `::details-content` shrinks on its own clock after the
    press's rendering ends, and carries every in-flow box that follows it in the block
    flow up with it — block-level boxes such as grid rows (as each later root's
    location in a call diff is) as well as inline boxes in an anonymous block box."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>body{margin:0}"
            "#fold{interpolate-size:allow-keywords}"
            "#fold::details-content{block-size:auto;overflow:clip;"
            "transition:block-size 600ms linear,content-visibility 600ms allow-discrete}"
            "#fold:not([open])::details-content{block-size:0}</style>"
            '<details id="fold" open><summary>Fold</summary>'
            '<div style="height:200px">Folded lines</div></details>'
            f'<div id="after" style="display:{display}"><a href="#">after.py:10</a></div>'
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    top = page.locator("#after").evaluate("node => node.getBoundingClientRect().top")
    page.locator("#fold > summary").click()
    page.wait_for_function(
        "top => document.querySelector('#after').getBoundingClientRect().top < top - 150",
        arg=top,
    )
    page.wait_for_function(
        """() => getComputedStyle(document.querySelector('#fold'), '::details-content')
          .contentVisibility === 'hidden'"""
    )
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("engine", ["firefox_browser", "webkit_browser"])
def test_shift_watch_judges_moves_without_layout_shift_entries(engine, request):
    """Engines without PerformanceObserver `layout-shift` entries (Firefox, WebKit)
    run the same watch with no console warning and fail a gesture scroll carrying its
    aim, typing carrying its field, and a passive move without input."""
    page = request.getfixturevalue(engine).new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><body style='margin:0'>"
            "<div id='pane' style='height:120px;overflow-y:auto'>"
            "<div style='height:60px'></div>"
            "<button id='aim' type='button'>Press</button>"
            "<div style='height:400px'></div>"
            "</div>"
            "<div style='height:120px;overflow:hidden'>"
            "<div id='above-field'></div>"
            "<textarea id='field' rows='1' style='display:block'></textarea>"
            "</div>"
            "<div style='height:120px;overflow:hidden'>"
            "<div id='above-passive'></div>"
            "<p id='passive'>Words</p>"
            "</div>"
            "<script>"
            "document.getElementById('aim').addEventListener('click', () => {"
            "  document.getElementById('pane').scrollTop = 40;"
            "});"
            "document.getElementById('field').addEventListener('beforeinput', () => {"
            "  document.getElementById('above-field').style.height = '40px';"
            "});"
            "</script>"
        )
    )
    paint(page)
    page.locator("#aim").click()
    page.wait_for_function("() => !window.lfInputRenderingOpen()")
    page.locator("#field").fill("a")
    page.wait_for_function("() => !window.lfInputRenderingOpen()")
    page.evaluate("document.getElementById('above-passive').style.height = '50px'")
    judge_watches()
    errors = take_browser_errors(page)
    expected = [
        {"code": "gesture-scrolled", "node": ["button#aim"], "by": [0, -40]},
        {
            "code": "typing-moved",
            "field": ["textarea#field"],
            "node": ["textarea#field"],
            "by": [0, 40],
        },
        moved_within("p#passive", by=[0, 50]),
    ]
    assert len(errors) == len(expected), errors
    for matcher in expected:
        assert any(is_problem(error, matcher) for error in errors), (matcher, errors)


def test_native_anchor_zero_travel_layout_drift_is_not_credited(browser):
    """Sub-pixel layout drift on an un-scrolled anchor cannot join a portal's own
    drift to hide a >= 1px passive shift."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="scroller" style="height:140px;width:300px;overflow:auto">'
            '<div style="height:400px">'
            '<div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">Target</div>'
            "</div></div>"
            '<button id="portal" style="position:fixed;position-anchor:--target;left:100px;top:calc(anchor(top) + 10px)">Portal</button>'
            "</body>"
        )
    )
    paint(page)
    before = page.locator("#portal").bounding_box()
    page.evaluate(
        """() => {
          target.style.marginTop = '60.8px';
          portal.style.marginTop = '0.9px';
        }"""
    )
    paint(page)
    after = page.locator("#portal").bounding_box()
    assert after["y"] - before["y"] == pytest.approx(1.7, abs=0.1)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "button#portal"), (before, after, errors)


@pytest.mark.parametrize("inner_position", ["absolute", "fixed"])
def test_nested_anchored_surface_keeps_outer_anchor_scroll_credit(
    browser, inner_position
):
    """An inner absolute element anchored inside an outer anchored surface keeps
    the outer surface's native scroll credit; a viewport-fixed descendant escapes
    the outer containing block and cannot borrow that scroll credit."""
    page = browser.new_page()
    inner_anchor = (
        '<div id="inner-anchor" style="anchor-name:--inner;width:40px;height:20px">Pin</div>'
        if inner_position == "absolute"
        else ""
    )
    outer_static = (
        ""
        if inner_position == "absolute"
        else '<div id="static-anchor" style="anchor-name:--inner;position:fixed;left:100px;top:94px;width:40px;height:20px">Pin</div>'
    )
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="scroller" style="height:140px;width:300px;overflow:auto">'
            '<div style="height:400px">'
            '<div id="outer-anchor" style="anchor-name:--outer;margin-top:60px;width:70px;height:30px">Outer</div>'
            "</div></div>"
            f"{outer_static}"
            '<div id="outer" style="position:fixed;position-anchor:--outer;left:100px;top:calc(anchor(top) + 10px);width:120px;height:80px">'
            f"{inner_anchor}"
            f'<div id="inner" style="position:{inner_position};position-anchor:--inner;left:100px;top:calc(anchor(top) + 24px)">'
            '<button id="act">Act</button></div></div></body>'
        )
    )
    paint(page)
    before = page.locator("#act").bounding_box()
    if inner_position == "absolute":
        page.evaluate("scroller.scrollTop = 20")
    else:
        page.evaluate(
            "() => { scroller.scrollTop = 20; inner.style.marginTop = '-20px'; }"
        )
    paint(page)
    after = page.locator("#act").bounding_box()
    assert after["y"] - before["y"] == pytest.approx(-20, abs=0.5)
    judge_watches()
    errors = take_browser_errors(page)
    if inner_position == "absolute":
        assert errors == [], errors
    else:
        assert names_move(errors, "button#act"), errors


def test_native_anchor_does_not_credit_stale_pre_from_scroll(browser):
    """A scroll that occurred before `from` while an anchored portal held still
    cannot later credit an unpermitted shift when the anchor no longer scrolls."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div id="scroller" style="height:140px;width:300px;overflow:auto">'
            '<div style="height:400px">'
            '<div id="target" style="anchor-name:--target;margin-top:60px;width:70px;height:30px">Target</div>'
            "</div></div>"
            '<button id="portal" style="position:fixed;position-anchor:--target;left:100px;--y:10px;top:calc(anchor(top) + var(--y))">Portal</button>'
            "</body>"
        )
    )
    paint(page)
    before = page.locator("#portal").bounding_box()
    # Frame 1 scrolls the anchor (-40px) while Chrome lags the portal by one frame
    # (portal stays at y=70); Frame 1's rAF compensates `--y` (+40px) so portal stays
    # stationary at y=70 through Frame 2 too. Frame 3 then drops `--y` passively with
    # NO scroll at all (-40px shift).
    tops = page.evaluate(
        """() => new Promise((done) => {
          const seen = [];
          scroller.scrollTop = 40;
          requestAnimationFrame(() => {
            seen.push(portal.getBoundingClientRect().top);
            portal.style.setProperty('--y', '50px');
            requestAnimationFrame(() => {
              seen.push(portal.getBoundingClientRect().top);
              portal.style.setProperty('--y', '10px');
              requestAnimationFrame(() => {
                seen.push(portal.getBoundingClientRect().top);
                done(seen);
              });
            });
          });
        })"""
    )
    paint(page)
    after = page.locator("#portal").bounding_box()
    assert tops[:2] == [before["y"]] * 2, tops
    assert after["y"] - before["y"] == pytest.approx(-40, abs=0.5)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "button#portal"), (tops, before, after, errors)


@pytest.mark.parametrize(
    "case",
    [
        "drift",
        "early_limiter",
        "late_limiter",
        "growing_limiter",
        "limiter_return",
        "zero_travel",
    ],
)
def test_native_camera_judges_each_step_across_a_run(browser, serve, case):
    """A floating page-plane surface cannot spend scroll travel it has already
    followed on later passive drift or a zero-travel shift, and keeps valid credit when
    a second scroll reverses while a limiter holds the surface still. A limiter that
    answers the scroll before the surface follows it, in the scrolling task or only
    after the frame that drew the scroll as a loaded machine's solver does, moves the
    surface within that travel, and the travel pays for it. So does a limiter answering
    after the surface grows in the frame that draws the scroll, where the browser carries
    the surface through the scroll a frame later, as Chromium does: the growth gives the
    surface a reading before it follows. Firefox carries the surface in the frame that
    draws the scroll, so the grown surface has already followed it and is drawn there
    before the limiter's late point moves it; that move is drift the watch reports. The
    subject stands at a fractional position, and layout rounds the camera anchored to it
    a fraction of a pixel away."""
    source = leaf_page(
        "Native camera run",
        '<div style="height:2400px">'
        '<p id="subject" style="position:absolute;left:100px;top:400px;'
        'width:80px;height:1.9rem;transform:translateY(-50%);margin:0">'
        "Exact subject</p></div>"
        '<div id="holder" style="visibility:hidden;position:fixed;width:220px;height:90px;'
        'padding:12px;border:1px solid;box-sizing:border-box;background:white">'
        '<textarea id="field" style="display:block;width:160px;height:36px;'
        'box-sizing:border-box;resize:none"></textarea></div>',
        layout=None,
    )
    page = open_page(browser, serve(source))
    resized(page, 900, 600)
    paint(page)
    render_shift_watch.stand_camera(page)
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []
    before = page.locator("#field").bounding_box()
    render_shift_watch.camera_run(page, case)
    paint(page)
    after = page.locator("#field").bounding_box()
    judge_watches()
    errors = take_browser_errors(page)
    if case == "limiter_return":
        assert after["y"] - before["y"] == pytest.approx(-20, abs=1)
        assert errors == [], (before, after, errors)
    elif case == "growing_limiter" and browser.browser_type.name == "firefox":
        assert after["y"] - before["y"] == pytest.approx(-12, abs=1)
        assert names_move(errors, "textarea#field"), (before, after, errors)
    elif case in ("early_limiter", "late_limiter", "growing_limiter"):
        assert after["y"] - before["y"] == pytest.approx(-12, abs=1)
        assert errors == [], (before, after, errors)
    else:
        assert names_move(errors, "textarea#field"), (case, before, after, errors)


@pytest.mark.parametrize("direction", ["wrong_way", "overshoot"])
def test_sticky_scroll_subpixel_jitter_does_not_credit_passive_drift(
    browser, direction
):
    """Sub-pixel scroll jitter (0.2px) cannot open a +/-1px false-credit window on a
    sticky element that drifts unpermitted."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<div style="transform:scale(0.2);transform-origin:left top">'
            '<div id="scroller" style="zoom:5;height:200px;width:300px;overflow:auto">'
            '<div style="height:200px"></div>'
            '<header id="bar" style="position:sticky;top:20px;height:50px">'
            '<button id="action" style="position:relative;top:0;height:30px">Act</button>'
            "</header>"
            '<div style="height:800px">Following</div>'
            "</div></div></body>"
        )
    )
    page.evaluate("scroller.scrollTop = 300")
    paint(page)
    before = page.locator("#action").bounding_box()
    if direction == "wrong_way":
        # Viewport scroll = +0.2px; sticky drifts +1.0px downward (wrong direction).
        page.evaluate("() => { scroller.scrollTop = 300.2; bar.style.top = '21px'; }")
    else:
        # Viewport scroll = +0.2px; sticky drifts -1.1px upward + child -0.5px (-1.6px).
        page.evaluate(
            "() => { scroller.scrollTop = 300.2; bar.style.top = '18.9px'; action.style.top = '-0.5px'; }"
        )
    paint(page)
    assert page.evaluate("scroller.scrollTop") == pytest.approx(300.2, abs=0.01)
    after = page.locator("#action").bounding_box()
    expected = 1.0 if direction == "wrong_way" else -1.6
    assert after["y"] - before["y"] == pytest.approx(expected, abs=0.1)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "button#action"), (direction, before, after, errors)


@pytest.mark.parametrize("owned", [False, True], ids=["passive", "unsettled_gesture"])
def test_native_closure_credit_requires_input_ownership(browser, owned):
    """Closing a disclosure passively without input must fail shift_watch; closing it
    several frames into a still-unsettled user gesture remains credited."""
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>body{margin:0}"
            "#fold{interpolate-size:allow-keywords}"
            "#fold::details-content{block-size:auto;overflow:clip;"
            "transition:block-size 300ms linear,content-visibility 300ms allow-discrete}"
            "#fold:not([open])::details-content{block-size:0}</style>"
            "<script data-lf-entry>window.doneSettling = true;"
            "document.currentScript.lfRenderingState = () => "
            "({updatesSettled: window.doneSettling, preparationsSettled: true});</script>"
            '<button id="act">Act</button>'
            '<details id="fold" open><summary>Fold</summary>'
            '<div style="height:200px">Folded lines</div></details>'
            '<div id="after" style="display:block"><a href="#">after.py:10</a></div>'
            "<script>act.addEventListener('click', () => {"
            "  window.doneSettling = false;"
            "  let frames = 4;"
            "  const next = () => {"
            "    if (--frames) return requestAnimationFrame(next);"
            "    fold.open = false; window.doneSettling = true;"
            "  };"
            "  requestAnimationFrame(next);"
            "});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    top = page.locator("#after").evaluate("node => node.getBoundingClientRect().top")
    if owned:
        page.locator("#act").click()
    else:
        page.evaluate("document.querySelector('#fold').open = false")
    page.wait_for_function(
        "top => document.querySelector('#after').getBoundingClientRect().top < top - 150",
        arg=top,
    )
    page.wait_for_function(
        """() => getComputedStyle(document.querySelector('#fold'), '::details-content')
          .contentVisibility === 'hidden'"""
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    if owned:
        assert errors == [], errors
    else:
        assert names_move(errors, "a"), errors
        assert {error.code for error in errors} == {"moved-without-input"}, errors


@pytest.mark.parametrize(
    "layout", ["siblings", "shared-wrapper", "nested", "bounded-and-sibling"]
)
def test_multiple_native_closures_credit_their_combined_reflow(browser, layout):
    """Owned `<details>` closing together in the same frame credit the combined reflow
    of following content across sibling folds, shared wrappers, nested closures
    (without double-counting an inner fold swallowed by an outer one), and a sibling
    beside a bounded ancestor."""
    markup = {
        "siblings": (
            '<details id="first" open><summary>First</summary>'
            '<div style="height:120px">First body</div></details>'
            '<details id="second" open><summary>Second</summary>'
            '<div style="height:120px">Second body</div></details>'
        ),
        "shared-wrapper": (
            '<div id="group">'
            '<details id="first" open><summary>First</summary>'
            '<div style="height:120px">First body</div></details>'
            '<details id="second" open><summary>Second</summary>'
            '<div style="height:120px">Second body</div></details>'
            "</div>"
        ),
        "nested": (
            '<details id="first" open><summary>Outer</summary>'
            '<div style="height:80px">Outer body</div>'
            '<details id="second" open><summary>Inner</summary>'
            '<div style="height:120px">Inner body</div></details>'
            '<div id="inside-after"><a href="#">inside</a></div>'
            "</details>"
        ),
        "bounded-and-sibling": (
            '<div id="group">'
            '<div id="bound" style="height:160px;overflow:hidden">'
            '<details id="first" open><summary>Bounded</summary>'
            '<div style="height:120px">Bounded body</div></details></div>'
            '<details id="second" open><summary>Sibling</summary>'
            '<div style="height:120px">Sibling body</div></details>'
            "</div>"
        ),
    }[layout]
    expected_drop = 100 if layout == "bounded-and-sibling" else 180
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>body{margin:0}"
            "details{interpolate-size:allow-keywords}"
            "details::details-content{block-size:auto;overflow:clip;"
            "transition:block-size 400ms linear,content-visibility 400ms allow-discrete}"
            "details:not([open])::details-content{block-size:0}</style>"
            '<button id="act" type="button">Collapse all</button>'
            + markup
            + '<div id="after"><a id="after-link" href="#">after.py:10</a></div>'
            "<script>act.addEventListener('click', () => {"
            "  first.open = false; second.open = false;"
            "});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    top = page.locator("#after").evaluate("node => node.getBoundingClientRect().top")
    page.locator("#act").click()
    page.wait_for_function(
        "([top, drop]) => document.querySelector('#after').getBoundingClientRect().top < top - drop",
        arg=[top, expected_drop],
    )
    page.wait_for_function(
        """() => [...document.querySelectorAll('details')].every(
          d => getComputedStyle(d, '::details-content').contentVisibility === 'hidden'
        )"""
    )
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []


@pytest.mark.parametrize(
    "defect", ["extra-drift", "mixed-ownership", "nested-passive-outer"]
)
def test_multiple_native_closures_reject_unexplained_or_unowned_movement(
    browser, defect
):
    """Multi-fold closure credit never masks extra scripted drift, unowned passive
    closures closing alongside an owned fold, or an unowned outer fold around an owned
    inner fold; rejected native closures retain their geometry proof in findings.

    The drift meets a closing fold only where `interpolate-size` animates the close.
    Firefox lacks it (browser/browser-support.md, "Intrinsic block retirement motion"),
    so both folds have collapsed before the drift, no closure claims it, and the
    drift's report is the whole of that case there."""
    markup = {
        "extra-drift": (
            '<details id="first" open><summary>First</summary>'
            '<div style="height:120px">First body</div></details>'
            '<details id="second" open><summary>Second</summary>'
            '<div style="height:120px">Second body</div></details>'
        ),
        "mixed-ownership": (
            '<div id="group">'
            '<details id="first" open><summary>Owned</summary>'
            '<div style="height:120px">Owned body</div></details>'
            '<details id="second" open><summary>Passive</summary>'
            '<div style="height:120px">Passive body</div></details>'
            "</div>"
        ),
        "nested-passive-outer": (
            '<details id="second" open><summary>Passive outer</summary>'
            '<div style="height:80px">Outer body</div>'
            '<details id="first" open><summary>Owned inner</summary>'
            '<div style="height:120px">Inner body</div></details>'
            "</details>"
        ),
    }[defect]
    # What the case tests (the extra drift, or the passive fold's close) must land in
    # the same comparison as the owned fold's closing, on a machine of any speed. So
    # each close lasts ten minutes, and the task that makes the case also takes the
    # transition away, collapsing every fold at once.
    click_action = (
        "first.open = false; second.open = false;"
        if defect == "extra-drift"
        else "first.open = false;"
    )
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            "<!doctype html><style>body{margin:0}"
            "details{interpolate-size:allow-keywords}"
            "details::details-content{block-size:auto;overflow:clip;"
            "transition:block-size 600s linear,"
            "content-visibility 600s allow-discrete}"
            "details:not([open])::details-content{block-size:0}"
            "body.closed details::details-content{transition:none}</style>"
            '<button id="act" type="button">Collapse</button>'
            + markup
            + '<div id="after" style="position:relative">'
            '<a id="after-link" href="#">after.py:10</a></div>'
            f"<script>act.addEventListener('click', () => {{ {click_action} }});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    paint(page)
    page.locator("#act").click()
    page.wait_for_function("() => !window.lfInputRenderingOpen()")
    page.evaluate(
        (
            "document.querySelector('#after').style.top = '20px';"
            if defect == "extra-drift"
            else "document.querySelector('#second').open = false;"
        )
        + " document.body.classList.add('closed')"
    )
    page.wait_for_function(
        """() => [...document.querySelectorAll('details')].every(
          d => getComputedStyle(d, '::details-content').contentVisibility === 'hidden'
        )"""
    )
    paint(page)
    judge_watches()
    errors = take_browser_errors(page)
    assert names_move(errors, "a#after-link"), errors
    assert {error.code for error in errors} == {"moved-without-input"}, errors
    if defect == "extra-drift" and page.evaluate(
        "CSS.supports('interpolate-size', 'allow-keywords')"
    ):
        proofs = [
            proof
            for error in errors
            if within(error.values["node"], "a#after-link")
            for comparison in shift_evidence(error)["comparisons"]
            for proof in comparison["size_propagation"]
            if within(proof["target"], "details#first")
            or within(proof["target"], "details#second")
        ]
        assert any(
            proof["rejection"]["reason"] == "receiver-movement-mismatch"
            for proof in proofs
        ), proofs


@pytest.mark.parametrize("bounded", [False, True], ids=["propagated", "bounded"])
def test_subpixel_size_changes_combine_only_when_ancestors_transmit_them(
    browser, bounded
):
    """Sub-pixel vertical size changes that sum to 1px or more credit the combined move
    through a shared non-block (flex-column) wrapper when the wrapper grows with them,
    and are rejected as `ancestor-size-mismatch` when fixed-height wrappers absorb
    them."""
    sources = (
        '<div id="wrap1" style="height:20px;overflow:hidden">'
        '<div id="s1" style="height:10px"></div></div>'
        '<div id="wrap2" style="height:20px;overflow:hidden">'
        '<div id="s2" style="height:10px"></div></div>'
        if bounded
        else '<div id="group" style="display:flex;flex-direction:column">'
        '<div id="s1" style="height:10px"></div>'
        '<div id="s2" style="height:10px"></div>'
        "</div>"
    )
    page = browser.new_page()
    page.goto(
        "data:text/html,"
        + quote(
            '<!doctype html><body style="margin:0">'
            '<button id="start" type="button">Start</button>'
            + sources
            + '<button id="control" style="position:relative;display:block">Control</button>'
            "<script>start.addEventListener('pointerdown', () => {"
            "  window.e1 = s1.animate([{height:'10px'}, {height:'10.6px'}],"
            "    {duration:400, fill:'forwards'});"
            "  window.e2 = s2.animate([{height:'10px'}, {height:'10.6px'}],"
            "    {duration:400, fill:'forwards'});"
            "  e1.playbackRate = e2.playbackRate = 0;"
            "  e1.currentTime = e2.currentTime = 0;"
            "});</script>"
        )
    )
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    page.locator("#start").click()
    assert page.evaluate("e1.playState === 'running' && e2.playState === 'running'")
    paint(page)
    page.evaluate(
        """bounded => {
          e1.currentTime = 400;
          e2.currentTime = 400;
          if (bounded) control.style.top = '1.2px';
        }""",
        bounded,
    )
    paint(page)
    judge_watches()
    if not bounded:
        assert take_browser_errors(page) == []
    else:
        errors = consume_browser_errors(page, moved_within("button#control"))
        proofs = [
            proof
            for error in errors
            for comparison in shift_evidence(error)["comparisons"]
            for proof in comparison["size_propagation"]
            if within(proof["target"], "div#s1") or within(proof["target"], "div#s2")
        ]
        assert any(
            proof["rejection"]["reason"] == "ancestor-size-mismatch" for proof in proofs
        ), proofs


def test_diff_collapse_all_files_credits_combined_reflow(browser, serve):
    """Clicking "Collapse all files" in `<lf-diff>` closes every file disclosure in one
    frame, moving later file headers and page content after `<lf-diff>` by the sum of
    the collapsing files above them."""
    patch = "".join(
        f"diff --git a/src/f{index}.py b/src/f{index}.py\n"
        f"--- a/src/f{index}.py\n+++ b/src/f{index}.py\n@@ -1,4 +1,4 @@\n"
        + "".join(f"-old{line}\n+new{line}\n" for line in range(4))
        for index in range(3)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Collapse all",
                f'<h1>Collapse all</h1><lf-diff id="patch" collapsed><pre>{escape(patch)}'
                '</pre></lf-diff><p id="after">Following section</p>',
            )
        ),
    )
    page.emulate_media(reduced_motion="no-preference")
    diff = page.locator("#patch")
    folds = diff.locator("details.lf-diff-fold")
    press = diff.locator(".lf-diff-fold-all")
    press.click()
    for index in range(3):
        expect(folds.nth(index)).to_have_attribute("open", "")
    rendered(page)
    expect(press).to_have_accessible_name("Collapse all files")
    press.click()
    for index in range(3):
        expect(folds.nth(index)).not_to_have_attribute("open", "")
    page.wait_for_function(
        """() => [...document.querySelectorAll('#patch details.lf-diff-fold')].every(
            d => getComputedStyle(d, '::details-content').contentVisibility === 'hidden'
          )"""
    )
    paint(page)
    judge_watches()
    assert take_browser_errors(page) == []
