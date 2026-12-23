"A tab finds its server again after the server restarts."

import re
from urllib.parse import urlsplit

import pytest
from interact_support import (
    append_carried_log_record,
    append_event,
    record_claim,
    stamp_version,
    wait_for,
)
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE, live_url
from render_harness import (
    LONG_PAGE,
    SETTLED_PAGE,
    SHOW_AS,
    TOKEN,
    ChromiumSays,
    compare_with,
    consume_browser_errors,
    expect_panel_says,
    open_page,
    open_threads,
    page_comment,
    page_path,
    panel_field,
    panel_view,
    round_trip,
    told,
    wait_until_ready,
    write,
)

from leaf.log import event_log
from leaf.pages import hosting as hosting_model
from leaf.records import revisioning as revisioning_model

pytestmark = pytest.mark.shifts_unsurveyed


def test_a_page_hears_again_when_its_server_comes_back(browser, serve):
    """A server is stopped and started under an open tab whenever its layer is
    re-vendored, and the tab finds the new one on its own: its freshness read fails
    with the old server, and the browser keeps asking. The page says the server is
    gone while it is, and reads again when the server comes back, because the last
    thing it knew about the server is from before the silence."""
    url = serve(LONG_PAGE)
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    status = page.locator(".lf-fp-leaf")
    offline = re.compile("Page offline")
    port = serve.httpd.server_address[1]
    next(server for server in serve.servers if server.httpd is serve.httpd).close()
    expect(status).to_have_attribute("aria-label", offline)

    server = hosting_model.TemporaryPageServer(
        serve.page_dir, token=TOKEN, port=port
    ).start()
    serve.servers.append(server)
    append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Back."},
    )
    told(page)
    expect(status).not_to_have_attribute("aria-label", offline)
    open_threads(page)
    expect(page.locator(".lf-fp-thread", has_text="Back.")).to_have_count(1)
    # The requests that failed while the server was down are the one thing the
    # console may hold; a page fault of the runtime's own would say something else.
    consume_browser_errors(page, ChromiumSays("net::ERR"))


def test_a_tab_keeps_its_words_from_another_page_served_at_its_address(browser, serve):
    """A page's port passes to another page's server once its own stops, as when the
    machine restarts, or a user who reaches one port has the next page served on it.
    A tab still open on the first page says it has a problem, and holds what the user
    sends until its own page is served there again. Nothing passes between the two
    meanwhile: the other page's server refuses every request the tab makes, so it keeps
    none of the words typed there, in its log or its trace, and a comparison shows none of
    its own."""

    def comments(page_dir):
        return [
            event["text"]
            for event in event_log.read_events(page_dir)
            if event["kind"] == "comment"
        ]

    def close():
        next(each for each in serve.servers if each.httpd is serve.httpd).close()

    def serve_at(page_dir):
        server = hosting_model.TemporaryPageServer(
            page_dir, token=TOKEN, port=port
        ).start()
        serve.servers.append(server)
        return server

    def two_versions(markup):
        url = serve(markup)
        source = serve.page_dir / "index.html"
        source.write_text(source.read_text().replace("</main>", "<p>Later.</p></main>"))
        stamp_version(serve.page_dir, "two")
        return live_url(url)

    url = two_versions(LONG_PAGE)
    first, port = serve.page_dir, serve.httpd.server_address[1]
    page = open_page(browser, url)
    close()
    two_versions(SETTLED_PAGE)
    second = serve.page_dir
    close()

    words = "For the first page."
    # The browser reports now what the first page's server answered before it closed.
    page.evaluate("document.title")
    # What the other page's server answers the page's requests, less the icon a browser
    # asks for by itself.
    answers = []
    page.on(
        "response",
        lambda answer: (
            answers.append((urlsplit(answer.url).path, answer.status))
            if answer.request.resource_type in ("fetch", "xhr")
            and urlsplit(answer.url).path != "/favicon.ico"
            else None
        ),
    )

    def answered(path, holding=""):
        return page.expect_response(
            lambda answer: (
                page_path(answer.url) == path
                and holding in (answer.request.post_data or "")
            )
        )

    with answered("/api/state"):
        other = serve_at(second)
    with answered("/api/interaction", words):
        write(page_comment(page), words)
    with answered("/api/event", words):
        page.keyboard.press("ControlOrMeta+Enter")
    # Whichever of the comparison's two reads is refused first ends the other.
    compare_with(page, 1)
    expect_panel_says(page, "v1 not loaded")
    assert {answer for answer in answers if answer[1] != 409} == set()
    kept = [path for path in second.rglob("*") if path.is_file()]
    assert [path for path in kept if words.encode() in path.read_bytes()] == []
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile("Hit a problem")
    )

    other.close()
    serve_at(first)
    wait_for(
        lambda: comments(first),
        bool,
        failure="the comment never reached its own page",
    )
    assert comments(first) == [words]
    assert comments(second) == []
    # The comment can reach its page before the browser reports the other server's last
    # refusals.
    told(page)
    consume_browser_errors(
        page,
        ChromiumSays("Failed to load resource"),
        "Leaf interaction log rejected",
    )


