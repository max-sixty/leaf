"""The page's keys: control keys activating once, global shortcuts leaving browser keys
alone, keys typed into Leaf's fields staying out of the page's listeners, the reading
keys' steps, and the comparison's one door."""

import math

import pytest
from in_page import landing
from playwright.sync_api import expect
from render_cases_navigation import KEYS_PAGE, SMOOTH_LONG_PAGE, _publish, compose
from render_harness import (
    LONG_PAGE,
    available_commands,
    compare_with,
    draft_control,
    open_page,
    panel_view,
    round_trip,
    scroll_settled,
    sending,
)

from leaf.log import event_log as events_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_registered_control_keys_activate_once(browser, serve):
    """A native draft button activates without a Leaf binding. The selectable option
    mark is the explicit exception and owns its Space row.

    Activation happens once per press however long the key is held. A keydown listener
    hears repeats, and a mark that toggles per repeat posts a `choose` for each one. Repeats
    are dispatched rather than driven because no automation holds a key down; the browser
    delivers this event with `repeat` set."""
    page = open_page(browser, serve(KEYS_PAGE))

    pencil = draft_control(page, "edit", "draft-ops")
    assert pencil.evaluate("el => el.localName") == "button"
    expect(pencil).to_have_attribute("type", "button")
    pencil.focus()
    page.keyboard.press("Enter")
    editor = page.locator("#draft-ops leaf-text")
    expect(editor).to_be_focused()
    focus_paint = page.locator("#draft-ops").evaluate(
        """host => {
          const editor = host.querySelector('leaf-text');
          const hs = getComputedStyle(host), es = getComputedStyle(editor);
          return {
            host: {outline: hs.outlineStyle, width: parseFloat(hs.outlineWidth),
              offset: hs.outlineOffset},
            editor: {outline: es.outlineStyle, shadow: es.boxShadow},
          };
        }"""
    )
    assert focus_paint["host"]["outline"] != "none"
    assert focus_paint["host"]["width"] >= 2
    assert focus_paint["editor"] == {
        "outline": "none",
        "shadow": "none",
    }, "the draft's one editing surface acquired a second focus box"
    page.emulate_media(forced_colors="active")
    forced = page.locator("#draft-ops").evaluate(
        """host => {
          const editor = host.querySelector('leaf-text');
          const hs = getComputedStyle(host);
          const highlight = document.createElement('i');
          highlight.style.color = 'Highlight';
          host.append(highlight);
          const ink = getComputedStyle(highlight).color;
          highlight.remove();
          return {
            host: [hs.outlineStyle, parseFloat(hs.outlineWidth), hs.outlineOffset],
            ink: hs.outlineColor === ink,
            editor: getComputedStyle(editor).outlineStyle,
          };
        }"""
    )
    assert forced == {
        "host": ["solid", focus_paint["host"]["width"], focus_paint["host"]["offset"]],
        "ink": True,
        "editor": "none",
    }, "forced colors keep the draft's ring where it stands, in Highlight"
    page.emulate_media(forced_colors="none")
    page.keyboard.press("Escape")

    mark = page.locator("#opts .lf-pick").first
    mark.focus()
    page.keyboard.press(" ")
    expect(page.locator("#opts lf-option[selected]")).to_have_count(1)
    chosen = page.locator("#opts lf-option[selected]").get_attribute("id")
    mark.evaluate("""el => {
        for (let i = 0; i < 5; i++)
            el.dispatchEvent(new KeyboardEvent('keydown',
                {key: ' ', repeat: true, bubbles: true, cancelable: true}));
    }""")
    expect(page.locator(f"#{chosen}[selected]")).to_have_count(1)
    # The mark paints its own press before the post answers, so the DOM leads the log:
    # read the file straight after and the first press's event may not be in it yet,
    # which reads exactly like a press that sent nothing. A press that sent nothing
    # satisfies this too, which is what makes it the right wait for both assertions —
    # the repeats below must add none of their own.
    round_trip(page)
    sent = events_model.read_events(serve.page_dir)
    assert [e for e in sent if e.get("verb") == "choose"] != [], (
        "the first press sent nothing, so the repeats below had nothing to duplicate"
    )
    assert len([e for e in sent if e.get("verb") == "choose"]) == 1, (
        "a held key sent one decision per repeat"
    )


