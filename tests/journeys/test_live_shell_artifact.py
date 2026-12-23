"""Published documents and modules retain their complete captured revision."""

import json
import re
import subprocess
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import pytest
from interact_support import WIDGET_FIXTURES
from interact_support import append_carried_log_record as append_event
from playwright.sync_api import expect
from render_harness import leaf_page, open_page

from leaf.base.files import revision_path
from leaf.pages.hosting import TemporaryPageServer
from leaf.records.revisioning import activate_source
from leaf.source.render_probes import wait_until_ready
from leaf.source.revision_artifact import resource_type
from leaf_website.live_shell import write_live_shell

BUNDLER = Path(__file__).parents[2] / "worker" / "bundle-runtime.mjs"


@pytest.mark.parametrize("bundled", [False, True])
def test_a_browser_executes_the_published_capture_with_live_api_routes(
    page_dir, tmp_path, browser, bundled
):
    authored = page_dir / "page"
    (authored / "nested").mkdir(parents=True)
    (authored / "widgets").mkdir()
    (authored / "widgets" / "lf-options.js").write_text(
        (WIDGET_FIXTURES / "self-addressed-options.js").read_text()
    )
    (authored / "app.js").write_text(
        'import { value } from "./nested/value.js"; '
        'import { moduleUrl, prose } from "./widgets/lf-options.js"; '
        "const say = (id, text) => { const out = document.getElementById(id); "
        "if (out.textContent !== text) out.textContent = text; }; "
        'document.querySelector("#read").addEventListener("click", () => { '
        'say("result", value); '
        'say("module", `${window.widgetLoads}: ${prose}: ${moduleUrl}`); });'
    )
    (authored / "nested" / "value.js").write_text('export const value = "Captured";')
    (authored / "style.css").write_text('@import "./nested/theme.css";')
    (authored / "nested" / "theme.css").write_text("#result { color: rgb(1, 2, 3); }")
    source = leaf_page(
        "Published module",
        '<lf-group id="study" label="Published module"><h1 id="study-h">Published module</h1>'
        '<button id="read" type="button">Read captured value</button>'
        '<output id="result">Waiting</output><output id="module">Waiting</output>'
        '<lf-options id="choice"><lf-option id="only">Only choice</lf-option>'
        "</lf-options></lf-group>",
        head='<script type="module" src="./page/app.js"></script>'
        '<link rel="stylesheet" href="./page/style.css">',
    )
    (page_dir / "index.html").write_text(source)
    activation = activate_source(page_dir)
    assert activation.error is None, activation.error
    append_event(
        page_dir,
        {
            "kind": "version",
            "author": "agent",
            "version": 1,
            "revision": activation.revision,
            "text": "Published",
        },
    )
    destination = tmp_path / "public"
    with TemporaryPageServer(page_dir) as server, browser.new_context() as context:
        write_live_shell(
            page_dir,
            destination,
            server_id=server.httpd.server_id,
        )
        assert activation.revision is not None
        root = "/revisions/" + revision_path(page_dir, activation.revision).stem
        if bundled:
            subprocess.run(
                [
                    "node",
                    "--input-type=module",
                    "-e",
                    (
                        f"import {{ bundleLayer }} from {json.dumps(BUNDLER.as_uri())}; "
                        "await bundleLayer(process.argv[1], process.argv[2]);"
                    ),
                    str(destination / root.lstrip("/")),
                    root,
                ],
                check=True,
            )
        # The API stays live, while the static host is only allowed to read the
        # materialized public tree. It cannot silently use the server's asset route.
        assert context.request.get(server.url).ok
        (authored / "nested" / "value.js").write_text('export const value = "Later";')
        loaded = []

        def public_files(route):
            path = urlsplit(route.request.url).path
            if path.startswith("/api/"):
                route.continue_()
                return
            loaded.append(path)
            file = destination / path.lstrip("/")
            assert file.is_file(), f"missing published resource: {path}"
            route.fulfill(body=file.read_bytes(), content_type=resource_type(path))

        context.route(server.origin + "/**", public_files)
        page = open_page(
            browser,
            server.origin + "/versions/v1.html",
            context=context,
            pin=True,
        )
        button = page.get_by_role("button", name="Read captured value")
        button.click()
        expect(page.locator("#result")).to_have_text("Captured")
        expect(page.locator("#result")).to_have_css("color", "rgb(1, 2, 3)")
        page.keyboard.press("Tab")
        page.keyboard.press("Shift+Tab")
        expect(button).to_be_focused()
        page.keyboard.press("Enter")
        expect(page.locator("#result")).to_have_text("Captured")
        expect(page.locator("#module")).to_have_text(
            f"1: import.meta.url: {server.origin}{root}/page/widgets/lf-options.js"
        )
        assert root + "/widgets/lf-options.js" in loaded
        assert root + "/page/widgets/lf-options.js" in loaded
        assert root + "/page/nested/value.js" in loaded
        assert root + "/page/nested/theme.css" in loaded
        # A layer module named by its rooted path, from a document a directory below
        # the page root, is the revision's: the instance the runtime itself imported.
        # The path is what the import map answers, so the test hands it in as data.
        assert page.evaluate(
            """async ([root, rooted]) =>
              (await import(rooted)) === (await import(root + rooted))""",
            [root, "/runtime/widget-api.js"],
        )


