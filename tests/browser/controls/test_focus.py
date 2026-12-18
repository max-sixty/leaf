"""Where keyboard focus goes and returns: scroll boxes' Tab stops, keyboard scrolling,
hand-back as layers close, focus kept through moves, and the frame audit."""

import re

import pytest
from interact_support import append_carried_log_record
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect
from render_cases_interaction import PANEL_PAGE, live_url, panel_comment
from render_cases_layout import PANEL_DIFF_MARKUP, serious_axe_violations
from render_cases_widgets import SCROLLED
from render_harness import (
    LONG_PAGE,
    RELEASE_FOCUS,
    REPLY_HOST_PAGE,
    held_frames,
    holding,
    leaf_page,
    open_page,
    panel_field,
    panel_settled,
    panel_view,
    put_preview_away,
    resized,
    round_trip,
    scroll_settled,
    shown,
    stamp_page,
    tab_onto,
    told,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import devtools, open_on_me
from leaf_dev.example_data import named_source
from leaf_dev.rings import current_location_ring, rings_drawn

pytestmark = pytest.mark.shifts_unsurveyed


def test_the_keyboard_reference_is_a_modal_tab_loop_and_returns_to_its_door(
    browser, serve
):
    """A dialog-shaped command reference behaves like a dialog for the native Tab walk."""
    page = open_page(browser, serve(LONG_PAGE))
    door = page.locator(".lf-fp-leaf")
    door.focus()
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    assert reference.evaluate("el => el.matches(':modal')"), (
        "the command reference looked modal but left the page interactive behind it"
    )
    stops = reference.locator("input, button, [tabindex]:not([tabindex='-1'])")
    assert stops.count() >= 2, "the reference had no meaningful native Tab loop"
    close = reference.locator(".lf-command-reference-close")
    # Walk until Tab comes back to a stop it reached before, so the walk has gone round
    # the loop whatever the number of command rows. Where Tab comes back in after
    # leaving the page is the browser's: Chromium's first stop is Close, Firefox's the
    # search.
    returned = False
    for _ in range(2 * (stops.count() + 2)):
        page.keyboard.press("Tab")
        assert reference.evaluate(
            "el => el.contains(document.activeElement)"
            "   || document.activeElement === document.body"
        ), "Tab escaped the command reference onto the suspended page"
        returned = page.evaluate(
            """() => {
              const seen = (window.lfTabStops ??= new Set());
              if (document.activeElement === document.body) return false;
              return seen.has(document.activeElement)
                || (seen.add(document.activeElement), false);
            }"""
        )
        if returned:
            break
    assert returned, "Tab never came back round to a stop it had reached"
    for _ in range(stops.count() + 2):
        page.keyboard.press("Shift+Tab")
        if close.evaluate("el => el === document.activeElement"):
            break
    expect(close).to_be_focused()
    # The keys read Close's preview, which the first Escape puts away
    # (dom/keyboard/AGENTS.md, "Escape"); the next closes the reference.
    put_preview_away(page)
    page.keyboard.press("Escape")
    expect(reference).to_be_hidden()
    expect(door).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_tab_from_the_pages_last_control_reaches_the_panel_s_row(
    engine, request, serve
):
    """The chrome's foreground is an empty box holding the panel and the overlays, so a
    Tab never stops on it: Tabs from the page's last control walk the panel's row as
    it stands, the field, the control in its corner (Dictate where the browser can
    dictate, else Send), then the leaf at the row's end. Firefox can give the open
    dialog a Tab stop of its own, which draws nothing between the page's last control
    and the panel."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(leaf_page("Tab order", '<p>Words <button id="last">Last</button></p>')),
    )
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("Tab")
    expect(page.locator("#last")).to_be_focused()
    page.keyboard.press("Tab")
    expect(panel_field(page)).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator(".lf-fp-field button:focus")).to_have_count(1)
    page.keyboard.press("Tab")
    expect(page.locator(".lf-fp-leaf")).to_be_focused()


def test_a_tab_before_the_frame_goes_on_from_a_control_under_the_panel_s_row(
    browser, serve
):
    """A Tab onto a control the panel's row covers brings the control above the row at
    the next render, or at the next key if that comes first (readings/landing-scroll.js,
    `landArrival`). So a second Tab pressed before that frame goes on to the next
    control, as it does after the frame, rather than letting go of the covered control
    and carrying on from the block the user is reading."""
    calls = "".join(
        f'<p style="margin-block:8rem"><button id="call-{i}" style="width:100%">'
        f"Call {i}</button></p>"
        for i in range(3)
    )
    spacer = '<div style="height:100vh"></div>'
    page = open_page(
        browser,
        serve(leaf_page("Calls", f'<h1 id="t">Calls</h1>{spacer}{calls}{spacer}')),
    )
    covered = """id => {
      const box = document.getElementById(id).getBoundingClientRect();
      const at = document.elementFromPoint((box.left + box.right) / 2,
                                           (box.top + box.bottom) / 2);
      return Boolean(at?.closest('.lf-fp-row'));
    }"""
    page.evaluate(
        """() => {
          const row = document.querySelector('.lf-fp-row').getBoundingClientRect();
          const call = document.getElementById('call-1').getBoundingClientRect();
          scrollBy({top: (call.top + call.bottom - row.top - row.bottom) / 2,
                    behavior: 'instant'});
        }"""
    )
    scroll_settled(page)
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("Tab")
    expect(page.locator("#call-0")).to_be_focused()
    rendered(page)
    assert not page.evaluate(covered, "call-0")
    assert page.evaluate(covered, "call-1")
    with held_frames(page):
        page.keyboard.press("Tab")
        expect(page.locator("#call-1")).to_be_focused()
        # The frame that would land the arrival is held, so the row still covers it.
        assert page.evaluate(covered, "call-1")
        page.keyboard.press("Tab")
        expect(page.locator("#call-2")).to_be_focused()


def test_the_keys_into_and_out_of_a_panel_thread_land_where_keys_act(browser, serve):
    """`g T` from the page stands Threads on its first row, which wears a ring, and
    Escape from a thread's reply in the panel stands the user on the thread's view,
    which wears none (floating-panel.css, `.lf-fp-view:focus`). A thread about the
    whole page opens in the panel whatever the user chose for threads."""
    url = serve(PANEL_PAGE)
    panel_comment(serve.page_dir, "Where should this explanation go?")
    page = open_page(browser, url)
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    row = page.locator(f"{panel_view('threads')} .lf-fp-thread").first
    expect(row).to_be_focused()
    assert current_location_ring(page), "Threads opened by key showed no ring"
    page.keyboard.press("Enter")
    reply = page.locator('.lf-fp-field leaf-text[name="reply"]')
    expect(reply).to_be_focused()
    page.keyboard.press("Escape")
    expect(page.locator(panel_view("thread"))).to_be_focused()
    # The box follows the Escape's layout on the next rendering, so wait for that
    # motion to start, then finish it.
    rendered(page)
    panel_settled(page, view="thread")
    drawn = rings_drawn(page)
    assert not [seen for seen in drawn if seen["here"]], drawn


def test_an_empty_threads_opened_by_key_wears_its_ring_on_the_stage(browser, serve):
    """`g T` on a page with no threads stands the user on Threads' view itself, which
    wears its ring on the stage it fills, as every view but a thread's does
    (floating-panel.css, `.lf-fp-stage`)."""
    page = open_page(browser, serve(PANEL_PAGE))
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    expect(page.locator(panel_view("threads"))).to_be_focused()
    rendered(page)
    panel_settled(page, view="threads")
    drawn = rings_drawn(page)
    worn = [seen["who"].split(" ")[0] for seen in drawn if seen["here"]]
    assert worn == ["div.lf-fp-stage"], drawn


def test_show_from_on_me_lands_in_the_card_it_opens(browser, serve):
    """On Me's Show on a question asked in a thread's words opens the thread's card on
    the page with the user in it. An arrival that stood them on the message On Me drew
    would let On Me closing drop them on the page."""
    page = open_page(browser, serve(named_source("ship-review")))
    open_on_me(page)
    card = page.locator(f"{panel_view('on-list')} .lf-fp-on-item").filter(
        has_text="Blocking on the vendor's fix"
    )
    card.locator(".lf-fp-show").click()
    preview = page.locator(".lf-margin-preview")
    expect(preview).to_be_visible()
    page.wait_for_function(
        "() => document.querySelector('.lf-margin-preview')"
        ".contains(document.activeElement)"
    )


def test_a_press_on_the_pages_words_is_a_newer_word_than_a_waiting_hold(browser, serve):
    """A hold hands focus back only if the user has not moved on since it began. With no
    stop on body, a press on the page's words takes focus off the control and puts it
    nowhere, with no focusin to count, so a hold still waiting would pull the user
    back from the words they had chosen."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "hold",
                '<h1 id="t">Hold</h1><details id="d"><summary>More</summary>'
                "<p>Inside.</p></details><p id='words'>Words to press.</p>",
            )
        ),
    )
    page.keyboard.press("Tab")
    page.locator("#d > summary").focus()
    page.evaluate(
        """async () => {
          const { holdFocus } = await window.__lfCheckApi();
          window.__restore = holdFocus(document.querySelector('main'));
        }"""
    )
    page.locator("#words").click()
    assert page.evaluate("() => document.activeElement === document.body")
    assert page.evaluate("() => window.__restore()") is False
    assert page.evaluate("() => document.activeElement === document.body")
    # Nor is the control the user left the place a later change drops them from: a
    # rebuild removing it, read after the press, holds nothing to hand them back to.
    assert (
        page.evaluate(
            """async () => {
          const { holdFocus } = await window.__lfCheckApi();
          const details = document.querySelector('#d');
          details.remove();
          return holdFocus(details) !== null;
        }"""
        )
        is False
    )


