"""The reader's place: Back and Forward, reading landmarks, aligning the current item,
and restoring a remembered selection."""

import re

import pytest
from in_page import diff_holds, focus, navigation_reading_place, reading_regions
from interact_support import WIDGET_FIXTURES, append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_layout import page_at_rest
from render_cases_navigation import CHIPS, DIFF_PAGE, _publish, line_key
from render_harness import (
    LONG_PAGE,
    PANEL,
    leaf_page,
    open_page,
    panel_control,
    panel_field,
    panel_settled,
    panel_view,
    press_visible,
    resized,
    scroll_settled,
    select,
    selection_field,
    stamp_page,
    take_browser_errors,
    told,
    wait_for_revision,
    word_point,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


def test_restoring_a_reading_start_paints_its_continuation_before_the_frame(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Restore reading",
                '<lf-pane id="reading-pane" label="Reading">'
                '<div id="reading" style="height:200px;overflow:auto">'
                '<div style="height:1200px">Reading to restore</div></div></lf-pane>',
            )
        ),
    )
    reading = page.locator("#reading")
    expect(reading).to_have_attribute("data-lf-more-below", "")
    navigation_reading_place.scroll_away_from(reading)
    expect(reading).not_to_have_attribute("data-lf-more-below", "")
    # A resize restoration happens after this frame's native scroll delivery.
    # Read in its microtask checkpoint: waiting for a frame hides the stale cue.
    restored = navigation_reading_place.restore_as_the_box_resizes(page)
    assert restored == {"top": 0, "more": True}


def test_a_dialog_popover_exposes_its_reading_region_only_while_open(browser, serve):
    """A `<dialog popover>` opened with `showPopover()` never carries `[open]`, so
    reading-region visibility checks `:popover-open` as well as `[open]`."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Dialog popover region",
                '<dialog id="pop" popover><lf-pane id="pop-pane" label="Items">'
                '<div id="pop-list" style="height:100px;overflow-y:auto">'
                '<div style="height:600px">Items</div></div></lf-pane></dialog>',
            )
        ),
    )
    body = page.locator("#pop-list")

    def reading():
        read = reading_regions.reading_of(body)
        return {key: read[key] for key in ("behavior", "scroller", "listed")}

    closed = {"behavior": "flow", "scroller": "page", "listed": False}
    assert reading() == closed
    page.evaluate("() => document.getElementById('pop').showPopover()")
    assert reading() == {"behavior": "bounded", "scroller": "own", "listed": True}
    page.evaluate("() => document.getElementById('pop').hidePopover()")
    assert reading() == closed


# Authored controls distinguish resuming Tab at the reading from restarting at the top.
READING_CONTROLS_PAGE = LONG_PAGE.replace(
    '<h1 id="t">', '<button id="first-control">First control</button><h1 id="t">'
).replace(
    "<p id='p41'>",
    '<p id="p41"><button id="next-control">Next reading control</button>',
)


# Each route once and each reading region once.
@pytest.mark.parametrize(("nested", "route"), [(False, "Close"), (True, "Escape")])
def test_page_map_cancellation_returns_to_its_opener_without_moving_the_reading(
    browser, serve, route, nested
):
    content = (
        '<div style="height:900px"></div><button id="reading-control">Reading control</button>'
        '<div style="height:900px"></div>'
    )
    if nested:
        content = (
            f'<div id="reading" style="height:350px;overflow:auto">{content}</div>'
        )
    page = open_page(browser, serve(leaf_page("Map return", content)))
    page.locator("#reading-control").focus()
    page.locator("#reading-control").scroll_into_view_if_needed()
    reading = """() => ({page: document.scrollingElement.scrollTop,
      nested: document.querySelector('#reading')?.scrollTop ?? 0})"""
    before = page.evaluate(reading)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    sheet = page.get_by_role("dialog", name="Page Map", exact=True)
    expect(sheet).to_be_visible()
    if route == "Escape":
        page.keyboard.press("Escape")
    else:
        sheet.get_by_role("button", name="Close Page Map").click()
    expect(sheet).to_be_hidden()
    expect(page.locator("#reading-control")).to_be_focused()
    assert page.evaluate(reading) == before


def test_a_link_to_a_shape_in_an_authored_picture_puts_focus_on_it(browser, serve):
    """A link to a shape an author named inside their own image is an arrival there,
    as a link to any other element on the page is, though the image says its shapes
    only as one picture."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A shape to point at",
                """
<h1>A shape to point at</h1>
<p><a id="to-shape" href="#loop">See the loop</a></p>
<svg role="img" aria-label="A loop beside a line" viewBox="0 0 200 80" width="200">
  <circle id="loop" cx="40" cy="40" r="30" fill="none" stroke="currentColor"></circle>
  <line x1="90" y1="40" x2="190" y2="40" stroke="currentColor"></line>
</svg>
""",
            )
        ),
    )
    page.locator("#to-shape").click()
    expect(page.locator("#loop")).to_be_focused()


def test_a_followed_link_tints_what_it_lands_on(browser, serve):
    """A link to one paragraph of a long section lands it among other prose, so the
    paragraph takes the tint of an arrival (dom/motion.js, `backgroundFlash`), and the
    reader sees which one the link meant. A link to a section tints only the heading
    that names it."""
    prose = "".join(
        f"<p id='p{i}'>Paragraph {i}. " + "Filler. " * 40 + "</p>" for i in range(12)
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A finding among prose",
                f"""
<h1>A finding among prose</h1>
<p>The prototype's <a id="to-finding" href="#p7">finding</a>, under
<a id="to-results" href="#results">its results</a>.</p>
<section id="results"><h2 id="results-h">Results</h2>{prose}</section>
""",
            )
        ),
    )
    tinted = """(id) => document.getElementById(id).getAnimations().some((played) =>
      played.effect.getKeyframes().some((frame) => 'backgroundColor' in frame))"""
    page.locator("#to-finding").click()
    expect(page.locator("#p7")).to_be_focused()
    page.wait_for_function(tinted, arg="p7")
    page.go_back()
    page.locator("#to-results").click()
    page.wait_for_function(tinted, arg="results-h")
    assert not page.evaluate(tinted, "results")


def test_history_returns_the_working_place_as_well_as_the_viewport(browser, serve):
    """Back and Forward restore the place commands read, not just its pixels."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Return to the source",
                """
<h1>Return to the source</h1>
<section id="source" style="min-height:900px">
  <h2>Source</h2><a id="reference" href="#destination">Read the destination</a>
</section>
<section id="middle" style="min-height:900px"><h2>Middle</h2></section>
<section id="destination" style="min-height:900px"><h2>Destination</h2></section>
""",
            )
        ),
    )
    # Following the reference is a real arrival, not a script assigning focus.
    page.locator("#reference").click()
    expect(page.locator("#destination")).to_be_focused()
    scroll_settled(page)
    page.go_back()
    expect(page.locator("#reference")).to_be_focused()
    page.wait_for_function("scrollY < 100")
    page.go_forward()
    expect(page.locator("#destination")).to_be_focused()
    page.go_back()
    expect(page.locator("#reference")).to_be_focused()
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_have_attribute(
        "aria-label", "Comment on a · Read the destination"
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_back_after_a_reload_returns_to_the_place_the_entry_left(
    request, serve, engine
):
    """An entry keeps where the user was across a reload of the document, as a revision
    that changes the page's code reloads it: Back after the reload returns to the line
    they were reading and to the link they followed, as Back before it does."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page(
                "Return across a reload",
                "<h1>Return across a reload</h1>"
                + "".join(
                    f"<p>Reading paragraph {n} carries on long enough to name a place.</p>"
                    for n in range(40)
                )
                + '<p><a id="reference" href="#destination">Read the destination</a></p>'
                + "".join(f"<p>Middle paragraph {n}.</p>" for n in range(60))
                + '<section id="destination" style="min-height:900px">'
                "<h2>Destination</h2></section>",
            )
        ),
    )
    page.locator("#reference").scroll_into_view_if_needed()
    page.evaluate("scrollBy({top: 120, behavior: 'instant'})")
    scroll_settled(page)
    read_to = page.evaluate("scrollY")
    page.locator("#reference").click()
    expect(page.locator("#destination")).to_be_focused()
    scroll_settled(page)
    page.reload()
    wait_until_ready(page)
    page.go_back()
    expect(page.locator("#reference")).to_be_focused()
    page.wait_for_function("top => Math.abs(scrollY - top) <= 2", arg=read_to)


TWO_LINE_PATCH = """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1,2 +1,2 @@
-a = 1
-b = 2
+a = 10
+b = 20
"""


@pytest.mark.parametrize("walk", ["first t", "t between seats", "q between asks"])
def test_a_walk_to_a_stop_already_on_screen_is_a_back_step(browser, serve, walk):
    """Each stop a walk lands on is a Back step, as each followed link is, though the
    window already shows it: Back from the second stop returns to the first, and Back
    from the card the first `t` opens returns to the page with no thread open rather
    than leaving the page."""
    events = []
    if walk == "first t":
        body = "<p id=a>The first passage.</p><p id=b>The second passage.</p>"
        anchored = [("a", "first passage"), ("b", "second passage")]
    elif walk == "t between seats":
        body = '<lf-diff id="patch" source="review-patch"></lf-diff>'
        anchored = []
        events = [
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": f"About {words}.",
                "anchor": {
                    "element": "patch",
                    "datum": line_key("app.py", "new", words),
                    "source": "review-patch",
                    "data_revision": 1,
                },
            }
            for words in ("a = 10", "b = 20")
        ]
    else:
        body = "".join(
            f'<lf-group id="ask-{n}" label="Which route?"><h2>Which route?</h2>'
            f'<lf-options id="routes-{n}"><lf-option id="left-{n}">Left</lf-option>'
            f'<lf-option id="right-{n}">Right</lf-option></lf-options></lf-group>'
            for n in (1, 2)
        )
        anchored = []
    url = serve(
        leaf_page("Stops on screen", f"<h1>Stops</h1>{body}"), anchored=anchored
    )
    if walk == "t between seats":
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", TWO_LINE_PATCH)
        for event in events:
            append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url)
    key = "q" if walk == "q between asks" else "t"
    scope = "lf-diff" if walk == "t between seats" else ".lf-margin-preview"
    threads = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    stops = (
        [page.locator("#ask-1"), page.locator("#ask-2")]
        if key == "q"
        else [
            page.locator(f'{scope} .lf-page-thread[data-lf-thread="{thread}"]')
            for thread in threads
        ]
    )
    entries = page.evaluate("history.length")
    loaded = page.evaluate("navigation.currentEntry.index")
    page.keyboard.press(key)
    expect(stops[0]).to_be_focused()
    assert page.evaluate("history.length") == entries + 1
    if walk == "first t":
        page.wait_for_function("navigation.transition === null")
        page.go_back()
        expect(page.locator(".lf-margin-preview")).to_be_hidden()
        assert page.evaluate("navigation.currentEntry.index") == loaded
        return
    page.keyboard.press(key)
    expect(stops[1]).to_be_focused()
    assert page.evaluate("history.length") == entries + 2
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    expect(stops[0]).to_be_focused()


@pytest.mark.parametrize("close_source", [False, True])
def test_history_returns_only_a_visible_caret(browser, serve, close_source):
    """A caret in prose is a working place even when no element holds focus."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Return to prose",
                """
<h1>Return to prose</h1>
<details id="source-fold" open><summary>The source</summary>
<p id="source">Read this source passage before the question.</p></details>
<div style="height:1600px"></div>
<lf-group id="question" label="Where should we build?"><h2 id="question-h">Where should we build?</h2>
<lf-options id="places"><lf-option id="here">Here</lf-option>
<lf-option id="there">There</lf-option></lf-options></lf-group>
""",
            )
        ),
    )
    page.locator("#source").click()
    before = page.evaluate("""() => {
      const s = getSelection();
      return {at: s.focusNode.parentElement.id, offset: s.focusOffset};
    }""")
    assert before["at"] == "source"
    page.keyboard.press("q")
    expect(page.locator("#question")).to_be_focused()
    if close_source:
        page.locator("#source-fold > summary").click()
    page.go_back()
    page.wait_for_function("document.activeElement === document.body")
    returned = page.evaluate("""() => {
      const s = getSelection();
      return s.focusNode && {at: s.focusNode.parentElement.id, offset: s.focusOffset};
    }""")
    assert returned == (None if close_source else before)


# Prose whose selections and carets history returns to, and a decision far below that
# `q` leaves them for.
EXACT_ENDS_PAGE = leaf_page(
    "Exact ends",
    "<h1>Exact ends</h1>"
    '<p id="spaced">Tend · sandboxing keeps the runner apart from the host.</p>'
    '<p id="marked"><em>Emphasis</em> and then the words after it carry on.</p>'
    '<div style="height:1600px"></div>'
    '<lf-group id="ask" label="Which route?"><h2>Which route?</h2>'
    '<lf-options id="routes"><lf-option id="left">Left</lf-option>'
    '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
@pytest.mark.parametrize("where", ["before a space", "where an element ends"])
def test_history_returns_a_caret_between_the_same_characters(
    request, serve, engine, where
):
    """A caret in prose comes back between the characters it stood between, though it
    stood just before a space, or where an element ends and the words after it begin."""
    page = open_page(request.getfixturevalue(engine), serve(EXACT_ENDS_PAGE))
    block = "spaced" if where == "before a space" else "marked"
    page.evaluate(
        """block => {
          const at = document.getElementById(block);
          if (block === 'spaced') getSelection().collapse(at.firstChild, 4);
          else getSelection().collapse(at, 1);
        }""",
        block,
    )
    # How many of the block's characters stand before the caret.
    before = """block => {
      const s = getSelection();
      if (!s.rangeCount || !s.isCollapsed) return null;
      const r = document.createRange();
      r.setStart(document.getElementById(block), 0);
      r.setEnd(s.focusNode, s.focusOffset);
      return document.getElementById(block).contains(s.focusNode) ? r.toString().length : null;
    }"""
    assert page.evaluate(before, block) == (4 if block == "spaced" else 8)
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function(
        f"([block, want]) => ({before})(block) === want",
        arg=[block, 4 if block == "spaced" else 8],
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_history_returns_a_selection_with_its_trailing_space(request, serve, engine):
    """Words selected with the space after them come back with that space, though the
    passage a comment on them would quote ends at their last word."""
    page = open_page(request.getfixturevalue(engine), serve(EXACT_ENDS_PAGE))
    page.evaluate("""() => {
      const text = document.getElementById('spaced').firstChild;
      const at = text.data.indexOf('keeps');
      getSelection().setBaseAndExtent(text, at, text, at + 'keeps the '.length);
    }""")
    assert page.evaluate("getSelection().toString()") == "keeps the "
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function("() => getSelection().toString() === 'keeps the '")


ROUTED_PAGE = leaf_page(
    "Routed by address",
    """
