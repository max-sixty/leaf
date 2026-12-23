"""What a live revision's patch changes: the markup and words it rewrote, the nodes,
widgets and editors it keeps, and the markup it releases."""

import re
from datetime import UTC, datetime, timedelta

import pytest
from in_page import projection_revision_patches, widget_verbs
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import LIVE_V1, LIVE_V2, LIVE_V3, live_url
from render_harness import (
    consume_browser_errors,
    expect_questions_answered,
    hold_routes,
    leaf_page,
    open_latest_by_keys,
    open_page,
    panel_field,
    panel_menu,
    panel_settled,
    panel_view,
    round_trip,
    scroll_settled,
    stamp_page,
    told,
    wait_for_revision,
    wait_until_ready,
    write,
)

from leaf.source.render_probes import rendered
from leaf_dev.browser import devtools
from leaf_dev.in_page import clock

pytestmark = pytest.mark.shifts_unsurveyed


def paused_after_a_tick(page):
    """Pause the page's time just after its shared clock ticks (host/state-feed.js),
    which waits 2 s of that time before its next tick. The page's context installed the
    clock before the page loaded, so every timer the page sets waits on it."""
    page.clock.pause_at(datetime.now(UTC) + timedelta(seconds=1))
    clock.await_tick(page)
    for _ in range(60):
        if clock.has_ticked(page):
            return
        page.clock.run_for(50)
    raise AssertionError("the page's clock never ticked")


def before_the_next_tick(page, done):
    """Whether `done()` comes to hold as the paused page's time runs on, 50 ms at a
    time, for 1.5 s: short of the clock's next tick, when `paused_after_a_tick` paused
    it. The page's time then runs as the browser's again."""
    try:
        for _ in range(30):
            if done():
                return True
            page.clock.run_for(50)
        return done()
    finally:
        page.clock.resume()


def test_a_revision_leaves_root_attributes_it_does_not_change_untouched(browser, serve):
    """A revision writes on `html` and `body` only what its author changed there.

    One that changes only the page's words writes to neither and keeps what a script
    set; an empty custom property reads back as "" and stays declared. One that rewrites
    `<body>`'s `style` puts the author's text in, with its empty custom properties, its
    `var()` shorthand and an unclosed `calc(`, beside the properties a script set."""
    empty = '<body class="live-second" data-live-body="second" style="--live-body: 2'
    page = open_page(
        browser, live_url(serve(LIVE_V2.replace(empty, f"{empty}; --live-empty: ")))
    )
    page.evaluate("document.body.style.borderTop = '2px solid var(--lf-ink)'")
    page.evaluate(
        """() => {
          window.__lfRootWrites = [];
          new MutationObserver((records) => {
            for (const r of records)
              if (!r.attributeName.startsWith("data-lf-"))
                window.__lfRootWrites.push(
                  `${r.target.localName} ${r.attributeName} ${r.oldValue}`,
                );
          }).observe(document.documentElement, { attributes: true, attributeOldValue: true });
        }"""
    )
    page.evaluate(
        """() => new MutationObserver((records) => {
          for (const r of records)
            if (["class", "style", "data-live-body"].includes(r.attributeName))
              window.__lfRootWrites.push(`body ${r.attributeName} ${r.oldValue}`);
        }).observe(document.body, { attributes: true, attributeOldValue: true })"""
    )
    (serve.page_dir / "index.html").write_text(
        LIVE_V2.replace(
            "<title>Live second</title>", "<title>Live again</title>"
        ).replace(empty, f"{empty}; --live-empty: ")
    )
    told(page)
    expect(page).to_have_title("Live again")
    assert page.evaluate("window.__lfRootWrites") == []
    assert page.evaluate("[...document.body.style].includes('--live-empty')")
    assert page.evaluate("getComputedStyle(document.body).borderTopWidth") == "2px"

    # A revision rewriting `body`'s authored `style` replaces the attribute cleanly.
    (serve.page_dir / "index.html").write_text(
        LIVE_V2.replace(
            "<title>Live second</title>", "<title>Live more</title>"
        ).replace(
            empty,
            f"{empty}; --live-empty: ; --live-added: ; outline: 5px dashed var(--lf-ink);"
            " min-width: calc(1px + 1px",
        )
    )
    told(page)
    expect(page).to_have_title("Live more")
    assert page.evaluate("[...document.body.style].includes('--live-added')")
    assert page.evaluate("getComputedStyle(document.body).outlineWidth") == "5px"
    assert page.evaluate("getComputedStyle(document.body).minWidth") == "2px"


def test_a_revision_that_changes_lang_or_dir_keeps_it(browser, serve):
    """A revision that changes or removes the page's authored `lang` or `dir` keeps
    what it wrote through the revisions after it, each of which draws the document
    again: a removed one stays removed, rather than coming back as the value the page
    was delivered with, and `dir="auto"` stands as written."""

    def page_with(title, attributes):
        doc = leaf_page(title, f'<h1 id="title">{title}</h1>')
        return doc.replace('<html lang="en">', f"<html {attributes}>")

    def publish(title, attributes):
        (serve.page_dir / "index.html").write_text(page_with(title, attributes))
        told(page)
        expect(page).to_have_title(title)

    page = open_page(
        browser, live_url(serve(page_with("First", 'lang="ar" dir="rtl"')))
    )
    root = page.locator("html")
    for title, attributes, lang, dir in [
        ("Second", 'lang="en" dir="ltr"', "en", "ltr"),
        ("Third", 'lang="en" dir="ltr" class="later"', "en", "ltr"),
        ("Fourth", 'lang="en"', "en", None),
        ("Fifth", "", None, None),
        ("Sixth", 'lang="fr" dir="auto"', "fr", "auto"),
        ("Seventh", 'dir="auto"', None, "auto"),
    ]:
        publish(title, attributes)
        for name, value in (("lang", lang), ("dir", dir)):
            if value is None:
                expect(root).not_to_have_attribute(name, re.compile(".*"))
            else:
                expect(root).to_have_attribute(name, value)


ROOTS = """() => [document.documentElement, document.body].map((root) => ({
  class: [...root.classList].filter((name) => name !== "from-script").join(" "),
  script: root.classList.contains("from-script"),
  view: root.getAttribute("data-view"),
}))"""


def test_a_revision_keeps_what_a_script_changed_on_the_roots(browser, serve):
    """A page script may take an authored class off `html` or `body`, or change an
    authored attribute, as a view switch does. A revision that leaves those as written
    leaves the script's change standing, however the author spaces the class list, and
    one that changes them takes the author's."""

    def revision(title, words, attributes):
        doc = leaf_page(title, f'<h1 id="title">Release</h1><p id="plan">{words}</p>')
        assert doc.count("<body>") == 1 and doc.count("<html") == 1
        return doc.replace("<html", f"<html {attributes}").replace(
            "<body>", f"<body {attributes}>"
        )

    def publish(title, words, attributes):
        (serve.page_dir / "index.html").write_text(revision(title, words, attributes))
        told(page)
        expect(page).to_have_title(title)
        expect(page.locator("#plan")).to_have_text(words)

    written = 'class="compact  wide" data-view="summary"'
    page = open_page(
        browser, live_url(serve(revision("First", "Ship Monday.", written)))
    )
    page.evaluate("""() => {
      for (const root of [document.documentElement, document.body]) {
        root.classList.remove("compact");
        root.classList.add("from-script");
        root.dataset.view = "full";
      }
    }""")
    kept = {"class": "wide", "script": True, "view": "full"}
    publish("Second", "Ship Tuesday.", written)
    assert page.evaluate(ROOTS) == [kept, kept]
    publish(
        "Third",
        "Ship Wednesday.",
        'class="compact\n  wide\n  tall" data-view="summary"',
    )
    taller = kept | {"class": "wide tall"}
    assert page.evaluate(ROOTS) == [taller, taller]
    publish("Fourth", "Ship Thursday.", 'class="" data-view="detail"')
    bare = {"class": "", "script": True, "view": "detail"}
    assert page.evaluate(ROOTS) == [bare, bare]
    publish("Fifth", "Ship Friday.", 'class="compact"')
    again = {"class": "compact", "script": True, "view": None}
    assert page.evaluate(ROOTS) == [again, again]


def test_a_section_an_author_names_keeps_what_the_page_s_script_drew(browser, serve):
    """A page's script holds the elements it found as it started. An author who names a
    section, and adds one above it, in a later save leaves those elements in place, so
    the script's sums still stand and still answer the user."""
    script = """<script>
      const hours = document.getElementById("hours");
      const total = document.getElementById("total");
      const draw = () => {
        total.textContent = "$" + hours.value / 2;
      };
      hours.addEventListener("input", draw);
      draw();
    </script>"""

    def revision(opening, words):
        doc = leaf_page(
            "Cost",
            f"""<h1 id="title">Cost</h1>{opening}<h2>{words}</h2>
              <label>Hours <input id="hours" type="number" value="420"></label>
              <output id="total"></output></section>""",
        )
        assert doc.count("</body>") == 1
        return doc.replace("</body>", f"{script}</body>")

    page = open_page(browser, live_url(serve(revision("<section>", "Work it out"))))
    expect(page.locator("#total")).to_have_text("$210")
    (serve.page_dir / "index.html").write_text(
        revision(
            '<section id="short"><p>Go.</p></section><section id="sums">', "The sums"
        )
    )
    told(page)
    expect(page.locator("#sums h2")).to_have_text("The sums")
    expect(page.locator("#total")).to_have_text("$210")
    page.locator("#hours").fill("500")
    expect(page.locator("#total")).to_have_text("$250")


