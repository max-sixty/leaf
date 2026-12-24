"""The table of contents: a disclosure in the text, and a map in a column's margin."""

import re
from itertools import pairwise

import pytest
from in_page import focus, widgets_contents
from interact_support import append_command
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    clocked,
    holding,
    leaf_page,
    open_page,
    preview_parts,
    resized,
    scroll_settled,
    show_changes,
    told,
)

from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.docs import product_sources

pytestmark = pytest.mark.shifts_unsurveyed
ENGINES = pytest.mark.parametrize(
    "engine", ["browser", "firefox_browser", "webkit_browser"]
)

# Each row as drawn: its link's words and address, the middle of its first
# line, its marker's centre, size and colours, and the colour of its stretch of the rule.
ROWS = """toc => [...toc.querySelectorAll('li')].map(row => {
  const link = row.querySelector('a'), marker = row.querySelector('.lf-toc-marker');
  const words = getComputedStyle(link), dot = getComputedStyle(marker);
  const [box, at] = [link, marker].map(node => node.getBoundingClientRect());
  const stretch = getComputedStyle(row, '::after');
  return {
    label: link.textContent.trim(),
    href: link.getAttribute('href'),
    current: link.getAttribute('aria-current') === 'location',
    on: link.checkVisibility({visibilityProperty: true}),
    top: box.top, bottom: box.bottom, x: at.x + at.width / 2, y: at.y + at.height / 2,
    words: box.top + parseFloat(words.paddingTop) + parseFloat(words.lineHeight) / 2,
    size: at.width, fill: dot.backgroundColor, ring: dot.borderTopColor,
    halo: dot.boxShadow !== 'none',
    stretch: stretch.content === 'none' ? null : stretch.backgroundColor,
  };
})"""


def contents(title, body, *, attrs="", layout="column", head=""):
    """A page whose contents stand before `body`."""
    return leaf_page(
        title,
        f'<lf-toc id="contents" {attrs}></lf-toc>{body}',
        layout=layout,
        head=head,
    )


def sections(*names, tall=700):
    return "".join(
        f'<section><h2 id="{name.lower()}">{name}</h2>'
        f'<p id="{name.lower()}-words">Words.</p>'
        f'<div style="height: {tall}px"></div></section>'
        for name in names
    )


def rows(page):
    """The rows the contents show or map, once drawn."""
    rendered(page)
    return [row for row in page.locator("#contents").evaluate(ROWS) if row["on"]]


def reveal(page):
    """Rest the pointer on the map's rule until its words show."""
    box = page.locator("#contents .lf-toc-rows").bounding_box()
    page.mouse.move(box["x"] + 2, box["y"] + box["height"] / 2)
    expect(page.locator("#contents a[data-lf-toc-on]").first).to_have_css(
        "opacity", "1"
    )


def scrolled(page, top):
    page.evaluate("top => scrollTo({top, behavior: 'instant'})", top)
    scroll_settled(page)


def revise(serve, page, source):
    (serve.page_dir / "index.html").write_text(source, encoding="utf-8")
    told(page)
    rendered(page)


def test_the_list_links_every_heading_and_opens_what_hides_one(browser, serve):
    """A press goes to a section, opening the disclosure around it, by its address or
    without one, Back returns from either, the headings gain no id, and the list's words are no part of what the
    page says. Its rows stand under the toggle's words, with no line down their side. A
    finger's row is 44px tall."""
    source = contents(
        "contents",
        '<h1>Plan</h1><section><h2 id="prepare">Prepare</h2><p>Copy.</p></section>'
        '<details style="margin-top: 110vh"><summary>Detail</summary>'
        "<h3>Move the readers</h3><p>One at a time.</p></details>"
        '<div style="height: 110vh"></div>',
        layout=None,
    )
    url = serve(source)
    page = open_page(browser, url)
    resized(page, 760, 900)
    nav = page.get_by_role("navigation", name="On this page")
    expect(nav.get_by_role("link")).to_have_count(0)
    nav.locator("summary").click()
    expect(nav.get_by_role("link")).to_have_text(["Prepare", "Move the readers"])
    assert all(24 <= row["bottom"] - row["top"] < 30 for row in rows(page))
    row, words, rule = nav.evaluate("""nav => {
      const said = document.createRange();
      said.selectNodeContents(nav.querySelector('summary'));
      const shown = [...nav.querySelectorAll('li a')].find(a => a.checkVisibility());
      return [shown.getBoundingClientRect().left, said.getBoundingClientRect().left,
        getComputedStyle(nav.querySelector('.lf-toc-rows'), '::before').content];
    }""")
    assert abs(row - words) < 1 and rule == "none"
    address = page.url
    nav.get_by_role("link", name="Move the readers").click()
    expect(page.locator("main > details")).to_have_attribute("open", "")
    scroll_settled(page)
    heading = page.locator("main h3")
    assert 0 <= heading.bounding_box()["y"] < 150
    expect(heading).to_be_focused()
    assert heading.get_attribute("id") is None
    assert widgets_contents.spoken(page.locator("main")).count("Prepare") == 1
    page.go_back()
    expect(page).to_have_url(address)
    expect(page.get_by_role("heading", name="Plan")).to_be_in_viewport()

    touch = browser.new_context(viewport={"width": 1400, "height": 900}, has_touch=True)
    page = open_page(browser, url, context=touch)
    expect(page.locator("#contents")).to_have_css("position", "static")
    page.locator("#contents summary").tap()
    assert all(row["bottom"] - row["top"] >= 43.9 for row in rows(page))
    page.locator("#contents").get_by_role("link", name="Prepare").tap()
    expect(page).to_have_url(re.compile(r"#prepare$"))