def test_global_shortcuts_leave_other_browser_navigation_keys_alone(browser, serve):
    """The document-level dispatcher owns a few character key shortcuts, not the
    keyboard. Space, Shift+Space, arrows, Home/End, and PageUp/PageDown must still reach
    the browser when focus is in the authored page
    rather than a widget control.

    Observe `defaultPrevented` on real key events instead of asserting that Chrome
    happened to scroll: scrolling depends on viewport and focus geometry, while
    canceling the event is the runtime decision under test. `?` is the positive
    control proving the observer sees a key the dispatcher intentionally consumes.
    Observe every key on the window, after focused content and Leaf's own listener on
    the document have had a chance to cancel it."""
    page = open_page(browser, serve(KEYS_PAGE))
    keys = [
        "Space",
        "Shift+Space",
        "ArrowUp",
        "ArrowDown",
        "ArrowLeft",
        "ArrowRight",
        "Home",
        "End",
        "PageUp",
        "PageDown",
        "?",
    ]
    page.evaluate(
        """keys => {
          const pageContent = document.querySelector("main");
          pageContent.tabIndex = -1;
          pageContent.focus();
          window.lfObservedKeys = {};
          window.addEventListener("keydown", event => {
            const key = event.key === " "
              ? (event.shiftKey ? "Shift+Space" : "Space") : event.key;
            if (keys.includes(key)) window.lfObservedKeys[key] = event.defaultPrevented;
          });
        }""",
        keys,
    )
    for key in keys:
        page.keyboard.press(key)

    observed = page.evaluate("() => window.lfObservedKeys")
    assert observed.pop("?") is True, (
        "the positive-control shortcut was not consumed, so the probe did not "
        "observe the runtime dispatcher"
    )
    assert observed == dict.fromkeys(keys[:-1], False)


def test_keys_typed_into_leaf_fields_never_bubble_to_the_page(browser, serve):
    """A page's shortcut code skips keys typed into the fields it knows of, and Leaf's
    fields are not among them: a slide deck's `b` blacked the deck out mid-comment. So
    a key typed into a Leaf field never bubbles to the page's listeners, whether they
    listen on the document, the window or `main`; a listener in capture still hears it.
    `main` holds the draft's editor, while the comment box and the page search stand in
    Leaf's chrome. Each field still takes its keys, Leaf still reads them there (Enter
    sends the comment, Escape closes the editor and the search), and a key pressed on
    the page itself still reaches the page."""
    page = open_page(browser, serve(KEYS_PAGE))
    page.evaluate(
        """() => {
          window.pageHeard = [];
          const main = document.querySelector("main");
          for (const [where, target] of [["main", main], ["document", document],
                                          ["window", window]])
            for (const type of ["keydown", "keypress", "keyup"])
              target.addEventListener(type, (event) =>
                window.pageHeard.push(`${where} ${event.type} ${event.key}`));
          main.tabIndex = -1;
          main.focus();
        }"""
    )

    def heard():
        return page.evaluate("() => window.pageHeard.splice(0)")

    page.keyboard.press("ArrowRight")
    assert heard() == [
        f"{where} {type} ArrowRight"
        for type in ("keydown", "keyup")
        for where in ("main", "document", "window")
    ], "a key pressed on the page itself no longer reached the page's listeners"

    compose(page, "#h")
    field = page.locator(".lf-response-control")
    heard()
    page.keyboard.type("b ")
    page.keyboard.press("ArrowLeft")
    expect(field).to_have_js_property("value", "b ")
    assert heard() == [], "the page heard keys typed into a comment"
    with sending(page, "the comment"):
        page.keyboard.press("Enter")
    assert [
        e["text"]
        for e in events_model.read_events(serve.page_dir)
        if e["kind"] == "comment"
    ] == ["b "], "Enter typed into the comment no longer sent it"
    assert not [key for key in heard() if "keyup" not in key], (
        "the page heard the Enter that sent the comment"
    )

    draft_control(page, "edit", "draft-ops").focus()
    page.keyboard.press("Enter")
    editor = page.locator("#draft-ops leaf-text")
    expect(editor).to_be_focused()
    heard()
    page.keyboard.press("End")
    page.keyboard.press("b")
    expect(editor).to_have_js_property("value", "Run the migration before deploying.b")
    page.keyboard.press("Escape")
    expect(editor).to_have_count(0)
    assert not [key for key in heard() if "keyup Escape" not in key], (
        "the page heard keys typed into the draft's editor"
    )

    page.keyboard.press("/")
    search = page.get_by_role("searchbox", name="Search page text")
    expect(search).to_be_focused()
    heard()
    page.keyboard.type("b ")
    page.keyboard.press("ArrowLeft")
    expect(search).to_have_value("b ")
    page.keyboard.press("Escape")
    expect(search).to_be_hidden()
    assert not [key for key in heard() if "keyup Escape" not in key], (
        "the page heard keys typed into the page search"
    )


