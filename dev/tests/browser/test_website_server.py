"""The website route adapter preserves Leaf's canonical served-page contract."""

import base64
import gzip
import hashlib
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from interact_support import (
    running_http_server,
)
from render_harness import (
    consume_browser_errors,
    hold_routes,
    holding,
)

from leaf_dev import startup, website
from leaf_dev.commands.journey import _journey as journey


def shown_by(page, id):
    """Which sign the page recorded for reply `id`, which no thread row dates."""
    reply = {"thread": "comment", "id": id, "ts": "2026-10-08T09:00:00Z"}
    page.wait_for_function(
        "reply => window.__leafVerifier.replyShownAt(reply)", arg=reply
    )
    return page.evaluate("window.__leafVerifier.replyShownAt", reply)


def test_a_failed_verifier_page_reports_its_browser_errors(browser):
    page = browser.new_page()
    failures = website.observe_startup(page)
    url = "https://site-verifier.test/broken"
    page.route(
        url,
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<!doctype html><body><script>
                  console.error('widget resource unavailable');
                  throw new Error('runtime initialization failed');
                </script></body>""",
        ),
    )
    page.goto(url)
    # The document throws before anything could present it, so this wait runs out by
    # design; its length is what the test spends watching nothing arrive.
    never_presents_ms = 100
    with pytest.raises(RuntimeError) as caught:
        website.await_presentation(page, url, failures, timeout=never_presents_ms)
    assert "widget resource unavailable" in str(caught.value)
    assert "runtime initialization failed" in str(caught.value)
    assert "the runtime never started" in str(caught.value)
    # The same two faults the verifier reported are what this page said.
    consume_browser_errors(
        page, "widget resource unavailable", "runtime initialization failed"
    )


def test_failed_reload_retains_the_script_bytes_the_browser_received(browser, capfd):
    page = browser.new_page()
    url = "https://site-verifier.test/revision/"
    module = b"export const broken = (; // \xe2\x98\x83"
    page.route(
        url,
        lambda route: route.fulfill(
            content_type="text/html",
            body='<script type="module" src="runtime.js"></script>',
        ),
    )
    page.route(
        url + "runtime.js",
        lambda route: route.fulfill(
            content_type="text/javascript",
            headers={"Leaf-State-Source": "durable", "Set-Cookie": "private=value"},
            body=module,
        ),
    )
    failures = website.observe_startup(page)
    page.goto(url)
    with pytest.raises(RuntimeError, match="never presented"):
        with website.capture_script_responses(page):
            page.reload()
            website.await_presentation(page, url, failures, timeout=100)
    evidence = json.loads(capfd.readouterr().err)
    (script,) = evidence["scriptResponses"]
    assert script["url"] == url + "runtime.js"
    assert script["status"] == 200
    assert script["headers"]["leaf-state-source"] == "durable"
    assert "set-cookie" not in script["headers"]
    assert script["sha256"] == hashlib.sha256(module).hexdigest()
    assert gzip.decompress(base64.b64decode("".join(script["gzipBase64"]))) == module
    consume_browser_errors(page, "Unexpected token")
    # Success emits no bodies, and leaving either scope detaches its observer.
    module = b"export const healthy = true;"
    with website.capture_script_responses(page):
        page.reload()
    assert capfd.readouterr().err == ""
    page.reload()
    assert capfd.readouterr().err == ""


def test_the_reply_watch_imports_the_check_api_only_once_the_document_has_parsed(
    browser,
):
    """A reload with the reply clock running still starts the runtime: the watch's
    check API import waits for the parse, since a runtime module that reads the
    document while the parser is in the head fails for the whole page."""
    origin = "https://site-verifier.test"
    page = browser.new_page()
    page.add_init_script(
        "sessionStorage.setItem('leaf-visible-reply-started', String(Date.now()))"
    )
    website.observe_startup(page)
    requested = []

    def check_api(route):
        requested.append(route.request.url)
        route.fulfill(
            content_type="text/javascript",
            body="window.__bodyAtCheckApi = document.body !== null;"
            "export const readApplication = () => ({});"
            "export const watchSemantic = () => () => {};",
        )

    page.route(f"{origin}/runtime/check-api.js", check_api)
    page.route(
        f"{origin}/runtime/sentinel.js",
        lambda route: route.fulfill(content_type="text/javascript", body=""),
    )
    page.route(
        f"{origin}/page/",
        lambda route: route.fulfill(
            content_type="text/html",
            body='<!doctype html><html><head><script data-lf-server data-lf-entry="/leaf.js"></script>'
            f'<script src="{origin}/held.js"></script></head><body><p>Authored</p></body></html>',
        ),
    )
    with hold_routes(page.context, f"{origin}/held.js") as held:
        page.goto(f"{origin}/page/", wait_until="commit")
        holding(page, held, 1, "the script the head waits on")
        # The parser waits on the held script inside the head. A module requested after
        # the watch saw the server script reaches the route behind any import it made.
        page.evaluate(f"import('{origin}/runtime/sentinel.js')")
        assert requested == []
        held.pop().fulfill(content_type="text/javascript", body="")
    page.wait_for_function("window.__bodyAtCheckApi !== undefined")
    assert page.evaluate("window.__bodyAtCheckApi") is True


def test_the_agent_response_clock_waits_until_the_reply_is_on_screen(browser):
    page = browser.new_page()
    website.observe_startup(page)
    url = "https://site-verifier.test/visible-response"
    page.route(
        url,
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<div class="lf-threads" style="height: 100px; overflow: auto">
                  <div style="height: 500px"></div>
                  <div class="lf-msg" data-lf-author="agent" data-lf-event="answer"><span class="lf-msg-text">Visible reply</span></div>
                </div>""",
        ),
    )
    page.goto(url)
    page.evaluate("window.__leafVerifier.startVisibleReplyClock")
    page.wait_for_timeout(100)
    reply = {"thread": "comment", "id": "answer", "ts": "2026-10-08T09:00:00Z"}
    assert page.evaluate("window.__leafVerifier.replyShownAt", reply) is None
    before = page.evaluate("Date.now()")
    page.locator(".lf-msg[data-lf-author=agent]").scroll_into_view_if_needed()
    page.wait_for_function(
        "reply => window.__leafVerifier.replyShownAt(reply)", arg=reply
    )
    shown = page.evaluate("window.__leafVerifier.replyShownAt", reply)
    assert shown["by"] == "message" and shown["message"] == shown["at"]
    assert before <= shown["at"] <= page.evaluate("Date.now()")


