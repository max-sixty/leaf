"""Words sent to a page whose server has stopped, once their tab closes."""

import os
import re

import pytest
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_navigation import NOTED_PAGE, compose
from render_harness import (
    TOKEN,
    ChromiumSays,
    consume_browser_errors,
    expect_panel_says,
    open_page,
    open_threads,
    page_comment,
    panel_field,
    stored_drafts,
    write,
)

from browser.threads import PANEL_REPLY, open_panel_thread, panel_comment
from leaf.log import event_log
from leaf.pages import hosting

pytestmark = pytest.mark.shifts_unsurveyed
SHOTS = os.environ.get("SHOTS")


def shot(page, name):
    if SHOTS:
        page.screenshot(path=f"{SHOTS}/{name}.png")


def stop(serve):
    port = serve.httpd.server_address[1]
    next(each for each in serve.servers if each.httpd is serve.httpd).close()
    return port


def start(serve, port):
    server = hosting.TemporaryPageServer(serve.page_dir, token=TOKEN, port=port).start()
    serve.servers.append(server)
    return server


def said(serve):
    return [
        event["text"]
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] in ("comment", "reply")
    ]


def close(page):
    consume_browser_errors(page, ChromiumSays("net::ERR"))
    page.close()


def send(page, words):
    write(page_comment(page), words)
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-msg-sending").first).to_be_visible()


def offline(page):
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile("Lost the connection|Page closed")
    )


def left(page):
    return page.evaluate(
        "Object.keys(localStorage).filter(k => k.includes('lf-undelivered:')).length"
    )


def texts(page):
    return sorted((c.split(":")[0], r["text"]) for c, r in stored_drafts(page).items())


def test_page_comments(serve, one_user):
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=one_user)
    port = stop(serve)
    offline(page)
    for words in ("First words.", "Second words."):
        send(page, words)
    shot(page, "a-waiting")
    close(page)
    start(serve, port)
    page = open_page(None, url, context=one_user)
    expect(panel_field(page)).to_have_js_property("value", "Second words.")
    shot(page, "a-back")
    assert texts(page) == [("general", "Second words."), ("page", "First words.")]
    assert left(page) == 0
    open_threads(page)
    shot(page, "a-threads")
    page.keyboard.press("Escape")
    send_again = page_comment(page)
    expect(send_again).to_have_js_property("value", "Second words.")
    page.keyboard.press("ControlOrMeta+Enter")
    wait_for(lambda: said(serve), lambda s: s == ["Second words."], failure="unsent")
    page.reload()
    wait_for(lambda: texts(page), lambda t: t == [("page", "First words.")], failure="t")


def test_passage_and_reply_under_it(serve, one_user):
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=one_user)
    port = stop(serve)
    offline(page)
    compose(page, "#p1", "About the first passage.")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-msg-sending").first).to_be_visible()
    page.keyboard.press("c")
    page.keyboard.insert_text("A reply under it.")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-msg-sending")).to_have_count(2)
    shot(page, "b-waiting")
    close(page)
    start(serve, port)
    page = open_page(None, url, context=one_user)
    expect_panel_says(page, "Not sent")
    shot(page, "b-back")
    assert texts(page) == [
        ("comment", "About the first passage."),
        ("reply", "A reply under it."),
    ]
    open_threads(page)
    shot(page, "b-threads")
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    shot(page, "b-resumed")
    print(texts(page), page.evaluate("document.activeElement.outerHTML.slice(0,200)"))
    page.keyboard.press("ControlOrMeta+Enter")
    wait_for(lambda: said(serve), lambda s: len(s) == 1, failure="unsent")
    shot(page, "b-sent")
    print(said(serve), texts(page))


def test_two_replies_over_a_half_typed_one(serve, one_user):
    url = serve(NOTED_PAGE)
    root = panel_comment(serve.page_dir, "Opening.")
    page = open_page(None, url, context=one_user)
    open_panel_thread(page, root)
    write(page.locator(PANEL_REPLY), "Half")
    assert texts(page) == [("reply", "Half")]
    port = stop(serve)
    offline(page)
    for words in ("Half typed, now whole.", "And another."):
        write(page.locator(PANEL_REPLY), words)
        page.keyboard.press("ControlOrMeta+Enter")
        expect(page.locator(PANEL_REPLY)).to_have_js_property("value", "")
    close(page)
    start(serve, port)
    page = open_page(None, url, context=one_user)
    expect_panel_says(page, "Not sent")
    assert texts(page) == [("reply", "Half typed, now whole.\n\nAnd another.")]
    open_panel_thread(page, root)
    shot(page, "c-back")