@pytest.mark.parametrize("watched", [True, False], ids=["watched", "hidden"])
def test_a_page_whose_session_ended_keeps_what_the_user_did(
    browser, serve, dead_pid, watched
):
    """A tab whose session ended says, once its server stops, how to get the page back,
    whether it read that the session had ended or was hidden behind the terminal and
    couldn't. A pick made then and a comment's receipt say that this tab keeps them, with
    no error and no title on its way. Both reach the log once a server answers again."""
    url = serve(QUESTION_PAGE)
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    port = serve.httpd.server_address[1]
    if not watched:
        page.evaluate(SHOW_AS, "hidden")
    record_claim(serve.page_dir, pid=dead_pid)
    if watched:
        told(page)
        expect(panel_field(page)).to_have_attribute(
            "placeholder", re.compile(r"^No agent\b")
        )
    next(server for server in serve.servers if server.httpd is serve.httpd).close()
    if not watched:
        page.evaluate(SHOW_AS, "visible")
    offline = re.compile("Page offline — ask Claude for it")
    leaf = page.locator(".lf-fp-leaf")
    expect(leaf).to_have_attribute("aria-label", offline)

    page.locator("#br-steel .lf-pick").click()
    expect_panel_says(page, "Not sent yet")
    # Only this tab holds the pick, so leaving it asks first.
    assert not page.evaluate(
        "dispatchEvent(new Event('beforeunload', { cancelable: true }))"
    )

    words = "Sent while the page was closed."
    write(page_comment(page), words)
    page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(f"{panel_view('thread')} .lf-msg-sending")).to_have_text(
        "Not sent yet"
    )
    expect(page.locator(".lf-thread-name-pending")).to_have_count(0)
    expect(leaf).to_have_attribute("aria-label", offline)
    expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).to_have_count(0)

    server = hosting_model.TemporaryPageServer(
        serve.page_dir, token=TOKEN, port=port
    ).start()
    serve.servers.append(server)
    wait_for(
        lambda: [event["kind"] for event in event_log.read_events(serve.page_dir)],
        lambda kinds: (
            [kind for kind in kinds if kind in ("action", "comment")]
            == ["action", "comment"]
        ),
        failure="what the user did never reached the reopened page",
    )
    expect(leaf).not_to_have_attribute("aria-label", offline)
    consume_browser_errors(page, ChromiumSays("net::ERR"))


def test_a_page_reopened_from_the_browser_s_store_waits_for_its_server(
    chromium_browser, serve
):
    """Chrome restores a tab, and goes Back, from the document it stored, server or none.
    The answer that document carries is from before the user acted, so the page asks for
    another, and without a server takes no pick until one gives it a reading."""
    # Playwright's routing, which `open_page` installs, turns the browser's store off.
    page = chromium_browser.new_page()
    page.goto(live_url(serve(QUESTION_PAGE)), wait_until="load")
    # The first load's address held the page's key, which its entry in the history doesn't.
    page.reload(wait_until="load")
    wait_until_ready(page)
    page.locator("#br-steel .lf-pick").click()
    round_trip(page)
    page.goto("about:blank")
    port = serve.httpd.server_address[1]
    next(server for server in serve.servers if server.httpd is serve.httpd).close()

    page.go_back(wait_until="load")
    offline = re.compile("Lost the connection")
    leaf = page.locator(".lf-fp-leaf")
    expect(leaf).to_have_attribute("aria-label", offline)
    page.locator("#br-cedar .lf-pick").dispatch_event("click")
    expect(page.locator("#bracket .lf-pick[aria-checked=true]")).to_have_count(0)

    serve.servers.append(
        hosting_model.TemporaryPageServer(
            serve.page_dir, token=TOKEN, port=port
        ).start()
    )
    expect(leaf).not_to_have_attribute("aria-label", offline)
    expect(page.locator("#br-steel .lf-pick")).to_have_attribute("aria-checked", "true")
    assert [
        event["detail"]["value"]
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "action"
    ] == [["br-steel"]]
    consume_browser_errors(page, ChromiumSays("net::ERR"))


def test_a_page_reopened_from_the_browser_s_store_shows_its_open_thread(browser, serve):
    """The address names the thread the user had open, which opens again once the page
    holds the reading that has it."""
    page = browser.new_page()
    url = live_url(serve(QUESTION_PAGE))
    words = "Which steel is this?"
    root = append_event(
        serve.page_dir, {"kind": "comment", "author": "user", "text": words}
    )["id"]
    page.goto(url, wait_until="load")
    page.goto(f"{page.url}?thread={root}", wait_until="load")
    thread = page.locator(".lf-msg", has_text=words)
    expect(thread).to_be_visible()
    page.goto("about:blank")

    page.go_back(wait_until="load")
    wait_until_ready(page)
    load = "performance.getEntriesByType('navigation')[0].deliveryType"
    assert page.evaluate(load) == "cache"
    expect(thread).to_be_visible()
    expect(page.locator(".lf-fp-error-dot[data-lf-shown]")).to_have_count(0)


@pytest.mark.parametrize("script", ["", "<script>window.revised = true</script>"])
def test_a_page_reopened_from_the_browser_s_store_takes_the_revision_since(
    browser, serve, script
):
    """The agent revises the page while the user is elsewhere. Back to the document the
    browser stored draws that document, then the revision over it, or where the
    revision's scripts changed, in a fresh document."""
    page = browser.new_page()
    page.goto(live_url(serve(QUESTION_PAGE)), wait_until="load")
    page.reload(wait_until="load")
    wait_until_ready(page)
    page.goto("about:blank")
    source = serve.page_dir / "index.html"
    source.write_text(
        source.read_text()
        .replace("</head>", f"{script}</head>", 1)
        .replace("<h1", '<p id="since">Freshly revised.</p><h1', 1)
    )
    assert revisioning_model.activate_source(serve.page_dir).error is None

    page.go_back(wait_until="load")
    expect(page.locator("#since")).to_be_visible()
    wait_until_ready(page)
    page.locator("#br-steel .lf-pick").click()
    round_trip(page)
    expect(page.locator("#br-steel .lf-pick")).to_have_attribute("aria-checked", "true")