def test_a_revision_updates_body_siblings_and_keeps_the_users_header_editor(
    browser, serve
):
    """Header, nav and footer participate in the same revision as main, and keep the
    first Tab stop ahead of Leaf's chrome. The retained body and chrome keep the
    user's input, current location and runtime state."""
    first = leaf_page(
        "Sibling first", '<h1 id="title">Release</h1><p id="plan">Ship Monday.</p>'
    )
    first = first.replace(
        "<body>",
        '<body class="before"><header id="masthead"><label>Name <input id="name" value="Max"></label><nav id="routes"><a href="#plan">Plan</a></nav></header>',
    )
    first = first.replace(
        "</body>",
        '<footer id="site-footer"><p id="site-note">First footer.</p></footer></body>',
    )
    page = open_page(browser, live_url(serve(first)))
    expect(page.get_by_role("banner")).to_have_count(1)
    expect(page.get_by_role("contentinfo")).to_have_count(1)
    page.keyboard.press("Tab")
    expect(page.locator("#name")).to_be_focused()
    page.locator("#name").fill("Maximilian")
    page.evaluate("window.heldChrome = document.querySelector('body > div.lf-chrome')")
    origin = page.evaluate("performance.timeOrigin")
    second = (
        first.replace("Sibling first", "Sibling second")
        .replace('class="before"', 'class="after"')
        .replace("Ship Monday.", "Ship Tuesday.")
        .replace("First footer.", "Revised footer.")
        .replace(">Plan</a>", ">Release plan</a>")
    )
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Sibling second")
    expect(page.locator("#site-note")).to_have_text("Revised footer.")
    expect(page.locator("#routes a")).to_have_text("Release plan")
    expect(page.locator("#plan")).to_have_text("Ship Tuesday.")
    expect(page.locator("#name")).to_have_value("Maximilian")
    expect(page.locator("#name")).to_be_focused()
    expect(page.locator("body")).to_have_class("after")
    expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
    assert page.evaluate("performance.timeOrigin") == origin
    assert page.evaluate(
        "window.heldChrome === document.querySelector('body > div.lf-chrome')"
    )
    # Removal and insertion at the shared body boundary must leave the runtime intact.
    third = second.replace(
        '<footer id="site-footer"><p id="site-note">Revised footer.</p></footer>',
        '<aside id="next">Next release</aside>',
    ).replace("Sibling second", "Sibling third")
    (serve.page_dir / "index.html").write_text(third)
    told(page)
    expect(page).to_have_title("Sibling third")
    expect(page.locator("#site-footer")).to_have_count(0)
    expect(page.locator("#next")).to_have_text("Next release")
    assert page.evaluate(
        "window.heldChrome === document.querySelector('body > div.lf-chrome')"
    )


def test_body_keeps_authored_lf_scroll_class_across_load_and_revisions(browser, serve):
    """Authored `lf-` classes on `<body>` (such as `lf-scroll`) survive both the
    document root's initial body draw and later live revisions, and the initial
    authored body is drawn once on startup rather than torn down and redrawn. A page
    starts with its body a scroll surface, which reach holds as Leaf installs."""
    first = leaf_page("Scroll body", '<p id="words">Initial words.</p>').replace(
        "<body>", '<body class="lf-scroll before">'
    )
    page = open_page(
        browser,
        live_url(serve(first)),
        init_script="""
          window.__lfWordInsertions = 0;
          new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.addedNodes) {
                if (!(node instanceof Element)) continue;
                if (node.id === "words" || node.querySelector("#words"))
                  window.__lfWordInsertions += 1;
              }
            }
          }).observe(document, { childList: true, subtree: true });
        """,
    )
    expect(page.locator("#words")).to_have_text("Initial words.")
    assert page.evaluate("window.__lfWordInsertions") == 1
    expect(page.locator("body")).to_have_class("lf-scroll before")
    expect(page.locator("body")).to_have_attribute("data-lf-scrolls", re.compile(".*"))

    second = first.replace(
        'class="lf-scroll before"', 'class="lf-scroll after"'
    ).replace("Initial words.", "Revised words.")
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#words")).to_have_text("Revised words.")
    expect(page.locator("body")).to_have_class("lf-scroll after")


def test_a_revision_brings_its_page_layout_to_the_body(browser, serve):
    """The body's geometry follows the page's Layout across a live revision.

    A Layout's body rules read the Layout delivery repeats on the root, so a revision
    that drops the Layout hands the body back the browser's margin, and one that names
    it again takes the margin away."""
    margin = "getComputedStyle(document.body).marginTop"
    page = open_page(browser, live_url(serve(LIVE_V1)))
    assert page.evaluate(margin) == "0px"

    (serve.page_dir / "index.html").write_text(
        LIVE_V2.replace('<main class="layout-column">', "<main>")
    )
    told(page)
    expect(page).to_have_title("Live second")
    assert page.evaluate(margin) == "8px"

    (serve.page_dir / "index.html").write_text(LIVE_V3)
    told(page)
    expect(page).to_have_title("Live third")
    assert page.evaluate(margin) == "0px"