@pytest.mark.parametrize(
    "document",
    [path for path in product_sources() if "<lf-toc" in path.read_text()],
    ids=lambda path: path.stem,
)
def test_every_row_on_a_docs_page_links_to_a_part_of_it(browser, serve, document):
    page = open_page(browser, serve(document))
    rendered(page)
    contents = page.locator("lf-toc").evaluate_all("""tocs => tocs.map(toc =>
      [...toc.querySelectorAll('li > a')].map(link => {
        const href = link.getAttribute('href');
        const part = href.startsWith('#') && document.getElementById(href.slice(1));
        return {label: link.textContent.trim(), linked: Boolean(part)};
      }))""")
    assert contents and all(contents)
    assert [row["label"] for toc in contents for row in toc if not row["linked"]] == []


def test_the_list_keeps_the_reader_s_fold_and_focus(browser, serve):
    """The fold is the reader's across a width that shows the map and across a reload. A
    link focused on the map stays in view and focused as the window narrows, in a list
    the toggle folds, and paper prints a folded one."""
    source = contents("fold", "<h1>Report</h1>" + sections("Evidence", "Decision"))
    page = open_page(browser, live_url(serve(source)))
    toc = page.locator("#contents")
    fold, summary = toc.locator("details"), toc.locator("summary")
    link = toc.get_by_role("link", name="Evidence")

    def press():
        fold.evaluate("""details => {
          window.folded = new Promise(resolve => details.addEventListener(
            'toggle', () => setTimeout(resolve), {once: true}));
        }""")
        summary.click()
        page.evaluate("() => window.folded")

    for is_open in (True, False):
        resized(page, 390, 844)
        press()
        for width in (1440, 390):
            resized(page, width, 900)
            assert (fold.get_attribute("open") is not None) == is_open
            expect(link).to_be_visible(visible=is_open or width == 1440)
            page.reload()
            rendered(page)
    page.emulate_media(media="print")
    expect(link).to_be_visible()
    page.emulate_media(media="screen")
    expect(link).to_be_hidden()
    resized(page, 1440, 900)
    link.focus()
    resized(page, 390, 844)
    expect(link).to_be_visible()
    expect(link).to_be_focused()
    press()
    expect(link).to_be_hidden()
    resized(page, 1440, 900)
    link.focus()
    focus.release_focus(page)
    resized(page, 390, 844)
    expect(link).to_be_hidden()


def test_revisions_change_the_rows_and_keep_the_focused_one(browser, serve):
    """Sections arriving, leaving, moving, and changing level, words, group or element
    change the list, and a link that stays keeps the reader's focus. A list with nothing
    to link hides."""
    title = '<p>Stage</p><h1 id="title">Report</h1>'
    body = '<h2 id="body">Body</h2>'
    first, last = (
        f'<section id="{name}"><h2>{name.title()}</h2>'
        '<div style="height: 1200px"></div></section>'
        for name in ("first", "last")
    )
    empty = contents("live", title)
    page = open_page(browser, live_url(serve(empty)))
    resized(page, 1400, 900)
    toc = page.locator("#contents")
    expect(toc).to_be_hidden()
    grouped = '<hgroup id="body-group"><p>One</p><h2 id="body">Named</h2></hgroup>'
    focused = None
    for markup, hrefs in (
        (title + body + first + last, ["#title", "#body", "#first", "#last"]),
        (title + body + last + first, ["#title", "#body", "#last", "#first"]),
        (
            f'<hgroup id="group">{title}</hgroup>{grouped}{last}',
            ["#group", "#body-group", "#last"],
        ),
        (
            title + body.replace("h2", "h3") + last.replace("section", "article"),
            ["#title", "#body", "#last"],
        ),
    ):
        revise(serve, page, contents("live", markup))
        assert [row["href"] for row in rows(page)] == hrefs
        if not focused:
            toc.locator("a[href='#body']").focus()
            focused = page.evaluate_handle("document.activeElement")
        assert focused.evaluate("link => link === document.activeElement")
    page.locator("#last").evaluate("node => node.scrollIntoView()")
    expect(toc.locator("a[href='#last']")).to_have_attribute("aria-current", "location")
    revise(serve, page, empty)
    expect(toc).to_be_hidden()