def test_a_page_nobody_has_touched_scrolls_from_the_keyboard(browser, serve):
    """A fresh page gives ordinary keyboard scrolling to the browser's root scrollport.

    Space, PageDown, and arrows work before a user has clicked anywhere. Leaf still
    places focus on body so there is a stable page location to return to after chrome,
    but scrolling doesn't depend on teaching the browser about a non-root box.

    All three keys, because they are one fact about which box the browser is scrolling
    rather than three rows in a table — a fix that reached only the key this test named
    would read as a working page here and a dead one to the user. The somewhere is
    asserted as well as the scrolling, and `body` is where focus sits by default: what
    that pins is the page itself as the place to stand, rather than a box built to hold
    the user, which would have a ring to draw and a Tab stop to spend."""
    page = open_page(browser, serve(LONG_PAGE))
    assert page.evaluate("() => document.activeElement === document.body")
    assert (
        page.evaluate("() => getComputedStyle(document.body).outlineStyle") == "none"
    ), "the page wears a focus ring before the user has pressed anything"

    for key in ("Space", "PageDown", "ArrowDown"):
        # Programmatic, so the page is still one nobody has put themselves in: a click
        # to get back to the top would be the very thing this test says is not needed.
        page.evaluate("() => { document.scrollingElement.scrollTop = 0; }")
        page.keyboard.press(key)
        try:
            page.wait_for_function(SCROLLED)
        except PlaywrightTimeout:
            # The console with it: the press can move nothing because the runtime
            # threw, and this names what it said.
            pytest.fail(
                f"{key} moved nothing on a page nobody had clicked in:\n"
                + shown(page.lf_errors)
            )
        # And then the rest of the glide, so the next key's reset lands on a scroll
        # that is over rather than on one still on its way somewhere.
        scroll_settled(page)


