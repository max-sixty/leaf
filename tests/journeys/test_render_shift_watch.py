"""The browser fixture fails the layout shifts "The page holds still under the user's aim" forbids
(`shift_watch.js`): a shift without input, and typing that carries its field."""


# Input attribution, the plane moved to, and the extra motion are independent, so each
# guard mode is paired with one destination, and each fault kind and axis with one mode,
# rather than crossed.

import re
from datetime import datetime, timedelta
from urllib.parse import quote

import pytest
from in_page import render_shift_watch
from interact_support import record_claim
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE
from render_harness import (
    consume_browser_errors,
    is_problem,
    judge_watches,
    leaf_page,
    open_page,
    place_step_matches,
    refuse,
    resized,
    take_browser_errors,
)

from leaf.source.render_probes import rendered
from leaf_dev.browser import ticked

PAINTED = """() => new Promise((done) => requestAnimationFrame(() =>
  requestAnimationFrame(done)))"""

FRAMES = """count => new Promise((done) => {
  const next = () => (--count ? requestAnimationFrame(next) : done());
  requestAnimationFrame(next);
})"""

CLIPPING_CASES = (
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
    "shadow transition": ("inner.style.opacity = '.2'", "#host", ("opacity", "1")),
    "unannounced": ("rules.cssRules[0].style.opacity = '.5'", "#unheard", None),
}


def paint(page):
    """Let Chrome paint before sampling native layout shifts."""
    page.evaluate(PAINTED)
    page.screenshot()


def _within(node, place):
    return any(place_step_matches(step, place) for step in node)


def moved_within(place, by=None):
    return lambda problem: (
        problem.code == "moved-without-input"
        and _within(problem.values["node"], place)
        and by in (None, problem.values["by"])
    )


def names_move(errors, node, *, typing_in=None):
    expected = (
        {"code": "typing-moved", "field": [typing_in], "node": [node]}
        if typing_in
        else moved_within(node)
    )
    return any(is_problem(error, expected) for error in errors)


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


def _far_sample(sample_id, after_id):
    return (
        f'<lf-sample id="{sample_id}"><template id="{sample_id}-source" data-sample>'
        f'<p>Practice</p><div style="height: 100px"></div></template></lf-sample>'
        f'<p><button id="{after_id}">After the sample</button></p>'
    )


def test_native_clipping_preserves_only_painted_carry(chromium_browser, serve):
    """Each case stands alone on one page in turn: its boxes shown, the others' out of
    the box tree, so no case's field stands under another's point or clip. What a
    clipped move painted is Chrome's layout-shift entry, which Firefox doesn't report,
    so the test runs in Chromium."""
    source = leaf_page(
        "Native clipping",
        "".join(
            f'<div id="case-{name}" hidden><div id="outer-{name}" style="{outer}">'
            f'<div style="{inner}"><textarea id="field-{name}" style="{field};width:14px;'
            'height:20px"></textarea></div></div></div>'
            for name, outer, inner, field, *_ in CLIPPING_CASES
        )
        + '<div id="evidence" style="position:absolute;left:10px;top:400px;width:300px;'
        'height:30px;background:red"></div>',
        layout=None,
    )
    page = open_page(chromium_browser, serve(source))
    for name, _, _, _, hit, painted, delta in CLIPPING_CASES:
        page.evaluate(
            "name => document.getElementById(`case-${name}`).hidden = false", name
        )
        paint(page)
        field = page.locator(f"#field-{name}")
        state = render_shift_watch.clipping(field)
        assert state == {
            "hit": hit,
            "shown": hit,
            "opacity": painted or hit is False,
        }, name
        before = field.bounding_box()
        field.evaluate(
            """(field, delta)=>{
          window.nativeClipEntries=[];
          window.nativeClipObserver?.disconnect();
          window.nativeClipObserver=new PerformanceObserver(list=>nativeClipEntries.push(...list.getEntries()));
          nativeClipObserver.observe({type:'layout-shift'});
          field.style.marginLeft=delta+'px';
          evidence.style.marginLeft=evidence.style.marginLeft==='40px'?'0px':'40px';
        }""",
            delta,
        )
        page.screenshot()
        judge_watches()
        errors = take_browser_errors(page)
        assert page.evaluate("nativeClipEntries.length"), name
        after = field.bounding_box()
        assert after["x"] - before["x"] == (6 if delta == 3 else delta), name
        if painted:
            assert names_move(errors, f"textarea#field-{name}"), (name, errors)
        else:
            assert errors == [], (name, errors)
        page.evaluate(
            "name => document.getElementById(`case-${name}`).hidden = true", name
        )
        paint(page)
        judge_watches()
        assert take_browser_errors(page) == [], name


def test_an_unchanged_frame_misses_no_restyle(browser):
    """An idle frame keeps its last reading (`shift_watch.js`, "Unchanged frames").

    A change no source announces fails the test, naming the innermost node that
    changed; each change that restyles without a DOM write is announced, so the
    periodic full reading finds nothing. The unannounced change runs first, while
    nothing animates; the announced ones then run in turn on the same page, the shadow
    transition last so it is still running when the sensor checks.
    """
    page = restyle_page(browser)
    for call, (script, words, settled) in [
        ("unannounced", RESTYLES["unannounced"]),
        *((call, case) for call, case in RESTYLES.items() if call != "unannounced"),
    ]:
        page.evaluate(script)
        expect(page.locator(words)).to_have_css(*(settled or ("opacity", "0.5")))
        if call == "unannounced":
            # More frames than the sensor's check interval.
            page.evaluate(FRAMES, 90)
            judge_watches()
            consume_browser_errors(
                page,
                {
                    "code": "shift-watch-missed",
                    "node": ["#text", "p#unheard"],
                    "changed": ["opacity"],
                    "others": 1,
                },
            )
    page.evaluate(FRAMES, 90)
    judge_watches()


