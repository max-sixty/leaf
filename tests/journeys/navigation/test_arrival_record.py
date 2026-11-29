"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from browser.navigation.test_arrival_record import (
    ARRIVAL_PAGE,
    ENGINES,
    hold_the_next_documents_reading,
    long_card,
    new_url_thread,
    release,
    revise,
)
from browser.startup.test_readiness import answer_as_another_runtime
from interact_support import append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import executable_revision, live_url, panel_comment
from render_harness import (
    LONG_PAGE,
    compare_with,
    holding,
    open_page,
    scroll_settled,
    stamp_page,
    take_browser_errors,
    wait_for_revision,
    write,
)

from leaf.source.render_checks import wait_until_ready

pytestmark = pytest.mark.shifts_unsurveyed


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


@pytest.mark.parametrize("engine", ENGINES)
def test_a_reload_recovery_asks_for_again_returns_to_the_record(request, serve, engine):
    """A reload whose module failed on its way, so that startup's recovery asks for the
    document once more, still returns the user to where they left the entry: the words
    they had selected come back."""
    page = open_page(request.getfixturevalue(engine), serve(LONG_PAGE))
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
    than going back to where the revision's entry was once the arrival's first reading
    of the page comes. So it does whether Back lands before Leaf's modules have started,
    while only the platform hears it, or once the arrival has begun and waits for the
    page's state; and Forward then returns to the entry the reload was for."""
    url = live_url(serve(LONG_PAGE))
    first = panel_comment(
        serve.page_dir, "Why here?", {"section": "p10", "quote": "Paragraph 10."}
    )
    second = panel_comment(
        serve.page_dir, "And here?", {"section": "p40", "quote": "Paragraph 40."}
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
    held = hold_the_next_documents_reading(page)
    born = page.evaluate("performance.timeOrigin")
    try:
        stamp_page(serve.page_dir, executable_revision(LONG_PAGE, "back"), "Revise")
        if when == "before Leaf starts":
            holding(page, module, 1, "the arriving document's entry module")
            # Firefox can ask for the arriving document's module before that document
            # commits, so Back waits until the arriving document stands, parsed.
            page.wait_for_function(
                "(born) => performance.timeOrigin !== born"
                " && document.readyState !== 'loading'",
                arg=born,
            )
        else:
            holding(page, held, 1, "the arriving document's first reading")
            wait_until_ready(page, through="upgraded")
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
    """A reload Leaf asks for, as a server restarted under another Leaf causes, hands
    its document the place the user left: the reply they were writing. Back taken
    before Leaf starts lands on another entry, whose record says where the user is
    there, so the handoff's place stays with the entry it was written on, where Forward
    returns to the reply. The words typed into the page's own form are the document's,
    as they stay through a Back within one document, so they come back wherever the
    document arrives."""
    source = LONG_PAGE.replace(
        '<h1 id="t">Long</h1>',
        '<h1 id="t">Long</h1><p><input id="who" autocomplete="off"></p>',
    )
    url = live_url(serve(source))
    first = panel_comment(
        serve.page_dir, "Why here?", {"section": "p10", "quote": "Paragraph 10."}
    )
    second = panel_comment(
        serve.page_dir, "And here?", {"section": "p40", "quote": "Paragraph 40."}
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
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Hold")


@pytest.mark.parametrize("engine", ENGINES)
def test_a_revision_during_a_revisions_arrival_keeps_what_it_owes(
    request, serve, engine
):
    """A second revision that reloads the page while the first one's reload is still
    arriving carries what the first owes the user, the comparison they had open and
    the words they had selected, rather than a reading of the page half put back."""
    reworded = ARRIVAL_PAGE.replace(
        "holds what the user types", "keeps what the user types"
    )
    url = live_url(serve(ARRIVAL_PAGE))
    page = open_page(request.getfixturevalue(engine), url)
    stamp_page(serve.page_dir, reworded, "Reword the lead")
    wait_for_revision(page, 2)
    compare_with(page, 1)
    marks = page.locator(".lf-ins-block, .lf-ins")
    expect(marks.first).to_be_visible()
    page.keyboard.press("Escape")
    page.evaluate("""() => {
      const text = document.getElementById('p20') ?? document.querySelector('#below p');
      const words = text.firstChild;
      getSelection().setBaseAndExtent(words, 0, words, words.data.length);
    }""")
    selected = page.evaluate("getSelection().toString()")
    assert selected
    held = hold_the_next_documents_reading(page)
    try:
        revise(page, serve, reworded, "third")
        holding(page, held, 1, "the third revision's first reading")
        stamp_page(serve.page_dir, executable_revision(reworded, "fourth"), "Fourth")
        release(page, held)
        wait_for_revision(page, 4)
        expect(marks.first).to_be_visible()
        page.wait_for_function("t => getSelection().toString() === t", arg=selected)
    finally:
        release(page, held)


@pytest.mark.parametrize("then", ["the arrival goes on", "another revision comes"])
def test_back_during_a_revisions_arrival_keeps_its_comparison(browser, serve, then):
    """The comparison a revision's reload carries is the document's: Back to an earlier
    entry of the page while that reload still arrives doesn't take it away, whether the
    arrival then goes on or another revision reloads the page first."""
    reworded = ARRIVAL_PAGE.replace(
        "holds what the user types", "keeps what the user types"
    )
    page = open_page(browser, live_url(serve(ARRIVAL_PAGE)))
    stamp_page(serve.page_dir, reworded, "Reword the lead")
    wait_for_revision(page, 2)
    compare_with(page, 1)
    marks = page.locator(".lf-ins-block, .lf-ins")
    expect(marks.first).to_be_visible()
    page.keyboard.press("Escape")
    page.wait_for_function("navigation.transition === null")
    page.evaluate("location.hash = '#lead'")
    # The hold opens at the next navigation, so this step's own lands first.
    page.wait_for_url(re.compile("#lead$"))
    page.wait_for_function("navigation.transition === null")
    held = hold_the_next_documents_reading(page)
    try:
        stamp_page(serve.page_dir, executable_revision(reworded, "third"), "Third")
        holding(page, held, 1, "the third revision's first reading")
        # The panel mounts in the task that installs the arrival (leaf.js).
        page.wait_for_function(
            "document.querySelector('.lf-floating-panel:not([data-lf-served])') !== null"
        )
        page.evaluate("history.back()")
        page.wait_for_function("location.hash === ''")
        if then == "another revision comes":
            stamp_page(
                serve.page_dir, executable_revision(reworded, "fourth"), "Fourth"
            )
            release(page, held)
            wait_for_revision(page, 4)
        else:
            release(page, held)
            wait_until_ready(page)
        expect(marks.first).to_be_visible()
    finally:
        release(page, held)