<h1 id="shown">Nothing yet</h1>
<p><a id="to-one" href="#one">One</a> <a id="to-lost" href="#lost">Lost</a>
<a id="to-astray" href="#astray">Astray</a></p>
<div style="height:1600px"></div>
<section id="one"><h2>One</h2></section>
<section id="two"><h2>Two</h2></section>
<section id="lost"><h2>Lost</h2></section>
<section id="astray"><h2>Astray</h2></section>
""",
    head="""<script>
window.heard = [];
const elsewhere = { "#lost": "first", "#astray": "one" };
addEventListener("hashchange", (event) => {
  const { hash } = new URL(event.newURL);
  heard.push(`${new URL(event.oldURL).hash} ${hash}`);
  if (hash in elsewhere) return void (location.hash = elsewhere[hash]);
  const [shown, view] = [document.querySelector("#shown"), hash || "Nothing yet"];
  if (shown.textContent !== view) shown.textContent = view;
});
</script>""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_page_that_routes_by_its_address_hears_every_step(request, serve, engine):
    """A page that shows a view for each address draws it on `hashchange`. It hears one for
    each step that changes the fragment, as it would without Leaf, whether Leaf lands the
    step (a link or a script's address that names an element, Back and Forward, for which
    Firefox fires its own) or leaves it to the browser. So a page that sends an address it
    doesn't know to another view ends on that view, whether an element has its name
    (`#one`) or none does (`#first`). `pushState` and a link to the address already shown
    fire none."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(ROUTED_PAGE)))

    def set_address():
        page.evaluate(
            "() => { location.hash = 'two'; heard.push('the script goes on'); }"
        )

    def push_then_follow_unknown():
        page.evaluate("history.pushState(null, '', '#two')")
        page.locator("#to-lost").click()

    for step, heard, shown in (
        (page.locator("#to-one").click, [" #one"], "#one"),
        (page.locator("#to-one").click, [], "#one"),
        (set_address, ["the script goes on", "#one #two"], "#two"),
        (page.go_back, ["#two #one"], "#one"),
        (page.go_back, ["#one "], "Nothing yet"),
        (page.go_forward, [" #one"], "#one"),
        (page.go_forward, ["#one #two"], "#two"),
        (page.locator("#to-astray").click, ["#two #astray", "#astray #one"], "#one"),
        (page.go_back, ["#one #astray", "#astray #one"], "#one"),
        (page.go_back, ["#one #astray", "#astray #one"], "#one"),
        (push_then_follow_unknown, ["#two #lost", "#lost #first"], "#first"),
        (page.go_back, ["#first #lost", "#lost #first"], "#first"),
        (page.go_back, ["#first #lost", "#lost #first"], "#first"),
    ):
        step()
        page.wait_for_function("count => heard.length >= count", arg=len(heard))
        page.wait_for_function("navigation.transition === null")
        assert page.evaluate("heard.splice(0)") == heard
        expect(page.locator("#shown")).to_have_text(shown)
    # A step the page answered by moving on is no longer Leaf's to land.
    rendered(page)
    expect(page.locator("#lost")).not_to_be_focused()


TARGET_PAGE = leaf_page(
    "Popups in CSS",
    """
<header style="position:sticky;top:0;height:80px;background:white">Head</header>
<p><a id="to-login" href="#login">Log in</a> <a id="to-help" href="#help">Help</a>
<a id="to-section" href="#section">Section</a></p>
<div id="login" class="popup"><p>Log in here</p><a id="close" href="#">Close</a></div>
<div id="help" class="popup"><p>Help is here</p></div>
<div style="height:1600px"></div>
<section id="section" tabindex="-1"><h2>Section</h2></section>
<div style="height:1600px"></div>
""",
    head="""<style>.popup { display: none; } .popup:target { display: block; }
#section:target h2 { text-decoration: underline; }</style>""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_followed_link_moves_the_pages_target(request, serve, engine):
    """A popup, menu or tab built on `:target` alone opens and closes as links are
    followed, as in a plain file, and on a fresh visit to its address. A link to a
    section that takes focus lands it clear of a sticky header, with focus in it. A step
    Back to a popup's address returns to where the user was there, and draws the popup
    again but in Chromium, which moves no target on a traversal Leaf intercepts."""
    browser = request.getfixturevalue(engine)
    url = live_url(serve(TARGET_PAGE))
    expect(open_page(browser, f"{url}#login").locator("#login")).to_be_visible()

    page = open_page(browser, url)
    login, help_, section = (
        page.locator(f"#{i}") for i in ("login", "help", "section")
    )
    page.locator("#to-login").click()
    expect(login).to_be_visible()
    page.locator("#to-help").click()
    expect(help_).to_be_visible()
    expect(login).to_be_hidden()
    page.go_back()
    page.wait_for_url(re.compile(r"#login$"))
    page.wait_for_function("navigation.transition === null")
    rendered(page)
    assert page.evaluate("scrollY") < 200
    if engine != "browser":
        expect(login).to_be_visible()
        expect(help_).to_be_hidden()
    page.locator("#to-login").click()
    expect(login).to_be_visible()
    page.locator("#close").click()
    expect(login).to_be_hidden()

    page.locator("#to-section").click()
    expect(section).to_be_focused()
    expect(section.locator("h2")).to_have_css("text-decoration-line", "underline")
    scroll_settled(page)
    rendered(page)
    assert section.bounding_box()["y"] >= 80


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_back_to_a_popup_returns_to_the_place_read_with_it_open(request, serve, engine):
    """A page read on with a popup open returns there on Back to the popup's address,
    though the popup stands shut as the step begins."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(TARGET_PAGE)))
    page.locator("#to-login").click()
    expect(page.locator("#login")).to_be_visible()
    rendered(page)
    scroll_settled(page)
    page.evaluate("scrollTo(0, 900)")
    page.locator("#to-section").evaluate("link => link.click()")
    expect(page.locator("#section")).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("scrollY") > 1300
    page.go_back()
    page.wait_for_url(re.compile(r"#login$"))
    page.wait_for_function("navigation.transition === null")
    rendered(page)
    assert abs(page.evaluate("scrollY") - 900) < 200


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_link_the_page_cancels_lands_nothing(request, serve, engine):
    """A link the page cancels lands nothing: not to the address it already shows, and
    not on a later step Back to the link's address, which returns to where the user was
    there."""
    page = open_page(
        request.getfixturevalue(engine), f"{live_url(serve(TARGET_PAGE))}#section"
    )
    page.evaluate(
        """() => navigation.addEventListener("navigate", (event) => {
          if (event.sourceElement?.id === "to-section") event.preventDefault();
        })"""
    )
    scroll_settled(page)
    page.evaluate("scrollTo(0, 0)")
    page.locator("#to-section").click()
    rendered(page)
    assert page.evaluate("scrollY") == 0

    help_link = page.locator("#to-help")
    help_link.focus()
    help_link.press("Enter")
    expect(page.locator("#help")).to_be_visible()
    page.locator("#to-section").click()
    rendered(page)
    page.go_back()
    page.wait_for_url(re.compile(r"#section$"))
    page.wait_for_function("navigation.transition === null")
    rendered(page)
    expect(help_link).to_be_focused()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_links_the_page_handles_itself_land_nothing_later(request, serve, engine):
    """A page that handles its own links through the Navigation API hears no `hashchange`
    of them, and a step Back to one's address returns to where the user was there."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(TARGET_PAGE)))
    page.evaluate(
        """() => navigation.addEventListener("navigate", (event) => {
          if (event.sourceElement) event.intercept({ handler() {} });
        })"""
    )
    page.locator("#to-section").click()
    page.wait_for_function("location.hash === '#section'")
    rendered(page)
    page.locator("#to-help").click()
    page.wait_for_function("location.hash === '#help'")
    rendered(page)
    page.evaluate("scrollTo(0, 0)")
    page.go_back()
    page.wait_for_function("location.hash === '#section'")
    page.wait_for_function("navigation.transition === null")
    rendered(page)
    scroll_settled(page)
    expect(page.locator("#section")).not_to_be_focused()
    assert page.evaluate("scrollY") < 200


QUEUE_PAGE = leaf_page(
    "Queue",
    """
<h1>Queue</h1>
<p><a id="to-first" href="#first">First</a></p>
<details name="queue" id="first"><summary>First</summary>
<p><a id="to-second" href="#second">Second</a></p></details>
<details name="queue" id="second"><summary>Second</summary><div style="height:1600px"></div>
<p><a id="to-end" href="#end">End</a></p></details>
<div style="height:1600px"></div><p id="end">The end.</p><div style="height:1600px"></div>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_back_opens_the_disclosure_its_address_names(request, serve, engine):
    """In a group that holds one `<details>` open, a link to another closes the one the
    reader came from, and Back opens that one again."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(QUEUE_PAGE)))
    first, second = page.locator("#first"), page.locator("#second")
    page.locator("#to-first").click()
    expect(first).to_have_attribute("open", "")
    page.locator("#to-second").click()
    expect(second).to_have_attribute("open", "")
    expect(first).not_to_have_attribute("open", "")
    page.go_back()
    expect(first).to_have_attribute("open", "")
    page.go_forward()
    expect(second).to_have_attribute("open", "")


def test_back_keeps_a_disclosure_the_reader_left_closed(browser, serve):
    """A reader can open another `<details>` than the one their address names, which
    closes that one, and read on there. Back returns them to it."""
    page = open_page(browser, live_url(serve(QUEUE_PAGE)))
    page.locator("#to-first").click()
    expect(page.locator("#first")).to_have_attribute("open", "")
    page.locator("#second > summary").click()
    link = page.locator("#to-end")
    link.click()
    expect(page.locator("#end")).to_be_in_viewport()
    page.go_back()
    expect(link).to_be_in_viewport()
    page.wait_for_function("navigation.transition === null")
    expect(link).to_be_in_viewport()
    expect(page.locator("#second")).to_have_attribute("open", "")


LINK_IN_REACH = leaf_page(
    "Link in reach",
    """
<h1>Link in reach</h1>
<nav style="position:sticky;top:0"><a id="to-end" href="#end">End</a></nav>
<div style="height:5000px"></div>
<section id="end"><h2>End</h2><div style="height:1600px"></div></section>
""",
)


@pytest.mark.parametrize("read_to", [0, 200, 3000])
def test_back_from_a_link_returns_to_where_the_user_was_reading(
    webkit_browser, serve, read_to
):
    """WebKit gives a step Back no state of the entry it returns to, which holds where
    the user was reading as they pressed the link."""
    page = open_page(webkit_browser, live_url(serve(LINK_IN_REACH)))
    page.evaluate("top => scrollTo(0, top)", read_to)
    scroll_settled(page)
    # A locator's click could scroll the page first.
    box = page.locator("#to-end").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator("#end h2")).to_be_in_viewport()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function(
        "top => navigation.transition === null && Math.abs(scrollY - top) <= 2",
        arg=read_to,
    )