def test_a_revision_leaves_the_page_everything_it_did_not_write(browser, serve):
    """A patch applies the author's difference, not the difference from the page.

    Everything the browser, the runtime, a user, or a page module has done to a page
    since it loaded makes the page differ from any source, so a patch that reconciled
    the live tree against the arriving revision would take all of it back. Four owners,
    none of them the author, on one page: the user's open disclosure, the tokenizer's
    spans in a code block, a tab stop `dom/focus.js` lends to land the keyboard somewhere,
    and what a page module built inside an authored container. The revision rewrites one
    paragraph and mentions none of them.

    The same revision rewrites two more paragraphs. One a page module relocated into
    its own box, which is the module's to do: the words change where it stands, the
    node is the same, and no second copy arrives where the source wrote it. Above the
    other it inserts a paragraph, the one shape the gap cannot decide: both are
    paragraphs, neither carries a name, and the words that would have paired them are
    the words that changed. The user's node survives either way, and the page is whole
    and in order whichever way the diff falls.
    """
    body = """
<h1 id="ow-title">Owners</h1>
<details id="ow-details"><summary>Evidence</summary><p>The measured run.</p></details>
<pre id="ow-code"><code class="language-python">def run(value):
    return value + 1
</code></pre>
<div id="ow-built"></div>
<p id="ow-land">A paragraph the keyboard can land on.</p>
<p id="ow-edited">The cutover has not started.</p>
<div id="mv-box"></div>
<p id="mv-moved">The move has not started.</p>
<p id="mv-kept">A paragraph that stays where it was written.</p>
<section id="tw"><p>The twins have not started.</p></section>
"""
    module = (
        '<script type="module">'
        "document.getElementById('ow-built')"
        ".append(Object.assign(document.createElement('span'),"
        " {id: 'ow-made', textContent: 'built by the page'}));"
        "document.getElementById('mv-box')"
        ".append(document.getElementById('mv-moved'));"
        "</script>"
    )
    first = leaf_page("Owners first", body, head=module)
    second = (
        first.replace("Owners first", "Owners second")
        .replace(
            "The cutover has not started.",
            "The cutover finished on the second attempt.",
        )
        .replace(
            "The move has not started.", "The move finished on the second attempt."
        )
        .replace(
            "<p>The twins have not started.</p>",
            "<p>A finding above it.</p><p>The twins finished on the second attempt.</p>",
        )
    )
    page = open_page(browser, live_url(serve(first)))
    expect(page.locator("#ow-made")).to_have_text("built by the page")
    expect(page.locator("#mv-box > #mv-moved")).to_have_count(1)
    page.evaluate(
        """() => {
          window.__mvMoved = document.getElementById('mv-moved');
          const paragraph = document.querySelector('#tw p');
          window.__twParagraph = paragraph;
          window.__twNode = paragraph.firstChild;
        }"""
    )
    page.locator("#ow-details > summary").click()
    expect(page.locator("#ow-details")).to_have_attribute("open", "")
    # The runtime lends a tab stop to land the keyboard on a paragraph. Taking that
    # attribute back is taking the focus with it.
    page.locator("#ow-land").evaluate(
        "el => { el.tabIndex = -1; el.focus({preventScroll: true}); }"
    )
    held = page.evaluate(
        """() => ({
          spans: document.querySelectorAll('#ow-code code span').length,
          made: document.getElementById('ow-made'),
        })"""
    )
    assert held["spans"] > 1, "the code block was never highlighted"
    page.evaluate(
        "() => { window.__owFirstSpan = document.querySelector('#ow-code code span'); }"
    )

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Owners second")
    expect(page.locator("#ow-edited")).to_have_text(
        "The cutover finished on the second attempt."
    )
    kept = page.evaluate(
        """() => ({
          open: document.getElementById('ow-details').hasAttribute('open'),
          spans: document.querySelectorAll('#ow-code code span').length,
          sameSpan:
            window.__owFirstSpan === document.querySelector('#ow-code code span'),
          made: Boolean(document.getElementById('ow-made')),
          landing: document.getElementById('ow-land').getAttribute('tabindex'),
          focused: document.activeElement === document.getElementById('ow-land'),
        })"""
    )
    assert kept == {
        "open": True,
        "spans": held["spans"],
        "sameSpan": True,
        "made": True,
        "landing": "-1",
        "focused": True,
    }, f"the revision took back what its author never wrote: {kept}"
    rewritten = page.evaluate(
        """() => {
          const paragraphs = [...document.querySelectorAll('#tw p')];
          return {
            moved: document.getElementById('mv-moved').textContent,
            sameNode: window.__mvMoved === document.getElementById('mv-moved'),
            inBox: document.getElementById('mv-moved').parentElement.id,
            copies: document.querySelectorAll('#mv-moved').length,
            twins: paragraphs.map((p) => p.textContent),
            twinKept: paragraphs.includes(window.__twParagraph),
            twinConnected: window.__twNode.isConnected,
          };
        }"""
    )
    assert rewritten == {
        "moved": "The move finished on the second attempt.",
        "sameNode": True,
        "inBox": "mv-box",
        "copies": 1,
        "twins": ["A finding above it.", "The twins finished on the second attempt."],
        "twinKept": True,
        "twinConnected": True,
    }, f"the revision did not reach what it rewrote in place: {rewritten}"


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_revision_of_the_head_swaps_only_the_nodes_it_changes(engine, request, serve):
    """The author's sheets stand in the revision's order, which decides the cascade, and
    a sheet the revision leaves as it was keeps its node and doesn't load again. A sheet
    the page's own script added is left alone. An authored node that script changed goes
    back to what the author wrote."""

    def source(title, *head):
        return leaf_page(
            title,
            '<p id="first">First</p><p id="second">Second</p>'
            "<script>document.querySelector('meta[name=theme-color]').content = 'red';"
            "document.head.append(Object.assign(document.createElement('style'),"
            " {id: 'scripted', textContent: '#second { color: rgb(9, 9, 9); }'}));"
            "</script>",
            head="".join(head),
        )

    def sheet(name):
        return f'<link rel="stylesheet" href="/page/{name}.css">'

    theme = '<meta name="theme-color" content="blue">'
    inline = "<style>#first {{ outline-width: {}px; }}</style>".format
    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                source("One", theme, sheet("a"), inline(1), sheet("b"), sheet("c")),
                page_files={
                    f"{name}.css": f"#first {{ color: rgb(0, 0, {n}); }}"
                    for n, name in enumerate("abc", 1)
                },
            )
        ),
    )
    first = page.locator("#first")
    expect(first).to_have_css("color", "rgb(0, 0, 3)")
    expect(page.locator("meta[name=theme-color]")).to_have_attribute("content", "red")
    page.evaluate(
        """() => {
          window.kept = Object.fromEntries(['a', 'b', 'c'].map((name) =>
            [name, document.querySelector(`link[href$="/${name}.css"]`)]));
          window.kept.scripted = document.getElementById('scripted');
        }"""
    )
    asked = []
    page.on("request", lambda r: r.url.endswith(".css") and asked.append(r.url))

    # `b` moves below `c`, and the inline sheet between them changes.
    (serve.page_dir / "index.html").write_text(
        source("Two", theme, sheet("a"), inline(2), sheet("c"), sheet("b"))
    )
    told(page)
    expect(page).to_have_title("Two")
    expect(first).to_have_css("color", "rgb(0, 0, 2)")
    expect(page.locator("meta[name=theme-color]")).to_have_attribute("content", "blue")
    expect(page.locator("#second")).to_have_css("color", "rgb(9, 9, 9)")
    assert page.evaluate(
        """() => ({
          kept: Object.values(window.kept).every((node) => node.isConnected),
          order: [...document.head.querySelectorAll('link[href*="/page/"], style')]
            .filter((node) => !node.hasAttribute('data-lf-runtime') &&
              node.id !== 'scripted')
            .map((node) => node.href?.match(/(\\w)\\.css$/)[1] ?? node.textContent),
        })"""
    ) == {"kept": True, "order": ["a", "#first { outline-width: 2px; }", "c", "b"]}
    # A sheet that moves may load again where the engine has no `moveBefore`.
    assert not [url for url in asked if not url.endswith("/b.css")], asked


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_revision_shows_each_file_that_changed_and_leaves_the_rest(
    engine, request, serve
):
    """A file the agent edits, whether or not it saves the page too, shows wherever the
    markup or the page's script named it, and a stylesheet in the frame that links it. A
    save of the page's words, or of another frame's file, leaves a frame its document and
    what the user typed in it. Nothing around a frame that loads again moves, and Back
    still leaves the page."""

    def source(title):
        frames = "".join(
            f'<iframe id="{name}" src="/page/{name}.html"></iframe>'
            for name in ("edited", "styled", "kept")
        )
        return leaf_page(
            title,
            f'<img id="picture" alt="A dot" src="/page/dot.svg">{frames}'
            '<picture><source srcset="/page/dot.svg 1x, /page/dot.svg 2x">'
            '<img id="source" alt="A dot" src="/page/other.svg"></picture>'
            '<iframe id="scripted"></iframe><p id="after">After the frames.</p>'
            '<div style="height: 9000px"></div>'
            '<iframe id="lazy" loading="lazy" src="/page/edited.html"></iframe>'
            "<script>document.addEventListener('lf-page-interface', () => {"
            " const frame = document.getElementById('scripted');"
            " if (frame.getAttribute('src') === '/page/edited.html#rows') return;"
            " frame.onload = () => { frame.style.height = '300px'; };"
            " frame.src = '/page/edited.html#rows'; });</script>",
        )

    def dot(width):
        return f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="20"></svg>'

    def preview(words, head=""):
        return f"<!doctype html><title>{words}</title>{head}<p>{words}</p><input>"

    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                source("Before"),
                page_files={
                    "edited.html": preview("loose rows"),
                    "styled.html": preview(
                        "styled", '<link rel="stylesheet" href="rows.css">'
                    ),
                    "rows.css": "p { line-height: 40px; }",
                    "kept.html": preview("kept"),
                    "dot.svg": dot(20),
                    "other.svg": dot(20),
                },
            )
        ),
    )

    def words(frame):
        return page.frame_locator(f"#{frame}").locator("p")

    for frame in ("edited", "scripted"):
        expect(words(frame)).to_have_text("loose rows")
    expect(words("styled")).to_have_css("line-height", "40px")
    expect(page.locator("#scripted")).to_have_css("height", "300px")
    typed = page.frame_locator("#kept").locator("input")
    typed.fill("typed")
    page.frame_locator("#edited").locator("input").click()
    before = page.evaluate("() => history.length")
    page.locator("#after").scroll_into_view_if_needed()
    stood = page.locator("#after").bounding_box()

    (serve.page_dir / "index.html").write_text(source("Words alone"))
    told(page)
    expect(page).to_have_title("Words alone")
    expect(typed).to_have_value("typed")

    files = serve.page_dir / "page"
    (files / "edited.html").write_text(preview("tight rows"))
    told(page)
    for frame in ("edited", "scripted"):
        expect(words(frame)).to_have_text("tight rows")
    expect(typed).to_have_value("typed")
    assert page.locator("#after").bounding_box() == stood
    expect(page.locator("#edited")).to_be_focused()

    (files / "rows.css").write_text("p { line-height: 20px; }")
    (files / "dot.svg").write_text(dot(60))
    (serve.page_dir / "index.html").write_text(source("After"))
    told(page)
    expect(words("styled")).to_have_css("line-height", "20px")
    for picture in ("picture", "source"):
        expect(page.locator(f"#{picture}")).to_have_js_property("naturalWidth", 60)
    page.locator("#lazy").scroll_into_view_if_needed()
    expect(words("lazy")).to_have_text("tight rows")
    expect(typed).to_have_value("typed")
    assert page.evaluate("() => history.length") == before


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_preview_starts_over_only_for_a_file_it_uses(engine, request, serve):
    """A color tweak to the page around a preview leaves what the user typed in the
    preview, and a save of any file the preview draws with shows in it. The page is
    visited twice, since an engine names fewer of a frame's files once its cache holds
    them."""
    dot = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'
    form = (
        '<!doctype html><link rel="stylesheet" href="form.css">'
        '<p class="dot">Form</p><img alt="" src="shown.svg"><input>'
        "<script>fetch('rows.json').catch(() => {})</script>"
    )
    crowd = [f"many-{n}.svg" for n in range(260)]
    files = {
        "styles.css": "h1 { color: rgb(1, 1, 1); }",
        "form.html": form,
        "many.html": form + "".join(f'<img alt="" src="{name}">' for name in crowd),
        "form.css": '@import "base.css"; .dot { background: url(dot.svg); }',
        "base.css": "p { color: rgb(1, 1, 1); }",
        "rows.json": "[1]",
        **dict.fromkeys(["dot.svg", "shown.svg", *crowd], dot),
    }
    frames = "".join(
        f'<iframe id="{name}" src="/page/{name}.html"></iframe>'
        for name in ("form", "many")
    )
    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                leaf_page(
                    "Preview",
                    f"<h1>Preview</h1>{frames}",
                    head='<link rel="stylesheet" href="/page/styles.css">',
                ),
                page_files=files,
            )
        ),
    )
    page.wait_for_load_state()
    page.reload(wait_until="load")
    wait_until_ready(page)
    previews = [page.frame_locator(f"#{name}") for name in ("form", "many")]

    def save(name, words):
        """Which previews keep their document as the agent saves the file."""
        for preview in previews:
            preview.locator("input").fill("typed")
            preview.locator("html").evaluate("(root) => { root.held = true; }")
        (serve.page_dir / "page" / name).write_text(words)
        told(page)
        for frame in page.frames[1:]:
            frame.wait_for_load_state()
        return [
            preview.locator("html").evaluate("(root) => root.held === true")
            for preview in previews
        ]

    assert save("styles.css", "h1 { color: rgb(2, 2, 2); }") == [True, True]
    expect(page.locator("h1")).to_have_css("color", "rgb(2, 2, 2)")
    for preview in previews:
        expect(preview.locator("input")).to_have_value("typed")

    assert save("base.css", "p { color: rgb(2, 2, 2); }") == [False, False]
    for preview in previews:
        expect(preview.locator("p")).to_have_css("color", "rgb(2, 2, 2)")
    assert save("form.css", files["form.css"] + " p { margin: 0; }") == [False, False]
    assert save("dot.svg", dot.replace("9", "8")) == [False, False]
    assert save("shown.svg", dot.replace("9", "8")) == [False, False]
    assert not save("rows.json", "[2]")[0]