@pytest.mark.parametrize("motion", ["reduce", "no-preference"])
def test_the_reading_keys_accumulate_and_reverse(browser, serve, motion):
    """Quick presses add up, whether each step glides or lands at once."""
    page = open_page(browser, serve(SMOOTH_LONG_PAGE))
    page.emulate_media(reduced_motion=motion)
    for down, up in (("d", "u"), ("j", "k")):
        page.evaluate("scrollTo({top: 0, behavior: 'instant'})")
        reading_keys_walk(page, down, up)


def page_step(page):
    """How far a page key moves the page: 0.6 of the band it lands targets in
    (panel/navigation.js, `stepReading`)."""
    band = landing.band(page)
    return (band["bottom"] - band["top"]) * 0.6


def reading_keys_walk(page, down, up):
    """A held key adds its full step, even after an external scroll. The end banks none."""
    step = 60 if down == "j" else page_step(page)

    def check(expected):
        page.wait_for_function(
            "expected => Math.abs(scrollY - expected) <= 1", arg=expected
        )
        scroll_settled(page)
        assert page.evaluate("scrollY") == pytest.approx(expected, abs=1)

    page.keyboard.press(down)
    one = math.floor(step + 0.5)
    check(one)
    page.keyboard.down(down)
    page.keyboard.down(down)
    page.keyboard.up(down)
    check(3 * one)
    page.keyboard.press(up)
    check(2 * one)
    page.evaluate("scrollTo({top: 400, behavior: 'instant'})")
    page.keyboard.press(down)
    check(400 + one)
    foot = page.evaluate(
        "document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight"
    )
    page.evaluate("scrollTo({top: 1e9, behavior: 'instant'})")
    for _ in range(4):
        page.keyboard.press(down)
    page.keyboard.press(up)
    check(foot - one)


def test_the_page_has_one_door_to_a_comparison(browser, serve):
    """A `=` that marks what changed since the previous version from anywhere on the
    page has a case: it names no version — "since the last one I saw" is a question a
    user has without opening anything. Naming no version is also naming nothing to
    check, and the two are not the same question: on a page that ships a version
    whenever the work moves, a user back after a week gets v(n-1) and no way to see
    that they have. So the door is the menu, where every base says which one it is.

    Pressed rather than read off the table, on both sides: a key bound to nothing looks
    exactly like one that works in the command reference dialog, which is how the removal would go
    unnoticed here and the marks would go unnoticed on the page."""
    url = serve(LONG_PAGE)
    _publish(
        serve.page_dir,
        2,
        LONG_PAGE.replace("Paragraph 3.", "Paragraph three."),
        "reworded a paragraph",
    )
    page = open_page(browser, url.replace("v1.html", "v2.html"))
    versions = page.locator(panel_view("versions"))
    # No key anywhere on the page marks changes: none of the commands the dispatcher
    # would run names `=`.
    assert not [
        command for command, keys in available_commands(page).items() if "=" in keys
    ]
    page.keyboard.press("=")
    expect(versions).to_be_hidden()
    expect(page.locator("[data-lf-ins-block]")).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("Shift+v")
    expect(versions).to_be_visible()
    page.keyboard.press("Escape")
    expect(versions).to_be_hidden()

    # The door, and it marks the same passage the key would.
    compare_with(page)
    expect(page.locator("#p3")).to_have_attribute("data-lf-ins-block", "")