LINKS_BY_A_PANEL = leaf_page(
    "Links by a panel",
    """
<h1>Links by a panel</h1>
<p><a id="above" href="#end">End</a></p>
<div style="height:300px"></div>
<div id="panel" tabindex="0"><p>The panel starts.</p><div style="height:1200px"></div>
<p><a id="inside" href="#end">End</a></p><div style="height:3000px"></div>
<h2 id="end">End</h2><div style="height:1600px"></div></div>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
@pytest.mark.parametrize("focused", [True, False])
@pytest.mark.parametrize(("link", "read_to"), [("above", 20), ("inside", 1300)])
def test_back_returns_past_a_place_that_takes_focus(
    request, serve, engine, focused, link, read_to
):
    """Where the entry's address names an element that takes focus, as a tab's names its
    panel, WebKit applies the step by focusing that element and scrolling to it, and
    scrolls to it again a frame later."""
    page = open_page(
        request.getfixturevalue(engine), live_url(serve(LINKS_BY_A_PANEL)) + "#panel"
    )
    page.evaluate("top => scrollTo(0, top)", read_to)
    scroll_settled(page)
    pressed = page.locator(f"#{link}")
    if not focused:
        pressed.evaluate(
            "a => a.addEventListener('mousedown', e => e.preventDefault())"
        )
        page.evaluate("document.activeElement.blur()")
    # WebKit on a Mac gives a pressed link no focus, and the panel around it takes it.
    pressed.evaluate(
        "a => a.addEventListener('click', () => window.held = document.activeElement)"
    )
    box = pressed.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    expect(page.locator("#end")).to_be_in_viewport()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function(
        "navigation.transition === null && location.hash === '#panel'"
    )
    rendered(page)
    scroll_settled(page)
    assert page.evaluate("scrollY") == pytest.approx(read_to, abs=2)
    page.wait_for_function("document.activeElement === held")


FOCUSES_ITS_TARGET = leaf_page(
    "Focuses its target",
    """
<h1>Focuses its target</h1>
<section id="one" tabindex="-1"><h2>One</h2><p><a id="to-two" href="#two">Two</a></p></section>
<div style="height:1600px"></div>
<section id="two" tabindex="-1"><h2>Two</h2></section>
""",
    head="""<script>
addEventListener("hashchange", () => document.querySelector(location.hash).focus());
</script>""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_back_leaves_focus_where_the_page_moved_it(request, serve, engine):
    """A page that focuses its own target as it hears the step keeps that focus. WebKit
    is left out: it may have focused the same element first, and nothing can tell the
    two apart."""
    page = open_page(
        request.getfixturevalue(engine), live_url(serve(FOCUSES_ITS_TARGET)) + "#one"
    )
    page.locator("#to-two").click()
    expect(page.locator("#two")).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function("navigation.transition === null && location.hash === '#one'")
    rendered(page)
    expect(page.locator("#one")).to_be_focused()


NAMES_ITS_PLACE = leaf_page(
    "Names its place",
    """
<h1>Report</h1>
<p><button id="push" onclick="history.pushState(null, '', '#far')">Push</button>
<button id="replace" onclick="history.replaceState(null, '', '#also')">Replace</button>
<button id="keep" onclick="history.replaceState({ read: 1 }, '', location.href)">Keep</button>
<a id="follow" href="#also">Also far</a></p>
<div style="height:3000px"></div>
<section id="far"><h2>Far</h2></section>
<details id="fold"><summary>More</summary><section id="also"><h2>Also far</h2></section></details>
""",
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_page_s_own_history_writes_leave_the_reader_in_place(request, serve, engine):
    page = open_page(request.getfixturevalue(engine), live_url(serve(NAMES_ITS_PLACE)))
    for press, address in (
        ("#push", "#far"),
        ("#replace", "#also"),
        ("#keep", "#also"),
    ):
        page.locator(press).click()
        page.wait_for_function("navigation.transition === null")
        assert page.evaluate("[location.hash, scrollY]") == [address, 0], press

    page.locator("#follow").click()
    expect(page.locator("#also")).to_be_focused()


UNNAMED_PROSE = """
<h1>Unnamed prose</h1>
<div><p>The passage without a name carries the words to select and more after them.</p></div>
<div style="height:1600px"></div>
<lf-group id="ask" label="Which route?"><h2>Which route?</h2>
<lf-options id="routes"><lf-option id="left">Left</lf-option>
<lf-option id="right">Right</lf-option></lf-options></lf-group>
"""


def test_history_returns_a_selection_in_unnamed_prose_across_a_revision(serve, browser):
    """Words selected where no element names them are a working place too: Back after
    a trip selects them again, and still selects the same words after a revision wrote
    others before them in their paragraph."""
    url = serve(leaf_page("Unnamed prose", UNNAMED_PROSE))
    page = open_page(browser, live_url(url))
    selected = """() => {
      const text = [...document.querySelectorAll('p')]
        .find((p) => p.textContent.includes('without a name')).firstChild;
      const at = text.data.indexOf('words to select');
      getSelection().setBaseAndExtent(text, at, text, at + 'words to select'.length);
    }"""
    page.evaluate(selected)
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function("() => getSelection().toString() === 'words to select'")

    page.wait_for_function("navigation.transition === null")
    page.go_forward()
    expect(page.locator("#ask")).to_be_focused()
    # A selection the revision would rewrite holds the revision back (features/version.js).
    page.evaluate("getSelection().removeAllRanges()")
    _publish(
        serve.page_dir,
        2,
        leaf_page(
            "Unnamed prose",
            UNNAMED_PROSE.replace(
                "<p>The passage",
                "<p>New words come first, and the words to see. The passage",
            ),
        ),
        "words before the selection",
    )
    told(page)
    expect(page.get_by_text("New words come first")).to_be_attached()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function(
        """() => {
          const s = getSelection();
          return s.toString() === 'words to select' &&
            s.anchorNode.data.slice(s.anchorOffset - 9, s.anchorOffset) === 'ries the ';
        }"""
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_history_returns_a_widgets_named_control_across_a_revision(
    request, serve, engine
):
    """Focus on a control a widget generates comes back by the key the widget names it
    by inside its element (records/carry.js), though a revision has drawn the widget again."""
    page_html = leaf_page(
        "Named control",
        '<h1>Named control</h1><lf-code id="snippet"><pre><code class="language-python">'
        "first = 1\nsecond = 2</code></pre></lf-code>"
        '<div style="height:1600px"></div><lf-group id="ask" label="Which route?"><h2>Which route?</h2>'
        '<lf-options id="routes"><lf-option id="left">Left</lf-option>'
        '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
    )
    url = serve(page_html)
    page = open_page(request.getfixturevalue(engine), live_url(url))
    source = page.locator('#snippet pre[data-lf-carry="source"]')
    source.focus()
    expect(source).to_be_focused()
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    _publish(
        serve.page_dir,
        2,
        page_html.replace("second = 2", "second = 3"),
        "a new line of code",
    )
    told(page)
    expect(page.locator("#snippet")).to_contain_text("second = 3")
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    expect(source).to_be_focused()


# A widget that draws one item at a time, as one fetching each item when it is picked
# does, so a part of another item is in no element until its item is drawn, and every
# item's parts would share their ids. It draws a trip's item and answers keys such as
# `b/3`, part 3 of item b (`WidgetReveal`), and every part wears its address, which
# every route reads (readings/anchor-resolution.js, `revealAddressed` and
# `addressedElement`); a referrer travels to one with `Navigate`.
ITEMS_LAYER = {
    "lf-items": {
        "description": "Items drawn one at a time, each part addressed by item/part.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
        "example": '<lf-items id="items"></lf-items>',
    },
    "lf-item-link": {
        "description": "A button that travels to one part of the items it refers to.",
        "attributes": {
            "properties": {
                "for": {"type": "string"},
                "key": {"type": "string", "minLength": 1},
            },
            "required": ["id", "for", "key"],
        },
        "content": "empty",
        "refers": {"for": {}},
        "example": '<lf-item-link id="jump" for="items" key="a/1"></lf-item-link>',
    },
}
ITEMS_WIDGETS = {
    "lf-items.js": (WIDGET_FIXTURES / "reveal-items.js").read_text(),
    "lf-item-link.js": (WIDGET_FIXTURES / "item-link.js").read_text(),
}


def test_a_url_naming_a_widget_key_reaches_its_part(browser, serve):
    """A URL fragment names a part of a widget by the widget's id and a key, which the
    widget draws however the URL is reached. A fresh load, a followed link, and Back and
    Forward to an entry whose item the user has since left land on the part; a reload of
    the URL `Navigate` writes draws its item under the restored offset."""
    url = live_url(
        serve(
            leaf_page(
                "Items",
                """
<header id="mast">Review</header>
<h1 id="top">Items</h1>
<p><a id="to-part" href="#items:a/2">Part 2 of item a</a></p>
<lf-item-link id="jump" for="items" key="b/1"></lf-item-link>
<lf-items id="items"></lf-items>
<div style="height:1600px"></div>
""",
                head="<style>#mast { position: fixed; inset: 0 0 auto; height: 64px; "
                "background: white; z-index: 1 } main { padding-top: 64px } "
                "#items { scroll-margin-top: 64px }</style>",
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )

    def part(item, number):
        return page.locator(f'#items [data-item="{item}"][data-part="{number}"]')

    def landed(item, number):
        # Each part lands below the mast that the addressed widget clears, including
        # a part far down in the widget where landing on its opening would miss it.
        target = part(item, number)
        expect(target).to_be_in_viewport()
        scroll_settled(page)
        mast_bottom = page.locator("#mast").evaluate(
            "el => el.getBoundingClientRect().bottom"
        )
        assert mast_bottom <= target.bounding_box()["y"] < 200

    page = open_page(browser, url + "#items:b/3")
    landed("b", 3)

    page.locator("#top").scroll_into_view_if_needed()
    page.locator("#to-part").click()
    page.wait_for_url(re.compile(r"#items:a/2$"))
    expect(part("a", 2)).to_be_focused()
    landed("a", 2)

    page.go_back()
    page.wait_for_url(re.compile(r"#items:b/3$"))
    landed("b", 3)
    page.go_forward()
    page.wait_for_url(re.compile(r"#items:a/2$"))
    landed("a", 2)

    page.locator("#top").scroll_into_view_if_needed()
    page.locator("#jump button").click()
    page.wait_for_url(re.compile(r"#items:b/1$"))
    expect(part("b", 1)).to_be_focused()
    # A reload keeps the browser's restored offset, over the item the URL names.
    page.reload()
    expect(part("b", 1)).to_be_in_viewport()


def test_a_reload_keeps_what_the_user_picked_since_a_url_named_a_part(browser, serve):
    """The user follows a link that filters a list, then clears the filter. A reload keeps
    the whole list, though the address still names the filter's part; the filter comes
    back where they left it on."""
    url = live_url(
        serve(
            leaf_page(
                "Items", '<h1 id="top">Items</h1><lf-items id="items"></lf-items>'
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )
    page = open_page(browser, url + "#items:b/3")
    part = page.locator('#items [data-item="b"][data-part="3"]')
    expect(part).to_be_visible()
    page.reload()
    expect(part).to_be_visible()
    page.get_by_role("button", name="Item a").click()
    expect(part).to_have_count(0)
    page.reload()
    wait_until_ready(page)
    assert page.url.endswith("#items:b/3")
    expect(page.locator('#items [data-item="a"][data-part="3"]')).to_be_visible()
    expect(part).to_have_count(0)


def test_a_reload_keeps_the_tab_chosen_since_a_url_named_a_part_in_another(
    browser, serve
):
    """A widget opens what hides it to draw the part a URL names, so a fresh load opens
    the tab holding the part; a reload keeps the tab the user chose since, as the page
    was when they left it."""
    url = live_url(
        serve(
            leaf_page(
                "Items in a tab",
                '<h1 id="top">Items</h1><section><lf-tabs id="views">'
                '<lf-tab id="one" label="One"><p>One.</p></lf-tab>'
                '<lf-tab id="two" label="Two"><lf-items id="items"></lf-items></lf-tab>'
                "</lf-tabs></section>",
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )
    page = open_page(browser, url + "#items:b/3")
    one = page.get_by_role("tab", name="One", exact=True)
    expect(page.locator('#items [data-item="b"][data-part="3"]')).to_be_visible()
    one.click()
    expect(one).to_have_attribute("aria-selected", "true")
    page.reload()
    wait_until_ready(page)
    assert page.url.endswith("#items:b/3")
    expect(one).to_have_attribute("aria-selected", "true")


def test_a_trip_that_puts_a_thread_away_leaves_an_entry_naming_none(browser, serve):
    """A widget's trip from the page while the floating panel shows a thread, which the
    landing puts away since the view would stand over the part, adds an entry naming no
    thread, so Forward or a reload there leaves the thread put away."""
    url = live_url(
        serve(
            leaf_page(
                "Items at the foot",
                '<h1 id="top">Items at the foot</h1>'
                '<lf-item-link id="jump" for="items" key="a/4"></lf-item-link>'
                + "".join(f"<p>Reading context {n}.</p>" for n in range(30))
                + '<lf-items id="items"></lf-items>',
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )
    root = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Where?"},
    )["id"]
    for n in range(3):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": f"Reply {n}. " + "More of the explanation. " * 30,
            },
        )
    page = open_page(browser, f"{url}{'&' if '?' in url else '?'}thread={root}")
    thread = page.locator(f'{panel_view("thread")}[data-lf-thread="{root}"]')
    expect(thread).to_be_focused()
    # A key, not a press: a press on the page would put the view away before the trip.
    page.locator("#jump button").focus()
    page.keyboard.press("Enter")
    expect(page.locator('#items [data-item="a"][data-part="4"]')).to_be_focused()
    expect(thread).to_be_hidden()
    page.wait_for_function("navigation.transition === null")
    assert "thread=" not in page.url


def test_a_rename_waiting_on_a_navigation_names_only_its_own_entry(browser, serve):
    """A rename asked for during a navigation waits for it, so it never aborts it, and
    renames only the entry it was asked on: once a newer navigation has moved the user
    to another entry, it is dropped rather than overwriting that entry's address."""
    page = open_page(browser, serve(leaf_page("Renames", "<h1>Renames</h1>")))
    navigation_reading_place.rename_during_navigation(page)
    assert page.url.endswith("#other")


def test_a_revision_s_reload_during_a_navigation_carries_its_mark(browser, serve):
    """A revision's reload writes its mark and reloads at once, though a navigation is
    under way, which the reload ends anyway, so the document it asks for carries the
    mark rather than a rename that waited and was dropped when the user moved on."""
    page = open_page(browser, serve(leaf_page("Reloads", "<h1>Reloads</h1>")))
    with page.expect_request(lambda request: request.is_navigation_request()) as reload:
        navigation_reading_place.reload_during_navigation(page, "2")
    assert "_leaf-revision=2" in reload.value.url


def test_back_across_root_tabs_draws_the_key_the_entry_names(serve, browser):
    """A root view holder takes Back to an entry in another of its views and opens that
    view; the widget inside it still draws the item the entry's key names, though the
    user picked another item before leaving the view."""
    url = live_url(
        serve(
            leaf_page(
                "Items in tabs",
                '<lf-tabs id="views"><lf-tab id="first" label="First">'
                '<p><a id="to-part" href="#items:b/3">Part 3 of item b</a></p>'
                '<lf-items id="items"></lf-items><div style="height:1600px"></div>'
                '</lf-tab><lf-tab id="second" label="Second"><p>Elsewhere.</p>'
                "</lf-tab></lf-tabs>",
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )
    page = open_page(browser, url)
    b3 = page.locator('#items [data-item="b"][data-part="3"]')
    page.locator("#to-part").click()
    expect(b3).to_be_in_viewport()
    # The user picks another item inside the widget, which leaves the URL alone.
    page.locator('#items [data-show="a"]').click()
    expect(b3).to_have_count(0)
    page.locator("#views").get_by_role("tab", name="Second", exact=True).click()
    page.wait_for_url(re.compile(r"#second$"))

    page.go_back()
    page.wait_for_url(re.compile(r"#items:b/3$"))
    expect(b3).to_be_in_viewport()


@pytest.mark.parametrize(
    ("route", "large", "focusable"),
    [("click", False, True), ("Tab", False, True), ("click", True, False)],
)
def test_back_returns_the_passage_chosen_between_trips(
    browser, serve, route, large, focusable
):
    """A passage the user chose after one trip, by click or Tab, is where the next trip
    departs from, even while the first landing still shows: Back returns to it, and
    another Back to the original reading. A click on words that take no focus is
    returned as the selection it left."""
    stop = ' tabindex="0"' if focusable else ""
    elsewhere = f'<p id="elsewhere"{stop}>This independent paragraph has no thread.</p>'
    first = (
        '<section id="first"><p>The first discussion concerns the importer.</p>'
        f'<div style="height:1800px"></div></section>{elsewhere}'
        if large
        else f'<p id="first">The first discussion concerns the importer.</p>{elsewhere}'
    )
    url = serve(
        leaf_page(
            "A fresh reading stop",
            "<h1>Reading before the conversations</h1>"
            '<p id="origin" tabindex="0">The reading before the thread walk.</p>'
            f'<div style="height:1800px"></div>{first}'
            '<div style="height:1800px"></div>'
            '<p id="second">The second discussion concerns the rollout.</p>'
            '<div style="height:900px"></div>',
        )
    )
    roots = [
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "anchor": {"element": target},
                "text": f"A question about {target}.",
            },
        )["id"]
        for target in ["first", "second"]
    ]
    page = open_page(browser, url)
    page.locator("#origin").click()
    entries = page.evaluate("history.length")
    page.keyboard.press("t")
    expect(
        page.locator(f'.lf-margin-preview [data-lf-thread="{roots[0]}"]')
    ).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("history.length") == entries + 1

    if route == "Tab":
        # Return to reading without choosing a new passage, then take the browser's
        # own next stop, which is the independent paragraph after the first target.
        page.keyboard.press("g")
        page.keyboard.press("p")
        page.keyboard.press("Tab")
    else:
        page.locator("#elsewhere").click()
    if focusable:
        expect(page.locator("#elsewhere")).to_be_focused()
    else:
        page.wait_for_function(
            "() => getSelection().focusNode?.parentElement.closest('#elsewhere')"
        )
    scroll_settled(page)
    assert page.locator("#first").evaluate(
        "el => { const r=el.getBoundingClientRect(); return r.bottom > 60 && r.top < innerHeight-60; }"
    ), "the old landing must still be visible to expose accidental history grouping"
    chosen_top = page.evaluate("scrollY")
    page.keyboard.press("t")
    second = page.locator(f'.lf-margin-preview [data-lf-thread="{roots[1]}"]')
    expect(second).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("history.length") == entries + 2

    if focusable:
        # Keep the card in its closing frame through Forward: a painted but inert
        # card is already put away, so history must return through its page target. One
        # closed before it has begun to fade in goes with no fade to hold.
        preview = page.locator(".lf-margin-preview")
        expect(preview).to_have_css("opacity", "1")
        preview.evaluate("""preview => {
          preview.addEventListener('transitionrun', event => {
            if (event.propertyName === 'opacity' && preview.inert)
              preview.getAnimations().forEach(animation => animation.pause());
          });
        }""")
    page.go_back()
    page.wait_for_function("top => Math.abs(scrollY-top) <= 2", arg=chosen_top)
    if focusable:
        expect(page.locator("#elsewhere")).to_be_focused()
    else:
        page.wait_for_function(
            "() => getSelection().focusNode?.parentElement.closest('#elsewhere')"
        )
    page.wait_for_function("navigation.transition === null")
    if focusable:
        page.wait_for_function("""() => {
          const preview = document.querySelector('.lf-margin-preview');
          return preview.inert && preview.getAnimations().some(a => a.playState === 'paused');
        }""")
    page.go_forward()
    page.wait_for_function("navigation.transition === null")
    # A margin card that has closed on Back returns through its source; one still
    # the current location returns focus to its card. Both are the second thread's working place.
    assert page.evaluate(
        "id => document.activeElement.id === 'second' || "
        "document.activeElement.closest('[data-lf-thread]')?.dataset.lfThread === id",
        arg=roots[1],
    )
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    page.wait_for_function("top => Math.abs(scrollY-top) <= 2", arg=chosen_top)
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    expect(page.locator("#origin")).to_be_focused()
    page.wait_for_function("scrollY < 100")


def test_a_reading_finds_words_drawn_outside_their_blocks_box(browser, serve):
    """A block whose own box lies below the window can still draw words in it, through a
    positioned child. A reading of the screen passes over a block only when its words
    are drawn inside its box, so the words the reader sees name the place, including
    once a breakpoint moves the child after an earlier reading, with no change to the
    page's text."""
    source = leaf_page(
        "Words outside their block",
        "<style>@media (width < 800px) {"
        " #drawn { position: absolute; top: 200px; left: 0 } }</style>"
        '<div style="position: relative">'
        '<div style="height: 1400px"></div>'
        '<p id="carrier">The carrier paragraph sits far below the window.'
        '<span id="drawn">These positioned words are drawn in the window.</span></p>'
        "</div>"
        + "".join(f"<p>Later paragraph {n} below the carrier.</p>" for n in range(5)),
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert navigation_reading_place.block_read(page) is None
    resized(page, 700, 600)
    rendered(page)
    assert navigation_reading_place.block_read(page) == "carrier"


def test_a_reading_made_as_a_jump_lands_reads_the_words_it_brought(browser, serve):
    """A reading of the screen in the task that jumps the page far down, before the
    browser lays the page out again, reads the words the jump brought into the window:
    the block on screen and the line the place names come from there, not from the
    words the reading last found near the window."""
    source = leaf_page(
        "A long page",
        "".join(
            f'<p id="p{n}">Paragraph {n} of the long page, with words enough to name.</p>'
            for n in range(300)
        ),
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    navigation_reading_place.block_read(page)
    rendered(page)
    landed = navigation_reading_place.jump_then_read(page.locator("#p250"))
    assert landed["block"] == "p250"
    assert landed["quote"].startswith("Paragraph 250 ")


def test_a_reading_after_a_restyle_reads_the_layout_it_made(browser, serve):
    """A restyle that moves the words under the window, with no change to the page's
    text or height, leaves the next reading of the screen on the words there now. Scroll
    anchoring keeps the paragraph read at the window's top as space opens above it, so
    the reading stays on it."""
    source = leaf_page(
        "A restyled page",
        '<div style="height: 30000px">'
        + "".join(
            f'<p id="p{n}">Paragraph {n} of the long page, with words enough to name.</p>'
            for n in range(300)
        )
        + "</div>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    page.evaluate(
        """() => {
          const target = document.getElementById("p150");
          scrollTo({ top: target.getBoundingClientRect().top + scrollY, behavior: "instant" });
        }"""
    )
    rendered(page)
    assert navigation_reading_place.block_read(page) == "p150"
    page.evaluate(
        "() => { document.getElementById('p10').style.marginTop = '2000px'; }"
    )
    rendered(page)
    assert navigation_reading_place.block_read(page) == "p150"


def test_a_reading_after_a_scroll_reads_the_words_a_sticky_box_holds(browser, serve):
    """A scroll carries the page's words past the window while a sticky box, such as a
    table of contents beside them, stays in it, so a reading of the screen after the
    scroll still finds the words that box holds there, as the sections a page comment
    records do (`sectionsInView`)."""
    source = leaf_page(
        "A page with contents",
        '<nav style="position: sticky; top: 0; float: left; width: 180px"><ol>'
        + "".join(f'<li id="toc{n}">Part {n}</li>' for n in range(3))
        + '</ol></nav><div style="margin-left: 200px">'
        + "".join(
            f'<p id="p{n}">Paragraph {n} of the long page, with words enough to name.</p>'
            for n in range(300)
        )
        + "</div>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert "toc0" in navigation_reading_place.blocks_on_screen_read(page)
    page.evaluate(
        """() => {
          const target = document.getElementById("p200");
          scrollTo({ top: target.getBoundingClientRect().top + scrollY, behavior: "instant" });
        }"""
    )
    rendered(page)
    assert {"toc0", "p200"} <= set(navigation_reading_place.blocks_on_screen_read(page))


def test_a_reading_after_a_scroll_reads_a_sticky_box_anywhere_its_block_lets_it_move(
    browser, serve
):
    """A sticky box moves within its containing block: past an inline wrapper to the
    block around it, and through the whole of a pane it stands in directly. So a reading
    after a scroll of the page, or of the pane, still finds the words the sticky box holds
    in the window."""
    source = leaf_page(
        "Sticky boxes",
        '<section style="height: 3000px"><span>'
        '<p id="wrapped" style="position: sticky; top: 100px; margin: 0">'
        "Sticky words inside an inline wrapper, held in the window by sticking.</p>"
        "</span></section>"
        '<div id="pane" data-bound="start" style="height: 300px; overflow: auto">'
        '<p id="heading" style="position: sticky; top: 0; margin: 0; background: white">'
        "Sticky words standing directly in the pane, at its top as it scrolls.</p>"
        + "".join(
            f'<p id="row{n}">Row {n} of the pane, with words enough to name a place.</p>'
            for n in range(60)
        )
        + "</div>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert "wrapped" in navigation_reading_place.blocks_on_screen_read(page)
    page.evaluate("() => scrollTo({ top: 1000, behavior: 'instant' })")
    rendered(page)
    assert "wrapped" in navigation_reading_place.blocks_on_screen_read(page)
    pane = page.locator("#pane")
    page.evaluate(
        """() => document.getElementById("pane").scrollIntoView({ behavior: "instant" })"""
    )
    rendered(page)
    assert "heading" in navigation_reading_place.blocks_on_screen_read(pane)
    page.evaluate("() => { document.getElementById('pane').scrollTop = 1500; }")
    rendered(page)
    assert "heading" in navigation_reading_place.blocks_on_screen_read(pane)


def test_a_reading_finds_words_placed_against_a_box_outside_the_pane_holding_them(
    browser, serve
):
    """A positioned box is placed by its containing block, past a pane between them that
    neither scrolls nor clips it: words fixed against a transformed section stand in the
    window though the pane holding them is far below it."""
    source = leaf_page(
        "Placed words",
        '<section style="transform: translateZ(0); height: 5000px; display: flow-root">'
        '<div style="overflow: auto; height: 200px; margin-top: 3000px">'
        '<p id="placed" style="position: fixed; top: 100px; left: 0; margin: 0">'
        "Words positioned against their containing block, drawn in the window.</p>"
        "</div></section>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert navigation_reading_place.blocks_on_screen_read(page) == ["placed"]


def test_a_reading_after_a_scroll_reads_words_the_browser_skipped_until_then(
    browser, serve
):
    """Words in a box whose contents the browser skips while it is far from the window
    (`content-visibility: auto`) are read once a scroll brings them into it, though the
    page's height stays as it was."""
    source = leaf_page(
        "A page that skips what it holds",
        '<p id="first">The first paragraph, far above the words the scroll reaches.</p>'
        '<div style="height: 10000px"></div>'
        '<div id="skipper" style="content-visibility: auto;'
        ' contain-intrinsic-size: 200px; height: 200px">'
        '<p id="target">Words the browser draws once a scroll brings them near.</p>'
        '</div><div style="height: 1000px"></div>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert navigation_reading_place.place_read(page)["block"] == "first"
    page.evaluate(
        """() => {
          const box = document.getElementById("skipper");
          scrollTo({ top: box.getBoundingClientRect().top + scrollY - 50, behavior: "instant" });
        }"""
    )
    page.wait_for_function(
        "document.getElementById('target').checkVisibility({contentVisibilityAuto: true})"
    )
    rendered(page)
    assert navigation_reading_place.place_read(page) == {
        "block": "target",
        "quote": "Words the browser draws once a scroll brings them near.",
    }


def test_a_place_in_a_long_document_names_the_line_at_its_top(browser, serve):
    """A reading place in a long text document names the first line drawn at the top of
    the document's box, with runs of lines the browser skips above it. The place passes
    over each skipped run whole (readings/reading-place.js, `lastHeld`), and passing over lines
    past a run's end named a line further down."""
    url = serve(
        leaf_page(
            "A long document",
            '<lf-text-document id="log" source="log-text"></lf-text-document>',
            head="<style>#log { --lf-bound: 400px; }</style>",
        )
    )
    text = "".join(
        f"Line {i:04d} names the place a reader stands.\n" for i in range(1500)
    )
    page_data_model.cmd_data_set(serve.page_dir, "log-text", text)
    page = open_page(browser, url)
    resized(page, 1280, 900)
    rendered(page)
    pre = page.locator("#log pre")
    for line in (300, 512, 700, 1000, 1280):
        # Twice: the first scroll draws the runs it reaches, which may size them anew.
        navigation_reading_place.line_to_top(pre, line)
        scroll_settled(page, "#log pre")
        assert not navigation_reading_place.line_to_top(pre, line), (
            "the first line is drawn"
        )
        scroll_settled(page, "#log pre")
        rendered(page)
        assert navigation_reading_place.place_read(pre)["quote"].startswith(
            f"Line {line:04d} "
        ), line


def test_a_reading_after_a_disclosure_opens_reads_what_it_shows(browser, serve):
    """Opening a disclosure shows what it held, though its box keeps its size, so the next
    reading of the screen finds those words."""
    source = leaf_page(
        "A disclosure",
        '<details id="fold" style="height: 200px">'
        '<summary aria-label="More"></summary>'
        '<p id="held">Words the disclosure shows once it opens, in a box that keeps its'
        " size.</p></details>"
        '<div style="height: 1000px"></div>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert "held" not in navigation_reading_place.blocks_on_screen_read(page)
    page.evaluate("() => { document.getElementById('fold').open = true; }")
    rendered(page)
    assert "held" in navigation_reading_place.blocks_on_screen_read(page)


def test_a_reading_after_a_widget_says_its_layout_changed_reads_it_anew(browser, serve):
    """A rearrangement that changes no size, such as a view swap moving words in from far
    below, is said with an `lf-layout` event, and the next reading of the screen finds the
    words it brought, after each such notice from the box."""
    source = leaf_page(
        "A rearranged page",
        '<section id="area" style="position: relative; height: 5000px">'
        '<p id="incoming" style="position: absolute; top: 1800px; margin: 0">'
        "Words a view swap brings into the window from far below it.</p>"
        '<p id="standing" style="position: absolute; top: 350px; margin: 0">'
        "Words that stay where they stood through the swap.</p>"
        '<p id="past" style="position: absolute; top: 1100px; margin: 0">'
        "Words just below the window, which stay too.</p>"
        '<p id="later" style="position: absolute; top: 2500px; margin: 0">'
        "Words a second swap brings into the window from further below.</p>"
        "</section>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    assert navigation_reading_place.block_read(page) == "standing"
    navigation_reading_place.relayout(page.locator("#incoming"), "translateY(-1700px)")
    assert navigation_reading_place.block_read(page) == "incoming"
    later = page.locator("#later")
    assert "later" in navigation_reading_place.relayout_then_read(
        later, "translateY(-2300px)"
    )


def test_a_reading_in_a_scaled_pane_follows_its_scroll(browser, serve):
    """A pane drawn at half its size moves its words half a pixel in the window for each
    pixel it scrolls, so a reading of the pane after a scroll finds the words the scroll
    brought into it."""
    source = leaf_page(
        "A scaled pane",
        '<div id="pane" data-bound="start" style="height: 200px; width: 700px;'
        ' overflow: auto; transform: scale(0.5); transform-origin: top left">'
        '<div style="height: 1200px; position: relative">'
        '<p id="p0" style="position: absolute; top: 0; margin: 0">'
        "The first words in the scaled pane, before it scrolls.</p>"
        '<p id="p9" style="position: absolute; top: 900px; margin: 0">'
        "The last words in the scaled pane, after it scrolls.</p>"
        "</div></div>",
    )
    page = open_page(browser, serve(source))
    resized(page, 1000, 600)
    rendered(page)
    pane = page.locator("#pane")
    assert navigation_reading_place.block_read(pane) == "p0"
    page.evaluate("() => { document.getElementById('pane').scrollTop = 900; }")
    rendered(page)
    assert navigation_reading_place.block_read(pane) == "p9"


@pytest.mark.parametrize("separated", [False, True])
def test_reading_landmarks_use_drawn_segments_in_mixed_blocks(
    browser, serve, separated
):
    """Hidden words cannot put an offscreen passage into a reading checkpoint.
    Once its drawn words are read, the checkpoint quotes and restores those words."""
    visible = "These are the actual visible words of the mixed paragraph."
    earlier = (
        "<span>These earlier visible words stand above the concealed space.</span>"
        if separated
        else ""
    )
    url = serve(
        leaf_page(
            "A drawn reading landmark",
            '<h1 id="origin">Reading before the mixed paragraph begins.</h1>'
            f'<p id="mixed">{earlier}<span id="concealed" '
            'style="visibility:hidden;display:block;height:1400px">'
            "These concealed words are not what the reader can see.</span>"
            f'<span id="visible">{visible}</span></p>'
            '<div style="height:1800px"></div>'
            '<p id="destination">The distant discussion after the reading place.</p>'
            '<div style="height:900px"></div>',
        )
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "destination"},
            "text": "A question about the distant passage.",
        },
    )["id"]
    page = open_page(browser, url)
    if separated:
        page.evaluate("scrollTo({top:500, behavior:'instant'})")
        scroll_settled(page)

    def visible_top():
        return page.locator("#visible").bounding_box()["y"]

    assert "mixed" not in navigation_reading_place.blocks_on_screen_read(page)
    assert navigation_reading_place.place_read(page)["quote"] == (
        None if separated else "Reading before the mixed paragraph begins."
    )
    page.locator("#visible").click()
    scroll_settled(page)
    assert navigation_reading_place.place_read(page)["quote"] == visible
    chosen_top = visible_top()
    chosen_scroll = page.evaluate("scrollY")
    page.keyboard.press("t")
    expect(
        page.locator(f'.lf-margin-preview [data-lf-thread="{root}"]')
    ).to_be_focused()
    scroll_settled(page)
    page.go_back()
    page.wait_for_function("top => Math.abs(scrollY-top) <= 2", arg=chosen_scroll)
    assert navigation_reading_place.place_read(page)["quote"] == visible
    assert visible_top() == pytest.approx(chosen_top, abs=2)


def test_reading_place_names_a_projected_datum(browser, serve, subtests):
    """A paragraph's later words cannot precede the datum that splits its reading, and a
    long text block's row identity survives capture, serialization and reflow."""
    record = (
        "The projected record is the first visible passage the reader should keep. "
    )
    # `<lf-projecting>`'s tag declares bound data, so the data the test marks in it are
    # its own.
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Projected reading places",
                '<lf-projecting id="source"><p id="paragraph">'
                '<span style="display:block;height:1100px">Earlier paragraph words.</span>'
                '<span id="record" style="display:block">'
                + record
                * 4
                + '</span><span style="display:block">'
                "The later continuation follows the record and must not take its place."
                '</span></p></lf-projecting><div style="height:900px"></div>'
                '<lf-projecting id="row-data"><pre id="rows">'
                + "".join(
                    f'<span id="row-{n}" style="display:block">'
                    "The same words occur on every independently addressed row.</span>"
                    for n in range(80)
                )
                + '</pre></lf-projecting><div style="height:900px"></div>',
            ),
            layer_registry={
                "lf-projecting": {
                    "description": "An element whose tag declares bound data.",
                    "attributes": {"properties": {"source": {"type": "string"}}},
                    "inputs": {
                        "text": {"contract": "text-document", "source": "source"}
                    },
                    "example": '<lf-projecting id="example"></lf-projecting>',
                }
            },
        ),
    )

    with subtests.test(case="a passage inside a paragraph"):
        page.evaluate("""() => {
          const record = document.querySelector('#record');
          record.dataset.lfGen = '1';
          record.dataset.lfProjection = '';
          record.dataset.lfDatum = 'record';
          window.scrollBy(0, record.getBoundingClientRect().top - 80);
        }""")
        scroll_settled(page)
        place = navigation_reading_place.note_place(page)
        assert place["datum"] == "record", place
        assert place["quote"].startswith(record)

    with subtests.test(case="a row among repeated words"):
        page.evaluate("""() => {
          for (const row of document.querySelector('#rows').children) {
            row.dataset.lfProjection = '';
            row.dataset.lfDatum = row.id;
          }
          window.scrollBy(0, document.querySelector('#row-40').getBoundingClientRect().top - 100);
        }""")
        scroll_settled(page)
        place = navigation_reading_place.note_place(page)
        assert place["datum"], place
        assert place["quote"].startswith("The same words")
        assert place["datumTop"] is not None
        # A serialized checkpoint has no live node to disguise a lost datum identity.
        page.evaluate("""() => {
          document.querySelector('#row-0').style.height = '400px';
          window.scrollTo({top: 0, behavior: 'instant'});
        }""")
        scroll_settled(page)
        navigation_reading_place.restore_noted_place(page)
        scroll_settled(page)
        assert page.locator(f"#{place['datum']}").bounding_box()["y"] == pytest.approx(
            place["datumTop"], abs=2
        )


def test_reading_restore_leaves_a_concealed_landmark_alone(browser, serve, subtests):
    """Restoring a serialized landmark never travels to concealed zero geometry. Each
    case conceals a landmark of its own, so the cases share one page."""
    words = "The review result whose position the reader saved earlier."
    cases = [
        (conceal, quote)
        for conceal in ("display", "visibility")
        for quote in (False, True)
    ]
    landmarks = "".join(
        '<div style="height:1600px"></div>'
        f'<section id="landmark-{conceal}-{quote:d}" style="display:contents">'
        f"<p>{words}</p></section>"
        for conceal, quote in cases
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Concealed reading landmark",
                f'<h1>Review</h1>{landmarks}<div style="height:2000px"></div>',
            )
        ),
    )
    for conceal, quote in cases:
        with subtests.test(conceal=conceal, quote=quote):
            result = navigation_reading_place.restore_concealed(
                page.locator(f"#landmark-{conceal}-{quote:d}"), words, conceal, quote
            )
            assert result["visible"] == pytest.approx(result["band"], abs=2)
            assert result["before"] == result["after"]


def test_back_returns_from_a_question_the_walk_travelled_to(browser, serve):
    """Each step of the question walk somewhere else adds a history entry where the user
    stood, as each trip to a thread does, so Back returns to the question the user was
    on, though answering it took it out of Questions, and then to where they were
    reading. `q` from a thread `t` reached comes back to the thread, its card open again
    beside its passage."""
    filler = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(60))
    url = serve(
        leaf_page(
            "Back from an ask",
            f"""
<h1 id="h">Back from an ask</h1>
<section id="near"><p>A question sits at the top.</p></section>
<lf-group id="first-decision" label="Where should the feeders go?"><h2 id="first-decision-h">Where should the feeders go?</h2>
<lf-options id="first">
  <lf-option id="fi-hedge" label="Along the hedge"><strong>Along the hedge</strong></lf-option>
  <lf-option id="fi-lawn" label="Out on the lawn"><strong>Out on the lawn</strong></lf-option>
</lf-options></lf-group>
<section id="above">{filler}</section>
<lf-group id="second-decision" label="Who fills them?"><h2 id="second-decision-h">Who fills them?</h2>
<lf-options id="second">
  <lf-option id="se-rota" label="A rota"><strong>A rota</strong></lf-option>
  <lf-option id="se-camera" label="Whoever the camera calls"><strong>Whoever the camera calls</strong></lf-option>
</lf-options></lf-group>
<section id="below">{filler}</section>
""",
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "anchor": {"element": "above"},
            "text": "A question about the filler.",
        },
    )
    page = open_page(browser, url)
    page.evaluate("document.scrollingElement.scrollTo({top: 1e6, behavior: 'instant'})")
    reading = page.evaluate("document.scrollingElement.scrollTop")
    assert reading > 2000

    def entry():
        return page.evaluate("navigation.currentEntry.index")

    def back_to(top):
        page.wait_for_function("navigation.transition === null")
        page.go_back()
        page.wait_for_function(
            "top => Math.abs(document.scrollingElement.scrollTop - top) <= 2", arg=top
        )

    # `t` travels to the thread just below the first question, and `q` from there to
    # the second leaves that thread, so it adds an entry of its own: Back returns to the
    # thread's landing, its card open beside the passage again, and Back again to the
    # bottom.
    card = page.locator(".lf-margin-thread .lf-page-thread")
    start = entry()
    page.keyboard.press("t")
    page.wait_for_function("() => document.activeElement?.closest('[data-lf-thread]')")
    scroll_settled(page)
    thread = page.evaluate("document.scrollingElement.scrollTop")
    assert thread < reading - 1000
    page.keyboard.press("q")
    expect(page.locator("#second-decision")).to_be_focused()
    expect(card).to_be_hidden()
    scroll_settled(page)
    assert entry() == start + 2
    back_to(thread)
    expect(page.locator("#above")).to_be_in_viewport()
    expect(card).to_be_visible()
    back_to(reading)

    # From the bottom again, the question walk upward.
    start = entry()
    page.keyboard.press("Shift+q")
    expect(page.locator("#second-decision")).to_be_focused()
    # Focus precedes the outer scroll, so observe movement before waiting for rest.
    page.wait_for_function(
        "top => document.scrollingElement.scrollTop < top - 1000", arg=reading
    )
    scroll_settled(page)
    landed = page.evaluate("document.scrollingElement.scrollTop")
    assert landed < reading - 1000
    assert entry() == start + 1

    # Answering the question takes it out of Questions, so no walk's Shift reaches it
    # again.
    page.keyboard.press("1")
    expect(page.locator("#se-rota[selected]")).to_have_count(1)
    page.keyboard.press("Shift+q")
    expect(page.locator("#first-decision")).to_be_focused()
    page.wait_for_function(
        "top => document.scrollingElement.scrollTop < top - 1000", arg=landed
    )
    scroll_settled(page)
    walked = page.evaluate("document.scrollingElement.scrollTop")
    assert walked < landed - 1000
    assert entry() == start + 2
    back_to(landed)
    page.wait_for_function("() => document.activeElement?.closest('#second-decision')")
    back_to(reading)


def test_back_returns_from_a_question_whose_context_the_arrival_brings_in(
    browser, serve
):
    """A question in front of the user whose arrival region is not still moves the page,
    since the arrival puts the region's start at the top of the window, and a press
    that moves the page records where the user was reading. A draft's region is the
    group its question declares, which runs up from the heading that names it."""
    context = "".join(f"<p>Context paragraph {n}.</p>" for n in range(8))
    filler = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(40))
    url = serve(
        leaf_page(
            "Back from a draft",
            f"""
<h1 id="h">Back from a draft</h1>
<section id="above">{filler}</section>
<lf-group id="invitation" label="The invitation">
<h2 id="context">The invitation</h2>
{context}
<lf-draft id="note" required><pre>The sample workshop is in the blue room.</pre></lf-draft>
</lf-group>
<section id="below">{filler}</section>
""",
        )
    )
    page = open_page(browser, url)
    page.evaluate(
        "document.scrollingElement.scrollBy({top: document.getElementById('note')"
        ".getBoundingClientRect().top - 70, behavior: 'instant'})"
    )
    assert page.evaluate(
        "document.getElementById('context').getBoundingClientRect().bottom < 0"
    )
    reading = page.evaluate("document.scrollingElement.scrollTop")
    entries = page.evaluate("history.length")

    page.keyboard.press("q")
    expect(page.locator("#invitation")).to_be_focused()
    scroll_settled(page)
    assert page.evaluate("document.scrollingElement.scrollTop") < reading - 100
    assert page.evaluate("history.length") == entries + 1
    page.go_back()
    page.wait_for_function(
        "top => Math.abs(document.scrollingElement.scrollTop - top) <= 2", arg=reading
    )


RESTORE_SELECTION_PAGE = leaf_page(
    "restore selection",
    """
    <h1>Selected words</h1>
    <section id="passages">
      <details id="selected-details" open><summary>The selected passage</summary>
        <p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>
      </details>
      <p id="other">The violet passage belongs to another subject.</p>
    </section>
    <textarea id="native" aria-label="Native editor">Editor words</textarea>
    <div style="height: 1400px"></div><p id="away">Another reading place.</p>
    <a id="away-link" href="#remembered">Back to the passage</a>
    """,
)


def _select_remembered_backwards(page):
    """A native backwards drag, including the passage's inline markup."""
    box = page.locator("#remembered").evaluate("""node => {
        const range = document.createRange(); range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        return {left: box.left, right: box.right, y: box.top + box.height / 2};
    }""")
    select(page, (box["right"] - 1, box["y"]), (box["left"], box["y"]))
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.wait_for_function(
        "() => getSelection().toString() === "
        "'The amber passage keeps its own identity.'"
    )
    assert page.evaluate("""() => {
        const selection = getSelection(), probe = document.createRange();
        probe.setStart(selection.anchorNode, selection.anchorOffset);
        return probe.compareBoundaryPoints(Range.START_TO_START, selection.getRangeAt(0)) > 0;
    }""")


ALIGN_CURRENT_PAGE = leaf_page(
    "Align the current item",
    '<h1>Keep the same reading place</h1><div style="height:700px"></div>'
    '<lf-group id="align-ask" label="Which plan should we keep?"><h2 id="align-ask-h">Which plan should we keep?</h2>'
    '<lf-options id="align-options"><lf-option id="align-yes">Yes</lf-option>'
    '<lf-option id="align-no">No</lf-option></lf-options></lf-group>'
    '<h2 id="align-heading" tabindex="0">The current heading</h2>'
    '<p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>'
    '<textarea id="native" aria-label="Native editor">Editor words</textarea>'
    '<a href="#align-heading">A Go-to destination</a><div style="height:1400px"></div>',
)


def _expect_aligned(page, target, scroller=None, *, exact_margin=True):
    """The item's opening clears its reading area's pinned furniture: the landing band
    of the box `scroller` names, or the page's."""
    navigation_reading_place.aligned.wait(page, target, scroller, exact_margin)


def test_align_current_item_keeps_question_control_heading_selection_and_history(
    browser, serve
):
    page = open_page(browser, serve(ALIGN_CURRENT_PAGE))
    page.keyboard.press("q")
    expect(page.locator("#align-ask")).to_be_focused()
    page.locator("#align-yes").get_by_role("checkbox").focus()
    expect(page.locator("#align-yes").get_by_role("checkbox")).to_be_focused()
    page.evaluate("scrollBy(0, -180)")
    history = page.evaluate(
        "[history.length, navigation.currentEntry.key, location.href]"
    )
    # Help teaches the complete sequence while its command remains executable from
    # the unarmed page through the same capability's touch route.
    page.keyboard.press("?")
    reference = page.locator(".lf-command-reference")
    expect(reference).to_be_visible()
    page.get_by_role("combobox", name="Search commands").fill("g z")
    alignment = reference.locator('[role=option][data-lf-command="reading.align.top"]')
    expect(alignment.locator(".lf-binding-sequence > kbd")).to_have_text(["g", "z"])
    alignment.click()
    expect(reference).to_be_hidden()
    # The reference hands focus back before the current-location paint. Its command can align
    # before the ring supplies a scroll margin; either landing clears the pinned band.
    _expect_aligned(page, "#align-ask", exact_margin=False)
    expect(page.locator("#align-yes").get_by_role("checkbox")).to_be_focused()
    page.evaluate("scrollBy(0, -180)")
    page.keyboard.press("g")
    page.keyboard.press("z")
    _expect_aligned(page, "#align-ask")
    expect(page.locator("#align-yes").get_by_role("checkbox")).to_be_focused()
    assert (
        page.evaluate("[history.length, navigation.currentEntry.key, location.href]")
        == history
    )
    page.locator("#align-heading").focus()
    page.keyboard.press("g")
    page.keyboard.press("z")
    _expect_aligned(page, "#align-heading")
    expect(page.locator("#align-heading")).to_be_focused()
    page.locator("#remembered").scroll_into_view_if_needed()
    _select_remembered_backwards(page)
    page.evaluate("""() => {
      const selection = getSelection();
      window.beforeAlign = [selection.anchorNode, selection.anchorOffset,
        selection.focusNode, selection.focusOffset, document.activeElement];
      scrollBy(0, -120);
    }""")
    page.keyboard.press("g")
    page.keyboard.press("z")
    _expect_aligned(page, "#remembered")
    assert page.evaluate("""() => {
      const selection = getSelection();
      return [selection.anchorNode, selection.anchorOffset, selection.focusNode,
        selection.focusOffset, document.activeElement].every((v,i) => v === beforeAlign[i]);
    }""")
    page.locator("#native").focus()
    page.keyboard.type("gz")
    expect(page.locator("#native")).to_have_value("gzEditor words")


def test_align_current_item_uses_bounded_reading_region_and_preserves_horizontal_position(
    browser, serve
):
    source = leaf_page(
        "Bounded alignment",
        "<h1>Outside reading</h1><p>Unrelated page words remain where they were.</p>"
        '<div id="inspection" data-bound="start" style="height:300px;overflow:auto;scroll-padding-top:36px">'
        '<div style="height:300px;width:1400px"></div>'
        '<h2 id="nested-heading" tabindex="0">An inspection heading</h2>'
        '<p id="nested-reading">A bounded paragraph stays with its own reading region.</p>'
        '<div style="height:900px"></div></div><div style="height:900px"></div>',
    )
    page = open_page(browser, serve(source))
    page.locator("#nested-heading").focus()
    page.locator("#inspection").evaluate(
        "box => {box.scrollTop=180; box.scrollLeft=90}"
    )
    root_y = page.evaluate("scrollY")
    page.keyboard.press("g")
    page.keyboard.press("z")
    _expect_aligned(page, "#nested-heading", "#inspection")
    assert page.locator("#inspection").evaluate("box => box.scrollLeft") == 90
    assert page.evaluate("scrollY") == root_y
    expect(page.locator("#nested-heading")).to_be_focused()
    # A click and collapsed caret still identify the paragraph in this region.
    point = word_point(page.locator("#nested-reading"), "bounded")
    page.mouse.click(point["x"], point["y"])
    page.keyboard.press("g")
    page.keyboard.press("z")
    _expect_aligned(page, "#nested-reading", "#inspection")


# The Leaf menu lists Align under Navigate where no keyboard reaches its keys.
ALIGN_ROW = "command:reading.align.top"


def test_align_current_item_from_the_menu_on_touch_reserves_z(browser, serve):
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve(ALIGN_CURRENT_PAGE), context=context)
    page.keyboard.press("q")
    page.locator("#align-yes").get_by_role("checkbox").focus()
    expect(page.locator("#align-yes").get_by_role("checkbox")).to_be_focused()
    page.evaluate("scrollBy(0,-160)")
    control = panel_control(page, ALIGN_ROW, at="navigate")
    expect(control).to_be_enabled()
    press_visible(page, control, touch=True)
    # Returning focus from the menu can align before the current-location paint
    # supplies its scroll margin, just as activation from the command reference does.
    # Both landings must clear the pinned band.
    _expect_aligned(page, "#align-ask", exact_margin=False)
    page.locator("#align-heading").focus()
    page.keyboard.press("g")
    expect(page.locator(CHIPS).first).to_be_visible()
    codes = page.locator(CHIPS).evaluate_all(
        "nodes => nodes.map(node => node.dataset.lfHintCode)"
    )
    assert codes and all("z" not in code for code in codes)
    page.keyboard.press("Escape")
    point = word_point(page.locator("#remembered"), "amber")
    page.mouse.dblclick(point["x"], point["y"])
    page.evaluate("""() => {
      const s = getSelection();
      window.beforeAlign = [s.anchorNode,s.anchorOffset,s.focusNode,s.focusOffset];
      scrollBy(0,-80);
    }""")
    press_visible(page, panel_control(page, ALIGN_ROW, at="navigate"), touch=True)
    _expect_aligned(page, "#remembered")
    assert page.evaluate("""() => {
      const s = getSelection();
      return [s.anchorNode,s.anchorOffset,s.focusNode,s.focusOffset].every((v,i) => v === beforeAlign[i]);
    }""")
    page.locator("#native").focus()
    page.keyboard.type("gz")
    expect(page.locator("#native")).to_have_value("gzEditor words")


def test_the_menu_keeps_its_place_when_a_revision_shortens_the_words_it_held(
    browser, serve
):
    """The Leaf menu holds the reader's caret while it is open, and a live revision can
    shorten the very text node that caret stands in meanwhile. A place-keeping command
    then hands back what is left of that place and acts, rather than throwing on an
    offset past the node's new length. The menu lists Align under Navigate where no
    keyboard reaches it, so the reader here has a touch screen."""
    source = leaf_page(
        "A shortened passage",
        '<h1>Keep the same reading place</h1><div style="height:700px"></div>'
        '<p id="remembered">The amber passage keeps <strong>its own identity</strong>.</p>'
        '<div style="height:1400px"></div>',
    )
    context = browser.new_context(has_touch=True)
    page = open_page(browser, live_url(serve(source)), context=context)
    # The words stand below the window as the page opens, and a press there reaches
    # Firefox nowhere: bring them into view first, as the reader's scroll does.
    page.locator("#remembered").scroll_into_view_if_needed()
    point = word_point(page.locator("#remembered"), "keeps")
    page.mouse.click(point["x"], point["y"])
    held = page.evaluate(
        "() => { window.held = getSelection().focusNode; return getSelection().focusOffset; }"
    )
    control = panel_control(page, "command:reading.align.top", at="navigate")

    stamp = stamp_page(
        serve.page_dir,
        source.replace("The amber passage keeps ", "Amber "),
        "Shorten the passage",
    )
    wait_for_revision(page, stamp["revision"])
    # The revision rewrote the held node in place, leaving the caret's offset past it.
    assert page.evaluate("() => window.held.isConnected && window.held.length") < held
    control.click()
    _expect_aligned(page, "#remembered")


def test_align_in_the_panel_stays_there_without_travel(browser, serve, subtests):
    """`g z` on a row in Threads, or on a control of a question in a reply the panel
    draws, moves nothing on the page and adds no history: the item it aligns is the panel's
    own."""
    url = serve(ALIGN_CURRENT_PAGE, anchored=[("remembered", "amber")] * 8)
    roots = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": roots[4],
            "revision": 1,
            "text": "Choose the follow-up.\n\n"
            '<lf-group id="reply-ask" label="Which follow-up should be ready?">\n<h3 id="reply-ask-h">Which follow-up should be ready?</h3>'
            '<lf-options id="reply-options"><lf-option id="reply-yes">Ready</lf-option>'
            '<lf-option id="reply-no">Wait</lf-option></lf-options></lf-group>',
        },
    )
    page = open_page(browser, url)
    travel = "[scrollY,history.length,navigation.currentEntry.key,location.href]"

    with subtests.test(case="a row in Threads"):
        page.keyboard.press("g")
        page.keyboard.press("Shift+t")
        panel_settled(page, view="threads")
        row = page.locator(".lf-fp-thread").nth(4)
        row.focus()
        rendered(page)
        before = page.evaluate(travel)
        page.keyboard.press("g")
        page.keyboard.press("z")
        rendered(page)
        expect(row).to_be_focused()
        panel_settled(page, view="threads")
        assert page.evaluate(travel) == before

    with subtests.test(case="a question in a reply"):
        view = open_panel_thread(page, roots[4])
        control = view.locator('lf-option[id="reply-yes"]').get_by_role("checkbox")
        control.focus()
        before = page.evaluate(travel)
        page.keyboard.press("g")
        page.keyboard.press("z")
        rendered(page)
        expect(control).to_be_focused()
        assert page.evaluate(travel) == before


def test_a_nearest_landing_asks_whether_its_box_is_already_shown(
    browser, serve, subtests
):
    """Every nearest landing first asks whether its box is already shown, which it is
    where the landing would move nothing: all of it in view where it fits its room, and
    filling the room where it is longer. Each case stands in a part of the page of its
    own and scrolls to it first, so the cases share one page.

    A box taller than the window that shows only in part still comes in as far as it
    fits, its opening at the band's top, and is then shown. A wrapper clipping only
    sideways bounds no height, so an editor standing in an `overflow-x: clip` row 20px
    tall still fits, and 30px of it in view is not yet shown.

    The room a box has is what a landing could give it, not what the boxes around it
    show where they stand now: a 250px box a 300px pane holds whole, the pane's foot
    below the window, fits the pane, so it is not yet shown, and a nearest landing
    brings the page up until all of it is.

    A 300px box 100px down a 250px pane that stands 100px above the band shows 150px of
    itself. A nearest landing scrolls the pane 100px to show 250px, and the page back
    100px to keep the pane's top in the band, so the box stands where it stood: the two
    moves cancel on screen but not in what the user sees, so it is not yet shown, and
    the landing makes both.

    A fixed box stands still while every box around it scrolls, so a landing on one the
    window doesn't show, as a Tab's arrival makes, moves none of them. A fixed box a
    transformed box holds is placed in that box, not the window, so it rides the page's
    scroll and a landing scrolls the page to show it.

    A control the user is on is measured out to its ring's room, all of it but what a box
    clipping without scrolling hides, except where a nearest landing would move nothing.
    A negative margin, as a control in a stuck header wears, takes nothing from the box.
    So these are shown and a nearest landing on them moves nothing: the first row of a
    clipped group 4px below the band's top; a button 4px from the window's side on a
    page that scrolls only down; a fixed button 4px from the side of a page that
    scrolls across, since scrolling the page moves no fixed box; and a button with a
    negative top margin, seen whole beside the floating panel, 2px into the panel's foot
    band. A button 4px inside a
    mirrored pane's edge is not shown while the pane can scroll its ring's room in, and a
    nearest landing scrolls the pane until it is."""
    source = leaf_page(
        "Room",
        '<button id="fixed" style="position:fixed;left:20px;top:1200px">Fixed</button>'
        '<div style="height:100px"></div><div style="transform:translateZ(0)">'
        '<button id="carried" style="position:fixed;left:20px;top:1300px">Carried'
        '</button></div><div style="height:2000px"></div>'
        '<div style="overflow-x:clip;height:20px"><div id="box" style="height:100px"></div></div>'
        '<div style="height:2000px"></div><div id="tall" style="height:5000px"></div>'
        '<div style="height:1200px"></div>'
        '<div id="pane" style="height:300px;overflow:auto">'
        '<div id="whole" style="height:250px"></div><div style="height:600px"></div>'
        '</div><div style="height:1600px"></div>'
        '<div id="short-pane" style="height:250px;overflow:auto">'
        '<div style="height:100px"></div><div id="long" style="height:300px"></div>'
        '<div style="height:600px"></div></div><div style="height:1600px"></div>'
        '<button id="edge" style="position:relative">Edge</button>'
        '<div style="height:1600px"></div>'
        '<button id="pinned" style="position:fixed;top:500px;right:4px">Pinned</button>'
        '<div id="mirror" style="width:400px;height:60px;overflow-x:auto;'
        'overflow-y:hidden;transform:scaleX(-1)">'
        '<div style="width:1200px;height:40px;position:relative">'
        '<button id="mirrored" style="position:absolute;left:300px;top:8px;width:96px">'
        "Mirrored</button></div></div>"
        '<div style="height:1600px"></div>'
        '<div id="group" style="overflow:clip;border:1px solid;width:300px">'
        '<button id="row" style="display:block;width:100%;margin:0">First row</button>'
        '<button style="display:block;width:100%">Second row</button></div>'
        '<div style="height:1600px"></div>',
    )
    page = open_page(browser, serve(source))
    page.set_viewport_size({"width": 1280, "height": 900})

    with subtests.test(case="a fixed box"):
        assert navigation_reading_place.land_fixed(page) == 100

    with subtests.test(case="a fixed box a transformed box holds"):
        reading = navigation_reading_place.land_carried(page)
        assert reading["before"] > 900, reading
        assert reading["y"] > 0, reading
        assert reading["seen"], reading
        assert reading["bottom"] <= reading["band"] + 1, reading

    with subtests.test(case="what the window shows"):
        reading = navigation_reading_place.land_partly_shown(page)
        assert reading["readings"] == [[True, False], [False, False]], reading
        assert reading["landed"], reading
        assert reading["top"] == pytest.approx(reading["band"], abs=1), reading

    with subtests.test(case="a box whole in a pane below the window"):
        reading = navigation_reading_place.land_whole_in_pane(page)
        assert reading["before"]["bottom"] > reading["band"], reading
        assert reading["before"]["shown"] is False, reading
        assert reading["bottom"] <= reading["band"] + 1, reading
        assert reading["after"] is True, reading

    with subtests.test(case="a box longer than its pane"):
        reading = navigation_reading_place.land_longer_than_pane(page)
        assert reading["before"]["seen"] == 150, reading
        assert reading["before"]["shown"] is False, reading
        assert reading["pane"] == 100, reading
        assert reading["seen"] == 250, reading
        assert reading["top"] == reading["before"]["top"], reading
        assert reading["after"] is True, reading

    with subtests.test(case="a ring's room past a side no scroll reaches"):
        reading = navigation_reading_place.ring_at_unreachable_edge(page)
        assert reading["gap"] == pytest.approx(4, abs=0.5), reading
        assert reading["room"] > reading["gap"], reading
        assert reading["across"] == 0, reading
        assert reading["shown"] is True, reading

    with subtests.test(
        case="a ring's room past a fixed box on a page that scrolls across"
    ):
        reading = navigation_reading_place.ring_past_fixed_box(page)
        assert reading["gap"] == pytest.approx(4, abs=0.5), reading
        assert reading["across"] > 0, reading
        assert reading["shown"] is True, reading

    with subtests.test(case="a negative margin, beside the panel"):
        reading = navigation_reading_place.land_beside_the_panel(page)
        assert reading["margin"] < 0, reading
        assert reading["band"] < reading["vh"], reading
        assert reading["bottom"] > reading["band"], reading
        assert reading["whole"], reading
        assert reading["shown"] is True, reading
        assert reading["moved"] == 0, reading

    with subtests.test(case="a ring's room a clipping group hides"):
        reading = navigation_reading_place.land_in_clipping_group(page)
        assert reading["room"] > 4, reading
        assert reading["shown"] is True, reading
        assert reading["moved"] == 0, reading

    with subtests.test(
        case="a ring's room past a mirrored pane's edge it scrolls toward"
    ):
        reading = navigation_reading_place.land_in_mirrored_pane(page)
        assert reading["before"]["gap"] == pytest.approx(4, abs=0.5), reading
        assert reading["before"]["shown"] is False, reading
        assert reading["scrolled"] > 0, reading
        assert reading["gap"] == pytest.approx(reading["room"], abs=1), reading
        assert reading["shown"] is True, reading


def test_align_current_tall_block_in_a_pane_in_a_pane_lands_its_opening(browser, serve):
    """`g z` on a tall item in a pane that stands in another pane, both partly above the
    window, aligns the item's opening in its own pane and then brings that opening to
    the page's band: each box around reads where the boxes inside it have just put the
    item, so the opening is not left above the window. The press stays in the current
    history entry."""
    source = leaf_page(
        "A tall item two panes deep",
        '<h1>Read the opening</h1><div style="height:700px"></div>'
        '<div id="outer" data-bound="start" style="height:300px;overflow:auto">'
        '<div style="height:200px"></div>'
        '<div id="inner" data-bound="start" '
        'style="height:250px;overflow:auto;scroll-padding-top:24px">'
        '<pre id="tall" tabindex="0" style="margin:0">'
        + "A line in the current item.\n"
        * 80
        + '</pre><div style="height:600px"></div></div>'
        '<div style="height:1000px"></div></div><div style="height:3000px"></div>',
    )
    page = open_page(browser, serve(source))
    resized(page, 1440, 900)
    page.emulate_media(reduced_motion="reduce")
    page.locator("#tall").evaluate("el => el.focus({preventScroll: true})")
    page.evaluate(
        """() => {
          const outer = document.querySelector('#outer');
          scrollTo({top: outer.getBoundingClientRect().top + scrollY + 100,
                    behavior: 'instant'});
          document.querySelector('#inner').scrollTop = 300;
        }"""
    )
    scroll_settled(page)
    assert page.locator("#tall").bounding_box()["y"] < 0
    history = page.evaluate("[history.length,navigation.currentEntry.key]")
    page.keyboard.press("g")
    page.keyboard.press("z")
    scroll_settled(page)
    _expect_aligned(page, "#tall")
    assert page.locator("#inner").evaluate("box => box.scrollTop") == 0
    expect(page.locator("#tall")).to_be_focused()
    assert page.evaluate("[history.length,navigation.currentEntry.key]") == history


def test_end_landing_reveals_a_tall_items_closing_edge_through_outer_scrollers(
    browser, serve
):
    """A tall item's closing edge travels through both its pane and the outer pane."""
    source = leaf_page(
        "Read the closing edge",
        "<h1>Nested reading</h1>"
        '<div id="outer-reading" data-bound="start" style="height:300px;overflow:auto">'
        '<div style="height:300px"></div>'
        '<div id="inner-reading" data-bound="start" style="height:250px;overflow:auto">'
        '<pre id="tall-ending" style="margin:0">'
        + "A line in the current item.\n"
        * 80
        + '</pre><div style="height:400px"></div></div>'
        '<div style="height:500px"></div></div>'
        '<div style="height:1000px"></div>',
    )
    page = open_page(browser, serve(source))
    reading = navigation_reading_place.land_end(
        page.locator("#tall-ending"), ["#inner-reading", "#outer-reading"]
    )
    assert reading["height"] > 2 * 300, (
        "the destination must span its outer reading band"
    )
    assert all(offset > 0 for offset in reading["offsets"]), reading
    assert all(
        band["top"] <= reading["ending"] <= band["bottom"] + 1
        for band in reading["bands"]
    ), reading


# Each turn once and each alignment once.
@pytest.mark.parametrize(
    ("alignment", "quarter_turn"), [("nearest", "enclosing"), ("start", "owning")]
)
def test_vertical_landing_crosses_a_quarter_turn_without_changing_horizontal_reading(
    browser, serve, quarter_turn, alignment
):
    """A local vertical axis that cannot move screen Y leaves travel to the outer region."""
    target = (
        '<p id="quarter-target" tabindex="0" '
        'style="width:120px;height:30px;margin:0 0 0 40px">Opening words</p>'
        '<div style="width:600px;height:1200px"></div>'
    )
    inner = (
        '<div id="quarter-inner" data-bound="start" '
        'style="width:180px;height:180px;overflow:auto;margin-left:40px;'
        'transform:translateY(180px) rotate(-90deg);transform-origin:left top">'
        + target
        + '</div><div style="width:600px;height:1200px"></div>'
    )
    source = leaf_page(
        "Vertical travel through a quarter turn",
        '<h1>Reveal the reading place</h1><div style="height:900px"></div>'
        '<div id="quarter-port" data-bound="start" '
        'style="width:300px;height:300px;overflow:auto;'
        'transform:translateX(300px) rotate(90deg);transform-origin:left top">'
        + (target if quarter_turn == "owning" else inner)
        + '</div><div style="height:1600px"></div>',
    )
    page = open_page(browser, serve(source))
    page.emulate_media(reduced_motion="reduce")
    target = page.locator("#quarter-target")
    before = navigation_reading_place.scroll_across_and_focus(target)
    assert before["top"] > before["height"]
    assert before["axes"] == ([0] if quarter_turn == "owning" else [1, 0])
    assert all(left > 0 for left, _ in before["offsets"])
    navigation_reading_place.land_by(target, alignment)
    after = navigation_reading_place.landing_read(target)
    assert after["rect"]["top"] >= after["band"]["top"] - 1
    extent = (
        after["rect"]["top"] + 1 if alignment == "start" else after["rect"]["bottom"]
    )
    assert extent <= after["band"]["bottom"] + 1
    assert after["offsets"] == before["offsets"]
    assert after["history"] == before["history"]
    expect(page.locator("#quarter-target")).to_be_focused()


def test_align_current_item_does_not_follow_old_page_caret_from_empty_threads(
    browser, serve
):
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve(ALIGN_CURRENT_PAGE), context=context)
    page.locator("#remembered").scroll_into_view_if_needed()
    point = word_point(page.locator("#remembered"), "amber")
    page.mouse.click(point["x"], point["y"])
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    panel_settled(page, view="threads")
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_focused()
    page.wait_for_function("getSelection().isCollapsed")
    before = page.evaluate("[scrollY,history.length,navigation.currentEntry.key]")
    page.keyboard.press("g")
    page.keyboard.press("z")
    expect(threads).to_be_focused()
    assert (
        page.evaluate("[scrollY,history.length,navigation.currentEntry.key]") == before
    )


def test_restore_selection_reveals_backward_passage_and_keeps_native_editing(
    browser, serve
):
    """A remembered semantic passage returns through shared travel, with its working end."""
    page = open_page(browser, serve(RESTORE_SELECTION_PAGE))
    _select_remembered_backwards(page)
    page.keyboard.press("Escape")
    page.locator("#selected-details summary").click()
    page.locator("#away").scroll_into_view_if_needed()
    page.keyboard.press("g")
    # Direct destinations own the hint alphabet: lower-case v cannot name a page item.
    expect(page.locator(CHIPS).first).to_be_visible()
    codes = page.locator(CHIPS).evaluate_all(
        "nodes => nodes.map(node => node.dataset.lfHintCode)"
    )
    assert codes
    assert all("v" not in code for code in codes)
    page.keyboard.press("v")
    expect(page.locator("#selected-details")).to_have_attribute("open", "")
    page.wait_for_function(
        "() => getSelection().toString() === "
        "'The amber passage keeps its own identity.'"
    )
    assert page.evaluate("""() => {
        const selection = getSelection(), probe = document.createRange();
        probe.setStart(selection.anchorNode, selection.anchorOffset);
        return probe.compareBoundaryPoints(Range.START_TO_START, selection.getRangeAt(0)) > 0;
    }""")
    assert page.locator("#remembered").bounding_box()["y"] < 700

    # Programmatic Back restores the source place but must not choose a new passage.
    page.go_back()
    page.wait_for_function("() => scrollY > 700")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "() => getSelection().toString() === "
        "'The amber passage keeps its own identity.'"
    )

    # A native editor owns its letters and selections; leaving it keeps the prose target.
    native = page.locator("#native")
    native.focus()
    native.select_text()
    page.keyboard.type("gv")
    expect(native).to_have_value("gv")
    page.keyboard.press("Escape")
    page.locator("h1").click()
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "() => getSelection().toString() === "
        "'The amber passage keeps its own identity.'"
    )
    assert page.evaluate("""() => {
        const selection = getSelection(), probe = document.createRange();
        probe.setStart(selection.anchorNode, selection.anchorOffset);
        return probe.compareBoundaryPoints(Range.START_TO_START, selection.getRangeAt(0)) > 0;
    }""")
    # Native extension acts on the restored working end. A keyboard selection then
    # becomes the next remembered passage, with the same direction.
    page.keyboard.press("Shift+ArrowRight")
    page.wait_for_function(
        "() => getSelection().toString() === 'he amber passage keeps its own identity.'"
    )
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "() => getSelection().toString() === 'he amber passage keeps its own identity.'"
    )
    assert take_browser_errors(page) == []