def test_a_preview_still_loading_takes_a_file_it_has_yet_to_ask_for(browser, serve):
    """The agent saves two of a preview's files in a row, and the second arrives while
    the preview loads the first."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Preview", '<iframe id="form" src="/page/form.html"></iframe>'
                ),
                page_files={
                    "form.html": "<!doctype html><p>Before</p>",
                    "slow.svg": '<svg xmlns="http://www.w3.org/2000/svg"/>',
                    "late.css": "p { color: rgb(1, 1, 1); }",
                },
            )
        ),
    )
    words = page.frame_locator("#form").locator("p")
    with hold_routes(page, "**/slow.svg"):
        (serve.page_dir / "page/form.html").write_text(
            '<!doctype html><p>After</p><img alt="" src="slow.svg"><script>onload = () => {'
            " document.head.innerHTML = '<link rel=stylesheet href=late.css>'; };"
            "</script>"
        )
        told(page)
        expect(words).to_have_text("After")
        (serve.page_dir / "page/late.css").write_text("p { color: rgb(2, 2, 2); }")
        told(page)
    expect(words).to_have_css("color", "rgb(2, 2, 2)")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_card_moved_after_its_picture_changed_shows_the_new_one(
    engine, request, serve
):
    """A picture the agent changed shows in an `<img>`, a `<source>`, a style attribute
    and a drawing, and still does once its card has moved to another column."""

    def dot(width):
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="9">'
            f'<g id="a"><rect width="{width}" height="9"/></g></svg>'
        )

    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                leaf_page(
                    "Board",
                    '<lf-board id="work"><lf-column id="todo" label="To do">'
                    '<lf-card id="card" label="Card"><strong>Card</strong>'
                    '<img id="named" alt="" src="/page/dot.svg"><picture>'
                    '<source srcset="/page/dot.svg 1x"><img id="source" alt=""'
                    ' src="/page/other.svg"></picture><p id="styled"'
                    ' style="background-image: url(/page/dot.svg)">Styled</p>'
                    '<svg id="drawing" width="60" height="9">'
                    '<use href="/page/dot.svg#a"/></svg></lf-card></lf-column>'
                    '<lf-column id="done" label="Done"></lf-column></lf-board>',
                ),
                page_files={"dot.svg": dot(9), "other.svg": dot(9)},
            )
        ),
    )
    named = page.locator("#named")
    expect(named).to_have_js_property("naturalWidth", 9)
    first = named.get_attribute("src").removesuffix("page/dot.svg")
    (serve.page_dir / "page/dot.svg").write_text(dot(30))
    told(page)

    def shows_the_new_file():
        for name in ("named", "source"):
            expect(page.locator(f"#{name}")).to_have_js_property("naturalWidth", 30)
        for part in ("styled", "drawing"):
            assert first not in page.locator(f"#{part}").evaluate("(e) => e.outerHTML")

    shows_the_new_file()
    page.get_by_role("button", name="Move: Card").focus()
    for key in ("Enter", "ArrowRight", "Enter"):
        page.keyboard.press(key)
    expect(page.locator("#done #card")).to_have_count(1)
    round_trip(page)
    shows_the_new_file()


def test_a_switched_frame_stays_on_the_file_it_shows(browser, serve):
    """The page's script or a link shows another file in a frame, and the agent then edits
    the file the markup names. The frame stays on the one the user is looking at, and
    loads again when that one changes, as does the link that opens it."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Designs",
                    '<iframe id="scripted" src="/page/rows.html"></iframe>'
                    '<iframe id="linked" name="linked" src="/page/rows.html"></iframe>'
                    '<iframe id="rows" src="/page/rows.html"></iframe>'
                    '<p><a href="/page/tiles.html" target="linked">Tiles</a></p>',
                ),
                page_files={
                    "rows.html": "<!doctype html><p>loose</p>",
                    "tiles.html": "<!doctype html><input>",
                },
            )
        ),
    )
    page.locator("#scripted").evaluate("(frame) => { frame.src = '/page/tiles.html'; }")
    page.get_by_role("link", name="Tiles").click()
    switched = [page.frame_locator(f"#{name}") for name in ("scripted", "linked")]
    for frame in switched:
        frame.locator("input").fill("typed")
    (serve.page_dir / "page/rows.html").write_text("<!doctype html><p>tight</p>")
    told(page)
    expect(page.frame_locator("#rows").locator("p")).to_have_text("tight")
    for frame in switched:
        expect(frame.locator("input")).to_have_value("typed")
    (serve.page_dir / "page/tiles.html").write_text("<!doctype html><p>wide tiles</p>")
    told(page)
    for frame in switched:
        expect(frame.locator("p")).to_have_text("wide tiles")
    page.locator("#linked").evaluate("(frame) => { frame.src = '/page/rows.html'; }")
    expect(switched[1].locator("p")).to_have_text("tight")
    page.get_by_role("link", name="Tiles").click()
    expect(switched[1].locator("p")).to_have_text("wide tiles")


def test_a_revision_that_rewrites_a_code_block_boxes_its_new_lines(browser, serve):
    """A code block's lines stand in boxes the runtime made (readings/code-lines.js), so the
    patch takes the block whole: one the revision leaves alone keeps its boxes, and one
    whose code it rewrites arrives as authored and is boxed again, its text the new
    source."""
    first = leaf_page(
        "Boxes first",
        '<pre id="kept"><code>one\n  two\n</code></pre>'
        '<pre id="rewritten"><code>alpha\n  beta\n</code></pre>',
    )
    second = first.replace("Boxes first", "Boxes second").replace(
        "alpha\n  beta\n", "alpha\n  beta\n    gamma\n"
    )
    page = open_page(browser, live_url(serve(first)))
    expect(page.locator("#rewritten [data-lf-pre-line]")).to_have_count(2)
    page.evaluate(
        "() => { window.__kept = document.querySelector('#kept [data-lf-pre-line]'); }"
    )
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Boxes second")
    lines = page.locator("#rewritten [data-lf-pre-line]")
    expect(lines).to_have_count(3)
    assert lines.evaluate_all(
        "(lines) => lines.map((line) => line.style.getPropertyValue('--lf-code-hang'))"
    ) == ["2", "4", "6"]
    assert page.locator("#rewritten").text_content() == "alpha\n  beta\n    gamma\n"
    assert page.evaluate(
        "() => window.__kept === document.querySelector('#kept [data-lf-pre-line]')"
    ), "the block the revision left alone lost its boxes"


def test_a_revision_that_moves_the_block_the_user_types_in_keeps_them_there(
    browser, serve
):
    """A revision that reorders siblings moves the element the user is typing in.

    The patch keeps that element, so the carry leaves it alone. Native placement retains
    the browser's own state across the move: they stay in the box, caret included.
    """
    first = leaf_page(
        "Moved first",
        """
<h1 id="mv-title">Moved</h1>
<p id="mv-intro">The steps, in the order they ran.</p>
<p id="mv-late">The cutover ran second.</p>
<p id="mv-note"><label>Note <input id="mv-input" type="text"></label></p>
""",
    )
    late = '<p id="mv-late">The cutover ran second.</p>\n'
    second = (
        first.replace("Moved first", "Moved second")
        .replace(late, "")
        .replace("</label></p>\n", "</label></p>\n" + late)
    )
    assert second.index("mv-note") < second.index("mv-late")
    page = open_page(browser, live_url(serve(first)))
    box = page.locator("#mv-input")
    box.fill("needs a rollback")
    box.evaluate("input => input.setSelectionRange(6, 9, 'backward')")
    page.evaluate("() => { window.__mvInput = document.getElementById('mv-input'); }")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Moved second")
    kept = page.evaluate(
        """() => {
          const input = document.getElementById('mv-input');
          return {
            order: [...document.querySelectorAll('main > p')].map((p) => p.id),
            same: input === window.__mvInput,
            focused: document.activeElement === input,
            caret: [input.selectionStart, input.selectionEnd, input.selectionDirection],
          };
        }"""
    )
    assert kept == {
        "order": ["mv-intro", "mv-note", "mv-late"],
        "same": True,
        "focused": True,
        "caret": [6, 9, "backward"],
    }, f"the revision's move took the user out of their box: {kept}"


def test_a_revision_that_changes_two_unnamed_fields_moves_their_words_to_the_draft(
    browser, serve
):
    """A revision that changes each of two fields the user has filled, neither with an
    id, waits while the user types in one of them. Once they leave it, nothing says which
    new field is which, so the words of both join the page's draft, each after its
    label, and the new fields start empty."""
    fields = '<input aria-label="Billing note"><input aria-label="Shipping note">'
    first = leaf_page(
        "Fields first", f'<h1>Review form</h1><section id="fields">{fields}</section>'
    )
    second = first.replace("Fields first", "Fields second").replace(
        fields,
        '<input aria-label="Billing note" placeholder="optional">'
        '<input aria-label="Shipping note" placeholder="optional">'
        '<input aria-label="Gift note">',
    )
    page = open_page(browser, live_url(serve(first)))
    page.get_by_role("textbox", name="Billing note").fill("invoice me")
    shipping = page.get_by_role("textbox", name="Shipping note")
    shipping.click()
    page.keyboard.insert_text("cold")
    page.keyboard.press("ArrowLeft")
    page.keyboard.press("ArrowLeft")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    page.keyboard.insert_text("X")
    expect(page).to_have_title("Fields first")
    page.evaluate("document.activeElement.blur()")
    expect(page).to_have_title("Fields second")
    words = page.evaluate(
        "() => [...document.querySelectorAll('#fields input')].map((f) => f.value)"
    )
    assert words == ["", "", ""], f"a new field took an old one's words: {words}"
    expect(panel_field(page)).to_have_js_property(
        "value", "Billing note: invoice me\n\nShipping note: coXld"
    )
    # The draft waits in the closed panel, where the words watch doesn't see it.
    consume_browser_errors(page, {"code": "words-left-screen"})


def test_a_revision_that_rewrites_a_selects_options_keeps_the_users_choice(
    browser, serve
):
    """The option the user chose stays chosen though a revision moves it into a group
    and marks another option as the author's choice. The patch keeps the select but
    rebuilds options, and a select holds its choice in its options, so keeping the
    control doesn't keep the choice; the user's choice wins over the author's, as
    words typed in a field do."""
    options = "<option>Starter</option><option>Team</option><option>Scale</option>"
    first = leaf_page(
        "Plan first",
        f'<p><label>Plan <select id="plan">{options}</select></label></p>',
    )
    second = first.replace("Plan first", "Plan second").replace(
        options,
        '<optgroup label="Small"><option>Starter</option><option>Team</option>'
        "</optgroup><option selected>Scale</option>",
    )
    page = open_page(browser, live_url(serve(first)))
    page.locator("#plan").select_option("Team")
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Plan second")
    expect(page.locator("#plan")).to_have_value("Team")


