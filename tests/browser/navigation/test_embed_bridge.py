"""Cross-port embed primitives: zero-reload `#thread=<id>` hash routing without stealing
parent focus, host `hello` opt-in, Escape-at-floor `postMessage` return, and a hidden
frame's quiet news, across two distinct localhost ports."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import pytest
from interact_support import (
    append_carried_log_record,
    page_publisher,
    running_http_server,
    serving,
)
from playwright.sync_api import expect
from render_harness import PANEL, consume_browser_errors, leaf_page, ran_its_clock

from leaf.base import server as server_model
from leaf.log import event_log as events_model
from leaf.source.render_probes import wait_until_ready


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


def _parent_host_server(leaf_url: str):
    """Serve a cross-port parent dashboard framing `leaf_url`.

    `bootstrap.ts` strips the one-shot `?t=` handover key on first load after the server
    sets the partitioned auth cookie, so subsequent same-document `#thread=` updates use
    the token-stripped base URL.
    """
    parts = urlsplit(leaf_url)
    clean_query = urlencode(
        [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k != "t"]
    )
    base_url = urlunsplit((parts.scheme, parts.netloc, parts.path, clean_query, ""))
    leaf_origin = _origin(leaf_url)
    html = f"""<!doctype html>
<html>
<head>
<style>
  html, body {{ margin: 0; height: 100%; }}
  body {{ display: flex; flex-direction: column; }}
  #bar {{ padding: 8px; flex: none; }}
  #leaf {{ flex: 1; width: 100%; border: 0; }}
</style>
</head>
<body>
  <div id="bar"><button id="parent-btn" type="button">Parent control</button></div>
  <iframe id="leaf" src="{leaf_url}"></iframe>
  <script>
    window.__loads = 0;
    window.__messages = [];
    const frame = document.getElementById("leaf");
    const baseUrl = {base_url!r};
    const leafOrigin = {leaf_origin!r};
    window.sayHello = () => {{
      frame.contentWindow.postMessage({{ type: "leaf-embed", kind: "hello" }}, leafOrigin);
    }};
    frame.addEventListener("load", () => {{
      window.__loads += 1;
    }});
    window.addEventListener("message", (event) => {{
      if (event.data && event.data.type === "leaf-embed")
        window.__messages.push({{ origin: event.origin, data: event.data }});
    }});
    window.openThread = (id) => {{
      frame.src = baseUrl + "#thread=" + encodeURIComponent(id);
    }};
  </script>