def test_restore_selection_rebinds_revisions_and_refuses_missing_words(browser, serve):
    """A replaced node is irrelevant; deletion refuses without choosing another subject."""
    url = serve(RESTORE_SELECTION_PAGE)
    page = open_page(browser, live_url(url))
    _select_remembered_backwards(page)
    page.keyboard.press("Escape")
    revised = RESTORE_SELECTION_PAGE.replace(
        "<strong>its own identity</strong>", "<em>its own identity</em>"
    )
    _publish(serve.page_dir, 2, revised, "new inline markup")
    told(page)
    expect(page.locator("#remembered em")).to_be_visible()
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "() => getSelection().toString() === "
        "'The amber passage keeps its own identity.'"
    )
    assert page.evaluate("""() => {
        const selection = getSelection(), probe = document.createRange();
        probe.setStart(selection.anchorNode, selection.anchorOffset);
        return probe.compareBoundaryPoints(Range.START_TO_START, selection.getRangeAt(0)) > 0;
    }""")
    page.keyboard.press("Escape")
    missing = revised.replace(
        "The amber passage keeps <em>its own identity</em>.",
        "The original subject was removed.",
    )
    _publish(serve.page_dir, 3, missing, "removed that passage")
    told(page)
    expect(page.locator("#remembered")).to_have_text(
        "The original subject was removed."
    )
    page.keyboard.press("g")
    page.keyboard.press("v")
    expect(panel_field(page)).to_have_attribute(
        "placeholder", "That selected passage is unavailable on this version"
    )
    assert page.evaluate("() => getSelection().toString()") == ""

    # Both copies have the original context. Refusal keeps the remembered identity
    # rather than choosing the first occurrence by order.
    duplicated = revised.replace(
        '<p id="remembered">The amber passage keeps <em>its own identity</em>.</p>',
        '<p id="remembered">The selected passage '
        "The amber passage keeps <em>its own identity</em>. "
        "The violet passage belongs to another subject. The selected passage "
        '<span id="copy">The amber passage keeps <em>its own identity</em>.</span> '
        "The violet passage belongs to another subject.</p>",
    )
    _publish(serve.page_dir, 4, duplicated, "ambiguous repeated words")
    told(page)
    expect(page.locator("#copy")).to_be_visible()
    page.keyboard.press("g")
    page.keyboard.press("v")
    expect(panel_field(page)).to_have_attribute(
        "placeholder", "That selected passage is unavailable on this version"
    )
    assert page.evaluate("() => getSelection().toString()") == ""
    assert take_browser_errors(page) == []