def test_a_revision_reorders_a_live_sample_without_replacing_its_document(
    browser, serve
):
    """Moving a retained sample keeps its child document and focused unsent editor.

    A removal and reinsertion keeps the iframe element but reloads its document.
    Draft persistence can recover the words while still dropping the child's focus,
    so identity, words, and focus together establish that the child stayed live.
    """
    first = leaf_page(
        "Sample first",
        """
<h1 id="sample-title">Live sample revision</h1>
<p id="sample-before">This paragraph comes first.</p>
<lf-sample id="sample-held" label="Live draft" window>
  <template id="sample-source" data-sample>
    <h1>Practice draft</h1>
    <lf-draft id="sample-draft"><pre>Authored sample words.</pre></lf-draft>
  </template>
</lf-sample>
""",
    )
    paragraph = '<p id="sample-before">This paragraph comes first.</p>\n'
    second = (
        first.replace("Sample first", "Sample second")
        .replace(paragraph, "")
        .replace("</lf-sample>\n", "</lf-sample>\n" + paragraph)
    )
    page = open_page(browser, live_url(serve(first)))
    sample = page.locator("#sample-held")
    expect(sample.get_by_role("button", name="Reset", exact=True)).to_be_enabled()
    frame = sample.locator("iframe")
    frame.evaluate("frame => window.heldSampleDocument = frame.contentDocument")
    child = page.frame_locator("#sample-held iframe")
    child.locator('#sample-draft [data-lf-draft-action="edit"]').click()
    editor = child.locator("#sample-draft leaf-text")
    write(editor, "Unsent sample words.")
    expect(editor).to_be_focused()

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Sample second")
    expect(page.locator("#sample-held + #sample-before")).to_be_attached()
    assert frame.evaluate(
        "frame => frame.contentDocument === window.heldSampleDocument"
    ), "the revision's retained sample move replaced its child document"
    expect(editor).to_have_js_property("value", "Unsent sample words.")
    expect(editor).to_be_focused()


def test_a_prose_revision_takes_only_the_words_it_rewrote(browser, serve):
    """The paragraph a revision rewrote is the only thing the user gives up.

    A native selection and the element a page was handed belong to nodes rather than
    markup. The selection still reads what it read over the same text node, the
    element is still the element, and the picker says the page moved. Focus follows
    the user's route through the page. An unrelated rewrite arrives automatically
    because the selected passage's complete authored scope remains unchanged.
    """
    first = leaf_page(
        "Prose first",
        """
<h1 id="pr-title">Prose</h1>
<p id="pr-kept">The account the user is halfway through, held across the revision.</p>
<p id="pr-edited">The cutover has not started.</p>
<button id="pr-control" type="button">Inspect</button>
""",
    )
    second = first.replace("Prose first", "Prose second").replace(
        "The cutover has not started.",
        "The cutover finished on the second attempt.",
    )
    page = open_page(browser, live_url(serve(first)))
    page.locator("#pr-control").focus()
    held = page.evaluate(
        """() => {
          const node = document.getElementById('pr-kept').firstChild;
          const range = document.createRange();
          range.setStart(node, 4);
          range.setEnd(node, 11);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          window.__prKept = document.getElementById('pr-kept');
          window.__prNode = node;
          return selection.toString();
        }"""
    )
    assert held == "account", f"the selection did not stand where it was put: {held!r}"

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Prose second")
    expect(page.locator("#pr-edited")).to_have_text(
        "The cutover finished on the second attempt."
    )
    kept = page.evaluate(
        """() => ({
          selection: getSelection().toString(),
          sameNode: getSelection().anchorNode === window.__prNode,
          sameElement: window.__prKept === document.getElementById('pr-kept'),
        })"""
    )
    assert kept == {
        "selection": "account",
        "sameNode": True,
        "sameElement": True,
    }, f"the revision took something the user was holding: {kept}"
    # The retained selection still names a commentable passage after the revision.
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_contain_text("account")
    expect(
        panel_menu(page, "versions").locator(".lf-fp-version[data-lf-current]")
    ).to_contain_text("Current · Draft after v1")


def test_a_revision_reaches_markup_wherever_its_source_holds_it(browser, serve):
    """A patch reads the source text, whitespace and all, and reaches markup wherever
    the source holds it, while what the revision never touched keeps its node. Six
    independent sections on one page, each revised or left alone by the same revision:

    - A template's tree is its content fragment, not its children. `childNodes` is
      empty on a template however much markup it holds, so a patch that read the
      element alone left every template frozen at the revision it arrived in —
      silently, because the element is there and its attributes even keep up.
    - A template written one line to a line holds a whitespace text node between every
      pair of lines and around both ends. Its content is drawn as the markup the
      revision wrote, so the rewrite stands in its own line and the fragment keeps
      every one of those nodes.
    - An unnamed widget is as much the user's as a named one. Unchanged authored
      markup keeps its node and whatever the user had open in it.
    - A widget that arrives alone inside an exhibit is told the parent it will stand
      under, so it arrives quoted, its actions closed, rather than open to a decision
      against material the page declares as evidence.
    - An authored class written over two lines patches, since source text is the
      patch's input.
    - Delivery writes each revision's root into every media address, so the same picture
      is spelled differently in two revisions that never touched it. The page keeps the
      address it has, still served because revisions are immutable, and the picture is
      not fetched again.
    """
    first = leaf_page(
        "Patched first",
        '<h1 id="pt-title">Patched</h1>\n'
        '<template id="tm-held" data-sample>'
        '<p class="tm-line">The first account.</p></template>\n'
        '<template id="tl-held" data-sample>\n'
        '  <p class="tl-line">The first line.</p>\n'
        '  <p class="tl-line">The <lf-gloss>second<span popover>held inside</span></lf-gloss>'
        " line.</p>\n"
        '  <p class="tl-line">The third line.</p>\n'
        "</template>\n"
        '<p id="tl-after">A <lf-gloss>term<span popover>after the template</span></lf-gloss> the'
        " template does not hold.</p>\n"
        '<p id="nm-kept">A <lf-gloss>cutover<span popover>the cutover of the store</span></lf-gloss>'
        " the user is asking about.</p>\n"
        '<p id="nm-edited">The store has not moved.</p>\n'
        '<lf-sample id="qt-spec" label="an inert pick">\n'
        '  <lf-options id="qt-opts">\n'
        '    <lf-option id="qt-a">Alpha</lf-option>\n'
        '    <lf-option id="qt-b">Beta</lf-option>\n'
        "  </lf-options>\n"
        "</lf-sample>\n"
        '<p id="cs-note" class="note\n    aside">The cutover has not started.</p>\n'
        '<img id="md-shot" src="/media/051bee487bfb5d13.png" alt="a shot">',
    )
    second = (
        first.replace("Patched first", "Patched second")
        .replace("The first account.", "The second account, rewritten.")
        .replace("inside</span></lf-gloss> line.", "inside</span></lf-gloss> line, ok.")
        .replace("The store has not moved.", "The store moved.")
        .replace(">Beta<", ">Beta, rewritten<")
        .replace(
            "The cutover has not started.",
            "The cutover finished on the second attempt.",
        )
    )
    page = open_page(browser, live_url(serve(first)))
    template = "() => document.getElementById('tm-held').content.textContent"
    assert page.evaluate(template) == "The first account."

    def quoted():
        choose = widget_verbs.verbs(page.locator("#qt-opts"))["choose"]["available"]
        return {"choose": choose, "label": page.locator("#qt-b").text_content().strip()}

    assert quoted() == {"choose": False, "label": "Beta"}
    expect(page.locator("lf-gloss")).to_have_count(2)
    src = page.evaluate(
        """() => {
          window.__tlAfter = document.querySelector('#tl-after > lf-gloss');
          window.__nmGloss = document.querySelector('#nm-kept > lf-gloss');
          window.__nmGloss.dataset.userHeld = 'open';
          const shot = document.getElementById('md-shot');
          window.__mdLoads = 0;
          shot.addEventListener('load', () => { window.__mdLoads += 1; });
          return shot.getAttribute('src');
        }"""
    )
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Patched second")
    expect(page.locator("#qt-b")).to_contain_text("Beta, rewritten")
    expect(page.locator("#cs-note")).to_have_text(
        "The cutover finished on the second attempt."
    )
    assert page.evaluate(template) == "The second account, rewritten.", (
        "the revision did not reach the markup inside the template"
    )
    kept = page.evaluate(
        """() => {
          const content = document.getElementById('tl-held').content;
          const lines = [...content.querySelectorAll('p')];
          return {
            words: lines.map((line) => line.textContent),
            nodes: content.childNodes.length,
            // The unnamed widget after the template is the second of its tag only
            // when the one held inside the template counts; keyed one short, its
            // digest names the wrong widget and the revision rebuilds it.
            afterKept:
              window.__tlAfter === document.querySelector('#tl-after > lf-gloss'),
            unnamedKept: window.__nmGloss === document.querySelector('#nm-kept > lf-gloss'),
            unnamedHeld: document.querySelector('#nm-kept > lf-gloss')?.dataset.userHeld,
            unnamedEdited: document.getElementById('nm-edited').textContent,
            classes: [...document.getElementById('cs-note').classList].sort(),
            src: document.getElementById('md-shot').getAttribute('src'),
            loads: window.__mdLoads,
          };
        }"""
    )
    assert kept == {
        "words": [
            "The first line.",
            "The secondheld inside line, ok.",
            "The third line.",
        ],
        "nodes": 7,
        "afterKept": True,
        "unnamedKept": True,
        "unnamedHeld": "open",
        "unnamedEdited": "The store moved.",
        "classes": ["aside", "note"],
        "src": src,
        "loads": 0,
    }, f"the revision missed what it rewrote or took what it left alone: {kept}"
    assert quoted() == {
        "choose": False,
        "label": "Beta, rewritten",
    }, "the rewritten widget arrived unquoted"