def test_a_widget_drawn_after_the_page_keeps_its_sections_and_marks_in_place(
    browser, serve
):
    """A version that brings the page's first tabs has their module draw the headings in
    them anew, after the rows stand."""
    before = "<h1>Plan</h1>" + sections("One")
    tabs = (
        '<lf-tabs id="tabs"><lf-tab id="a" label="A"><p>Words.</p>'
        '<h2 id="alpha">Alpha</h2><div style="height: 700px"></div></lf-tab>'
        '<lf-tab id="b" label="B"><p>Words.</p></lf-tab></lf-tabs>'
    )
    page = open_page(browser, live_url(serve(contents("late", before))))
    resized(page, 1400, 900)
    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why?",
            "anchor": {"element": "one-words"},
        },
    )
    told(page)
    revise(
        serve,
        page,
        contents("late", before.replace("<section>", f"{tabs}<section>", 1)),
    )
    toc = page.locator("#contents")
    expect(toc.locator("li:not([data-lf-toc-off])")).to_have_text(
        ["Plan", "Alpha", "One"]
    )
    expect(toc.locator("li[data-lf-toc-mark]")).to_have_text(["One"])
    page.locator("#alpha").evaluate("node => node.scrollIntoView()")
    expect(toc.locator("[aria-current]")).to_have_text("Alpha")


COLUMN = "<h1>Review</h1>" + sections("One", "Two")


@pytest.mark.parametrize("direction", ["ltr", "rtl"])
@pytest.mark.parametrize(
    ("body", "head", "widths"),
    [
        (
            f'<lf-toc id="contents"></lf-toc>{COLUMN}',
            "",
            {879: False, 880: True, 1440: True},
        ),
        (
            f'<header><h1>Review</h1><lf-toc id="contents"></lf-toc></header>{COLUMN}',
            "<style>main.layout-column { margin-inline-start: 140px; }</style>",
            {1440: True},
        ),
        (
            '<lf-tabs id="views" flow="page"><lf-tab id="view" label="One">'
            f'<lf-toc id="contents"></lf-toc>{COLUMN}</lf-tab></lf-tabs>',
            "",
            {1440: True},
        ),
    ],
    ids=["column", "wrapped", "page-flow"],
)
def test_the_map_stands_in_the_gutter_where_there_is_room(
    browser, serve, direction, body, head, widths
):
    """The map stands 32px from the window's start edge, before the prose and moving
    none of it, wherever the page puts the list; without room the list stays in the
    text."""
    source = leaf_page("gutter", body, layout="column", head=head).replace(
        '<html lang="en">', f'<html lang="en" dir="{direction}">'
    )
    page = open_page(browser, live_url(serve(source)))
    for width, mapped in widths.items():
        resized(page, width, 900)
        toc = page.locator("#contents")
        expect(toc).to_have_css("position", "fixed" if mapped else "static")
        if not mapped:
            continue
        box, prose = toc.bounding_box(), page.locator("#one-words").bounding_box()
        if direction == "rtl":
            for each in (box, prose):
                each["x"] = width - each["x"] - each["width"]
        assert box["x"] == pytest.approx(32, abs=1), (box, prose)
        assert box["x"] + box["width"] <= prose["x"], (box, prose)