@pytest.fixture
def published(page_dir, tmp_path, request):
    """Publishes a page holding `body`, and gives a browser page that asks for its files
    as they are published, the address of its first version, and a context in which the
    runtime's entry module waits. The engine is Chromium unless a test names another."""
    browser = request.getfixturevalue(getattr(request, "param", "browser"))
    with (
        TemporaryPageServer(page_dir) as server,
        browser.new_context(viewport={"width": 390, "height": 700}) as context,
    ):

        def publish(body):
            (page_dir / "index.html").write_text(leaf_page("Arriving", body))
            activation = activate_source(page_dir)
            assert activation.error is None, activation.error
            append_event(
                page_dir,
                {
                    "kind": "version",
                    "author": "agent",
                    "version": 1,
                    "revision": activation.revision,
                    "text": "Published",
                },
            )
            destination = tmp_path / "public"
            write_live_shell(page_dir, destination, server_id=server.httpd.server_id)
            (destination / "_leaf").mkdir()
            (destination / "_leaf" / "site.json").write_text(
                json.dumps({"pages": {"/": {"assets": ""}}})
            )
            subprocess.run(["node", BUNDLER, destination], check=True)
            assert context.request.get(server.url).ok

            waiting: list | None = None

            def answer(route):
                path = urlsplit(route.request.url).path
                body = (destination / path.lstrip("/")).read_bytes()
                # WebKit warns of a preload the page takes seconds to use, as on a
                # loaded machine.
                body = re.sub(rb'<link rel="preload" as="fetch"[^>]*>', b"", body)
                route.fulfill(body=body, content_type=resource_type(path))

            def public_files(route):
                path = urlsplit(route.request.url).path
                if path.startswith("/api/"):
                    route.continue_()
                elif waiting is not None and path.endswith("/leaf.js"):
                    waiting.append(route)
                else:
                    answer(route)

            @contextmanager
            def before_the_runtime():
                nonlocal waiting
                waiting = []
                yield
                held, waiting = waiting, None
                for route in held:
                    answer(route)

            context.route(server.origin + "/**", public_files)
            return (
                context.new_page(),
                server.origin + "/versions/v1.html",
                before_the_runtime,
            )

        yield publish