def test_a_label_a_revision_changes_is_drawn_anew(browser, serve):
    """A board column's heading, which the board's module draws from its label, follows
    a revision that changes the label."""
    first = leaf_page(
        "Renamed first",
        '<h1 id="rn-title">Renamed</h1>'
        '<lf-board id="rn-board"><lf-column id="rn-col" label="To do">'
        '<lf-card id="rn-card" label="Feeder"><strong>Feeder</strong></lf-card>'
        "</lf-column></lf-board>",
    )
    second = first.replace("Renamed first", "Renamed second").replace(
        'label="To do"', 'label="Next up"'
    )
    page = open_page(browser, live_url(serve(first)))

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Renamed second")
    expect(page.locator("#rn-col > .lf-column-name")).to_have_text("Next up")


def test_another_kind_of_sibling_above_an_edited_paragraph_keeps_the_user_on_it(
    browser, serve
):
    """The gap between pinned siblings is diffed, not walked in step.

    A stretch the revision edited also holds whatever it inserted, and a cursor meets an
    insertion in the way that costs the user their node: a heading above the paragraph
    they are reading is nothing the cursor can pair with, so it spends the cursor, and
    the paragraph is left with no partner and removed. Nothing is pinned here — the
    revision rewrote the only paragraph in the gap — so the whole answer comes from the
    gap's own diff.
    """
    first = leaf_page(
        "Kinds first",
        "<h1 id='kd-title'>Kinds</h1>\n<p>The cutover has not started.</p>",
    )
    second = first.replace("Kinds first", "Kinds second").replace(
        "<p>The cutover has not started.</p>",
        "<h2>Progress</h2>\n<p>The cutover finished on the second attempt.</p>",
    )
    page = open_page(browser, live_url(serve(first)))
    held = page.evaluate(
        """() => {
          const node = document.querySelector('main p').firstChild;
          const range = document.createRange();
          range.setStart(node, 4);
          range.setEnd(node, 11);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          window.__kdNode = node;
          window.__kdParagraph = node.parentElement;
          return selection.toString();
        }"""
    )
    assert held == "cutover", f"the selection did not land on the word: {held!r}"

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Kinds first")
    page.evaluate("() => { window.__kdFocus = document.activeElement; }")
    open_latest_by_keys(page)
    expect(page).to_have_title("Kinds second")

    expect(page.locator("main h2")).to_have_text("Progress")
    kept = page.evaluate(
        """() => ({
          words: document.querySelector('main p').textContent,
          sameParagraph: window.__kdParagraph === document.querySelector('main p'),
          sameNode: getSelection().anchorNode === window.__kdNode,
          selection: getSelection().toString(),
        })"""
    )
    assert kept == {
        "words": "The cutover finished on the second attempt.",
        "sameParagraph": True,
        "sameNode": True,
        "selection": "cutover",
    }, f"the inserted heading took the user's paragraph with it: {kept}"


def test_a_paragraph_inserted_above_the_user_does_not_shift_the_ones_below(
    browser, serve
):
    """Unnamed siblings are matched by what they say, not by where they stand.

    Walking the two child lists in step is right until something is inserted, and then
    it is wrong in the way that costs a user most: every later paragraph pairs with
    its neighbour, so the one they are reading keeps its node while its words are
    overwritten with the next paragraph's, and the last paragraph goes for want of a
    partner. None of these paragraphs carries an id, which is the case a page of prose
    is made of.
    """
    body = "\n".join(
        f"<p>Paragraph {n}. " + "Settled words. " * 6 + "</p>" for n in range(1, 5)
    )
    first = leaf_page("Prose order first", f"<h1 id='po-title'>Order</h1>\n{body}")
    second = first.replace("Prose order first", "Prose order second").replace(
        "<p>Paragraph 1.",
        "<p>Paragraph 0. A finding the revision put above everything else.</p>\n"
        "<p>Paragraph 1.",
    )
    page = open_page(browser, live_url(serve(first)))
    held = page.evaluate(
        """() => {
          const second = [...document.querySelectorAll('main p')][1];
          const node = second.firstChild;
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, 11);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          window.__poNode = node;
          window.__poParagraph = second;
          return selection.toString();
        }"""
    )
    assert held == "Paragraph 2", f"the selection did not land on paragraph 2: {held!r}"

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("Prose order first")
    page.evaluate("() => { window.__poFocus = document.activeElement; }")
    open_latest_by_keys(page)
    expect(page).to_have_title("Prose order second")

    kept = page.evaluate(
        """() => {
          const paragraphs = [...document.querySelectorAll('main p')];
          return {
            words: paragraphs.map((p) => p.textContent.trim().split('.')[0]),
            selection: getSelection().toString(),
            sameNode: getSelection().anchorNode === window.__poNode,
            sameParagraph: window.__poParagraph === paragraphs[2],
          };
        }"""
    )
    assert kept == {
        "words": ["Paragraph 0", "Paragraph 1", "Paragraph 2", "Paragraph 3"]
        + ["Paragraph 4"],
        "selection": "Paragraph 2",
        "sameNode": True,
        "sameParagraph": True,
    }, f"the insertion shifted the paragraphs below it: {kept}"


def test_a_revision_redraws_the_widget_it_rewrote_and_keeps_the_one_it_did_not(
    browser, serve
):
    """A widget renders from its authored markup, so a rewritten one draws what the
    revision wrote: its new option arrives with its pick, and a tally the revision adds
    counts it. The question beside it that the revision did not touch is the
    same element it always was, still holding the user's focus. Its image, SVG link,
    custom media attribute, inline CSS and scripts carry different delivery roots in
    each revision. The deferred classic script's line padding changes too. None changes
    authored identity, and delivery-owned presentation must not make it look rewritten."""
    first = leaf_page(
        "Widgets first",
        """
<lf-group id="wd-store-ask" label="Which store?"><h2 id="wd-store-ask-h">Which store?</h2>
<lf-options id="wd-store">
  <lf-option id="wd-keep">Keep the store
  <img src="/page/held.svg" alt="Leaf" data-evidence="/media/051bee487bfb5d13.png">
  <svg width="16" height="16"><image width="16" height="16" xlink:href="/page/held.svg"></image></svg>
  <style>#wd-keep { --held-image: url("/page/held.svg"); }</style>
  <script type="module">if (false) import("/runtime/widget-api.js");</script>
  <script>if (false) import("/runtime/widget-api.js");</script>
</lf-option>
  <lf-option id="wd-drop">Drop the store</lf-option>
</lf-options></lf-group>
<lf-group id="wd-when-ask" label="Which schedule?"><h2 id="wd-when-ask-h">Which schedule?</h2>
<lf-options id="wd-when">
  <lf-option id="wd-now">Start now</lf-option>
  <lf-option id="wd-later">Start later</lf-option>
</lf-options></lf-group>
""",
    )
    second = (
        first.replace("Widgets first", "Widgets second")
        .replace(
            '<lf-group id="wd-store-ask" label="Which store?">',
            '\n<lf-group id="wd-store-ask" label="Which store?">',
        )
        .replace(
            '<lf-option id="wd-later">Start later</lf-option>',
            '<lf-option id="wd-later">Start later</lf-option>\n'
            '  <lf-option id="wd-never">Do not start at all</lf-option>',
        )
        .replace(
            '<lf-group id="wd-when-ask" label="Which schedule?">',
            '<p><lf-tally id="arriving-tally" for="wd-when-ask" next></lf-tally></p>'
            '<lf-group id="wd-when-ask" label="Which schedule?">',
        )
    )
    page = open_page(
        browser,
        live_url(
            serve(
                first,
                page_files={
                    "held.svg": '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>'
                },
            )
        ),
    )
    mark = page.locator("#wd-keep .lf-pick")
    mark.focus()
    expect(mark).to_be_focused()
    page.evaluate("() => { window.__wdStore = document.getElementById('wd-store'); }")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("(2) Widgets second")
    expect(page.locator("#wd-never")).to_contain_text("Do not start at all")
    expect(page.locator("#wd-never .lf-pick")).to_have_count(1)
    expect(page.locator("#arriving-tally .lf-tally-count")).to_have_text(
        "1 left to answer"
    )
    assert page.evaluate("window.__wdStore === document.getElementById('wd-store')"), (
        "the untouched question was replaced along with its neighbour"
    )
    expect(page.locator("#wd-keep .lf-pick")).to_be_focused()
    page.keyboard.press("1")
    expect(page.locator("#wd-keep")).to_have_attribute("selected", "")
    page.locator("#wd-never .lf-pick").click()
    round_trip(page)
    expect(page.locator("#wd-never")).to_have_attribute("selected", "")


def test_a_revision_inside_a_widgets_own_children_keeps_the_users_words_and_focus(
    browser, serve
):
    """A group draws its options inside its own view (lf-options.js), so a revision that
    rewrites one option replaces it where the group holds it. The group and the option
    the revision left alone stay the same nodes, and the words the user is typing in the
    group's own field keep their place and the focus."""
    first = leaf_page(
        "Held first",
        """
<lf-group id="ask" label="Which store?"><h2 id="ask-h">Which store?</h2>
<lf-options id="store">
  <lf-option id="keep" label="Keep"><strong>Keep</strong> the store as it is.</lf-option>
  <lf-option id="drop" label="Drop"><strong>Drop</strong> the store.</lf-option>
</lf-options></lf-group>
<p id="after">After.</p>
""",
    )
    second = (
        first.replace("Held first", "Held second")
        .replace("the store as it is.", "the store as it is, rewritten.")
        .replace("After.", "After, rewritten.")
    )
    page = open_page(browser, live_url(serve(first)))
    field = page.locator("#store .lf-another leaf-text")
    field.click()
    page.keyboard.type("A third way")
    expect(field).to_have_js_property("value", "A third way")
    page.evaluate(
        "() => { window.__group = document.getElementById('store');"
        " window.__untouched = document.getElementById('drop'); }"
    )

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#keep")).to_contain_text("rewritten")
    kept = page.evaluate(
        "() => ({ group: window.__group === document.getElementById('store'),"
        " untouched: window.__untouched === document.getElementById('drop') })"
    )
    assert kept == {"group": True, "untouched": True}, kept
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "A third way")
    page.locator("#drop .lf-pick").click()
    expect(page.locator("#drop")).to_have_attribute("selected", "")