@ENGINES
@pytest.mark.parametrize("direction", ["ltr", "rtl"])
def test_a_view_s_map_stands_inside_its_panel(request, serve, engine, direction):
    """Beside a list of tabs, the map stands 32px inside the open panel, below the
    page's header, within the window and still. A view with one heading maps it, and a
    heading in a closed disclosure leaves the map until the disclosure opens."""

    def view(name, body):
        return (
            f'<lf-tab id="{name}" label="{name.title()}"><div class="layout-column">'
            f'<lf-toc id="{name}-contents"></lf-toc><p>Intro.</p>{body}</div></lf-tab>'
        )

    source = leaf_page(
        "views",
        '<header><h1>Study</h1></header><lf-tabs id="views" list="side">'
        + view("short", '<h2 id="only">Only heading</h2>')
        + view(
            "closed",
            '<details id="fold"><summary>More</summary><h2 id="hidden">Hidden</h2>'
            '<div style="height: 1200px"></div></details>',
        )
        + "</lf-tabs>",
        layout=None,
    ).replace('<html lang="en">', f'<html lang="en" dir="{direction}">')
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))
    resized(page, 1440, 900)

    def stands(name):
        rendered(page)
        return page.evaluate(
            """name => {
              const box = node => node.getBoundingClientRect();
              const toc = document.getElementById(`${name}-contents`);
              const [at, panel] = [box(toc), box(document.getElementById(name))];
              const rtl = getComputedStyle(toc).direction === 'rtl';
              return {
                inset: Math.round(rtl ? panel.right - at.right : at.left - panel.left),
                below: Math.round(at.top - box(document.querySelector('header')).bottom),
                inWindow: at.bottom <= innerHeight,
              };
            }""",
            name,
        )

    placed = {"inset": 32, "below": 24, "inWindow": True}
    assert stands("short") == placed
    assert page.evaluate("document.documentElement.scrollHeight <= innerHeight")
    drawn = page.locator("#short-contents").evaluate(ROWS)
    assert [row["label"] for row in drawn] == ["Short", "Only heading"]
    page.get_by_role("tab", name="Closed").click()
    toc = page.locator("#closed-contents")
    hidden = toc.locator("a[href='#hidden']")
    expect(hidden).to_be_hidden()
    expect(toc.locator("[aria-current]")).to_have_text("Closed")
    page.locator("#fold summary").click()
    expect(hidden).to_be_visible()
    scrolled(page, 300)
    expect(hidden).to_have_attribute("aria-current", "location")
    assert stands("closed") == placed