def test_restore_selection_has_touch_route_and_does_not_carry_draft(browser, serve):
    """Selecting prose is independent of the words kept in another subject's editor."""
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, serve(RESTORE_SELECTION_PAGE), context=context)
    point = word_point(page.locator("#remembered"), "amber")
    page.mouse.dblclick(point["x"], point["y"])
    expect(selection_field(page)).to_be_visible()
    selected = page.evaluate("() => getSelection().toString()")
    assert selected
    rendered(page)
    page.keyboard.press("Escape")
    page.locator("#other").click(modifiers=["Alt"])
    editor = page.locator(".lf-response-control")
    write(editor, "Words about the violet subject")
    page.keyboard.press("Escape")
    page.locator("#away").scroll_into_view_if_needed()
    # The Leaf icon opens Threads, where the put-away draft waits.
    page.locator(".lf-fp-leaf").tap()
    panel_settled(page, view="threads")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function(
        "expected => getSelection().toString() === expected", arg=selected
    )
    page.keyboard.press("Escape")
    page.locator("#away").scroll_into_view_if_needed()
    panel_control(page, "command:selection.restore", at="navigate").tap()
    page.wait_for_function(
        "expected => getSelection().toString() === expected", arg=selected
    )
    # The menu took the tabbed view's place, as its tab does, and the command puts it
    # away.
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "Words about the violet subject")
    expect(editor).to_have_attribute("aria-label", re.compile("violet"))
    page.keyboard.type("gv")
    expect(editor).to_have_js_property("value", "Words about the violet subjectgv")
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("Shift+v")
    expect(page.locator(panel_view("versions"))).to_be_visible()
    assert take_browser_errors(page) == []