def test_a_revision_inside_one_tab_keeps_the_tab_set_and_every_other_tab(
    browser, serve
):
    """A view holder's module builds its strip beside the panels and reads only their labels
    through its seat, so a revision that rewrites a sentence in one tab edits that
    sentence: the view holder, the tab the user has open and the question in the other tab
    are the elements they were. A revision that adds a tab changes what the strip was
    built from, and the set is rebuilt with a tab for it."""

    def tabs(lede, extra=""):
        return f"""<lf-tabs id="tp-views">
  <lf-tab id="tp-plan" label="Plan"><p id="tp-lede">{lede}</p></lf-tab>
  <lf-tab id="tp-ask-tab" label="Ask">
    <lf-group id="tp-store-ask" label="Which store?">
    <h2 id="tp-store-ask-h">Which store?</h2>
    <lf-options id="tp-store">
      <lf-option id="tp-keep">Keep the store</lf-option>
      <lf-option id="tp-drop">Drop the store</lf-option>
    </lf-options></lf-group>
  </lf-tab>{extra}
</lf-tabs>"""

    first = leaf_page("Tabs first", tabs("Ship on Monday."))
    second = leaf_page("Tabs second", tabs("Ship on Tuesday."))
    third = leaf_page(
        "Tabs third",
        tabs(
            "Ship on Tuesday.",
            '\n  <lf-tab id="tp-notes" label="Notes"><p>Later.</p></lf-tab>',
        ),
    )
    page = open_page(browser, live_url(serve(first)))
    page.get_by_role("tab", name="Ask").click()
    expect(page.locator("#tp-ask-tab")).to_be_visible()
    page.evaluate(
        "() => { window.__tpTabs = document.getElementById('tp-views');"
        " window.__tpStore = document.getElementById('tp-store'); }"
    )

    stamp_page(serve.page_dir, second, "move the ship date")
    wait_for_revision(page, 2)
    expect(page.locator("#tp-lede")).to_have_text("Ship on Tuesday.")
    assert page.evaluate(
        "window.__tpTabs === document.getElementById('tp-views')"
        " && window.__tpStore === document.getElementById('tp-store')"
    ), "a sentence in one tab rebuilt the view holder"
    expect(page.locator("#tp-ask-tab")).to_be_visible()
    expect(page.get_by_role("tab")).to_have_count(2)

    stamp_page(serve.page_dir, third, "add a notes tab")
    wait_for_revision(page, 3)
    expect(page.get_by_role("tab")).to_have_count(3)
    page.get_by_role("tab", name="Notes").click()
    expect(page.locator("#tp-notes")).to_be_visible()


# A data widget that draws its source and, in an `<output>`, the value read from it.
DRAWN_DATA = (WIDGET_FIXTURES / "drawn-data.js").read_text()


def test_a_revision_of_the_data_a_widget_draws_redraws_the_widget(browser, serve):
    """A widget that draws its content itself (`content: data`) takes the `<pre>`'s
    text as its `value`, so a revision that edits the text draws the widget again with
    the new value rather than leaving a drawing of the old beside the new `<pre>`."""

    def source(text):
        return leaf_page(
            "Drawn data",
            f'<h1>Drawn data</h1><lf-drawn-data id="dd"><pre>{text}</pre></lf-drawn-data>',
        )

    page = open_page(
        browser,
        live_url(
            serve(
                source("one"),
                layer_registry={
                    "lf-drawn-data": {
                        "description": "Text its module draws once, at upgrade.",
                        "attributes": {
                            "properties": {},
                            "required": ["id"],
                        },
                        "content": "data",
                    }
                },
                layer_widgets={"lf-drawn-data.js": DRAWN_DATA},
            )
        ),
    )
    expect(page.locator("#dd output")).to_have_text("one")

    stamp_page(serve.page_dir, source("two"), "new data")
    wait_for_revision(page, 2)
    expect(page.locator("#dd output")).to_have_text("two")


# A widget whose module draws a Move grip in its own shadow root, beside its words.
GRIPPED = (WIDGET_FIXTURES / "shadow-grip.js").read_text()


def test_a_revision_of_a_widget_leaves_the_user_on_the_grip_its_module_drew(
    browser, serve
):
    """A revision that rewrites a widget's words leaves a user on a control the
    widget's module drew on that control. The control may stand in the widget's
    declared shadow root, where focus read only in the page's own tree is the host's
    and the host would take it back. Rewording one card of a board leaves the user on
    the grip of another."""

    def source(words, card="First."):
        return leaf_page(
            "Gripped",
            f'<h1>Gripped</h1><lf-gripped id="held"><p>{words}</p></lf-gripped>'
            f'<lf-board id="work"><lf-column id="doing" label="Doing">'
            f'<lf-card id="card-a" label="A"><strong>A</strong> {card}</lf-card>'
            '<lf-card id="card-b" label="B"><strong>B</strong> Second.</lf-card>'
            "</lf-column></lf-board>",
        )

    page = open_page(
        browser,
        live_url(
            serve(
                source("One."),
                layer_registry={
                    "lf-gripped": {
                        "description": "Words beside a control its module draws.",
                        "attributes": {
                            "properties": {"id": {"type": "string"}},
                            "required": ["id"],
                        },
                        "content": "markup",
                        "shadow": True,
                    }
                },
                layer_widgets={"lf-gripped.js": GRIPPED},
            )
        ),
    )
    page.locator("#held button").focus()

    stamp_page(serve.page_dir, source("Two."), "reword")
    wait_for_revision(page, 2)
    expect(page.locator("#held p")).to_have_text("Two.")
    expect(page.locator("#held button")).to_be_focused()

    page.locator("#card-b .lf-grip").focus()
    stamp_page(serve.page_dir, source("Two.", "First, reworded."), "reword a card")
    wait_for_revision(page, 3)
    expect(page.locator("#card-a")).to_contain_text("First, reworded.")
    expect(page.locator("#card-b .lf-grip")).to_be_focused()


@pytest.mark.parametrize("departure", ["focused", "link", "selection"])
def test_a_revision_releases_the_served_markup_it_removes(browser, serve, departure):
    """Markup the page was served with leaves memory once a revision removes it, a
    widget whose module loaded after the first draw included, since the draw that
    swaps the loaded widget in can hold its nodes past the revision that removes it.
    Neither the dropped focus, before another input, nor a fragment navigation step's
    history checkpoint may keep removed markup alive."""
    first = leaf_page(
        "Served",
        '<h1>Served</h1><section id="served"><h2>Served section</h2>'
        '<lf-activity id="served-feed"></lf-activity><p>Served words, and'
        ' <a id="served-link" href="#destination">a link in them</a>.</p>'
        '<p id="served-selection">A passage with a saved caret.</p></section>'
        '<div style="height:1600px"></div>'
        '<h2 id="destination">Destination</h2>'
        '<lf-group id="question" label="A decision?"><h2 id="question-h">A decision?</h2>'
        '<lf-options id="answer"><lf-option id="yes">Yes</lf-option>'
        "</lf-options></lf-group>",
    )
    second = leaf_page("Revised", "<h1>Revised</h1><p>Revised words.</p>")
    page = open_page(browser, live_url(serve(first)))
    page.locator("#served-link").focus()
    page.keyboard.press("Shift")
    entries = page.evaluate("history.length")
    if departure == "link":
        page.locator("#served-link").click()
        expect(page.locator("#destination")).to_be_focused()
    elif departure == "selection":
        page.locator("#served-selection").click()
        assert (
            page.evaluate("getSelection().anchorNode.parentElement.id")
            == "served-selection"
        )
        page.keyboard.press("m")
        expect(page.locator("#question")).to_be_focused()
    if departure != "focused":
        assert page.evaluate("history.length") == entries + 1
        scroll_settled(page)
    rendered(page)
    page.evaluate(
        """() => {
          window.__held = ['served', 'served-feed', 'served-link', 'served-selection'].map(
            (id) => new WeakRef(document.getElementById(id)));
          // The control: a removed node nothing else holds, so a collection that
          // clears it has run.
          const control = document.createElement('p');
          document.body.append(control);
          control.remove();
          window.__control = new WeakRef(control);
        }"""
    )
    stamp_page(serve.page_dir, second, "remove the served section")
    wait_for_revision(page, 2)
    rendered(page)
    cdp = devtools(page)
    try:
        cdp.send("HeapProfiler.collectGarbage")
    finally:
        cdp.detach()
    assert page.evaluate("() => window.__control.deref() === undefined")
    held = page.evaluate(
        "() => window.__held.map((ref) => ref.deref()?.id).filter(Boolean)"
    )
    assert held == [], f"the revision left the served {held} in memory"


@pytest.mark.parametrize("subject", ["diff", "selection"])
def test_a_live_revision_updates_the_closed_on_me_door(browser, serve, subject):
    """Unrelated questions arrive while an anchored comment keeps its native editor."""
    reading = (
        '<p id="reading">Work under discussion.</p>'
        if subject != "diff"
        else '<lf-diff id="reading"><pre>'
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1 @@\n-before()\n+after()\n</pre></lf-diff>"
    )
    first = leaf_page("Questions arriving", '<h1 id="h">Decisions</h1>' + reading)
    questions = "".join(
        f'<lf-group id="question-{i}" label="Decision {i}?"><h2 id="question-{i}-h">Decision {i}?</h2>'
        f'<lf-options id="options-{i}">'
        f'<lf-option id="yes-{i}">Yes</lf-option></lf-options></lf-group>'
        for i in range(3)
    )
    second = first.replace(reading, questions + reading)
    page = open_page(browser, live_url(serve(first, packages=("diff",))))
    door = page.locator(".lf-fp-leaf")
    expect(door).to_have_attribute("aria-label", re.compile(r"^Menu · "))
    target = (
        page.locator("#reading")
        if subject != "diff"
        else page.locator("#reading [data-line]").last
    )
    if subject == "selection":
        target.click(click_count=3)
    else:
        target.click(modifiers=["Alt"])
    editor = page.locator(".lf-response-control")
    if subject != "selection":
        expect(editor).to_be_focused()
    editor.evaluate("node => { window.heldAnchoredCommentBox = node; }")

    # An empty but open anchored comment box was sufficient to hold the original report.
    (serve.page_dir / "index.html").write_text(second)
    expect(page.locator("lf-options")).to_have_count(3)
    expect(door).to_have_attribute(
        "aria-label", re.compile(r"^On Me · 3 waiting on me · ")
    )
    if subject == "selection":
        assert (
            page.evaluate("getSelection().toString().trim()")
            == "Work under discussion."
        )
    else:
        expect(editor).to_be_focused()
    expect(editor).to_be_in_viewport()
    assert editor.evaluate("node => node === window.heldAnchoredCommentBox")

    write(editor, "Keep this comment while questions change.")
    editor.evaluate("node => node.setSelectionRange(5, 9)")
    (serve.page_dir / "index.html").write_text(first)
    expect(page.locator("lf-options")).to_have_count(0)
    # With nothing on the user, the door opens the menu again: the comment they are
    # writing stands open in its box, so the door counts no draft put away.
    expect(door).to_have_attribute("aria-label", re.compile(r"^Menu · "))
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property(
        "value", "Keep this comment while questions change."
    )
    assert editor.evaluate("node => node === window.heldAnchoredCommentBox")
    assert editor.evaluate("node => [node.selectionStart, node.selectionEnd]") == [5, 9]


