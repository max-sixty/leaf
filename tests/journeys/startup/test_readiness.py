"""Tests scheduled by the measured cost of their boundary."""

import re
from contextlib import suppress

import pytest
from browser.threads import PANEL_REPLY, open_panel_thread
from in_page import startup_readiness
from interact_support import append_carried_log_record
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    hold_routes,
    holding,
    is_problem,
    leaf_page,
    open_page,
    page_path,
    panel_field,
    take_browser_errors,
    write,
)

from leaf.source.render_probes import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed

NAME_AND_TOWN = (
    '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off"></label></p>'
    '<p><label>Town <input id="town" autocomplete="off"></label></p>'
    '<p id="later">Later.</p>'
)
EVERY_EDITABLE = (
    '<h1>Form</h1><form autocomplete="off">'
    '<p><label>Town <input id="town"></label></p>'
    '<p><label>Name <input name="who"></label></p><button id="go">Go</button></form>'
    '<div id="notes" contenteditable="true"><p>Notes</p><p>Two</p></div>'
    "<details><summary>More</summary><p>Inside.</p></details>"
)
TYPED_KEPT = "Name: Grace\n\nNotes for Monday\nTwo"
EARLY_THROW = """document.addEventListener("readystatechange", () => {
  throw new Error("thrown early");
}, {once: true});"""


def type_everywhere(page):
    page.locator("#town").fill("Paris")
    page.locator('[name="who"]').fill("Grace")
    page.locator("#notes p").first.click()
    page.keyboard.press("End")
    page.keyboard.type(" for Monday")
    page.evaluate("document.activeElement.blur()")


def answer_as_another_runtime(page):
    restarted = {"answers": True}

    def another_runtime(route):
        if not restarted["answers"]:
            route.continue_()
            return
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )
        if route.request.url.endswith("/registry.json"):
            restarted["answers"] = False

    page.route("**/api/**", another_runtime)
    page.route("**/registry.json", another_runtime)


def restart_under_another_runtime(page, serve):
    answer_as_another_runtime(page)
    with page.expect_navigation():
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")


def check_interrupted_script(page, url):
    for problem in take_browser_errors(page):
        assert is_problem(
            problem, f"Loading failed for the <script> with source “{url}”"
        ), problem


def reload_before_leaf_starts(page, serve, meanwhile, by_leaf=True):
    documents = {"count": 0}
    held = []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def another(route):
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )

    def answer(route):
        path = page_path(route.request.url)
        if documents["count"] < 2 and (
            path == "/registry.json" or documents["count"] == 0
        ):
            another(route)
        elif documents["count"] == 1 and path.endswith("/registry.json"):
            held.append(route)
        else:
            route.continue_()

    born = page.evaluate("performance.timeOrigin")
    page.on("request", navigated)
    page.route("**/api/**", answer)
    page.route("**/registry.json", answer)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    holding(page, held, 1, "the arriving document's layer registry")
    page.wait_for_function(
        "(born) => performance.timeOrigin !== born && document.readyState !== 'loading'",
        arg=born,
    )
    meanwhile()
    route = held.pop()
    if by_leaf:
        response = route.fetch()
        registry = response.json()
        registry["$layer"]["identity"] = "another"
        with page.expect_navigation(wait_until="commit"):
            route.fulfill(response=response, json=registry)
    else:
        page.reload(wait_until="commit")
        with suppress(Exception):
            route.continue_()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    page.remove_listener("request", navigated)


def scroll_away(page):
    page.evaluate(
        "addEventListener('wheel', () => { window.__lfWheeled = true; },"
        " {capture: true, once: true, passive: true})"
    )
    page.mouse.move(400, 300)
    page.mouse.wheel(0, 200)
    page.wait_for_function("window.__lfWheeled === true")


def reload_with_its_answers_held(page, serve, *, hold_script=False):
    documents = {"count": 0, "again": False, "released": False}
    held = []
    scripts = []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def another(route):
        response = route.fetch()
        with suppress(PlaywrightError):
            route.fulfill(
                response=response,
                headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
            )

    def answer(route):
        url = route.request.url
        asked = "/api/" in url or page_path(url) == "/registry.json"
        if documents["count"] == 0 or (
            documents["count"] == 1 and documents["again"] and asked
        ):
            another(route)
        elif documents["count"] == 1 and "/api/" in url and not documents["released"]:
            held.append(route)
        else:
            route.continue_()

    page.on("request", navigated)
    page.route("**/api/**", answer)
    page.route("**/registry.json", answer)
    if hold_script:
        page.route("**/held.js", scripts.append, times=1)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    holding(page, held, 1, "the arriving document's first answer")
    if hold_script:
        holding(page, scripts, 1, "the arriving document's page script")
        assert not startup_readiness.anchoring_is_ready(page)
    else:
        startup_readiness.anchoring_is_ready.wait(page)

    def answer_held(again):
        for route in held:
            with suppress(Exception):
                another(route) if again else route.continue_()

    def release(again, then=lambda: None):
        documents["again"] = again
        documents["released"] = True
        then()
        if again:
            with page.expect_navigation(wait_until="commit"):
                answer_held(True)
        else:
            answer_held(False)
        wait_until_ready(page)
        if scripts:
            scripts[0].continue_()
            check_interrupted_script(page, scripts[0].request.url)
        page.unroute("**/api/**")
        page.unroute("**/registry.json")
        page.remove_listener("request", navigated)

    return release