def test_a_view_that_scrolls_itself_is_mapped_whole(browser, serve):
    """In a workspace whose open view holds its own scroll, the map reads that view's
    scroll: its sections stand on the whole view's scale wherever the reader is."""
    source = leaf_page(
        "workspace",
        '<header><h1>Study</h1></header><lf-tabs id="views" list="side">'
        '<lf-tab id="view" label="Queue"><div class="layout-column">'
        f'<lf-toc id="contents"></lf-toc><p>Intro.</p>{sections("One", "Two", "Three")}'
        "</div></lf-tab></lf-tabs>",
        layout="workspace",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    view = page.locator("#view")
    assert view.evaluate("node => node.scrollHeight > node.clientHeight + 1000")
    before = [row["y"] for row in rows(page)]
    one, two, three = (after - at for at, after in pairwise(before))
    assert two == pytest.approx(three, abs=1) and one < two / 3, before
    for name in ("Three", "Two"):
        page.locator(f"#{name.lower()}").evaluate("node => node.scrollIntoView()")
        expect(page.locator("#contents [aria-current]")).to_have_text(name)
    page.locator("#two + p").evaluate("node => { node.style.paddingBottom = '1px'; }")
    after = [row["y"] for row in rows(page)]
    assert after == pytest.approx(before, abs=1)


def test_pointing_at_the_map_shows_its_words_over_the_page(browser, serve):
    """At rest the map takes the pointer on its rule alone, and a breakout that reaches
    the gutter covers it. Pointed at, focused, or addressed by Go-to, its words and their
    paper cover everything the page paints there, a long word included, and take a press.
    A pointer that leaves gives the page back at once, while the words fade as one."""
    word = "unbroken_identifier_" * 8
    source = contents(
        "reveal",
        '<h1>Study</h1><section><h2 id="one">One</h2>'
        '<ul><li id="drain" style="position: relative">Drain</li></ul>'
        '<p id="lifted" style="position: relative; z-index: 3">Lifted.</p></section>'
        '<div id="breakout" data-width="available" style="padding-inline: 16px">'
        '<button id="edge" type="button">Edge</button></div>'
        f'<section><h2 id="long">{word}</h2><div style="height: 900px"></div></section>',
        head="<style>main { overflow-wrap: normal; }</style>",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 960, 900)
    toc = page.locator("#contents")
    word_on = toc.locator("a[href='#long']")
    covered = """() => ['#drain', '#lifted', '#edge'].filter(selector => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return document.getElementById('contents')
        .contains(document.elementFromPoint(box.left + 4, box.top + box.height / 2));
    })"""
    everything = ["#drain", "#lifted", "#edge"]
    assert page.evaluate(covered) == []
    page.locator("#edge").click(position={"x": 4, "y": 8})
    expect(page.locator("#edge")).to_be_focused()
    page.mouse.move(900, 60)

    for show, put_away in (
        (lambda: page.keyboard.press("Shift+Tab"), lambda: focus.release_focus(page)),
        (lambda: page.keyboard.press("g"), lambda: page.keyboard.press("Escape")),
        (lambda: page.mouse.move(34, 60), lambda: page.mouse.move(900, 60)),
    ):
        expect(word_on).to_have_css("opacity", "0")
        show()
        expect(word_on).to_have_css("opacity", "1")
        assert page.evaluate(covered) == everything
        put_away()
        # The rule's own strip stays the map's until the fade ends.
        assert page.evaluate(covered) in ([], ["#edge"]), "the map kept the prose"
        expect(toc).to_have_css("z-index", "0")
        assert page.evaluate(covered) == []
    page.mouse.move(34, 60)
    assert page.evaluate("document.elementFromPoint(34, 50).matches('#contents a')")
    page.mouse.click(34, 50)
    expect(page.locator("h1")).to_be_focused()
    fades = toc.evaluate(
        """toc => [...toc.querySelectorAll('a')].map(link =>
          getComputedStyle(link).transitionDuration)"""
    )
    assert len(set(fades)) == 1 and fades[0] != "0s", fades
    lines = word_on.evaluate("""link => {
      const words = document.createRange();
      words.selectNodeContents(link);
      return [...words.getClientRects()].map(line => line.right);
    }""")
    assert len(lines) > 1 and max(lines) <= 32 + 320, lines


@ENGINES
def test_the_map_draws_the_page_to_scale(request, serve, engine):
    """Each marker stands beside its words, at its section's place on the page's scale
    or, where sections crowd, as near as leaves every label its lines; sizes tell the
    title, a section and a subsection apart. The lens starts at the marker of the section
    at the top of the window, the current one, and moves with the scroll while the map
    stands still. A page that grows moves both, and a wheel over the map scrolls it."""
    source = contents(
        "scale",
        '<hgroup id="title"><p>Eyebrow</p><h1>Plan</h1></hgroup>'
        '<div style="height: 400px"></div>'
        '<h2 id="near">Near</h2><h3 id="nearer">Nearer</h3>'
        '<div id="grows" style="height: 1100px"></div><h2 id="far">Far</h2>'
        '<div style="height: 1300px"></div><section id="last"><hgroup><p>Last of all</p>'
        '<h2>Last</h2></hgroup><div style="height: 1000px"></div></section>',
    )
    page = open_page(request.getfixturevalue(engine), live_url(serve(source)))
    resized(page, 1400, 900)
    map_box = page.locator("#contents .lf-toc-rows").bounding_box()
    lens = page.locator("#contents .lf-toc-window")
    drawn = rows(page)
    assert [row["size"] for row in drawn] == [9, 7, 3, 7, 7]
    assert [row["href"] for row in drawn][-1] == "#last"
    assert all(row["words"] == pytest.approx(row["y"], abs=1) for row in drawn), drawn
    assert all(row["x"] == pytest.approx(32.5, abs=0.02) for row in drawn), drawn
    assert all(up["bottom"] <= down["top"] + 1 for up, down in pairwise(drawn)), drawn
    title, *_, far, _ = drawn
    assert title["y"] == pytest.approx(map_box["y"], abs=1)
    end = page.locator("main").evaluate(
        "main => main.getBoundingClientRect().bottom"
        " - parseFloat(getComputedStyle(main).paddingBottom)"
    )
    tops = [page.locator(at).bounding_box()["y"] for at in ("#title", "#far")]
    share = (tops[1] - tops[0]) / (end - tops[0])
    assert far["y"] - title["y"] == pytest.approx(share * map_box["height"], abs=1)

    heights = []
    for name in ("title", "far", "last"):
        inset = page.evaluate(
            "parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)"
        )
        top = page.locator(f"#{name}").evaluate(
            "node => node.getBoundingClientRect().top + scrollY"
        )
        scrolled(page, top - inset)
        row = next(row for row in rows(page) if row["href"] == f"#{name}")
        box = lens.bounding_box()
        assert row["current"] and row["fill"] == row["ring"], row
        assert box["y"] == pytest.approx(row["y"], abs=2), (name, box, row)
        assert page.locator("#contents .lf-toc-rows").bounding_box() == map_box
        heights.append(box["height"])
    assert min(heights) >= 14 and max(heights) < map_box["height"], heights

    scrolled(page, 0)
    page.locator("#grows").evaluate("node => { node.style.height = '3000px'; }")
    page.wait_for_function(
        f"y => ({ROWS})(document.getElementById('contents'))[3].y > y + 20",
        arg=far["y"],
    )
    page.mouse.move(34, map_box["y"] + 300)
    page.mouse.wheel(0, 300)
    page.wait_for_function("() => scrollY >= 290")


def test_a_widget_reaching_round_a_wide_block_leaves_the_map_its_presses(
    browser, serve
):
    """A widget's box grows across the gutter round a block in it that takes the whole
    width. Beside the rest of what it holds that room is empty, so the map standing
    there still answers the pointer."""
    source = contents(
        "reach",
        f'<h1>Plan</h1><lf-group id="plan">{sections("One", "Two")}'
        '<div data-width="available"><button id="wide" type="button">Wide</button></div>'
        f"{sections('Three')}</lf-group>",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1400, 900)
    group = page.locator("#plan")
    expect(group).to_have_attribute("data-lf-reach", "available")
    scrolled(page, 420)
    map_box = page.locator("#contents .lf-toc-rows").bounding_box()
    assert group.bounding_box()["x"] < map_box["x"]
    reveal(page)
    page.locator("#contents").get_by_role("link", name="Three").click()
    expect(page).to_have_url(re.compile(r"#three$"))
    scrolled(page, page.evaluate("scrollY") - 200)
    page.locator("#wide").click()
    expect(page.locator("#wide")).to_be_focused()


def test_a_label_goes_to_its_section_and_back_returns(browser, serve):
    """A press on a revealed label is a link's, landing once with the title clear of the
    window's edge, and Back and Forward are the browser's. Two titles at one place make
    the later current."""
    source = contents(
        "travel",
        "<h1>Plan</h1><style>html { scroll-behavior: smooth; }</style>"
        '<div style="height: 900px"></div><section style="position: relative">'
        '<h2 id="move" style="position: absolute; margin: 0">Move</h2>'
        '<h3 id="checks" style="position: absolute; margin: 0">Checks</h3>'
        '<div style="height: 1800px"></div></section>',
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1400, 900)
    scrolled(page, 420)
    reveal(page)
    page.evaluate(
        "window.landings = []; addEventListener('scroll', () => landings.push(scrollY))"
    )
    page.locator("#contents").get_by_role("link", name="Move").click()
    expect(page).to_have_url(re.compile(r"#move$"))
    scroll_settled(page)
    landed = page.evaluate("scrollY")
    assert page.evaluate("landings") == [landed]
    assert 0 < page.locator("#move").bounding_box()["y"] < 60
    expect(page.locator("#contents [aria-current]")).to_have_text("Checks")
    for travel, top in (("back", 420), ("forward", landed)):
        page.evaluate(f"history.{travel}()")
        page.wait_for_function("top => Math.abs(scrollY - top) <= 2", arg=top)


def test_a_route_too_long_for_the_map_keeps_the_sections_that_fit(browser, serve):
    """Crowded labels take one line each; where those don't fit, the deepest level
    leaves the map, and where the top level alone doesn't, a spread of it stays. The
    reader's place and a thread in a section left off count in the row above it."""

    def page_of(parts, steps):
        return contents(
            "long",
            "<h1>Plan</h1>"
            + "".join(
                f'<h2 id="p{part}">Part {part}</h2><p>Words.</p>'
                + "".join(
                    f'<h3 id="p{part}-{step}">Step {part}.{step}</h3><p>Words.</p>'
                    for step in range(steps)
                )
                for part in range(parts)
            )
            + '<div style="height: 1000px"></div>',
        )

    page = open_page(browser, live_url(serve(page_of(20, 3))))
    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Who runs this?",
            "anchor": {"element": "p7-1"},
        },
    )
    told(page)
    row = page.locator("#contents li")
    marked = page.locator("#contents [data-lf-toc-mark='thread'] > a")
    for height, count, name in ((1800, 81, "Step 7.1"), (900, 21, "Part 7")):
        resized(page, 1400, height)
        assert len(rows(page)) == count
        expect(marked).to_have_text(name)
        page.locator("#p7-1").evaluate("node => node.scrollIntoView()")
        expect(page.locator("#contents [aria-current]")).to_have_text(name)
    filled = [row["fill"] for row in rows(page) if row["current"]]
    assert preview_parts(marked, route="focus") == ["1 thread"]
    assert [row["fill"] for row in rows(page) if row["current"]] == filled

    revise(serve, page, page_of(120, 0))
    kept = rows(page)
    expect(row).to_have_count(121)
    assert 30 < len(kept) < 121 and kept[-1]["label"] == "Part 119"
    for up, down in pairwise(kept):
        assert up["bottom"] <= down["top"] + 1, (up, down)
        assert down["words"] == pytest.approx(down["y"], abs=1), down