def test_one_that_arrived_as_the_server_stopped(serve, one_user):
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=one_user)
    page.route(
        "**/api/event",
        lambda route: (route.fetch(), route.abort())
        if route.request.post_data_json["kind"] == "comment"
        else route.continue_(),
    )
    send(page, "Arrived.")
    wait_for(lambda: said(serve), lambda s: s == ["Arrived."], failure="unsent")
    close(page)
    page = open_page(None, url, context=one_user)
    wait_for(lambda: left(page), lambda n: n == 0, failure="kept")
    assert texts(page) == []
    assert said(serve) == ["Arrived."]
    expect(panel_field(page)).to_have_js_property("value", "")


def test_two_tabs(serve, one_user):
    url = serve(NOTED_PAGE)
    tabs = [open_page(None, url, context=one_user) for _ in range(2)]
    port = stop(serve)
    for index, tab in enumerate(tabs):
        tab.bring_to_front()
        offline(tab)
        compose(tab, f"#p{index + 1}", f"From tab {index}.")
        tab.keyboard.press("ControlOrMeta+Enter")
        expect(tab.locator(".lf-msg-sending").first).to_be_visible()
    for tab in tabs:
        close(tab)
    start(serve, port)
    page = open_page(None, url, context=one_user)
    expect_panel_says(page, "Not sent")
    assert texts(page) == [("comment", "From tab 0."), ("comment", "From tab 1.")]
    # Put away, they stay away.
    other = open_page(None, url, context=one_user)
    assert left(other) == 0


def test_passage_gone(serve, one_user):
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=one_user)
    port = stop(serve)
    offline(page)
    compose(page, "#p2", "About a passage that goes.")
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-msg-sending").first).to_be_visible()
    close(page)
    source = serve.page_dir / "index.html"
    source.write_text(
        source.read_text().replace('<p id="p2">A short second passage.</p>', "")
    )
    start(serve, port)
    page = open_page(None, url, context=one_user)
    expect_panel_says(page, "Not sent")
    shot(page, "d-back")
    open_threads(page)
    shot(page, "d-threads")
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    page.wait_for_timeout(500)
    shot(page, "d-resumed")
    print(texts(page))
    page.keyboard.press("ControlOrMeta+Enter")
    wait_for(lambda: said(serve), lambda s: len(s) == 1, failure="unsent")


@pytest.mark.parametrize("why", ["refused", "full"])
def test_storage(serve, one_user, why):
    url = serve(NOTED_PAGE)
    page = open_page(
        None,
        url,
        context=one_user,
        init_script="Object.defineProperty(window,'localStorage',{get(){throw new DOMException('no','SecurityError')}})"
        if why == "refused"
        else "Storage.prototype.setItem=()=>{throw new DOMException('full','QuotaExceededError')}",
    )
    port = stop(serve)
    offline(page)
    send(page, "Nowhere to go.")
    assert not page.evaluate(
        "dispatchEvent(new Event('beforeunload', {cancelable: true}))"
    )
    close(page)
    start(serve, port)
    page = open_page(None, url, context=one_user)
    assert texts(page) == []


def test_history_from_cache_while_stopped(serve, one_user):
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=one_user)
    port = stop(serve)
    offline(page)
    send(page, "Kept through a cached load.")
    page.goto("about:blank")
    page.go_back(wait_until="commit")
    page.wait_for_timeout(1500)
    print("cached load", page.url, page.title(), left(page))
    shot(page, "e-cached")
    try:
        assert left(page) == 1
    finally:
        start(serve, port)
    expect_panel_says(page, "Not sent")
    assert texts(page) == [("general", "Kept through a cached load.")]
    consume_browser_errors(page, ChromiumSays("net::ERR"))