def test_a_reload_the_user_asks_for_after_moving_on_returns_where_they_went(
    browser, serve
):
    """A reload Leaf asks for hands back the thread the user had open and a value they
    typed into the page's form. Scrolling away while the server is slow to answer ends
    that return, so a reload the user then asks for comes back to where they went, as
    the entry's record says, and the value the handoff carried doesn't come back over
    the one they typed after the scroll: the tab keeps the handoff only while its
    arrival owes it. Focus back in a field of the page's own puts the card away, as any
    step to one does, and the reply's words come back when the user opens the thread's
    card again."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p><input id="who" aria-label="Name"></p>'
            '<p id="result">The backfill copied 310 million rows.</p>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"element": "result"},
        },
    )
    page = open_page(browser, live_url(url))
    who = page.locator("#who")
    who.fill("Ada")
    page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
    reply = page.locator(
        '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"] '
        ".lf-thread-reply leaf-text"
    )
    write(reply, "Hold")
    page.keyboard.press("Escape")
    release = reload_with_its_answers_held(page, serve)
    scroll_away(page)
    who.fill("Grace")
    release(again=False, then=lambda: page.reload(wait_until="commit"))
    # A carried value lands as the arrival begins, long before readiness, so it would
    # stand by now. The browser keeps no value of its own on this reload.
    expect(who).not_to_have_value("Ada")
    expect(who).to_be_focused()
    # The reload's address names the thread until the card that opens there goes.
    expect(page).not_to_have_url(re.compile(r"thread="))
    expect(reply).to_have_count(0)
    page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
    expect(reply).to_have_js_property("value", "Hold")


# Where the user is writing a reply, and the page's address: its live root or a
# version's own.
@pytest.mark.parametrize(
    ("view", "address"),
    [("card", "live"), ("card", "version"), ("panel", "live")],
    ids=["card", "card-at-version", "panel"],
)
def test_a_reload_into_another_runtime_keeps_the_user_where_they_were(
    browser, serve, view, address
):
    """Leaf defers a runtime reload while focus sits inside a reply box, then
    reloads once focus leaves and lands from the entry's checkpoint as the user's own
    reload does: the open thread (card or panel), the reply draft and an opened
    disclosure come back, and a scrolled box's offset, which no reload keeps, doesn't
    (the maintainer's pick). A manual reload after it keeps the same."""
    version_url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>'
            '<details id="why"><summary>Why</summary><p>No errors.</p></details>'
            '<pre id="trace" style="height: 4lh; overflow: auto">'
            + "\n".join(f"row {n}" for n in range(40))
            + "</pre>",
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"element": "result"},
        },
    )
    page = open_page(
        browser, live_url(version_url) if address == "live" else version_url
    )
    page.locator("#why > summary").click()
    trace = page.locator("#trace")
    trace.evaluate("box => { box.scrollTop = 100; }")
    if view == "card":
        page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
        thread = page.locator(
            '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"]'
        )
        reply = thread.locator(".lf-thread-reply leaf-text")
    else:
        thread = open_panel_thread(page, "rows")
        reply = page.locator(PANEL_REPLY)
    write(reply, "Hello there world")
    original_document = page.evaluate("performance.timeOrigin")

    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/registry.json")):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    # Still typing inside the reply box: reload stays deferred.
    assert page.evaluate("performance.timeOrigin") == original_document
    expect(reply).to_be_focused()

    with page.expect_navigation():
        page.keyboard.press("Escape")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    assert page.evaluate("performance.timeOrigin") != original_document
    expect(thread).to_be_visible()
    expect(reply).to_have_js_property("value", "Hello there world")
    expect(page.locator("#why")).to_have_js_property("open", True)
    expect(trace).to_have_js_property("scrollTop", 0)

    page.reload()
    wait_until_ready(page)
    expect(page.locator("#why")).to_have_js_property("open", True)
    expect(trace).to_have_js_property("scrollTop", 0)