def test_the_current_section_is_the_one_that_fills_the_window(browser, serve):
    """A heading risen into the window's top half makes its section current, and one
    lower leaves the section above it. A short section its link reaches is current though
    the next heading stands in the top half too, and the page's end is the last
    section's. A framed page reads its own window."""
    page = open_page(
        browser,
        live_url(
            serve(
                contents(
                    "current",
                    "<h1>Plan</h1>"
                    + sections("Prepare", tall=1400)
                    + sections("Move", tall=60)
                    + sections("Verify", tall=1400)
                    + sections("End", tall=20),
                )
            )
        ),
    )
    resized(page, 1728, 999)
    current = page.locator("#contents [aria-current='location']")
    for heading, top, name in (
        ("move", 147, "Move"),
        ("move", 700, "Prepare"),
        ("verify", -300, "Verify"),
        ("end", 0, "End"),
    ):
        page.locator(f"#{heading}").evaluate(
            "(node, top) => scrollTo({behavior: 'instant', "
            "top: node.getBoundingClientRect().top + scrollY - top})",
            top,
        )
        expect(current).to_have_text(name)
    page.locator("#contents a[href='#move']").evaluate("node => node.click()")
    expect(current).to_have_text("Move")
    resized(page, 700, 1000)
    page.locator("#move").evaluate(
        "node => scrollTo({behavior: 'instant', "
        "top: node.getBoundingClientRect().top + scrollY - 400})"
    )
    expect(current).to_have_text("Move")
    resized(page, 700, 500)
    expect(current).to_have_text("Prepare")
    resized(page, 1728, 999)

    page.evaluate("""() => {
      const frame = document.body.appendChild(document.createElement('iframe'));
      frame.style.cssText = 'position: fixed; top: 600px; width: 1600px; height: 800px';
      frame.src = location.pathname;
    }""")
    framed = page.locator("iframe").element_handle().content_frame()
    wait_until_ready(framed)
    framed.locator("#move").evaluate(
        "node => scrollBy(0, node.getBoundingClientRect().top)"
    )
    expect(framed.locator("#contents [aria-current]")).to_have_text("Move")