</body>
</html>""".encode()

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(html)))
            self.end_headers()
            self.wfile.write(html)

        def log_message(self, format, *args):
            pass

    return ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def test_the_panel_s_rest_carries_between_pages_in_another_site_s_frame(browser, serve):
    """A harness's pane frames a page from another site, `localhost` beside the page's
    `127.0.0.1`, where a browser keeps only a cookie marked for that. A fold there
    stands on the next page the pane frames, on another port."""
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    for title, stands in (("First", "row"), ("Second", "mark")):
        url = serve(leaf_page(title, f"<h1>{title}</h1><p>Body.</p>", layout="column"))
        with running_http_server(_parent_host_server(url)) as host:
            page = context.new_page()
            page.goto(f"http://localhost:{host.server_port}/")
            framed = page.frame_locator("#leaf")
            expect(framed.locator(PANEL)).to_have_attribute("data-lf-rest", stands)
            if stands == "row":
                framed.get_by_role("heading", name=title).click()
                page.keyboard.press(".")
                expect(framed.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
            if browser.browser_type.name == "firefox":
                # Firefox logs each cookie it refuses, here the store's unmarked test.
                consume_browser_errors(page, "Cookie “lf-cookie-kept-")


def test_cross_port_embed_hash_routing_and_escape_ladder(browser, serve):
    """A cross-port parent switches threads via `#thread=<id>` without reloading the
    iframe or stealing parent focus, stays silent on floor Escape (and hides the `?` row)
    until the parent sends `hello`, and then receives `return` at the document floor."""
    leaf_url = serve(
        leaf_page(
            "Embedded threads",
            "<h1>Embedded threads</h1>"
            '<p id="p1">First paragraph with a thread to inspect.</p>'
            '<p id="p2">Second paragraph with a reply to open.</p>',
        ),
        anchored=[
            ("p1", "First paragraph"),
            ("p2", "Second paragraph"),
        ],
    )
    roots = [
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    t1, t2 = roots[0], roots[1]
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": t2,
            "revision": 1,
            "text": "Follow-up reply for hash routing.",
        },
    )
    r2 = reply["id"]
    leaf_origin = _origin(leaf_url)

    with running_http_server(_parent_host_server(leaf_url)) as host:
        parent_url = f"http://127.0.0.1:{host.server_port}/"
        assert _origin(parent_url) != leaf_origin

        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.goto(parent_url)
        page.wait_for_function("() => window.__loads === 1")
        frame_locator = page.frame_locator("#leaf")
        child = page.locator("#leaf").element_handle().content_frame()
        wait_until_ready(child)
        # A reload would lose it.
        child.evaluate("() => { window.sameDocument = true; }")

        # Parent holds focus; hash navigation opens thread `t1` with zero reload and
        # without stealing focus or mutating `location.search` (no `hello` required).
        parent_btn = page.locator("#parent-btn")
        parent_btn.click()
        expect(parent_btn).to_be_focused()
        child.wait_for_function("() => !document.hasFocus()")

        page.evaluate("id => window.openThread(id)", t1)
        expect(
            frame_locator.locator(f'.lf-margin-preview [data-lf-thread="{t1}"]')
        ).to_be_visible()
        assert child.evaluate("() => window.sameDocument") is True
        assert child.evaluate("() => location.search") == ""
        assert child.evaluate("() => location.hash") == f"#thread={t1}"
        expect(parent_btn).to_be_focused()
        assert child.evaluate("() => document.hasFocus()") is False

        # Switching to reply `r2` on thread `t2` reuses the live document with zero reload
        # and still leaves parent focus intact.
        page.evaluate("id => window.openThread(id)", r2)
        t2_card = frame_locator.locator(f'.lf-margin-preview [data-lf-thread="{t2}"]')
        expect(t2_card).to_be_visible()
        expect(t2_card.locator(f'[data-lf-message="{r2}"]')).to_be_visible()
        assert child.evaluate("() => window.sameDocument") is True
        assert child.evaluate("() => location.search") == ""
        assert child.evaluate("() => location.hash") == f"#thread={r2}"
        expect(parent_btn).to_be_focused()
        assert child.evaluate("() => document.hasFocus()") is False

        # Focus inside the iframe's open card: Escape closes the card first, lets go to
        # body without posting `return`, keeps `location.search` empty, and strips `#thread=`.
        t2_card.click()
        child.wait_for_function("() => document.hasFocus()")
        page.keyboard.press("Escape")
        expect(t2_card).to_have_count(0)
        child.wait_for_function("() => document.activeElement === document.body")
        assert child.evaluate("() => location.search") == ""
        assert child.evaluate("() => location.hash") == ""
        assert page.evaluate("() => window.__messages") == []

        # Before the parent sends `hello`, floor Escape posts nothing and `?` hides the row.
        page.keyboard.press("Escape")
        page.keyboard.press("?")
        ref = frame_locator.locator(".lf-command-reference")
        expect(ref).to_be_visible()
        expect(ref).not_to_contain_text("Return to containing page")
        page.keyboard.press("Escape")
        expect(ref).to_be_hidden()
        child.wait_for_function("() => document.activeElement === document.body")
        assert page.evaluate("() => window.__messages") == []

        # Once the parent opts in with `hello`, `?` shows the row and floor Escape posts `return`.
        # An open reference doesn't redraw when `hello` arrives, so wait for the frame to
        # receive `hello`. This listener registers after the bridge's, so it runs once the
        # bridge has handled the message.
        child.evaluate(
            """() => window.addEventListener("message", (event) => {
              if (event.data?.kind === "hello") window.__helloSeen = true;
            })"""
        )
        page.evaluate("() => window.sayHello()")
        child.wait_for_function("() => window.__helloSeen === true")
        page.keyboard.press("?")
        expect(ref).to_be_visible()
        expect(ref).to_contain_text("Return to containing page")
        page.keyboard.press("Escape")
        expect(ref).to_be_hidden()
        child.wait_for_function("() => document.activeElement === document.body")
        assert page.evaluate("() => window.__messages") == []

        page.keyboard.press("Escape")
        page.wait_for_function("() => window.__messages.length === 1")
        assert page.evaluate("() => window.__messages") == [
            {"origin": leaf_origin, "data": {"type": "leaf-embed", "kind": "return"}}
        ]
        assert child.evaluate("() => window.sameDocument") is True


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_fleet_focus_surface_tracks_clicks_and_keys_across_engines(
    engine, request, serve
):
    """`<lf-fleet>` shifts its focus surface and keeps `<lf-leaf-icon>` in sync
    when clicking into a cross-port framed page (from unfocused body or a hub control),
    clicking back to a non-focusable document area or hub control, pressing Enter into
    the frame, and pressing Escape to return."""
    child_url = serve(
        leaf_page(
            "Framed child",
            "<h1>Framed child</h1><p id='child-copy'>Click target inside the frame.</p>",
        ),
        token=server_model.host_key(),
    )
    child_port = urlsplit(child_url).port
    assert child_port is not None
    serving(serve.page_dir, child_port)
    page_publisher(serve.page_dir, "fixture-server").refresh()

    fleet_html = (
        '<!doctype html><html lang="en"><head>'
        '<meta charset="utf-8"><title>Fleet Focus</title></head><body>'
        '<main class="layout-full">'
        '<p id="outside">Outside fleet copy</p>'
        '<lf-fleet id="f"><lf-leaf-icon id="t"></lf-leaf-icon></lf-fleet>'
        "</main></body></html>"
    )
    fleet_url = serve(
        fleet_html,
        packages=["ui", "fleet"],
        reading=False,
        token=server_model.host_key(),
    )

    browser = request.getfixturevalue(engine)
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    page.goto(fleet_url)
    wait_until_ready(page)

    fleet = page.locator("lf-fleet")
    leaf_btn = page.locator(".lf-fp-leaf")
    outside = page.locator("#outside")
    frame_el = page.locator('lf-fleet iframe[data-lf-active="1"]')
    expect(frame_el).to_be_visible()
    child = frame_el.element_handle().content_frame()
    wait_until_ready(child)

    frame_box = frame_el.bounding_box()
    head_box = page.locator("lf-fleet .lf-fleet-total").bounding_box()
    assert frame_box is not None and head_box is not None

    # Clicking straight into the framed page from an unfocused `document.body` (no
    # `focusout`) shifts focus through `dom/focus.ts`'s `window` `blur` listener. Fleet
    # takes focus as the page arrives, so a press on the page's own words lets go of it.
    expect(page.locator("lf-fleet .lf-fleet-shell")).to_be_focused()
    outside.click()
    page.wait_for_function("() => document.activeElement === document.body")
    page.mouse.click(frame_box["x"] + 200, frame_box["y"] + 200)
    expect(fleet).to_have_attribute("data-lf-focus-surface", "page")
    expect(leaf_btn).to_have_attribute("data-lf-unfocused", "")

    # Clicking back onto non-focusable document text restores hub focus and clears
    # `data-lf-unfocused`.
    outside.click()
    expect(fleet).to_have_attribute("data-lf-focus-surface", "hub")
    expect(leaf_btn).not_to_have_attribute("data-lf-unfocused", "")
    page.wait_for_function("() => document.activeElement === document.body")

    # Clicking a hub rail area focuses the hub shell; clicking into the framed page from
    # a focused hub control shifts both the focus surface and `<lf-leaf-icon>`.
    page.mouse.click(head_box["x"] + 4, head_box["y"] + 4)
    expect(fleet).to_have_attribute("data-lf-focus-surface", "hub")
    expect(leaf_btn).not_to_have_attribute("data-lf-unfocused", "")
    page.mouse.click(frame_box["x"] + 200, frame_box["y"] + 200)
    expect(fleet).to_have_attribute("data-lf-focus-surface", "page")
    expect(leaf_btn).to_have_attribute("data-lf-unfocused", "")

    # Return to hub, then Enter moves real focus into the framed page (including Firefox,
    # where cross-origin `iframe.focus()` during a keydown task retries on the next task).
    page.mouse.click(head_box["x"] + 4, head_box["y"] + 4)
    expect(fleet).to_have_attribute("data-lf-focus-surface", "hub")
    page.keyboard.press("Enter")
    expect(fleet).to_have_attribute("data-lf-focus-surface", "page")
    expect(leaf_btn).to_have_attribute("data-lf-unfocused", "")
    page.wait_for_function("() => document.activeElement?.localName === 'iframe'")

    # Escape at the framed page's floor returns focus to the hub via `leaf-embed`.
    child.wait_for_function("() => document.hasFocus()")
    page.keyboard.press("Escape")
    expect(fleet).to_have_attribute("data-lf-focus-surface", "hub")
    expect(leaf_btn).not_to_have_attribute("data-lf-unfocused", "")


# Counts, in each document, the news streams and the state reads it asks.
COUNT_ASKS = """
window.__asked = {news: 0, state: 0};
const nativeFetch = window.fetch.bind(window);
window.fetch = (...args) => {
  const url = String(args[0] instanceof Request ? args[0].url : args[0]);
  const kind = ["news", "state"].find((name) => url.includes(`api/${name}`));
  if (kind) window.__asked[kind] += 1;
  return nativeFetch(...args);
};
"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_page_in_a_hidden_frame_asks_nothing_until_its_page_changes(
    engine, request, serve
):
    """A host that keeps several pages loaded, as Fleet does, hides all but one. A
    hidden page still reads as visible, so it keeps its news stream, which asks nothing
    while the page stands and brings a change at once."""
    leaf_url = serve(leaf_page("Kept page", "<h1>Kept page</h1>"))
    with running_http_server(_parent_host_server(leaf_url)) as host:
        page = request.getfixturevalue(engine).new_page()
        page.add_init_script(COUNT_ASKS)
        # Fleet is a page under the machine's key, so the browser holds the key's
        # cookie before it frames another page; WebKit sets none from a frame.
        page.goto(leaf_url)
        wait_until_ready(page)
        page.goto(f"http://127.0.0.1:{host.server_port}/")
        frame = page.locator("#leaf")
        child = frame.element_handle().content_frame()
        wait_until_ready(child)
        child.wait_for_function("() => window.__asked.news === 1")

        frame.evaluate("frame => { frame.style.display = 'none'; }")
        hidden = child.evaluate("window.__asked")
        # A round of the page's clock, which asks for nothing a page that stands needs.
        ran_its_clock(child)
        assert child.evaluate("document.visibilityState") == "visible"
        assert child.evaluate("window.__asked") == hidden
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "While away."},
        )
        # A hidden frame runs no animation frames in Chromium or Firefox, which a
        # wait polls on by default.
        child.wait_for_function(
            "hidden => window.__asked.state > hidden.state", arg=hidden, polling=50
        )
        assert child.evaluate("window.__asked.news") == 1
