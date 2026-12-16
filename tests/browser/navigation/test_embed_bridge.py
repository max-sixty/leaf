"""Cross-port embed primitives: zero-reload `#thread=<id>` hash routing without stealing
parent focus, host `hello` opt-in, Escape-at-floor `postMessage` return, and `m`/`Shift+m`
On Me empty and boundary `postMessage` handoff across two distinct localhost ports."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from interact_support import append_carried_log_record, running_http_server
from playwright.sync_api import expect
from render_harness import expect_panel_says, leaf_page

from leaf.log import event_log as events_model
from leaf.source.render_checks import wait_until_ready


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


def _parent_host_server(leaf_url: str, *, auto_hello: bool = False):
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
      if ({str(auto_hello).lower()}) window.sayHello();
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
        assert page.evaluate("() => window.__loads") == 1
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
        assert page.evaluate("() => window.__loads") == 1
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
        page.evaluate("() => window.sayHello()")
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
        assert page.evaluate("() => window.__loads") == 1


def test_cross_port_embed_on_me_boundary_and_empty_handoff(browser, serve):
    """In a connected cross-port iframe, `m` and `Shift+m` post boundary messages when
    wrapping past either end of On Me (still letting local wrap proceed) and empty
    messages when On Me has zero waiting items."""
    leaf_url = serve(
        leaf_page(
            "Embedded obligations",
            "<h1>Embedded obligations</h1>"
            '<lf-group id="ask-1" label="First choice">'
            "<h2>First choice</h2>"
            '<lf-options id="opt-1">'
            '<lf-option id="opt-1-a">Alpha</lf-option>'
            '<lf-option id="opt-1-b">Beta</lf-option>'
            "</lf-options></lf-group>"
            '<lf-group id="ask-2" label="Second choice">'
            "<h2>Second choice</h2>"
            '<lf-options id="opt-2">'
            '<lf-option id="opt-2-a">Gamma</lf-option>'
            '<lf-option id="opt-2-b">Delta</lf-option>'
            "</lf-options></lf-group>",
        )
    )
    leaf_origin = _origin(leaf_url)

    with running_http_server(_parent_host_server(leaf_url, auto_hello=True)) as host:
        parent_url = f"http://127.0.0.1:{host.server_port}/"
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        page.goto(parent_url)
        page.wait_for_function("() => window.__loads === 1")
        frame_locator = page.frame_locator("#leaf")
        child = page.locator("#leaf").element_handle().content_frame()
        wait_until_ready(child)

        # Enter the iframe and land on the first obligation (not a boundary).
        frame_locator.locator("h1").click()
        child.wait_for_function("() => document.hasFocus()")
        page.keyboard.press("m")
        expect(frame_locator.locator("#ask-1")).to_be_focused()
        assert page.evaluate("() => window.__messages") == []

        # Backward from first obligation posts `boundary` dir -1 and still wraps locally.
        page.keyboard.press("Shift+m")
        expect(frame_locator.locator("#ask-2")).to_be_focused()
        page.wait_for_function("() => window.__messages.length === 1")
        assert page.evaluate("() => window.__messages.at(-1)") == {
            "origin": leaf_origin,
            "data": {
                "type": "leaf-embed",
                "kind": "on-me",
                "reason": "boundary",
                "dir": -1,
            },
        }

        # Forward from last obligation posts `boundary` dir 1 and still wraps locally.
        page.keyboard.press("m")
        expect(frame_locator.locator("#ask-1")).to_be_focused()
        page.wait_for_function("() => window.__messages.length === 2")
        assert page.evaluate("() => window.__messages.at(-1)") == {
            "origin": leaf_origin,
            "data": {
                "type": "leaf-embed",
                "kind": "on-me",
                "reason": "boundary",
                "dir": 1,
            },
        }

        # Stepping from first to second (within bounds) posts nothing.
        page.keyboard.press("m")
        expect(frame_locator.locator("#ask-2")).to_be_focused()
        assert page.evaluate("() => window.__messages.length") == 2

        # Answer both obligations so On Me reaches zero while `phase === "ready"`.
        for expected_next in ("#ask-1", None):
            applied = child.evaluate(
                "() => Number(document.body.dataset.lfApplied || 0)"
            )
            page.keyboard.press("1")
            child.wait_for_function(
                "prev => Number(document.body.dataset.lfApplied || 0) > prev",
                arg=applied,
            )
            if expected_next is not None:
                page.keyboard.press("m")
                expect(frame_locator.locator(expected_next)).to_be_focused()

        # Now On Me is empty: `m` and `Shift+m` show local notice and post `empty`.
        page.evaluate("() => { window.__messages.length = 0; }")
        page.keyboard.press("m")
        expect_panel_says(child, "Nothing waiting on me")
        page.wait_for_function("() => window.__messages.length === 1")
        assert page.evaluate("() => window.__messages.at(-1)") == {
            "origin": leaf_origin,
            "data": {
                "type": "leaf-embed",
                "kind": "on-me",
                "reason": "empty",
                "dir": 1,
            },
        }

        page.keyboard.press("Shift+m")
        page.wait_for_function("() => window.__messages.length === 2")
        assert page.evaluate("() => window.__messages.at(-1)") == {
            "origin": leaf_origin,
            "data": {
                "type": "leaf-embed",
                "kind": "on-me",
                "reason": "empty",
                "dir": -1,
            },
        }