def test_a_press_on_a_scroll_box_tab_reached_leaves_it_a_tab_stop(browser, serve):
    """A press in an overflowing box lends it a stop for the user's stay, and Tab
    leaving takes the stop back, so Shift+Tab returns to the box, which then has no stop
    of its own. A press there again, on the box the user already stands on, lends one
    that Tab takes back as well, or Shift+Tab would skip the box from then on."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Box",
                '<h1>Box</h1><div id="box" style="height:6em;overflow:auto">'
                '<p id="words">Words to press.</p>'
                + "<p>More words below.</p>" * 30
                + '</div><p><button id="after">After</button></p>',
            )
        ),
    )
    box = page.locator("#box")
    for _ in range(2):
        page.locator("#words").click()
        expect(box).to_be_focused()
        # The press is over at the task after its click; a Tab before then ends it.
        page.evaluate("() => new Promise((r) => setTimeout(() => setTimeout(r)))")
        page.keyboard.press("Tab")
        expect(page.locator("#after")).to_be_focused()
        page.keyboard.press("Shift+Tab")
        expect(box).to_be_focused()
        expect(box).not_to_have_attribute("tabindex", re.compile(".*"))


def test_a_press_after_one_focus_never_reached_keeps_the_box_stop_as_it_stands(
    browser, serve
):
    """A press focus never reaches, as a scripted press's, is over only as the next
    press begins. A next press on the same box keeps the stop the first one lent rather
    than taking it back and lending it again in one script, which the write watch
    reports, and the stop goes once that press is over too."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Box",
                '<h1>Box</h1><div id="box" style="height:6em;overflow:auto">'
                '<p id="words">Words to press.</p>'
                + "<p>More words below.</p>" * 30
                + "</div>",
            )
        ),
    )
    # Each press in a task of its own, as a user's are; the write watch judges each.
    page.evaluate("""async () => {
        const words = document.getElementById('words');
        const at = {bubbles: true, composed: true, isPrimary: true, pointerId: 1,
                    button: 0};
        for (let i = 0; i < 2; i++) {
            words.dispatchEvent(new PointerEvent('pointerdown', {...at, buttons: 1}));
            words.dispatchEvent(new PointerEvent('pointerup', at));
            await new Promise((r) => setTimeout(r));
        }
    }""")
    box = page.locator("#box")
    # The second press, not yet over, still holds the stop it took over.
    expect(box).to_have_attribute("tabindex", "-1")
    page.locator("h1").click()
    expect(box).not_to_have_attribute("tabindex", re.compile(".*"))


def test_esc_hands_the_page_back_after_it_has_closed_the_last_panel(browser, serve):
    """Putting On Me away hands the user back the page, however they opened it.

    Opened with the pointer, the view takes focus; opened from the keyboard, its first
    row does. Either way Escape lands on the page rather than on the leaf that opened
    it: a focused button there would own the user's next Space, so the view they had
    just dismissed would come back and nothing would say why.

    The scroll is what the landing has to hand back. Root scrolling is native, but a
    focused button still owns Space; focus therefore returns to the page rather than
    merely blurring to nowhere."""
    url = serve(LONG_PAGE, comments=1)
    # Something waits on the user, so the leaf opens On Me.
    panel_comment(serve.page_dir, "Ship it today?", author="agent", question=True)
    page = open_page(browser, url)
    toggle = page.locator(".lf-fp-leaf")
    panel = page.locator(panel_view("on-list"))
    ringed = """() => getComputedStyle(document.querySelector('.lf-fp-leaf'))
      .outlineStyle !== 'none'"""
    top = "() => document.scrollingElement.scrollTop"
    on_body = "() => document.activeElement === document.body"

    # A user reading: native Space still pages through the document from body.
    page.keyboard.press("Space")
    page.wait_for_function(SCROLLED)
    scroll_settled(page)
    was = page.evaluate(top)

    # Opened with the pointer, the view the user asked for holds the focus.
    toggle.click()
    expect(panel).to_be_visible()
    expect(panel).to_be_focused()

    # Closed with the key, the user is back on the page: nothing rings, and Space is
    # the page's again rather than the button's.
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    assert page.evaluate(on_body)
    assert not page.evaluate(ringed)
    # And body wears no ring of its own, which is the thing a focus does that a blur
    # cannot: the user has to be somewhere, and the somewhere must not be drawn.
    assert (
        page.evaluate("() => getComputedStyle(document.body).outlineStyle") == "none"
    ), "landing on the page drew a ring around it"
    page.keyboard.press("Space")
    expect(panel).to_be_hidden()
    page.wait_for_function(
        "(was) => document.scrollingElement.scrollTop > was", arg=was
    )
    scroll_settled(page)

    # Opened from the keyboard, and left the same way one opened by pointer is: the
    # view's parent is the document, so Escape lands the user there rather than on
    # the leaf that reopens it.
    tab_onto(toggle)
    assert page.evaluate(ringed), "the control the user is located on says nothing"
    page.keyboard.press("Enter")
    expect(panel).to_be_visible()
    # Opened by a key, the user stands in the view, on its first row where it has one.
    page.wait_for_function(
        "view => document.querySelector(view)?.contains(document.activeElement)",
        arg=panel_view("on-list"),
    )
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    assert page.evaluate(on_body)

    # And Space is the page's again.
    page.keyboard.press("Escape")
    assert page.evaluate(on_body)
    assert not page.evaluate(ringed)