def test_a_value_typed_into_the_page_rides_a_reload_after_a_scroll(browser, serve):
    """Scrolling while the first reload waits on a page script cancels the return
    to the old scroll position. The next reload still brings back the typed value."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off">'
            '</label></p><script src="page/held.js"></script>',
        ),
        page_files={"held.js": ""},
    )
    page = open_page(browser, live_url(url))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    release = reload_with_its_answers_held(page, serve, hold_script=True)
    scroll_away(page)
    release(again=True)
    expect(page.locator("#who")).to_have_value("Ada")


def test_a_value_typed_into_the_page_rides_two_reloads_in_a_row(browser, serve):
    """A second reload while the first waits on a page script carries both the
    typed value and the chosen option. The form turns off browser autocomplete."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><form autocomplete="off"><p><label>Name <input id="who">'
            "</label></p>"
            '<label><input type="radio" name="pace" id="slow"> slow</label>'
            '<label><input type="radio" name="pace" checked> steady</label>'
            '<label><input type="radio" name="pace" id="fast"> fast</label>'
            '</form><script src="page/held.js"></script>',
        ),
        page_files={"held.js": ""},
    )
    page = open_page(browser, live_url(url))
    page.locator("#who").fill("Ada")
    page.locator("#slow").check()
    release = reload_with_its_answers_held(page, serve, hold_script=True)
    release(again=True)
    expect(page.locator("#who")).to_have_value("Ada")
    expect(page.locator("#slow")).to_be_checked()


@pytest.mark.parametrize("reloads", ["Leaf", "the user"])
def test_a_value_carried_to_an_entry_left_by_back_rides_another_reload(
    browser, serve, reloads
):
    """A value a reload Leaf asks for carries comes back after the user steps Back to
    an earlier entry of the page before Leaf has started and the page reloads again,
    whether Leaf asks for that reload or the user does: the value is the document's,
    wherever in it the user stands."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#later'")
    page.wait_for_function("navigation.transition === null")

    def back():
        page.evaluate("history.back()")
        page.wait_for_function("location.hash === ''")

    reload_before_leaf_starts(page, serve, back, by_leaf=reloads == "Leaf")
    expect(page.locator("#who")).to_have_value("Ada")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_page_that_starts_after_an_early_error_takes_typing(request, serve, engine):
    """An error thrown before Leaf starts shows the page's content while Leaf still
    loads, but takes no typing there, since the page Leaf draws once it starts replaces
    that content. Leaf starts all the same, running the page's own script, and its page
    takes typing in its fields and boxes, and a reload keeps the words."""
    source = leaf_page(
        "Restarted",
        EVERY_EDITABLE + "<script>document.title = 'Ran';</script>",
    )
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(source)),
        init_script=EARLY_THROW,
    )
    with hold_routes(page, "**/runtime/base/rendering.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "a module Leaf's entry imports")
        expect(page.locator("#town")).to_be_disabled()
        expect(page.locator("#notes")).to_have_js_property("isContentEditable", False)
    wait_until_ready(page)
    expect(page).to_have_title("Ran")
    type_everywhere(page)
    page.reload()
    wait_until_ready(page)
    expect(page.locator("#town")).to_have_value("Paris")
    expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)
    take_browser_errors(page)


@pytest.mark.parametrize("reload", ["the user's", "Leaf's"])
@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reload_puts_back_a_named_field_and_moves_other_words_to_the_draft_once(
    request, serve, engine, reload
):
    """A reload, the user's or one Leaf asks for, puts the words typed into a field with
    an id back in it, and moves those typed into a field only a name names and into a
    box to the page's own draft, line by line as they read, once: a later reload adds
    nothing. Each engine reads the words as the user types them, so two run the case."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))),
    )
    type_everywhere(page)
    if reload == "Leaf's":
        restart_under_another_runtime(page, serve)
    else:
        page.reload()
        wait_until_ready(page)
    expect(page.locator("#town")).to_have_value("Paris")
    expect(page.locator('[name="who"]')).to_have_value("")
    expect(page.locator("#notes p")).to_have_text(["Notes", "Two"])
    expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)
    page.reload()
    wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reload_before_a_reloads_arrival_lands_carries_its_words_on(
    request, serve, engine
):
    """The user's reload of a document a reload Leaf asked for brought, while that
    document still waits on a page script and so hasn't put back what it carried, carries
    those words on, after the user stepped into the field put back: the next document
    puts the named field's back and moves the rest to the page's own draft, once, though
    Firefox's departing document delivered them as its script stopped."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                leaf_page(
                    "Restarted", EVERY_EDITABLE + '<script src="page/held.js"></script>'
                ),
                page_files={"held.js": ""},
            )
        ),
    )
    type_everywhere(page)
    answer_as_another_runtime(page)
    with hold_routes(page, "**/held.js") as held:
        with page.expect_navigation(wait_until="commit"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
        holding(page, held, 1, "the page's script")
        interrupted = held[0].request.url
        expect(page.locator("#town")).to_have_value("Paris")
        page.locator("#town").click()
        page.reload(wait_until="commit")
        holding(page, held, 2, "the next document's script")
    wait_until_ready(page)
    expect(page.locator("#town")).to_have_value("Paris")
    expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)
    check_interrupted_script(page, interrupted)