def test_a_live_revision_holds_a_changed_comment_anchor_scope(browser, serve):
    """A retained paragraph is insufficient if the quote becomes ambiguous. The
    revision installs as the user puts the box away, not on the clock's next tick."""
    paragraph = "<p>Work under discussion.</p>"
    first = leaf_page(
        "Comment scope",
        '<h1 id="h">Decisions</h1><section id="subject">' + paragraph + "</section>",
    )
    second = first.replace("</section>", paragraph + "</section>").replace(
        "</main>",
        '<lf-group id="question" label="Decision?"><h2 id="question-h">Decision?</h2>'
        '<lf-options id="options"><lf-option id="yes">Yes</lf-option>'
        "</lf-options></lf-group></main>",
    )
    context = browser.new_context()
    context.clock.install()
    page = open_page(browser, live_url(serve(first)), context=context)
    page.locator("#subject p").click(click_count=3)
    editor = page.locator(".lf-response-control")
    write(editor, "This occurrence matters.")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#subject p")).to_have_count(1)
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^Menu · ")
    )
    expect(editor).to_be_focused()
    expect(editor).to_have_js_property("value", "This occurrence matters.")

    paused_after_a_tick(page)
    editor.press("Escape")
    assert before_the_next_tick(
        page, lambda: page.locator("#subject p").count() == 2
    ), "the revision waited for the clock after the box was put away"
    expect(page.locator(".lf-fp-leaf")).to_have_attribute(
        "aria-label", re.compile(r"^On Me · 1 waiting on me, 1 draft unsent · ")
    )


def test_a_revision_held_by_a_selection_installs_as_the_selection_goes(browser, serve):
    """Words the user selected in a passage a revision rewrites hold the revision, and
    it installs as the selection goes, not on the clock's next tick."""
    first = leaf_page(
        "Selection scope",
        '<h1 id="h">Decisions</h1><p id="subject">Work under discussion.</p>',
    )
    second = first.replace("Work under discussion.", "Work settled on Tuesday.")
    context = browser.new_context()
    context.clock.install()
    page = open_page(browser, live_url(serve(first)), context=context)
    page.evaluate("""() => {
      const text = document.getElementById('subject').firstChild;
      getSelection().setBaseAndExtent(text, 0, text, 'Work under'.length);
    }""")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#subject")).to_have_text("Work under discussion.")
    assert page.evaluate("getSelection().toString()") == "Work under"

    paused_after_a_tick(page)
    page.locator("#h").click()
    assert before_the_next_tick(
        page,
        lambda: page.locator("#subject").text_content() == "Work settled on Tuesday.",
    ), "the revision waited for the clock after the selection went"


def test_a_live_revision_preserves_an_unchanged_authored_editor(browser, serve):
    """The patch's native-node proof covers ordinary content controls too."""
    first = leaf_page(
        "Editor continuity",
        '<h1 id="h">Review</h1><label for="note">Review note</label>'
        '<textarea id="note"></textarea><p id="news">Original account.</p>',
    )
    page = open_page(browser, live_url(serve(first)))
    editor = page.locator("#note")
    write(editor, "Keep my words.")
    editor.evaluate("node => { window.heldNote = node; node.setSelectionRange(2, 7); }")
    second = first.replace("Original account.", "A revised account.")
    (serve.page_dir / "index.html").write_text(second)
    expect(page.locator("#news")).to_have_text("A revised account.")
    expect(editor).to_be_focused()
    expect(editor).to_have_value("Keep my words.")
    assert editor.evaluate("node => node === window.heldNote")
    assert editor.evaluate("node => [node.selectionStart, node.selectionEnd]") == [2, 7]

    third = second.replace('id="note"', 'id="note" placeholder="New instruction"')
    (serve.page_dir / "index.html").write_text(third)
    told(page)
    expect(editor).not_to_have_attribute("placeholder", "New instruction")
    expect(editor).to_have_value("Keep my words.")
    editor.press("Tab")
    expect(editor).to_have_attribute("placeholder", "New instruction")


# A field in markup its holder's draw sets whole: a declared shadow root's, and a
# block's that the browser draws from its markup.
MARKUP_HOLDERS = {
    "shadow root": (
        '<div id="holder" class="first"><template shadowrootmode="open">'
        '<p>Old words.</p><input id="plan" aria-label="Plan" autocomplete="off">'
        "</template></div>"
    ),
    "preformatted block": (
        '<pre id="holder" class="first">Old words.\n'
        '<input id="plan" aria-label="Plan" autocomplete="off"></pre>'
    ),
}


@pytest.mark.parametrize("holder", MARKUP_HOLDERS)
def test_a_revision_that_rewrites_the_markup_around_a_field_waits_for_the_user(
    browser, serve, holder
):
    """While the user types in a field inside markup Leaf draws whole, a revision that
    leaves that markup alone installs around them, even as it revises the element that
    holds it, and one that rewrites the markup waits until they leave the field."""
    first = leaf_page(
        "Markup holder",
        f'<h1 id="h">Form</h1>{MARKUP_HOLDERS[holder]}<p id="after">First.</p>',
    )
    page = open_page(browser, live_url(serve(first)))
    field = page.locator("#holder #plan")
    field.click()
    page.keyboard.type("Paris")
    field.evaluate("node => { window.heldField = node; }")

    second = first.replace('class="first"', 'class="second"').replace(
        "First.", "Second."
    )
    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page.locator("#after")).to_have_text("Second.")
    expect(page.locator("#holder")).to_have_class("second")

    third = second.replace("Old words.", "New words.").replace("Second.", "Third.")
    (serve.page_dir / "index.html").write_text(third)
    told(page)
    page.keyboard.type(" trip")
    expect(page.locator("#after")).to_have_text("Second.")
    expect(field).to_be_focused()
    expect(field).to_have_value("Paris trip")
    assert field.evaluate("node => node === window.heldField")

    page.locator("#h").click()
    expect(page.locator("#after")).to_have_text("Third.")
    expect(page.locator("#holder")).to_contain_text("New words.")
    if holder == "shadow root":
        # No field of its id stands in the page's own tree, so its words join the page's
        # draft after its label, where the words watch doesn't follow them.
        expect(panel_field(page)).to_have_js_property("value", "Plan: Paris trip")
        consume_browser_errors(
            page, {"code": "words-left-screen", "words": "Paris trip"}
        )
    else:
        expect(field).to_have_value("Paris trip")


def test_a_live_revision_reorders_the_page_and_question_inventory_together(
    browser, serve
):
    """Retained question descriptors follow the incoming document's order, and plain
    declared elements a revision removes leave the semantic document with their upgraded
    owner."""

    def question(identity, label):
        return f"""<lf-group id="{identity}-ask" label="{label}?"><h2 id="{identity}-ask-h">{label}?</h2>
  <lf-options id="{identity}-options">
    <lf-option id="{identity}-yes">Yes</lf-option>
  </lf-options>
</lf-group>"""

    first_question = question("first", "First")
    second_question = question("second", "Second")
    first = leaf_page(
        "Ask order first",
        f"<h1>Two questions</h1>{first_question}{second_question}"
        + question("gone", "Gone"),
    )
    second = leaf_page(
        "Ask order second",
        f"<h1>Two questions</h1>{second_question}{first_question}"
        "<p>The third decision is gone.</p>",
    )
    page = open_page(browser, live_url(serve(first)))
    expect_questions_answered(page, "0/3")
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, view="on-list")
    cards = f"{panel_view('on-list')} .lf-fp-on-item"
    expect(page.locator(cards)).to_have_count(3)

    def identities(selector, attribute):
        return page.locator(selector).evaluate_all(
            "(nodes, attribute) => nodes.map(node => node.getAttribute(attribute))",
            attribute,
        )

    def asked():
        return page.locator(cards).evaluate_all(
            "nodes => nodes.map(node => node.dataset.lfKey)"
        )

    assert identities("main > lf-group", "id") == [
        "first-ask",
        "second-ask",
        "gone-ask",
    ]
    assert asked() == [
        "widget:first-options",
        "widget:second-options",
        "widget:gone-options",
    ]

    stamp_page(serve.page_dir, second, "reverse the questions, remove the third")
    wait_for_revision(page, 2)

    assert identities("main > lf-group", "id") == ["second-ask", "first-ask"]
    # An open view keeps its cards where they stand while the user reads it; the
    # inventory's new order shows at the next opening.
    expect(page.locator(cards)).to_have_count(2)
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    page.locator(".lf-fp-leaf").click()
    panel_settled(page, view="on-list")
    expect(page.locator(cards)).to_have_count(2)
    assert asked() == [
        "widget:second-options",
        "widget:first-options",
    ]
    descriptors = projection_revision_patches.described_widgets(page)
    assert not {"gone-ask", "gone-options", "gone-yes"} & set(descriptors)