def test_the_agent_response_clock_ignores_an_earlier_failure_receipt(browser):
    page = browser.new_page()
    website.observe_startup(page)
    url = "https://site-verifier.test/retried-response"
    page.route(
        url,
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<div class="lf-threads"><div class="lf-msg" data-lf-author="agent" data-lf-event="failed">
                      <span class="lf-msg-text">Could not start</span></div>
                    <div class="lf-msg" data-lf-author="agent" data-lf-event="answer" style="display: none">
                      <span class="lf-msg-text">Deployment verified</span></div></div>""",
        ),
    )
    page.goto(url)
    page.evaluate("window.__leafVerifier.startVisibleReplyClock")
    assert shown_by(page, "failed")["by"] == "message"
    hidden = {"thread": "comment", "id": "answer", "ts": "2026-10-08T09:00:00Z"}
    assert page.evaluate("window.__leafVerifier.replyShownAt", hidden) is None

    before = page.evaluate("Date.now()")
    page.locator('[data-lf-event="answer"]').evaluate(
        "node => node.style.display = 'block'"
    )
    shown = shown_by(page, "answer")
    assert shown["by"] == "message" and shown["at"] >= before


def test_the_agent_verifier_opens_news_arriving_after_an_earlier_notice(browser):
    """Waiting on a reply, the journey's user opens each notice its thread shows,
    the second arriving once the first is opened, until the reply is in view."""
    page = browser.new_page()
    website.observe_startup(page)
    url = "https://site-verifier.test/held-answer"
    page.route(
        url,
        lambda route: route.fulfill(
            content_type="text/html",
            body="""<div class="lf-threads"><div class="lf-page-thread" data-lf-thread="comment">
              <button class="lf-thread-news" onclick="this.remove(); setTimeout(() => {
                const next = document.createElement('button');
                next.className = 'lf-thread-news';
                next.textContent = 'Reply waiting';
                next.onclick = () => {
                  document.querySelector('.lf-msg').hidden = false;
                  next.remove();
                };
                document.querySelector('.lf-page-thread').append(next);
              }, 0)">Progress waiting</button>
              <div class="lf-msg" data-lf-author="agent" data-lf-event="answer" hidden>
                <span class="lf-msg-text">Complete answer</span></div>
              </div></div>""",
        ),
    )
    page.goto(url)
    page.evaluate("window.__leafVerifier.startVisibleReplyClock")
    session = journey.Session(
        page.context, page, [], url, url, {}, {}, None,
        pause=lambda seconds: page.wait_for_timeout(seconds * 1000),
    )  # fmt: skip
    answer = {"parent": "comment", "id": "answer", "ts": "2026-10-08T09:00:00Z"}
    shown = journey.await_reply_shown(journey.BrowserEnd(session, None), answer)
    assert shown["by"] == "message"
    assert page.locator(".lf-thread-news").count() == 0


def test_startup_resources_outlive_the_browser_timing_buffer(browser):
    """The real verifier counts every response, including beyond Chrome's 250 entries."""
    count = 260
    script = b"/* startup resource */"
    document = (
        "<!doctype html><html><head><title>Startup resources</title></head><body>"
        + "".join(f'<script src="/resource-{n}.js"></script>' for n in range(count))
        + "<script>document.body.setAttribute('data-lf-upgraded', '');"
        "document.body.setAttribute('data-lf-presented', '');</script></body></html>"
    ).encode()

    class Resources(BaseHTTPRequestHandler):
        def do_GET(self):
            body = script if self.path.endswith(".js") else document
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.send_header(
                "Content-Type",
                "text/javascript" if self.path.endswith(".js") else "text/html",
            )
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, format, *_arguments):
            pass

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Resources)
    with running_http_server(httpd):
        page = browser.new_page()
        website.observe_startup(page)
        page.goto(f"http://127.0.0.1:{httpd.server_address[1]}/")
        reading = page.evaluate("window.__leafStartup.reading")
        for milestone in ("upgraded", "presented"):
            assert reading[milestone]["code_requests"] == count
            assert reading[milestone]["code_bytes"] == count * len(script)
        names = page.evaluate("window.__leafStartup.resourceNames")
        assert sum("/resource-" in name for name in names) == count