@pytest.mark.parametrize("surface", ["card", "inline"])
def test_message_age_may_shift_metadata_but_leaves_the_thread_in_place(
    browser, serve, surface
):
    """As days pass, a message's head says when it was said with more words, from how
    long ago ("just now") to "Yesterday" and its time, then its date and time, while
    the thread and its controls stay put.

    Metadata may move or stay reserved. The passive-region fault controls above
    exercise the watcher's permitted motion independently of this surface's layout.
    """
    source = (
        leaf_page(
            "Inline task thread",
            '<h1 id="title">Before the frost</h1><lf-test-plan id="jobs" label="Jobs">'
            '<lf-test-task id="bracket" status="active" talk>'
            "<strong>Which jobs can share a visit?</strong></lf-test-task></lf-test-plan>",
        )
        if surface == "inline"
        else QUESTION_PAGE
    )
    url = serve(
        source,
        events=[
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Check whether these jobs can share one visit.",
                "anchor": {"element": "bracket"},
            }
        ],
    )
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    resized(page, 1440, 900)
    if surface == "card":
        page.locator('.lf-margin-marker[data-lf-kinds="comment"]').click()
        # The card opens under the pointer, on its message's time, whose tooltip would
        # then stand while the time's words widen and follow them: a rest the user
        # meets rarely, and not the thread this test holds still.
        page.mouse.move(0, 0)
        surface_root = page.locator(".lf-margin-preview")
    else:
        surface_root = page.locator(".lf-page-thread[data-lf-runtime]")
    header = surface_root.locator(".lf-msg-head").first
    receipt = header.locator(".lf-msg-sending")
    timestamp = header.locator("time")
    expect(receipt).to_have_text(re.compile(r"^Queued for "))
    expect(timestamp).to_have_text(re.compile(r"^(just now|\d+m ago)$"))
    # The time of day the head says once the message is a day old, as the browser
    # writes it (state/clock.js, `timeOfDay`).
    clock = timestamp.evaluate(
        "node => new Date(node.dateTime)"
        ".toLocaleTimeString(undefined, {timeStyle: 'short'})"
    )
    # Age changes are news after Chrome's recent-input grace, even when opening the
    # surface and resizing it happened immediately before this clock transition.
    rendered(page)
    page.wait_for_function(
        "at => performance.now() - at > 500", arg=page.evaluate("performance.now()")
    )
    protected = surface_root.locator("b, button, leaf-text, .lf-msg-body")
    boxes = "nodes => nodes.map(node => node.getBoundingClientRect().toJSON())"
    before = protected.evaluate_all(boxes)
    assert before
    thread_before = surface_root.bounding_box()
    owner = header.locator("xpath=..")
    owner_before = owner.bounding_box()
    page.route("**/api/state*", refuse)
    now = datetime.now().astimezone()
    for delta, age in [
        (timedelta(days=1), f"Yesterday {clock}"),
        (timedelta(days=3), re.compile(rf"^\w+ \d{{1,2}} {re.escape(clock)}$")),
    ]:
        # Fixed Date advances the age without changing Chrome's monotonic clock;
        # LayoutShift, frame readings and input attribution still share native time.
        page.clock.set_fixed_time(now + delta)
        ticked(page)
        expect(timestamp).to_have_text(age)
        expect(receipt).to_have_text(re.compile(r"^Queued for "))
        judge_watches()
        assert surface_root.bounding_box() == thread_before
        assert owner.bounding_box() == owner_before
        assert protected.evaluate_all(boxes) == before


def test_a_jump_owns_the_fit_of_the_live_sample_it_brings_near(browser, serve):
    """A link that jumps to a live sample far down starts its page there (`whenNear`),
    and the frame fits that page as soon as it draws, carrying what follows it: the
    jump owns that landing, however late it comes. It owns nothing after the landing,
    so a control that moves once the frame has fitted is reported. A sample a script
    brings near, with no input, fits as news, and its fit is reported too."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Fit on arrival",
                '<p><a id="jump" href="#far">Jump to the sample</a></p>'
                '<div style="height: 400vh"></div>'
                + _far_sample("far", "after")
                + '<div style="height: 400vh"></div>'
                + _far_sample("scripted", "later")
                + '<div style="height: 100vh"></div>',
            )
        ),
    )
    fitted = """sample => {
        const frame = sample.querySelector('iframe');
        return sample.getAttribute('data-lf-load-state') === 'ready' && frame?.clientHeight < 300;
    }"""
    page.locator("#jump").click()
    page.wait_for_function(f"({fitted})(document.querySelector('#far'))")
    rendered(page)
    judge_watches()
    assert page.lf_errors == []

    page.locator("#after").evaluate("node => { node.style.marginTop = '40px'; }")
    rendered(page)
    judge_watches()
    consume_browser_errors(page, moved_within("button#after"))

    page.locator("#scripted").evaluate(
        "sample => sample.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    page.wait_for_function(f"({fitted})(document.querySelector('#scripted'))")
    rendered(page)
    judge_watches()
    moved = consume_browser_errors(page, {"code": "moved-without-input"})
    assert names_move(moved, "button#later"), moved