def test_a_scroll_box_in_a_panel_reply_gets_reach_marks_and_native_focus(
    browser, serve
):
    """The panel holds the same scroll boxes the page does — a reply carries whatever
    widget markup the gate allows — and its column is the narrower of the two, so a box
    that scrolls anywhere scrolls here.

    A sweep standing where each message body is built would need two things it does not
    have: that body is not in the document yet, where `getComputedStyle` answers "" for
    every property, and the widget in it has not rendered, where the look a scroll box
    has arrives with the class its module sets on the way out. It would read an empty
    overflow off everything it walked and tag nothing, which reads as coverage.

    The reply arrives while the panel is already open, because that is the case with
    exactly one reconcile in it. A diff renders asynchronously, so a sweep run where the
    panel inserts its nodes walks a host that has drawn nothing yet, and the panel
    does not reconcile on a timer to fix it later: it reconciles on an open, on a fold
    finishing, and on a new event. Seeding the reply before the page loads gives
    two reconciles and hides all of that."""
    url = serve(REPLY_HOST_PAGE)
    d = serve.page_dir
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "c-diff",
            "author": "user",
            "revision": 1,
            "text": "What does the change look like?",
        },
    )
    page = open_page(browser, url)
    open_panel_thread(page, "c-diff")  # the thread is open and reconciled once
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "c-diff",
            "revision": 1,
            "text": "The one line that decides it:\n\n" + PANEL_DIFF_MARKUP,
        },
    )
    told(page)
    viewport = page.locator("#rp-diff code[data-code]")
    expect(viewport).to_have_attribute("data-lf-more-after", "")
    scrolls = viewport.evaluate("(vp) => Math.round(vp.scrollWidth - vp.clientWidth)")
    assert scrolls > 0, "this diff fits the panel, so it proves nothing"
    viewport.focus()
    expect(viewport).to_be_focused()


def test_the_accessibility_audit_reads_exposed_frames_and_their_names(browser, serve):
    """Hidden documents are absent; exposed documents and frame names are audited."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Frame audit",
                """<h1>Frame audit</h1>
<iframe id="hidden-frame" title="Hidden practice" hidden srcdoc="<button></button>"></iframe>
<iframe title="Hidden from assistive technology" aria-hidden="true" tabindex="-1"
  srcdoc="<button></button>"></iframe>
<iframe id="shown-frame" title="Visible practice"
  srcdoc="<html lang='en'><title>Practice</title><body><main><h1>Practice</h1>
    <button></button></main></body></html>"></iframe>