def test_the_map_follows_what_the_page_shows(browser, serve):
    """A section in a hidden view or a closed disclosure stands nowhere on the map until
    it opens, and a map the page hid returns as it was."""
    source = contents(
        "shown",
        '<h1>Routes</h1><lf-tabs id="routes">'
        '<lf-tab id="a" label="First"><h2 id="first">Alpha</h2>'
        '<div style="height: 1400px"></div></lf-tab>'
        '<lf-tab id="b" label="Second"><div style="height: 700px"></div>'
        '<h2 id="second">Beta</h2><div style="height: 700px"></div></lf-tab></lf-tabs>',
        head="<style>@media (max-width: 1000px) { #contents { display: none; } }</style>",
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1400, 900)
    before = rows(page)
    assert [row["label"] for row in before] == ["Routes", "Alpha"]
    page.get_by_role("tab", name="Second").click()
    after = rows(page)
    assert [row["label"] for row in after] == ["Routes", "Beta"]
    assert after[1]["y"] > before[1]["y"] + 100
    resized(page, 900, 900)
    expect(page.locator("#contents")).to_be_hidden()
    resized(page, 1400, 900)
    assert [(row["label"], row["y"]) for row in rows(page)] == [
        (row["label"], row["y"]) for row in after
    ]

    folded = "<h1>Plan</h1>" + sections("One", "Two", tall=60)
    page = open_page(
        browser,
        live_url(
            serve(
                contents("folded", f"<details><summary>All</summary>{folded}</details>")
            )
        ),
    )
    resized(page, 1400, 900)
    lens = page.locator("#contents .lf-toc-window")
    for count in (0, 3, 0):
        assert len(rows(page)) == count
        assert (lens.bounding_box()["height"] > 1) == bool(count)
        page.locator("main summary").last.click()


def test_the_map_opens_on_the_page_as_the_record_leaves_it(browser, serve):
    """The page's first frame maps the sections where the recorded edits put them, not
    where the authored markup does. The draft's module, held here, draws those edits."""
    source = contents(
        "replayed",
        '<h1>Plan</h1><h2 id="prepare">Prepare</h2>'
        '<lf-draft id="notes"><pre>One line.</pre></lf-draft>'
        '<h2 id="verify">Verify</h2><div style="height: 600px"></div>',
    )
    url = serve(source)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "notes",
            "verb": "edit",
            "detail": {"value": "\n".join(f"Checkpoint {n}." for n in range(16))},
            "answered": True,
        },
    )
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    verify = (
        "Math.round(document.querySelectorAll('#contents .lf-toc-marker')[2]"
        ".getBoundingClientRect().top)"
    )
    # Read as the frame the page presents in is laid out, after the map's own observer.
    page.add_init_script(
        f"""new MutationObserver((_, observer) => {{
          if (document.body?.dataset.lfPresented !== '1') return;
          observer.disconnect();
          new ResizeObserver(() => window.presented ??= {verify}).observe(document.body);
        }}).observe(document, {{subtree: true, attributes: true}});"""
    )
    held = []
    page.route("**/widgets/lf-draft.js", lambda route: held.append(route))
    page.goto(url)
    holding(page, held, 1, "the draft's module")
    page.wait_for_function(
        "() => document.querySelectorAll('#contents li')[2]?.style"
        ".getPropertyValue('--lf-toc-at')"
    )
    authored = page.evaluate(verify)
    held.pop(0).continue_()
    wait_until_ready(page)
    page.wait_for_function("() => window.presented !== undefined")
    assert authored != page.evaluate(verify) == page.evaluate("presented")