def test_restore_selection_reveals_a_filtered_diff_datum(browser, serve):
    """The addressed widget owns filter clearance before its selected words can return."""
    page = open_page(browser, serve(DIFF_PAGE))
    line = page.locator("lf-diff [data-line]").filter(has_text="window: 60").first
    line.scroll_into_view_if_needed()
    point = word_point(line, "window")
    page.mouse.dblclick(point["x"], point["y"])
    selected = page.evaluate("() => getSelection().toString()")
    assert selected
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("Escape")
    search = page.locator('lf-diff input[name="diff-search"]')
    write(search, "Dockerfile")
    expect(line).not_to_be_visible()
    page.locator("h1").click()
    page.keyboard.press("g")
    page.keyboard.press("v")
    expect(line).to_be_visible()
    expect(search).to_have_js_property("value", "")
    page.wait_for_function(
        "expected => getSelection().toString() === expected", arg=selected
    )
    assert take_browser_errors(page) == []


@pytest.mark.parametrize("cancel", [False, True])
def test_restore_selection_failed_datum_hydration_leaves_history_untouched(
    browser, serve, cancel
):
    """A retained line key with new words is not an arrival, even after lazy loading."""
    authored = leaf_page(
        "Selected data line",
        '<h1>Review</h1><lf-diff id="patch" source="review-patch">'
        '</lf-diff><div style="height:1600px"></div><p id="away">Read here.</p>',
    )
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "amber"\n'
    )
    url = serve(authored)
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    page = open_page(browser, live_url(url))
    line = page.locator("lf-diff [data-lf-datum-label='app.py · new line 1']")
    expect(line).to_contain_text("amber")
    point = word_point(line, "amber")
    page.mouse.dblclick(point["x"], point["y"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("Escape")
    page.locator("lf-diff summary").click()
    # Evidence admission precedes listing; delay the textual drawing that selection
    # travel needs after the new closed file has been presented.
    diff_holds.hold_diffs(page)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        {
            "files": [
                {
                    "path": "app.py",
                    "patch": patch.replace("amber", "violet"),
                }
            ]
        },
    )
    told(page)
    expect(line).to_have_count(0)
    page.locator("#away").scroll_into_view_if_needed()
    before = page.evaluate("({length:history.length,key:navigation.currentEntry.key})")
    page.keyboard.press("g")
    page.keyboard.press("v")
    diff_holds.holds.wait(page, 1)
    assert (
        page.evaluate("({length:history.length,key:navigation.currentEntry.key})")
        == before
    )
    if cancel:
        page.keyboard.press("Escape")
    diff_holds.release_diffs(page)
    expect(line).to_contain_text("violet")
    if not cancel:
        # The page's field wears `c` once the key has let go of the line scrolled away.
        expect(panel_field(page)).to_have_attribute(
            "placeholder",
            re.compile(r"^That selected passage is unavailable on this version"),
        )
    page.evaluate(
        "() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))"
    )
    assert (
        page.evaluate("({length:history.length,key:navigation.currentEntry.key})")
        == before
    )
    assert page.evaluate("() => getSelection().toString()") == ""
    assert take_browser_errors(page) == []


def test_restore_selection_back_keeps_the_place_read_before_reveal(browser, serve):
    """The disclosure the arrival opens reshapes the page above the place the user left
    before the arrival commits its entry, so the entry keeps the place read before it:
    Back stands what the user was reading where it stood on screen, though the page
    above it has grown since."""
    page = open_page(browser, serve(RESTORE_SELECTION_PAGE))
    page.emulate_media(reduced_motion="reduce")
    _select_remembered_backwards(page)
    page.keyboard.press("Escape")
    page.locator("#selected-details summary").click()
    page.locator("#away").scroll_into_view_if_needed()
    before = page.evaluate("scrollY")
    stood = page.locator("#away").evaluate("node => node.getBoundingClientRect().top")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function("() => getSelection().toString().includes('amber passage')")
    assert page.evaluate("scrollY") < before - 300
    page.go_back()
    page.wait_for_function(
        "top => Math.abs(document.getElementById('away').getBoundingClientRect().top"
        " - top) < 2",
        arg=stood,
    )
    assert take_browser_errors(page) == []


def test_restore_selection_across_views_keeps_the_source_history_entry(browser, serve):
    """Exposure may rename the current URL, but Back still belongs to the source view."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Return across views",
                '<h1>Review two views</h1><lf-tabs id="views">'
                '<lf-tab id="first" label="First"><p id="remembered">'
                "The amber passage keeps <strong>its own identity</strong>.</p>"
                '<div style="height:3000px"></div></lf-tab>'
                '<lf-tab id="second" label="Second"><div style="height:1800px"></div>'
                '<p id="away">Read this other view.</p><div style="height:1300px"></div>'
                "</lf-tab></lf-tabs>",
            )
        ),
    )
    _select_remembered_backwards(page)
    page.keyboard.press("Escape")
    page.get_by_role("tab", name="Second", exact=True).click()
    page.locator("#away").click()
    before = page.evaluate(
        "({url:location.href,offset:scrollY,length:history.length,key:navigation.currentEntry.key})"
    )
    assert before["url"].endswith("#second")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function("() => getSelection().toString().includes('amber passage')")
    expect(page.get_by_role("tab", name="First", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    assert page.evaluate("location.hash") == "#first"
    assert page.evaluate("history.length") == before["length"] + 1
    page.go_back()
    expect(page.get_by_role("tab", name="Second", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    assert page.url == before["url"]
    page.wait_for_function("offset => Math.abs(scrollY-offset)<2", arg=before["offset"])
    assert page.evaluate("navigation.currentEntry.key") == before["key"]
    page.go_forward()
    expect(page.get_by_role("tab", name="First", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    page.wait_for_function("() => getSelection().toString().includes('amber passage')")
    assert take_browser_errors(page) == []


def test_restore_selection_tracks_late_native_adjustment_and_retires_write_provenance(
    browser, serve
):
    """The platform can extend a touch selection after the initial pointer ended.

    Selection.extend exercises that native endpoint transition without inventing
    page pointer events; Leaf's own writer remains a separate provenance boundary.
    Returning to a previous programmatic range is a fresh adjustment after divergence.
    """
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, has_touch=True
    )
    page = open_page(browser, serve(RESTORE_SELECTION_PAGE), context=context)
    point = word_point(page.locator("#remembered"), "identity")
    page.mouse.dblclick(point["x"], point["y"])
    expect(selection_field(page)).to_be_visible()
    initial = page.evaluate("() => getSelection().toString()")
    assert initial and initial != "amber"
    page.evaluate("""async () => {
      const word = document.querySelector('#remembered').firstChild;
      const changed = new Promise(resolve => document.addEventListener('selectionchange', resolve, {once:true}));
      getSelection().setBaseAndExtent(word, 4, word, 9);
      await changed;
    }""")
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function("() => getSelection().toString() === 'amber'")
    # Restoration wrote these endpoints. Native divergence must retire that write
    # so returning to the same endpoints remembers the adjusted passage again.
    for end in (17, 9):
        page.evaluate(
            """async end => {
          const changed = new Promise(resolve => document.addEventListener('selectionchange', resolve, {once:true}));
          getSelection().extend(document.querySelector('#remembered').firstChild, end);
          await changed;
        }""",
            end,
        )
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("v")
    page.wait_for_function("() => getSelection().toString() === 'amber'")
    assert take_browser_errors(page) == []


def test_closing_a_surface_leaves_the_next_tab_where_the_user_is_reading(
    browser, serve, subtests
):
    """A step that lands the user in the document moves the Tab starting point there, and
    closing a mode gives back the press that opened it with the user's place, whichever
    surface it is and however it closes: Threads, the reference, and the Page Map by
    Escape or by its Close. The page has not moved under it either.

    The landing is blurred, so `activeElement` reads `body` whether or not it moved, and
    every journey that asserts only that would pass over a landing that had quietly reset
    the user to the top of the page. The press that tells them apart is the Tab after
    it: from a panel opened four screens down, it belongs on from the words in front of
    the user rather than at the document's first stop.

    A user working from the page stands on `body`: `letGo` puts them there so Space and
    PageDown reach the document's own scroll box. `?` from there recorded `body` as the
    door and closing handed focus back to it, and focusing `body` resets the browser's
    sequential focus navigation starting point, so the next Tab began at the top of the
    document. Authored controls before and after the reading distinguish restarting at
    the top from carrying on where the user was. Each case starts from there:
    `focus.release_focus` puts the starting point back at the top, where a new page has
    it."""
    page = open_page(browser, serve(READING_CONTROLS_PAGE))
    threads = page.locator(panel_view("threads"))
    reference = page.locator(".lf-command-reference")
    page_map = page.get_by_role("dialog", name="Page Map", exact=True)

    def close_threads():
        page.keyboard.press("g")
        page.keyboard.press("Shift+t")
        expect(threads).to_be_focused()
        page.keyboard.press("Escape")
        panel_settled(page, open=False)

    def close_reference():
        page.keyboard.press("?")
        expect(reference).to_be_visible()
        page.keyboard.press("Escape")
        expect(reference).to_be_hidden()

    def open_page_map():
        page.keyboard.press("g")
        page.keyboard.press("Shift+p")
        expect(page_map).to_be_visible()

    def close_page_map_by_escape():
        open_page_map()
        page.keyboard.press("Escape")
        expect(page_map).to_be_hidden()

    def close_page_map_by_its_close():
        open_page_map()
        page_map.get_by_role("button", name="Close Page Map").click()
        expect(page_map).to_be_hidden()

    for surface, close in (
        ("threads", close_threads),
        ("reference", close_reference),
        ("page map by Escape", close_page_map_by_escape),
        ("page map by its Close", close_page_map_by_its_close),
    ):
        with subtests.test(surface=surface):
            focus.release_focus(page)
            page.evaluate("() => document.getElementById('p40').scrollIntoView()")
            page_at_rest(page)
            before = page.evaluate("() => document.scrollingElement.scrollTop")
            close()
            assert page.evaluate("() => document.activeElement === document.body")
            assert page.evaluate("() => document.scrollingElement.scrollTop") == before

            page.keyboard.press("Tab")
            expect(page.locator("#next-control")).to_be_focused()
            # And nothing of the borrow is left on the author's paragraph: `tabindex` is
            # not in PAGE_PAINT_ATTRIBUTES, so a stop left in place would be runtime paint
            # the replay signature has no vocabulary for.
            assert (
                page.evaluate(
                    "() => document.querySelectorAll('main [tabindex]').length"
                )
                == 0
            )
        # What a failed case left up goes before the next case opens its surface.
        page.keyboard.press("Escape")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_landing_that_moves_nothing_stops_a_scroll_still_under_way(
    engine, request, serve
):
    """A navigation takes the reader's place from a scroll the browser is still driving,
    even where its destination already stands where it lands: the log the reader set
    moving stops where the landing found it, rather than running on past what they
    chose. Firefox ran the log on to its end, since it stops no smooth scroll for an
    instant write of the position the page last saw (dom/arrivals.js,
    `stopWhereItStands`)."""
    filler = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(3))
    rows = "".join(
        f"<p>Line {n} of the incident, long enough to read as its own passage.</p>"
        for n in range(200)
    )
    source = leaf_page(
        "Landing during a scroll",
        f'{filler}<h2 id="section"><span id="named">The section</span> the reader '
        f'landed on</h2><div id="log" data-bound="start" style="height: 400px">{rows}'
        f"</div>{filler * 20}",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1280, 800)
    page.evaluate("location.hash = 'section'")
    scroll_settled(page)
    rendered(page)
    page_top = page.evaluate("document.scrollingElement.scrollTop")
    # The log's smooth scroll is the browser's to drive; the landing on a name inside the
    # heading already in place asks nothing to move.
    started = page.evaluate(
        """async () => {
          const log = document.getElementById('log');
          log.scrollTo({top: log.scrollHeight, behavior: 'smooth'});
          const frame = () => new Promise(r => requestAnimationFrame(() => r()));
          while (log.scrollTop < 20) await frame();
          location.hash = 'named';
          return log.scrollTop;
        }"""
    )
    scroll_settled(page)
    rendered(page)
    after = page.evaluate(
        """() => {
          const log = document.getElementById('log');
          return {log: log.scrollTop, limit: log.scrollHeight - log.clientHeight,
                  page: document.scrollingElement.scrollTop};
        }"""
    )
    assert after["page"] == pytest.approx(page_top, abs=2), after
    assert after["log"] < started + 200 < after["limit"], (started, after)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_history_returns_a_selection_across_lines_of_a_diff(request, serve, engine):
    """Words selected across two lines of a diff, one passage its widget drew from one
    value, come back as they were when Back returns to the entry."""
    url = serve(
        leaf_page(
            "Selection across lines",
            '<h1 id="title">Wording</h1><lf-diff id="patch" source="patch-data"></lf-diff>'
            '<div style="height:1600px"></div>'
            '<lf-group id="ask" label="Which route?"><h2>Which route?</h2>'
            '<lf-options id="routes"><lf-option id="left">Left</lf-option>'
            '<lf-option id="right">Right</lf-option></lf-options></lf-group>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n"
        "@@ -10,2 +10,3 @@\n Text in the tree says what holds now.\n"
        "-Old wording.\n+Instructions must reach a reader who has only\n"
        "+that text and the files it points to.\n",
    )
    page = open_page(request.getfixturevalue(engine), url)
    first, last = (
        line_key("AGENTS.md", "new", words)
        for words in (
            "Instructions must reach a reader who has only",
            "that text and the files it points to.",
        )
    )
    page.locator("#patch").evaluate(
        """(diff, [first, last]) => {
          const at = (key, word, after) => {
            const line = diff.querySelector(`[data-lf-datum='${key}']`);
            const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
            for (let node = walk.nextNode(); node; node = walk.nextNode()) {
              const i = node.data.indexOf(word);
              if (i >= 0) return [node, i + after * word.length];
            }
          };
          const [from, to] = [at(first, "reach", 0), at(last, "files", 1)];
          getSelection().setBaseAndExtent(from[0], from[1], to[0], to[1]);
        }""",
        [first, last],
    )
    # The words selected, as the page's own reading of the selection finds them.
    words = navigation_reading_place.selected_words(page)
    assert words and words.startswith("reach") and words.endswith("files")
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.go_back()
    navigation_reading_place.selects.wait(page, words)


@pytest.mark.parametrize("how", ["push", "replace"])
def test_a_visit_whose_address_drops_its_fragment_doesnt_land_on_it_later(
    serve, browser, how
):
    """A visit to a fragment whose page leaves that address while deferred work still
    arrives doesn't land on the fragment once the work comes in."""
    url = serve(
        leaf_page(
            "Late landing",
            '<h1 id="top">Late landing</h1><lf-arrival-hold id="hold"></lf-arrival-hold>'
            '<div style="height:2600px"></div>'
            '<p id="target">The fragment target.</p><div style="height:1600px"></div>',
        ),
        # A widget whose deferred work lands only once the test lets it.
        layer_registry={
            "lf-arrival-hold": {
                "description": "A widget whose deferred work waits for the page.",
                "attributes": {"properties": {}, "required": ["id"]},
                "content": "empty",
                "example": '<lf-arrival-hold id="example"></lf-arrival-hold>',
            }
        },
        layer_widgets={
            "lf-arrival-hold.js": (WIDGET_FIXTURES / "arrival-hold.js").read_text()
        },
    )
    page = browser.new_page()
    page.goto(f"{url}#target")
    wait_until_ready(page, through="presented")
    page.wait_for_function("typeof window.__arrived === 'function'")
    page.evaluate(
        f"() => {{ history.{how}State(null, '', location.pathname + location.search);"
        " scrollTo({top: 0, behavior: 'instant'}); window.__arrived(); }"
    )
    wait_until_ready(page)
    scroll_settled(page)
    assert page.evaluate("scrollY") < 50


def test_a_traversal_left_before_its_part_is_drawn_doesnt_travel_to_it(serve, browser):
    """Back to a widget's part the widget has to draw first, then a move to another
    address before it has drawn it: the part, once drawn, takes the user nowhere."""
    url = live_url(
        serve(
            leaf_page(
                "Items",
                """
<h1 id="top">Items</h1>
<p><a id="to-part" href="#items:a/2">Part 2 of item a</a></p>
<lf-item-link id="jump" for="items" key="b/1"></lf-item-link>
<lf-items id="items"></lf-items>
<div style="height:1600px"></div>
""",
            ),
            layer_registry=ITEMS_LAYER,
            layer_widgets=ITEMS_WIDGETS,
        )
    )
    page = open_page(browser, url)
    page.locator("#to-part").click()
    page.wait_for_url(re.compile(r"#items:a/2$"))
    page.locator("#top").scroll_into_view_if_needed()
    page.locator("#jump button").click()
    page.wait_for_url(re.compile(r"#items:b/1$"))
    expect(page.locator('#items [data-item="b"][data-part="1"]')).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    page.evaluate("window.__holdReveal = true")
    page.go_back()
    page.wait_for_function("() => window.__reveals?.length === 1")
    page.evaluate(
        "() => { history.pushState(null, '', location.pathname + location.search);"
        " scrollTo({top: 0, behavior: 'instant'}); window.__reveals[0](); }"
    )
    expect(page.locator('#items [data-item="a"][data-part="2"]')).to_be_attached()
    scroll_settled(page)
    assert page.evaluate("scrollY") < 50


def test_a_box_put_back_keeps_the_reader_s_first_scroll(browser, serve):
    """A box the reader scrolled that leaves the page and comes back loses the offset it
    had, and its size may change while it is away. Neither is layout moving the box under
    the reader: their first scroll in it once it is back is theirs, so Leaf's hold of
    their place, released after that scroll, leaves the box where they scrolled it."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "A box put back", "<h1>Box</h1><section></section><aside></aside>"
            )
        ),
    )
    after = navigation_reading_place.put_box_back(page)
    assert after == 260