def test_startup_shifts_are_attributed_diagnostics_not_failures(browser):
    """A painted startup move is recorded, while quiet and later frames add none."""
    page = browser.unwatched.new_page()
    failures = website.observe_startup(page)
    page.route(
        "http://startup.test/",
        lambda route: route.fulfill(
            content_type="text/html",
            body="<!doctype html><title>Startup shifts</title><body style='display:flow-root;margin:0'>"
            "<p id='moving'>A passage painted before widgets upgrade.</p>"
            "<p id='quiet' style='position:fixed;right:0;top:0'>A fixed control.</p>",
        ),
    )
    page.goto("http://startup.test/")
    page.wait_for_function(
        "performance.getEntriesByType('paint').some(e => e.name === 'first-contentful-paint')"
    )
    page.evaluate("document.querySelector('#moving').style.marginTop = '80px'")
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))))"
    )
    first = startup.startup_reading(page)
    assert first["shifts"], first
    assert {shift["phase"] for shift in first["shifts"]} == {"before-upgrade"}
    page.evaluate("document.body.setAttribute('data-lf-upgraded', '')")
    page.evaluate("document.querySelector('#moving').style.marginTop = '140px'")
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r))))"
    )
    upgraded = startup.startup_reading(page)
    assert any(shift["phase"] == "before-presentation" for shift in upgraded["shifts"])
    page.evaluate("document.body.setAttribute('data-lf-presented', '')")
    reading = startup.startup_reading(page)
    moved = [
        (shift, source)
        for shift in reading["shifts"]
        for source in shift["sources"]
        if source["node"] and "#moving" in source["node"]
    ]
    assert {shift["phase"] for shift, _ in moved} == {
        "before-upgrade",
        "before-presentation",
    }, reading["shifts"]
    assert all(shift["value"] > 0 for shift, _ in moved)
    assert all(not shift["hadRecentInput"] for shift, _ in moved)
    assert all(
        source["currentRect"]["y"] > source["previousRect"]["y"] for _, source in moved
    )
    assert not any(
        source["node"] and "#quiet" in source["node"]
        for shift in reading["shifts"]
        for source in shift["sources"]
    )
    page.evaluate("document.querySelector('#moving').style.marginTop = '220px'")
    page.evaluate(
        "() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
    )
    assert startup.startup_reading(page)["shifts"] == reading["shifts"]
    assert "initial layout shifts (diagnostic)" in startup.startup_line("page", reading)
    assert "#moving" in startup.startup_line("page", reading)
    assert failures == []


