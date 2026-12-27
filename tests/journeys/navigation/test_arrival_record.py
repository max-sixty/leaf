"""Tests scheduled by the measured cost of their boundary."""

from urllib.parse import urlsplit

import pytest
from in_page import navigation_arrival_record
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import executable_revision, live_url, panel_comment
from render_harness import (
    HELD_WIDGET,
    HELD_WIDGET_MODULE,
    LONG_PAGE,
    holding,
    leaf_page,
    open_latest,
    open_page,
    open_threads,
    scroll_settled,
    stamp_page,
    take_browser_errors,
    told,
    wait_for_revision,
    wait_until_ready,
    write,
)

from leaf_dev.browser import PANEL_THREAD
from leaf_dev.in_page import threads_in_panel

pytestmark = pytest.mark.shifts_unsurveyed

ENGINES = ["browser", "firefox_browser"]
_FILLER = "".join(f"<p>Filler paragraph {n}.</p>" for n in range(30))
ARRIVAL_PAGE = leaf_page(
    "Arrivals",
    f"""<h1>Arrivals</h1><section id="above">{_FILLER}</section>
<p id="lead">The note below holds what the user types.</p>
<label>Note <input id="note"></label>
<section id="below">{_FILLER}</section>""",
)


def held_back(source):
    return source.replace("</main>", HELD_WIDGET + "</main>", 1)


def hold_the_next_documents_widget(page):
    held, gate = [], {"hold": False}
    page.on("framenavigated", lambda frame: gate.update(hold=True))
    page.route(
        HELD_WIDGET_MODULE,
        lambda route: held.append(route) if gate["hold"] else route.continue_(),
    )
    return held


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


def release(page, held):
    page.unroute(HELD_WIDGET_MODULE)
    for route in held:
        route.continue_()
    held.clear()


def revise(page, serve, source, mark):
    birth = page.evaluate("performance.timeOrigin")
    stamp_page(serve.page_dir, executable_revision(source, mark), f"Revise: {mark}")
    told(page)
    if page.evaluate("performance.timeOrigin") == birth:
        open_latest(page)


def long_card(serve, extra=""):
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p1", "quote": "Paragraph 1."}
    )
    for n in range(7):
        text = f"Reply {n}. " + "More of the explanation. " * 30
        if n == 3:
            text += extra or "See [the last paragraph](#p59)."
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Claude",
                "parent": root,
                "revision": 1,
                "text": text,
            },
        )
    return root


def new_url_thread(page):
    return page.evaluate("new URL(location.href).searchParams.get('thread')")


@pytest.mark.parametrize("engine", ENGINES)
def test_back_from_another_document_returns_to_the_link_followed(
    request, serve, engine
):
    """A link in a card to another document, followed and come Back from, leaves the
    user on that link in the card again, as Back within the page does."""
    url = serve(LONG_PAGE)
    # The page itself, loaded afresh: another document, as any page elsewhere is.
    root = long_card(serve, "See [the elsewhere page](v1.html).")
    page = open_page(request.getfixturevalue(engine), url)
    page.keyboard.press("t")
    card = page.locator(f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]')
    expect(card).to_be_focused()
    link = card.get_by_role("link", name="the elsewhere page")
    link.scroll_into_view_if_needed()
    scroll_settled(page)
    page.wait_for_function("navigation.transition === null")
    with page.expect_navigation():
        link.click()
    page.go_back()
    wait_until_ready(page)
    expect(link).to_be_focused()


def test_a_reload_recovery_asks_for_again_returns_to_the_record(serve, browser):
    """A reload whose module failed on its way, so that startup's recovery asks for the
    document once more, still returns the user to where they left the entry: the words
    they had selected come back."""
    page = open_page(browser, serve(LONG_PAGE))
    page.evaluate("""() => {
      const text = document.getElementById('p20').firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 'Paragraph 20.'.length);
    }""")
    documents, failed = [], []
    page.on(
        "request",
        lambda req: (
            documents.append(req.url) if req.resource_type == "document" else None
        ),
    )

    def lose(route):
        if failed:
            route.continue_()
        else:
            failed.append(route.request.url)
            route.abort("internetdisconnected")

    page.route("**/runtime/base/rendering.js", lose)
    page.wait_for_function("navigation.transition === null")
    page.reload(wait_until="commit")
    holding(page, documents, 2, "the document recovery asks for")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    assert len(failed) == 1, failed
    page.wait_for_function("() => getSelection().toString() === 'Paragraph 20.'")
    # The module the test failed on its way, as the browser reports it.
    take_browser_errors(page)