""",
            )
        ),
    )
    shown = page.locator("#shown-frame")
    child = shown.element_handle().content_frame()
    child.evaluate("""async () => {
      const frame = document.createElement('iframe');
      frame.id = 'nested-frame';
      frame.title = 'Nested practice';
      frame.srcdoc = `<html lang="en"><title>Nested practice</title><body><main>
        <h1>Nested practice</h1><button></button></main></body></html>`;
      const loaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
      document.body.append(frame);
      await loaded;
    }""")
    page.evaluate("""async () => {
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      const frame = document.createElement('iframe');
      frame.title = 'Hidden shadow practice';
      frame.srcdoc = '<button></button>';
      host.attachShadow({mode: 'open'}).append(frame);
      document.body.append(host);
      await new Promise(resolve => frame.addEventListener('load', resolve, {once: true}));
    }""")
    violations, _ = serious_axe_violations(page)
    assert [violation["id"] for violation in violations] == [
        "button-name",
        "button-name",
    ], "both exposed documents must be audited"

    child.locator("button").evaluate("button => button.textContent = 'Continue'")
    child.frame_locator("#nested-frame").locator("button").evaluate(
        "button => button.textContent = 'Continue'"
    )
    shown.evaluate("frame => frame.removeAttribute('title')")
    violations, _ = serious_axe_violations(page)
    assert [violation["id"] for violation in violations] == ["frame-title"]

    shown.evaluate("frame => frame.title = 'Visible practice'")
    violations, report = serious_axe_violations(page)
    assert violations == [], report


def test_late_scroll_surfaces_gain_continuation_marks_and_native_keyboard_reach(
    browser, serve
):
    """Scroll surfaces added after upgrade get continuation marks without a lent
    `tabindex`, and Chrome 132+'s native keyboard-focusable scroller reaches them via Tab."""
    page = open_page(
        browser,
        serve(leaf_page("Late scrollers", '<button id="before">Before</button>')),
    )
    resized(page, 420, 900)
    page.evaluate(
        """() => {
          const authored = document.createElement('div');
          authored.id = 'late-authored';
          authored.className = 'lf-scroll';
          authored.style.cssText = 'width:220px;overflow-x:auto;white-space:nowrap';
          authored.textContent = 'a'.repeat(500);
          const native = document.createElement('pre');
          native.id = 'late-native';
          native.style.cssText = 'width:220px;white-space:pre';
          native.textContent = 'b'.repeat(500);
          document.querySelector('main').append(authored, native);
        }"""
    )
    for selector in ("#late-authored", "#late-native"):
        surface = page.locator(selector)
        expect(surface).to_have_attribute("data-lf-more-after", "")
        assert surface.evaluate("el => el.scrollWidth > el.clientWidth"), selector
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    expect(page.locator("#late-authored")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#late-native")).to_be_focused()


# Controls to Tab onto at a scroller's edge. Each wears its ring on a different box:
# the radio on itself, a playground choice on its face, a joined option group's pick on
# its row.
EDGE_CONTROLS = {
    "radio": '<p><label><input id="at" type="radio" name="r" checked> Pick</label></p>',
    "playground": (
        '<lf-group id="pg-ask" label="Which tone?">'
        '<lf-playground id="pg"><aside><fieldset id="tone"><legend>Tone</legend>'
        '<label id="tone-quiet"><input type="radio" name="tone" value="quiet" checked> Quiet</label>'
        '<label id="tone-bold"><input type="radio" name="tone" value="bold"> Bold</label>'
        "</fieldset></aside>"
        "<p>Preview</p><lf-playground-output>Use"
        ' <output for="tone"></output></lf-playground-output>'
        "</lf-playground></lf-group>"
    ),
    "options": (
        '<lf-group id="op-ask" label="Which one?">'
        '<lf-options id="op"><lf-option id="op-a">Alpha</lf-option>'
        '<lf-option id="op-b">Beta, the second choice</lf-option></lf-options>'
        "</lf-group>"
    ),
    "filter": (
        '<lf-diff id="patch"><pre>'
        + "".join(
            f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
            "@@ -1,1 +1,1 @@\n-old\n+new\n"
            for name in ("one.py", "two.py")
        )
        + "</pre></lf-diff>"
    ),
}
EDGE_TARGETS = {
    "radio": "#at",
    "playground": "#pg input:checked",
    "options": "#op-b .lf-pick",
    "filter": "#patch .lf-diff-search input",
    "table": "#wide td:nth-child(11) a",
}


def edges_page(control):
    entries = [f'<p><a href="#log-{i}">Entry {i}</a></p>' for i in range(60)]
    return leaf_page(
        "controls at scrollers' edges",
        '<h1 id="t">Edges</h1>\n<div id="log" data-bound="start">'
        + "".join(entries[:30])
        + EDGE_CONTROLS.get(control, "")
        + "".join(entries[30:])
        + '</div>\n<table id="wide"><tbody><tr>'
        + "".join(
            f'<td><a href="#cell-{i}">Cell&nbsp;link&nbsp;{i}</a></td>'
            for i in range(30)
        )
        + "</tr></tbody></table>",
    )


GROUPED_SIDE_LIST = leaf_page(
    "a grouped queue",
    '<header><h1>Queue</h1></header><lf-tabs id="queue" list="side">'
    + "".join(
        f'<lf-tab id="t-{n}" label="Ticket {n}" group="Group {n // 10}">'
        f"<p>Ticket {n}.</p></lf-tab>"
        for n in range(30)
    )
    + "</lf-tabs>",
    layout="workspace",
)

# Stands `el` `past` pixels beyond `edge` of the box `port` names around it.
PLACE_PAST_EDGE = """(el, [port, edge, past]) => {
  const box = el.closest(port);
  const top = box.getBoundingClientRect().top + box.clientTop;
  const at = el.getBoundingClientRect();
  box.scrollTop += edge === 'foot'
    ? at.bottom - (top + box.clientHeight) - past
    : at.top - top + past;
}"""

# How much shorter than the list's band the run from the group's label to the tab
# `el` would have to be to fit with 7px to spare: the shortfall of the tab's ring room
# at both ends.
RUN_SHORTFALL = """(el) => {
  const strip = el.closest('[role=tablist]');
  const run = document.createRange();
  run.setStartBefore(el.parentElement.querySelector(':scope > .lf-tab-group'));
  run.setEndAfter(el);
  const style = getComputedStyle(strip);
  const band = strip.clientHeight - (parseFloat(style.scrollPaddingTop) || 0)
    - (parseFloat(style.scrollPaddingBottom) || 0);
  return band - run.getBoundingClientRect().height - 7;
}"""

# How far `el` stands inside `edge` of that box, and how far its ring reaches past it.
ROOM_AT_EDGE = """(el, [port, edge]) => {
  const box = el.closest(port);
  const top = box.getBoundingClientRect().top + box.clientTop;
  const at = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return {
    room: edge === 'foot' ? top + box.clientHeight - at.bottom : at.top - top,
    ring: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset),
  };
}"""


# One step of `handBack`, run as a layer closes with the user inside it: `layer` holds
# the button they stand on, and hiding it drops their focus. `shut` is a hidden button
# and `open` a shown one, both at the end of `main`.
HAND_BACK = """async (step) => {
  const {handBack} = await window.__lfCheckApi();
  const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
  const main = document.querySelector('main');
  const made = (tag, id, parent = main, hidden = false) => {
    document.getElementById(id)?.remove();
    const node = document.createElement(tag);
    node.id = id;
    node.textContent = id;
    node.hidden = hidden;
    parent.prepend(node);
    return node;
  };
  const open = made('button', 'open'), shut = made('button', 'shut', main, true);
  const layer = made('div', 'layer');
  made('button', 'inside', layer).focus();
  layer.hidden = true;
  if (step === 'first that lands') handBack(shut, open);
  if (step === 'disabled first') {
    const disabled = made('button', 'disabled');
    disabled.disabled = true;
    handBack(disabled, open);
  }
  if (step === 'nothing to land on') handBack(document.createElement('button'));
  if (step === 'body') handBack(document.body);
  if (step === 'shown by the next frame') {
    handBack(shut);
    shut.hidden = false;
  }
  if (step === 'user moved on') {
    handBack(shut);
    open.focus();
    shut.hidden = false;
  }
  if (step === 'user pressed another key') {
    handBack(shut);
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'x', bubbles: true}));
    shut.hidden = false;
  }
  if (step === 'user landed and let go') {
    handBack(shut);
    open.focus();
    open.blur();
    shut.hidden = false;
  }
  await frame();
  await frame();
  const at = document.activeElement;
  return at.id || at.localName;
}"""


def test_a_closing_layer_hands_the_user_back_to_the_first_place_that_takes_them(
    browser, serve
):
    """Every closer names where the user goes back to, most particular first, and
    `handBack` lands them on the first that takes focus. A place still in the document
    gets the next frame, for a close whose own paint still hides it, unless the user
    moved, let go after a landing, or pressed another key first. With nowhere to go
    the user is let go on the block they are reading, so their next Tab carries on
    from it: not from the closed layer, which is where the browser left them, and
    not from the top of the document, which is where focusing the body would. The
    body is nowhere, for an opener read while nothing held focus."""
    page = open_page(browser, serve(LONG_PAGE))
    landed = {
        step: page.evaluate(HAND_BACK, step)
        for step in [
            "first that lands",
            "shown by the next frame",
            "user moved on",
            "user pressed another key",
            "user landed and let go",
            "disabled first",
        ]
    }
    assert landed == {
        "first that lands": "open",
        "shown by the next frame": "shut",
        "user moved on": "open",
        "user pressed another key": "body",
        "user landed and let go": "body",
        "disabled first": "open",
    }
    for step in ["nothing to land on", "body"]:
        assert page.evaluate(HAND_BACK, step) == "body"
        page.keyboard.press("Tab")
        assert page.evaluate("() => !document.activeElement.matches('#open, #shut')"), (
            f"{step}: the next Tab did not carry on from the block being read"
        )


@pytest.mark.parametrize(
    "new_anchored_comment_box", [False, True], ids=["control", "anchored-comment-box"]
)
def test_a_reaction_withdrawal_does_not_take_back_a_newer_place(
    browser, serve, new_anchored_comment_box
):
    """Taking a reaction back ends its response gesture before the log answers it."""
    source = leaf_page(
        "A later response",
        '<h1>Review</h1><section id="first"><h2>First passage</h2>'
        '<button id="first-control">First control</button></section>'
        '<div style="height:1500px"></div>'
        '<section id="later"><h2>Later passage</h2>'
        '<button id="later-control">Later control</button></section>'
        '<div style="height:1200px"></div>',
    )
    url = serve(source)
    append_carried_log_record(
        serve.page_dir,
        {
            "id": "reaction-in-force",
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "emoji": "👍",
            "anchor": {"element": "first-control"},
        },
    )
    page = open_page(browser, url)
    page.locator("#first-control").click()
    page.keyboard.press("e")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    page.keyboard.press("1")
    holding(page, held, 1, "the reaction withdrawal")
    page.locator("#later-control").click()
    current = page.locator("#later-control")
    if new_anchored_comment_box:
        page.keyboard.press("c")
        current = page.locator(".lf-response-control")
        write(current, "Keep this newer draft")
    expect(current).to_be_focused()
    before = page.evaluate("scrollY")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect(current).to_be_visible()
    expect(current).to_be_focused()
    assert page.evaluate("scrollY") == before
    if new_anchored_comment_box:
        expect(current).to_have_js_property("value", "Keep this newer draft")
    withdrawn = events_model.read_events(serve.page_dir)[-1]
    assert (withdrawn["kind"], withdrawn["undoes"]) == (
        "undo",
        "reaction-in-force",
    )


@pytest.mark.parametrize(
    "newer_control", [False, True], ids=["arrival", "newer-control"]
)
def test_a_reference_command_finishes_its_gesture_before_a_newer_control(
    browser, serve, newer_control
):
    """Modal close and command dispatch share one gesture, before another input arrives."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Reference arrival",
                '<h1>Review</h1><div style="height:1200px"></div>'
                # The second press has to reach a page control clear of Comment's card.
                '<button id="later">Later control</button>'
                '<div style="height:180px"></div>'
                '<button id="origin">Original control</button>'
                '<div style="height:1000px"></div>',
            )
        ),
    )
    page.locator("#origin").click()
    page.keyboard.press("?")
    search = page.get_by_role("combobox", name="Search commands")
    search.fill("comment on the control")
    command = page.get_by_role("option", name=re.compile(r"^Comment on the control\b"))
    expect(command).to_be_visible()
    with held_frames(page):
        box = command.bounding_box()
        assert box is not None
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        expect(page.locator(".lf-command-reference")).to_be_hidden()
        if newer_control:
            box = page.locator("#later").bounding_box()
            assert box is not None
            page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            expect(page.locator("#later")).to_be_focused()
        before = page.evaluate("scrollY")
    rendered(page)
    if newer_control:
        expect(page.locator("#later")).to_be_focused()
    else:
        expect(page.locator(".lf-response-control")).to_be_focused()
        expect(page.locator("#origin")).to_have_attribute("data-lf-projected-mark", "")
    assert page.evaluate("scrollY") == before


def test_retained_moves_keep_native_editor_and_frame_state(browser, serve, subtests):
    """A reorder or a move to another parent keeps the user typing in the moved row,
    with no focus hold of the caller's, whether or not the browser has `moveBefore`;
    a native move also keeps the row's iframe document.

    Each case paints its own rows into its own pair of parents on one page. The cases
    without `moveBefore` delete it from the page, so they come last."""
    cases = [True, False]
    parents = "".join(
        f'<div id="rows-{index}"></div><div id="other-{index}"></div>'
        for index in range(len(cases))
    )
    page = open_page(
        browser,
        serve(leaf_page("Retained rows", f"<h1>Retained rows</h1>{parents}")),
    )
    for index, native_move in enumerate(cases):
        with subtests.test(native_move=native_move):
            page.evaluate(
                """async ([index, nativeMove]) => {
              const {setChildren: orderChildren, move} = await window.__lfCheckApi();
              const rows = document.querySelector(`#rows-${index}`);
              if (!nativeMove) Element.prototype.moveBefore = undefined;
              const nodes = ['a', 'b', 'c'].map(id => {
                const row = document.createElement('div');
                row.dataset.row = id;
                row.innerHTML = `<input aria-label="${id}-${index}">
                  <iframe title="${id}-${index}" srcdoc="<p>Retained frame</p>"></iframe>`;
                return row;
              });
              const paint = nodes => orderChildren(rows, nodes);
              paint(nodes);
              const editor = rows.querySelector('[data-row=c] input');
              editor.addEventListener('blur', () => window.blurs++);
              editor.addEventListener('keydown', event => {
                if (event.key === 'ArrowUp' && event.altKey) {
                  event.preventDefault();
                  paint([nodes[2], nodes[0], nodes[1]]);
                } else if (event.key === 'ArrowDown' && event.altKey) {
                  event.preventDefault();
                  const other = document.querySelector(`#other-${index}`);
                  move(other, nodes[2], null);
                }
              });
            }""",
                [index, native_move],
            )
            editor = page.get_by_role("textbox", name=f"c-{index}", exact=True)
            editor.fill("unfinished words")
            editor.evaluate("node => node.setSelectionRange(3, 9, 'backward')")
            # Counted from here, once the last case's editor has given up the focus.
            page.evaluate("window.blurs = 0")
            frame = page.locator(f'iframe[title="c-{index}"]')
            expect(
                page.frame_locator(f'iframe[title="c-{index}"]').locator("p")
            ).to_have_text("Retained frame")
            frame.evaluate("node => window.heldDocument = node.contentDocument")
            for key, parent in [
                ("Alt+ArrowUp", f"#rows-{index}"),
                ("Alt+ArrowDown", f"#other-{index}"),
            ]:
                page.keyboard.press(key)
                expect(page.locator(f"{parent} > [data-row=c]")).to_have_count(1)
                if key == "Alt+ArrowUp":
                    expect(
                        page.locator(f"#rows-{index} > [data-row]").first
                    ).to_have_attribute("data-row", "c")
                expect(editor).to_be_focused()
                expect(editor).to_have_value("unfinished words")
                assert editor.evaluate(
                    "node => [node.selectionStart, node.selectionEnd, node.selectionDirection]"
                ) == [3, 9, "backward"]
                if native_move:
                    assert page.evaluate("window.blurs") == 0
                    assert frame.evaluate(
                        "node => node.contentDocument === window.heldDocument"
                    )
                else:
                    # The row left the document and came back, which its frame's new
                    # document shows in every engine; only Chromium also blurs the
                    # editor as it goes.
                    assert frame.evaluate(
                        "node => node.contentDocument !== window.heldDocument"
                    )


def test_unfocused_editor_move_leaves_later_selection_alone(browser, serve):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Editor caret",
                "<h1>Editor caret</h1><div id='first'></div><div id='second'></div>",
            )
        ),
    )
    page.evaluate("""() => new Promise(resolve => {
      const field = document.createElement('leaf-text');
      field.value = 'Intentional selection';
      document.querySelector('#first').append(field);
      document.addEventListener('selectionchange', () => queueMicrotask(resolve), {once: true});
      field.focus();
      field.setSelectionRange(4, 4);
    })""")
    held = page.evaluate("""() => {
      const field = document.querySelector('#first leaf-text');
      field.blur();
      const unfocused = !field.matches(':focus');
      document.querySelector('#second').moveBefore(field, null);
      return [field.selectionStart, unfocused];
    }""")
    assert held == [4, True]
    editor = page.locator("#second leaf-text")
    page.evaluate("""() => new Promise(resolve => {
      document.addEventListener('selectionchange', () => queueMicrotask(resolve), {once: true});
      const field = document.querySelector('#second leaf-text');
      field.focus();
      field.setSelectionRange(9, 9);
    })""")
    expect(editor).to_be_focused()
    assert editor.evaluate("node => [node.selectionStart, node.selectionEnd]") == [9, 9]


def test_an_empty_field_reads_the_same_before_and_after_its_editor_builds(
    browser, serve
):
    """An empty text field builds its editor only when the user arrives in it. The box
    drawn in its place, were it a textbox in Chromium's accessibility tree but not an
    editable one, would let a screen reader describe the field differently before the
    user arrived. Every named node the field gives the tree reads the same before Tab
    builds the editor and after, and the key typed on arrival lands in the field.

    The box is a textarea, and Chromium's tree reads two things of it differently
    from the editor: the empty textarea gives no value where the editor's empty
    document gives one line break, and the textarea states `invalid: false`, which
    the editor's node leaves out. The test holds each value to exactly its own empty
    form; no screen reader has been run against either."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Empty field",
                "<h1>Empty field</h1><p id='hint'>Markdown works</p>"
                "<button id='before'>Before</button><div id='holder'></div>",
            )
        ),
    )
    page.evaluate("""() => {
      const field = document.createElement('leaf-text');
      field.setAttribute('aria-label', 'Reply');
      field.setAttribute('placeholder', 'Write a reply');
      field.setAttribute('aria-describedby', 'hint');
      document.querySelector('#holder').append(field);
    }""")
    cdp = devtools(page)

    def field_nodes():
        """The field's named nodes, and apart the value of the one that takes input."""
        nodes = [
            node
            for node in cdp.send("Accessibility.getFullAXTree")["nodes"]
            if not node["ignored"] and node.get("name", {}).get("value") == "Reply"
        ]
        values = [
            node.get("value", {}).get("value")
            for node in nodes
            if any(prop["name"] == "editable" for prop in node.get("properties", []))
        ]
        return values, sorted(
            (
                node["role"]["value"],
                node.get("description", {}).get("value") or "",
                sorted(
                    (prop["name"], prop["value"].get("value"))
                    for prop in node.get("properties", [])
                    if prop["name"] != "focused"
                    and (prop["name"], prop["value"].get("value"))
                    != ("invalid", "false")
                ),
            )
            for node in nodes
        )

    values, before = field_nodes()
    # The textarea's empty value gives the tree no value at all.
    assert values == [None]
    field = page.locator("#holder leaf-text")
    page.locator("#before").focus()
    page.keyboard.press("Tab")
    page.keyboard.type("x")
    expect(field).to_be_focused()
    field.evaluate(
        "node => new Promise(resolve => node.value ? resolve() : "
        "node.addEventListener('input', resolve, {once: true}))"
    )
    assert field.evaluate("node => node.value") == "x"
    page.keyboard.press("Backspace")
    page.evaluate(RELEASE_FOCUS)
    values, after = field_nodes()
    # The editor's empty document is one line, which the tree reads as a line break.
    assert values == ["\n"]
    assert after == before


def test_a_field_a_revision_replaces_under_a_click_keeps_its_focus_shown(
    browser, serve
):
    """A text field the user clicked into keeps its focus shown when a revision replaces
    it before they type, though the placement that puts them back follows a press,
    which lands on any other control unseen."""

    def source(box):
        return leaf_page(
            "Field across a revision",
            '<p id="intro">Name the release.</p>'
            f'<{box}><input id="release-name" type="text"></{box}>',
        )

    page = open_page(browser, live_url(serve(source("p"))))
    field = page.locator("#release-name")
    field.click()
    expect(field).to_be_focused()
    revision = int(
        page.locator('meta[name="lf-revision"][data-lf-runtime]').get_attribute(
            "content"
        )
    )
    page.evaluate(
        "() => { document.getElementById('release-name').dataset.was = '1'; }"
    )
    stamp_page(serve.page_dir, source("div"), "Hold the field in a box")
    wait_for_revision(page, revision + 1)
    # The revision drew a new field, so the focus on it is the placement's.
    assert field.evaluate("el => el.dataset.was === undefined")
    expect(field).to_be_focused()
    assert field.evaluate("el => el.matches(':focus-visible')")