def test_a_section_s_marker_says_what_waits_in_it(browser, serve):
    """A thread waiting on the user rings its section's marker in On Me's colour with a
    halo, one that isn't rings it in the thread's with none, a quoted passage counting in
    the subsection that holds it. Answering one turns its mark into the other. Its link's
    preview counts them."""
    quote = "The canary runs for twenty minutes."
    source = contents(
        "marks",
        '<h1>Release</h1><div style="height: 1000px"></div>'
        '<section id="outer"><h2>Rollout</h2><p id="ask">Cut over?</p>'
        f"<section><h3>Canary</h3><p>{quote}</p></section></section>"
        '<section><h2>Notes</h2><p id="fyi">Logs rotate.</p></section>',
    )
    comment = {"kind": "comment", "author": "agent", "agent": "Claude", "revision": 1}
    events = [
        {**comment, "id": name, "anchor": anchor, "text": "Say so.", "question": asks}
        for name, anchor, asks in (
            ("whole", {"element": "ask"}, True),
            ("both", {"element": "ask"}, False),
            ("quoted", {"element": "outer", "quote": quote}, True),
            ("told", {"element": "fyi"}, False),
        )
    ]
    page = open_page(clocked(browser), serve(source, events=events))
    resized(page, 1440, 900)

    def marks():
        return {
            row["label"]: (row["halo"], row["ring"], row["size"])
            for row in rows(page)[1:]
        }

    link = page.locator("#contents").get_by_role("link", name="Rollout")
    before = marks()
    me, thread = (before[name][1] for name in ("Rollout", "Notes"))
    assert me != thread
    assert before == {
        "Rollout": (True, me, 7),
        "Canary": (True, me, 5),
        "Notes": (False, thread, 7),
    }
    assert preview_parts(link, route="focus") == ["1 waiting on me · 1 thread"]
    page.keyboard.press("Escape")
    append_command(
        serve.page_dir,
        {
            "id": "answer",
            "kind": "reply",
            "author": "user",
            "parent": "whole",
            "revision": 1,
            "text": "Yes.",
        },
    )
    told(page)
    assert marks() == {**before, "Rollout": (False, thread, 7)}
    assert preview_parts(link, route="focus") == ["2 threads"]
    page.emulate_media(forced_colors="active")
    assert [row["halo"] for row in rows(page)[1:]] == [False, True, False]


def test_a_change_colours_the_stretch_it_was_made_in(browser, serve):
    """The changes view colours the rule along each section that changed, a removal along
    the section it was taken from, at that section's end too."""
    body = "<h1>Plan</h1>" + "".join(
        f'<section id="{name}"><h2>{name.title()}</h2><p id="{name}-first">Words of '
        f'{name}.</p><p id="{name}-last">The end of {name}.</p></section>'
        for name in ("edited", "cut", "same", "moved")
    )
    source = contents("changes", body)
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1440, 900)
    revise(
        serve,
        page,
        source.replace("Words of edited", "New words of edited").replace(
            '<p id="cut-last">The end of cut.</p>', ""
        ),
    )
    show_changes(page)
    stretched = page.locator("#contents li[data-lf-toc-changed]")
    expect(stretched).to_have_text(["Edited", "Cut"])
    assert [row["label"] for row in rows(page) if row["stretch"]] == ["Edited", "Cut"]


def test_the_map_keeps_its_parts_apart_in_forced_colours(browser, serve):
    page = open_page(
        browser,
        live_url(
            serve(
                contents(
                    "forced",
                    "<h1>Plan</h1>" + sections("One", "Two") + '<h3 id="sub">Sub</h3>',
                )
            )
        ),
    )
    resized(page, 1400, 900)
    page.emulate_media(forced_colors="active", reduced_motion="reduce")
    title, one, _, sub = rows(page)
    colours = page.locator("#contents").evaluate("""toc => [
      getComputedStyle(toc.querySelector('.lf-toc-rows'), '::before'),
      getComputedStyle(toc.querySelector('.lf-toc-window')),
      getComputedStyle(document.body)].map(style => style.backgroundColor)""")
    rule, lens, paper = colours
    assert len(set(colours)) == 3, colours
    assert (title["fill"], one["fill"], sub["fill"]) == (lens, paper, rule)
    assert one["ring"] == sub["ring"] == rule
    expect(page.locator("#contents a").first).to_have_css("transition-duration", "0s")