def test_a_published_page_reads_before_its_runtime_loads(published):
    """A visitor on a slow connection reads the page while the runtime is on its way,
    and the runtime's own drawing then takes its place."""
    page, url, before_the_runtime = published(
        '<h1>Arriving</h1><p>Words to read. <a href="#more">More</a></p>'
        '<p><label>Town <input id="town"></label></p>'
        '<h2 id="more">More</h2>'
        "<script>window.ran = (window.ran ?? 0) + 1;</script>"
    )
    with before_the_runtime():
        page.goto(url, wait_until="commit")
        expect(page.get_by_text("Words to read.")).to_be_visible()
        page.get_by_role("link", name="More").click()
        expect(page).to_have_url(url + "#more")
        expect(page.locator("#town")).to_be_disabled()
        assert page.evaluate("() => window.ran") is None
    wait_until_ready(page)
    expect(page.get_by_text("Words to read.")).to_have_count(1)
    page.locator("#town").fill("Leeds")
    assert page.evaluate("() => window.ran") == 1


LONG = "".join(f'<p id="p{n}">Paragraph {n} says a little.</p>' for n in range(40))


@pytest.mark.parametrize(
    "published", ["browser", "firefox_browser", "webkit_browser"], indirect=True
)
def test_the_runtime_leaves_a_reader_where_they_were(published):
    """A reader scrolls, opens a disclosure and selects words before the runtime loads.
    Its drawing keeps all three, though a sample above them draws only once its code
    arrives, and the words end in code, which the page also holds in a code block."""
    page, url, before_the_runtime = published(
        '<h1>Arriving</h1><lf-tabs id="views">'
        '<lf-tab id="one" label="One"><p>First view.</p></lf-tab>'
        '<lf-tab id="two" label="Two"><p>Second view.</p></lf-tab></lf-tabs>'
        '<details id="aside"><summary>Aside</summary><p>Within.</p></details>'
        '<div id="box" style="height: 60px; overflow: auto">'
        '<p style="height: 300px">Boxed.</p></div>'
        "<pre><code>leaf serve</code></pre>"
        '<lf-sample id="shown" label="A sample"><template id="held" data-sample>'
        "<h1>Sample</h1><p>Shown.</p></template></lf-sample>"
        + LONG.replace("Paragraph 20", "See <code>leaf wait</code>, which")
        + '<p><a id="link" href="#aside">Jump</a></p>'
    )
    top = "() => document.getElementById('p20').getBoundingClientRect().top"
    with before_the_runtime():
        page.goto(url, wait_until="commit")
        expect(page.get_by_text("First view.")).to_be_visible()
        expect(page.get_by_text("Second view.")).to_be_hidden()
        page.get_by_text("Aside").click()
        page.evaluate(
            """() => {
              document.querySelector("#box").scrollTop = 40;
              document.querySelector("#link").focus({ preventScroll: true });
            }"""
        )
        page.locator("#p20").evaluate(
            """node => {
              scrollBy(0, node.getBoundingClientRect().top - 150);
              const code = node.querySelector("code").firstChild;
              getSelection().setBaseAndExtent(node.firstChild, 0, code, 4);
            }"""
        )
        assert page.evaluate("() => String(getSelection())") == "See leaf"
        before = page.evaluate(top)
        shown = page.locator("#shown").evaluate("node => node.offsetHeight")
    wait_until_ready(page)
    assert page.locator("#shown").evaluate("node => node.offsetHeight") > shown
    assert abs(page.evaluate(top) - before) <= 1
    assert page.evaluate("() => String(getSelection())") == "See leaf"
    expect(page.locator("#aside")).to_have_js_property("open", True)
    expect(page.locator("#box")).to_have_js_property("scrollTop", 40)
    expect(page.locator("#link")).to_be_focused()


@pytest.mark.parametrize(
    "published", ["browser", "firefox_browser", "webkit_browser"], indirect=True
)
def test_the_runtime_keeps_everything_a_reader_selected(published):
    """A reader selects the whole page before the runtime loads, a widget's words
    included, which the runtime draws another way."""
    page, url, before_the_runtime = published(
        '<h1>Arriving</h1><lf-group id="ask"><h2>Which?</h2>'
        '<lf-options id="pick"><lf-option id="a">First</lf-option>'
        '<lf-option id="b">Second</lf-option></lf-options></lf-group>' + LONG
    )
    with before_the_runtime():
        page.goto(url, wait_until="commit")
        expect(page.locator("#p20")).to_be_visible()
        page.keyboard.press("ControlOrMeta+a")
    wait_until_ready(page)
    selected = page.evaluate("() => String(getSelection())")
    assert "Arriving" in selected
    assert page.locator("#p20").text_content() in selected