def test_release_verifier_waits_for_the_revision_to_finish_presenting(browser):
    """The revision marker can advance while the live document patch is pending."""
    page = browser.unwatched.new_page()
    page.route(
        "http://release-verifier.test/",
        lambda route: route.fulfill(
            content_type="text/html",
            body=(
                "<!doctype html><head><meta name='lf-revision' content='2'>"
                "<script data-lf-entry></script></head><body data-lf-presented='1'>"
                "<main>Previous release</main></body>"
            ),
        ),
    )
    page.add_init_script(path=website.SCRIPT)
    page.goto("http://release-verifier.test/")
    page.evaluate(
        "document.querySelector('script[data-lf-entry]').lfReadiness = "
        "() => 'presented'"
    )
    assert not page.evaluate("window.__leafVerifier.revisionAtLeast(2)")
    page.evaluate(
        "document.querySelector('main').textContent = 'Release 3531f4e6'; "
        "document.querySelector('script[data-lf-entry]').lfReadiness = () => null"
    )
    assert page.evaluate("window.__leafVerifier.revisionAtLeast(2)")


def test_a_sent_gesture_is_found_though_the_page_cancels_its_post(browser):
    """The runtime cancels a gesture's POST once a state read of its own shows the
    gesture admitted, so the wait for it reads state for the gesture's attempt rather
    than waiting on the POST's answer."""
    admitted = threading.Event()
    released = threading.Event()
    page_html = b"""<button>Send</button><script>
      document.querySelector("button").onclick = async () => {
        const cancel = new AbortController();
        fetch("/api/event", {
          method: "POST", signal: cancel.signal,
          body: JSON.stringify({kind: "comment", attempt: "a1"}),
        }).catch(() => {});
        for (;;) {
          const state = await (await fetch("/api/state")).json();
          if (state.events.some((event) => event.attempt === "a1")) break;
        }
        cancel.abort();
      };
    </script>"""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *_arguments):
            pass

        def answer(self, body: bytes, kind: str, **headers: str) -> None:
            self.send_response(200)
            self.send_header("Content-Type", kind)
            for name, value in headers.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path == "/":
                self.answer(page_html, "text/html")
                return
            events = [{"id": "c1", "attempt": "a1"}] if admitted.is_set() else []
            self.answer(
                json.dumps({"events": events}).encode(),
                "application/json",
                **{"Leaf-Session-Reference": "123456789012"},
            )

        def do_POST(self):
            self.rfile.read(int(self.headers["Content-Length"]))
            admitted.set()
            # The server's answer comes after the page has given up the request.
            released.wait(timeout=30)

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    httpd.daemon_threads = True
    with running_http_server(httpd):
        try:
            origin = f"http://127.0.0.1:{httpd.server_address[1]}"
            page = browser.new_page()
            page.goto(origin + "/")
            event, read = website.sent_gesture(
                page, origin + "/api/state", lambda: page.click("button")
            )
            assert event == {"id": "c1", "attempt": "a1"}
            assert read.headers["leaf-session-reference"] == "123456789012"
        finally:
            released.set()