@pytest.mark.parametrize("engine", ENGINES)
@pytest.mark.parametrize("when", ["before Leaf starts", "as the arrival waits"])
def test_back_during_a_revisions_arrival_ends_it(request, serve, engine, when):
    """Back while a revision's reload is still arriving ends that arrival: the page
    stays at the entry Back reached and returns the user to that entry's record, rather
    than going back to where the revision's entry was once the arriving page presents.
    So it does whether Back lands before Leaf's modules have started, while only the
    platform hears it, or once the arrival has begun and waits for the page's widgets;
    and Forward then returns to the entry the reload was for."""
    url = live_url(serve(held_back(LONG_PAGE)))
    first = panel_comment(
        serve.page_dir, "Why here?", {"element": "p10", "quote": "Paragraph 10."}
    )
    second = panel_comment(
        serve.page_dir, "And here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(request.getfixturevalue(engine), url)
    card = page.locator(".lf-margin-preview .lf-page-thread")
    page.keyboard.press("t")
    expect(card).to_have_attribute("data-lf-thread", first)
    scroll_settled(page)
    at = page.evaluate("scrollY")
    page.keyboard.press("t")
    expect(card).to_have_attribute("data-lf-thread", second)
    scroll_settled(page)
    there = page.evaluate("scrollY")
    assert abs(there - at) > 200
    page.wait_for_function("navigation.transition === null")
    # The arriving document's entry module, held so Back lands before Leaf starts.
    module = []
    if when == "before Leaf starts":
        page.route("**/leaf.js", lambda route: module.append(route))
    held = hold_the_next_documents_widget(page)
    born = page.evaluate("performance.timeOrigin")
    try:
        stamp_page(
            serve.page_dir,
            executable_revision(held_back(LONG_PAGE), "back"),
            "Revise",
        )
        if when == "before Leaf starts":
            holding(page, module, 1, "the arriving document's entry module")
        # Back waits until the arriving document stands, parsed. A held request doesn't
        # show that: Firefox can ask for the arriving document's module before that
        # document commits.
        page.wait_for_function(
            "(born) => performance.timeOrigin !== born"
            " && document.readyState !== 'loading'",
            arg=born,
        )
        if when == "as the arrival waits":
            holding(page, held, 1, "the arriving document's widget module")
            # The panel mounts in the task that installs the arrival (leaf.js).
            page.wait_for_function(
                "document.querySelector('.lf-floating-panel') !== null"
            )
        page.evaluate("history.back()")
        page.wait_for_function(
            f"new URL(location.href).searchParams.get('thread') === '{first}'"
        )
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
        module.clear()
        release(page, held)
        wait_until_ready(page)
        expect(card).to_have_attribute("data-lf-thread", first)
        scroll_settled(page)
        assert abs(page.evaluate("scrollY") - at) <= 2
        assert new_url_thread(page) == first
        page.wait_for_function("navigation.transition === null")
        page.go_forward()
        expect(card).to_have_attribute("data-lf-thread", second)
        scroll_settled(page)
        assert abs(page.evaluate("scrollY") - there) <= 2
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
        release(page, held)


@pytest.mark.parametrize("engine", ENGINES)
def test_back_before_leaf_starts_leaves_the_reload_s_place_to_its_entry(
    request, serve, engine
):
    """A reload Leaf asks for, as a server restarted under another Leaf causes, writes
    the place the user left, the reply they were writing, into its entry's checkpoint.
    Back taken before Leaf starts lands on another entry, whose record says where the
    user is there, so that place stays with the entry it was written on, where Forward
    returns to the reply. The words typed into the page's own form are the document's,
    as they stay through a Back within one document, so they come back wherever the
    document arrives."""
    source = LONG_PAGE.replace(
        '<h1 id="t">Long</h1>',
        '<h1 id="t">Long</h1><p><input id="who" autocomplete="off"></p>',
    )
    url = live_url(serve(source))
    first = panel_comment(
        serve.page_dir, "Why here?", {"element": "p10", "quote": "Paragraph 10."}
    )
    second = panel_comment(
        serve.page_dir, "And here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(request.getfixturevalue(engine), url)
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    card = page.locator(".lf-margin-preview .lf-page-thread")
    page.keyboard.press("t")
    expect(card).to_have_attribute("data-lf-thread", first)
    page.keyboard.press("t")
    expect(card).to_have_attribute("data-lf-thread", second)
    reply = card.locator(".lf-thread-reply leaf-text")
    write(reply, "Hold")
    card.focus()
    expect(card).to_be_focused()
    page.wait_for_function("navigation.transition === null")
    module = []
    page.route("**/leaf.js", lambda route: module.append(route))
    answer_as_another_runtime(page)
    try:
        with page.expect_navigation(wait_until="commit"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
        holding(page, module, 1, "the arriving document's entry module")
        page.evaluate("history.back()")
        page.wait_for_function(
            f"new URL(location.href).searchParams.get('thread') === '{first}'"
        )
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    expect(card).to_have_attribute("data-lf-thread", first)
    expect(card).to_be_focused()
    expect(page.locator("#who")).to_have_value("Ada")
    page.wait_for_function("navigation.transition === null")
    page.go_forward()
    expect(card).to_have_attribute("data-lf-thread", second)
    expect(card).to_be_focused()
    expect(reply).to_have_js_property("value", "Hold")


@pytest.mark.parametrize("words_back", [False, True])
def test_a_revision_during_a_revisions_arrival_keeps_what_it_owes(
    serve, browser, words_back
):
    """A second revision that reloads the page while the first one's reload is still
    arriving carries what the first owes the user, the words they had selected, rather
    than a reading of the page half put back. Where the words are back first, the second
    revision waits for the user, as it does over any selection, and Open latest brings
    it."""
    reworded = held_back(ARRIVAL_PAGE).replace(
        "holds what the user types", "keeps what the user types"
    )
    url = live_url(serve(held_back(ARRIVAL_PAGE)))
    page = open_page(browser, url)
    stamp_page(serve.page_dir, reworded, "Reword the lead")
    wait_for_revision(page, 2)
    page.evaluate("""() => {
      const text = document.getElementById('p20') ?? document.querySelector('#below p');
      const words = text.firstChild;
      getSelection().setBaseAndExtent(words, 0, words, words.data.length);
    }""")
    selected = page.evaluate("getSelection().toString()")
    assert selected

    def selection_back():
        page.wait_for_function("t => getSelection().toString() === t", arg=selected)

    fourth = executable_revision(reworded, "fourth")
    held = hold_the_next_documents_widget(page)
    try:
        revise(page, serve, reworded, "third")
        holding(page, held, 1, "the third revision's widget module")
        if words_back:
            release(page, held)
            selection_back()
            stamp_page(serve.page_dir, fourth, "Fourth")
            told(page)
            expect(
                page.locator("meta[name=lf-revision][data-lf-runtime]")
            ).to_have_attribute("content", "3")
            open_latest(page)
        else:
            with page.expect_navigation(wait_until="commit"):
                stamp_page(serve.page_dir, fourth, "Fourth")
            release(page, held)
        wait_for_revision(page, 4)
        selection_back()
    finally:
        release(page, held)


@pytest.mark.parametrize("engine", ENGINES)
def test_words_typed_before_leaving_through_another_site_come_back(
    request, serve, engine
):
    """Words typed into the page come back when the user returns to it by Back through
    another site, though a page at its own address that they reached after that site
    hid in between, as on a tab switch. The browser lists only the entries next to a
    page at its own origin, so the page they reached there doesn't see the first."""
    source = LONG_PAGE.replace(
        '<h1 id="t">Long</h1>',
        '<h1 id="t">Long</h1><p><label>Name <input id="who" autocomplete="off">'
        "</label></p>",
    )
    url = serve(source)
    assert "//127.0.0.1:" in url, url
    page = open_page(request.getfixturevalue(engine), url)
    page.locator("#who").fill("Ada")
    elsewhere = f"http://localhost:{urlsplit(url).port}/elsewhere"
    page.route(
        elsewhere,
        lambda route: route.fulfill(
            body="<!doctype html><p>Another site</p>", content_type="text/html"
        ),
    )
    page.goto(elsewhere)
    page.goto(url)
    wait_until_ready(page)
    page.evaluate(
        """() => {
          Object.defineProperty(document, 'visibilityState',
            {value: 'hidden', configurable: true});
          document.dispatchEvent(new Event('visibilitychange'));
        }"""
    )
    page.go_back()
    page.go_back()
    wait_until_ready(page)
    expect(page.locator("#who")).to_have_value("Ada")


@pytest.mark.parametrize("engine", ENGINES)
def test_two_backs_while_the_page_starts_leave_each_entry_its_record(
    request, serve, engine
):
    """Back twice while a reload is still arriving: the entry the first Back reached
    keeps the record it had, rather than a reading of the page that hadn't been put
    back yet."""
    url = serve(held_back(LONG_PAGE))
    ids = [
        panel_comment(
            serve.page_dir,
            f"Question {n}?",
            {"element": f"p{n}", "quote": f"Paragraph {n}."},
        )
        for n in (10, 30, 50)
    ]
    page = open_page(request.getfixturevalue(engine), url)
    card = page.locator(".lf-margin-preview .lf-page-thread")
    for root in ids:
        page.keyboard.press("t")
        expect(card).to_have_attribute("data-lf-thread", root)
    page.wait_for_function("navigation.transition === null")
    states = (
        "navigation.entries().map((entry) => JSON.stringify(entry.getState() ?? null))"
    )
    before = page.evaluate(states)
    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    try:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the reload's widget module")
        for root in (ids[1], ids[0]):
            page.evaluate("history.back()")
            page.wait_for_function(
                f"new URL(location.href).searchParams.get('thread') === '{root}'"
            )
        release(page, held)
        wait_until_ready(page)
        after = page.evaluate(states)
        assert before[-2] != "null"
        assert after[-2] == before[-2]
    finally:
        release(page, held)


@pytest.mark.parametrize(
    ("move", "engine"),
    [("key", "browser"), ("wheel", "browser"), ("wheel", "firefox_browser")],
)
def test_a_restoration_ends_at_the_users_own_input(request, serve, engine, move):
    """A reload's return to its entry, and every route it starts, as the opening of the
    thread view the entry names, ends once the user presses a key or scrolls while it
    still waits: none of it moves a user who has moved."""
    url = serve(held_back(LONG_PAGE))
    root = panel_comment(
        serve.page_dir, "Why here?", {"element": "p40", "quote": "Paragraph 40."}
    )
    page = open_page(request.getfixturevalue(engine), url)
    threads_in_panel.choose(page)
    open_threads(page)
    page.locator(".lf-fp-thread").first.click()
    expect(page.locator(f'{PANEL_THREAD}[data-lf-thread="{root}"]')).to_be_visible()
    held = []
    page.route(HELD_WIDGET_MODULE, lambda route: held.append(route))
    try:
        page.wait_for_function("navigation.transition === null")
        page.reload(wait_until="commit")
        holding(page, held, 1, "the reload's widget module")
        # What the restoration allows the routes it starts, a thread view's opening
        # without focus among them (records/thread/destination.js, `openPageThread`).
        navigation_arrival_record.restoration_available.wait(page)
        if move == "key":
            page.keyboard.press("ArrowDown")
        else:
            page.mouse.move(400, 300)
            page.mouse.wheel(0, 200)
        navigation_arrival_record.restoration_ended.wait(page)
    finally:
        release(page, held)