@pytest.mark.parametrize(
    "published", ["browser", "firefox_browser", "webkit_browser"], indirect=True
)
def test_a_reload_before_the_runtime_loads_keeps_the_readers_new_place(published):
    """A reader reloads, moves on in the first words and reloads again: the page shows
    where they moved to, not where the runtime last recorded them."""
    page, url, before_the_runtime = published("<h1>Arriving</h1>" + LONG)
    top = "() => document.getElementById('p20').getBoundingClientRect().top"
    page.goto(url)
    wait_until_ready(page)
    page.mouse.move(200, 200)
    page.mouse.wheel(0, 200)
    page.wait_for_function("() => scrollY > 0")
    with before_the_runtime():
        page.reload(wait_until="commit")
        expect(page.locator("#p20")).to_be_attached()
        page.mouse.wheel(0, 1)
        page.evaluate("() => document.getElementById('p20').scrollIntoView()")
        before = page.evaluate(top)
        page.reload(wait_until="commit")
        expect(page.locator("#p20")).to_be_attached()
    wait_until_ready(page)
    assert abs(page.evaluate(top) - before) <= 1


@pytest.mark.parametrize("width", [390, 1280])
def test_the_page_stands_where_its_first_words_stood(published, width):
    """The words shown before the runtime loads take the columns and rooms the page
    then draws them in."""
    page, url, before_the_runtime = published(
        '<h1>Arriving</h1><p>Words to <a href="https://example.com/">read</a>.</p>'
        "<section><h2>Costs</h2><p>In pounds.</p>"
        '<table data-width="available"><tr><td>Seeds<td>12</table></section>'
        '<lf-tabs id="views"><lf-tab id="one" label="One"><p>First view.</p></lf-tab>'
        '<lf-tab id="two" label="Two"><p>Second view.</p></lf-tab></lf-tabs>'
        "<p>Last words.</p>"
    )
    page.set_viewport_size({"width": width, "height": 700})
    boxes = """() => [...document.querySelectorAll("main, main :is(h1, h2, p, a, td)")]
        .map(node => node.getBoundingClientRect()).filter(box => box.height)
        .map(({ x, y, width }) => [x, y, width].map(Math.round))"""
    with before_the_runtime():
        page.goto(url, wait_until="commit")
        expect(page.get_by_text("Last words.")).to_be_visible()
        page.wait_for_function(
            "() => [...document.querySelectorAll('link[rel=stylesheet]')]"
            ".every(link => link.sheet)"
        )
        first = page.evaluate(boxes)
    wait_until_ready(page)
    assert page.evaluate(boxes) == first


@pytest.mark.parametrize(
    "published", ["browser", "firefox_browser", "webkit_browser"], indirect=True
)
@pytest.mark.parametrize("moves", [False, True])
def test_a_published_page_lands_on_its_fragment_before_its_runtime_loads(
    published, moves
):
    """An address naming a section shows it at once, and the runtime's arrival pulls no
    reader back who has since moved on."""
    page, url, before_the_runtime = published("<h1>Arriving</h1>" + LONG)
    with before_the_runtime():
        page.goto(url + "#p20", wait_until="commit")
        expect(page.locator("#p20")).to_be_in_viewport()
        if moves:
            page.mouse.move(100, 300)
            landed = page.evaluate("scrollY")
            page.mouse.wheel(0, -1000)
            page.wait_for_function(
                "to => Math.abs(scrollY - to) <= 1", arg=max(0, landed - 1000)
            )
            expect(page.locator("#p20")).not_to_be_in_viewport()
        at = page.evaluate("scrollY")
    wait_until_ready(page)
    assert abs(page.evaluate("scrollY") - at) <= 1
