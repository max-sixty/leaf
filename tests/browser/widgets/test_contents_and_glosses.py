"""The table of contents, its document map and glosses: the widgets that route a reader
through the page's outline and explain its phrases."""

import re
from itertools import pairwise

import pytest
from interact_support import append_command
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    CHROME_ROOT,
    RELEASE_FOCUS,
    clocked,
    dwelt,
    leaf_page,
    open_page,
    open_threads,
    preview_parts,
    resized,
    scroll_settled,
    show_changes,
    told,
)

from leaf.source.render_checks import rendered, wait_until_ready
from leaf_dev.browser import choose_threads_in_panel
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed


def contents_page(title, body, *, toc_id="contents"):
    """A reading column page whose contents map rests in the start gutter as a fixed
    spine."""
    return leaf_page(
        title,
        f'<lf-toc id="{toc_id}"></lf-toc>{body}',
        layout="column",
    )


# The marker on the map's spine for a contents row, the start row's or a heading's.
MARKER_OF = """(row) => {
  const toc = row.closest('lf-toc');
  const rows = [...toc.querySelectorAll('.lf-toc-start, li')];
  return toc.querySelectorAll('.lf-toc-marker')[rows.indexOf(row)];
}"""
# For each label shown on the map, where the middle of its first line stands and where
# its marker does.
LABELS_AT_MARKERS = (
    """(toc) => [...toc.querySelectorAll('.lf-toc-start, li')]
  .filter((row) => row.querySelector(':scope > a')
    .checkVisibility({visibilityProperty: true}))
  .map((row) => {
    const link = row.querySelector(':scope > a');
    const marker = ("""
    + MARKER_OF
    + """)(row);
    return [link.getBoundingClientRect().top
      + parseFloat(getComputedStyle(link).lineHeight) / 2,
      marker.getBoundingClientRect().top];
  })"""
)


def test_a_table_of_contents_reads_the_page_outline_and_reveals_its_heading(
    browser, serve
):
    """The authored element is only a request for navigation. The module reads the
    page's headings in document order, keeps their relative depth, and gives an
    id-less heading an id reserved for the runtime, on the heading itself, so nothing
    is added among the page's own elements. A real fragment link lets the browser reveal
    a heading in a closed disclosure, so it is reachable rather than merely named."""
    source = leaf_page(
        "contents",
        """
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<section><h2 id="prepare">Prepare <lf-gloss>gradually<span popover>One cohort at a time.</span></lf-gloss></h2><p>Take a snapshot.</p></section>
<details style="margin-top: 110vh">
  <summary>Implementation detail</summary>
  <h3>Move the readers</h3>
  <p>Shift one cohort at a time.</p>
</details>
<section style="margin-bottom: 110vh"><h2>Verify</h2><p>Compare the totals.</p></section>
""",
    )
    url = serve(source)
    page = open_page(browser, url)
    resized(page, 760, 900)
    toc = page.get_by_role("navigation", name="On this page")
    toc.locator("summary").click()

    expect(toc.get_by_role("link")).to_have_count(3)
    assert toc.get_by_role("link").all_text_contents() == [
        "Prepare gradually",
        "Move the readers",
        "Verify",
    ]
    assert toc.locator("li").evaluate_all(
        "nodes => nodes.map(node => node.dataset.lfDepth)"
    ) == ["0", "1", "0"]
    assert page.locator("main").locator("h2, h3").evaluate_all(
        "nodes => nodes.map(node => node.getAttribute('id'))"
    ) == ["prepare", "lf-contents-section-2", "lf-contents-section-3"]

    hrefs = toc.get_by_role("link").evaluate_all(
        "links => links.map(link => link.getAttribute('href'))"
    )
    assert hrefs[0] == "#prepare"
    assert hrefs[1] == "#lf-contents-section-2"

    # The heading stays its section's first child, so its collapsed top margin is not
    # trapped inside an otherwise transparent section: both begin at the same edge.
    verify_geometry = page.get_by_role("heading", name="Verify").evaluate(
        """heading => ({
          sectionTop: heading.parentElement.getBoundingClientRect().top,
          headingTop: heading.getBoundingClientRect().top,
        })"""
    )
    assert max(verify_geometry.values()) - min(verify_geometry.values()) < 0.5, (
        verify_geometry
    )

    details = page.locator("main > details")
    expect(details).not_to_have_attribute("open", "")
    toc.get_by_role("link", name="Move the readers").click()
    expect(details).to_have_attribute("open", "")
    expect(page).to_have_url(re.compile(f"{re.escape(hrefs[1])}$"))
    scroll_settled(page)
    top = page.locator("main h3").evaluate(
        "heading => heading.getBoundingClientRect().top"
    )
    assert 0 <= top < 150, f"the revealed heading stopped at {top}px"

    # The title is a visible page label, while each repeated heading is the label of a
    # browser-owned link under .lf-ui. The authored heading remains the one passage.
    spoken = page.locator("main").evaluate(
        """async main => {
          const {readAtom, says} = await window.__lfWidgetApi();
          return says(readAtom, main);
        }"""
    )
    assert spoken.count("Prepare gradually") == 1
    assert spoken.count("Move the readers") == 1
    assert spoken.count("Verify") == 1
    expect(toc).to_have_class(re.compile(r"\blf-ui\b"))
    expect(toc).to_have_attribute("data-lf-gen", "1")
    page.close()

    # On first parse this id does not exist yet. The shared arrival pass runs after every
    # widget settles, so a copied link still reveals and reaches the heading it names.
    direct = open_page(browser, url + hrefs[1])
    expect(direct.locator("main > details")).to_have_attribute("open", "")
    expect(direct).to_have_url(re.compile(f"{re.escape(hrefs[1])}$"))
    direct.wait_for_function(
        "heading => { const box = heading.getBoundingClientRect(); "
        "return box.top >= 0 && box.bottom <= innerHeight; }",
        arg=direct.locator("main h3").element_handle(),
    )
    assert direct.locator("main h3").evaluate(
        "heading => { const box = heading.getBoundingClientRect(); "
        "return box.top >= 0 && box.bottom <= innerHeight; }"
    )


def test_contents_in_a_view_lists_its_topic_and_reveals_closed_details(
    browser, serve, subtests
):
    """Each view owns its outline, including a view nested inside another view.

    Visibility is not scope: a closed disclosure's heading remains a destination.
    """
    source = leaf_page(
        "topic contents",
        """
<h1>Field guide</h1>
<lf-tabs id="topics">
  <lf-tab id="prepare-topic" label="Prepare">
    <lf-toc id="prepare-contents"></lf-toc>
    <h2 id="inventory">Take inventory</h2>
    <details id="preparation-details">
      <summary>Detailed preparation</summary>
      <h3 id="snapshot">Save a snapshot</h3>
    </details>
  </lf-tab>
  <lf-tab id="operate-topic" label="Operate">
    <h2 id="operation">Run the operation</h2>
    <lf-tabs id="operation-views">
      <lf-tab id="monitor-view" label="Monitor">
        <lf-toc id="monitor-contents"></lf-toc>
        <h3 id="watch">Watch the readers</h3>
      </lf-tab>
      <lf-tab id="finish-view" label="Finish">
        <h3 id="verify">Verify the result</h3>
      </lf-tab>
    </lf-tabs>
  </lf-tab>
</lf-tabs>
""",
    )
    page = open_page(browser, serve(source))
    contents = page.locator("#prepare-contents")
    contents.locator("summary").click()
    with subtests.test(scope="topic"):
        assert contents.locator("li a").all_text_contents() == [
            "Take inventory",
            "Save a snapshot",
        ]
    with subtests.test(scope="start row names the view"):
        # The page's title stands outside the view, so the view's label names its start.
        expect(contents.locator(".lf-toc-start a")).to_have_text("Prepare")
    contents.get_by_role("link", name="Save a snapshot").click()
    expect(page.locator("#preparation-details")).to_have_attribute("open", "")
    expect(page.locator("#snapshot")).to_be_visible()

    page.get_by_role("tab", name="Operate", exact=True).click()
    nested_contents = page.locator("#monitor-contents")
    nested_contents.locator("summary").click()
    with subtests.test(scope="nested view"):
        assert nested_contents.locator("li a").all_text_contents() == [
            "Watch the readers"
        ]
    nested_contents.get_by_role("link", name="Watch the readers").click()
    expect(page).to_have_url(re.compile(r"#watch$"))


def test_contents_addresses_a_title_group_and_maps_its_complete_box(browser, serve):
    """The heading supplies words; its group supplies the destination and map origin.

    A grouped section title still belongs to the identified section it titles. Marker
    centers and the viewport lens share one coordinate, including the track's origin.
    """
    source = contents_page(
        "grouped contents titles",
        """
<hgroup id="page-title">
  <p>Eval consolidation</p>
  <h1 id="title-label">One catalog, with short cases and complete workflows</h1>
</hgroup>

<div style="height: 110vh"></div>
<hgroup id="standalone-title">
  <p>One vocabulary</p>
  <h2 id="standalone-label">Name each case</h2>
</hgroup>
<p>The whole title arrives together.</p>
<div style="height: 110vh"></div>
<section id="owned-section">
  <hgroup id="owned-title">
    <p>One command</p>
    <h2 id="owned-label">Run each case</h2>
  </hgroup>
  <p>The fragment names the section that owns this title.</p>
</section>
<div style="height: 110vh"></div>
""",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    start = nav.locator(".lf-toc-start a")
    expect(start).to_have_text("One catalog, with short cases and complete workflows")
    expect(start).to_have_attribute("href", "#page-title")
    standalone = nav.get_by_role("link", name="Name each case", exact=True)
    expect(standalone).to_have_attribute("href", "#standalone-title")
    expect(nav.get_by_role("link", name="Run each case", exact=True)).to_have_attribute(
        "href", "#owned-section"
    )

    geometry = nav.evaluate(
        """nav => {
          const rows = nav.querySelector('.lf-toc-rows');
          const start = nav.querySelector('.lf-toc-marker');
          const marker = getComputedStyle(start, '::before');
          const title = document.querySelector('#page-title');
          return {
            trackTop: rows.getBoundingClientRect().top,
            markerCenter: start.getBoundingClientRect().top +
              parseFloat(marker.top) + new DOMMatrixReadOnly(marker.transform).m42 +
              parseFloat(marker.height) / 2,
            lensTop: nav.querySelector('.lf-toc-window').getBoundingClientRect().top,
            titleTop: title.getBoundingClientRect().top,
            headingTop: title.querySelector('h1').getBoundingClientRect().top,
          };
        }"""
    )
    assert geometry["headingTop"] > geometry["titleTop"], geometry
    assert geometry["markerCenter"] == pytest.approx(geometry["trackTop"], abs=1), (
        geometry
    )
    assert geometry["lensTop"] == pytest.approx(geometry["markerCenter"], abs=1), (
        geometry
    )

    # Native fragment navigation brings the eyebrow with the heading and leaves
    # the focused title's ring clear of the reading band's edge.
    standalone.focus()
    page.keyboard.press("Enter")
    expect(page).to_have_url(re.compile(r"#standalone-title$"))
    scroll_settled(page)
    expect(standalone).to_have_attribute("aria-current", "location")
    landing = page.locator("#standalone-title").evaluate(
        """target => ({
          top: target.getBoundingClientRect().top,
          clearance: parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop)
            + parseFloat(getComputedStyle(target).scrollMarginTop),
        })"""
    )
    assert landing["top"] == pytest.approx(landing["clearance"], abs=1), landing

    # The lens maps the reading band, including the room before a focused title.
    # Scroll the title to the band's edge to compare its map coordinate directly.
    page.locator("#standalone-title").evaluate(
        """target => document.scrollingElement.scrollBy({
          top: target.getBoundingClientRect().top
            - parseFloat(getComputedStyle(document.scrollingElement).scrollPaddingTop),
          behavior: 'instant',
        })"""
    )
    scroll_settled(page)
    alignment = standalone.evaluate(
        """link => {
          const row = ("""
        + MARKER_OF
        + """)(link.parentElement);
          const marker = getComputedStyle(row, '::before');
          return {
            markerCenter: row.getBoundingClientRect().top +
              parseFloat(marker.top) + new DOMMatrixReadOnly(marker.transform).m42 +
              parseFloat(marker.height) / 2,
            lensTop: link.closest('nav').querySelector('.lf-toc-window')
              .getBoundingClientRect().top,
            eyebrowTop: document.querySelector('#standalone-title > p')
              .getBoundingClientRect().top,
          };
        }"""
    )
    assert alignment["eyebrowTop"] >= 0, alignment
    assert alignment["lensTop"] == pytest.approx(alignment["markerCenter"], abs=2), (
        alignment
    )


def test_contents_with_every_destination_hidden_returns_when_the_disclosure_opens(
    browser, serve
):
    """A route whose every destination is hidden shows, as the disclosure opens, its
    whole map and its start as current in the first frame it lays out."""
    source = leaf_page(
        "closed contents",
        """
<details>
  <summary>Open the migration plan</summary>
  <lf-toc id="contents"></lf-toc>
  <h1>Migration plan</h1>
  <h2 id="prepare">Prepare the readers</h2>
  <div style="height: 110vh"></div>
  <h2 id="verify">Verify both copies</h2>
  <div style="height: 110vh"></div>
</details>
""",
        layout="column",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page", include_hidden=True)
    expect(nav).to_be_hidden()
    page.evaluate("""() => {
      window.firstContentsReveal = null;
      const observer = new ResizeObserver(() => {
        if (!document.querySelector('main > details').open) return;
        const nav = document.querySelector('#contents');
        firstContentsReveal = {
          unshown: nav.querySelectorAll('.lf-toc-marker[data-lf-toc-off]').length,
          current: nav.querySelector('[aria-current]')?.textContent,
        };
        observer.disconnect();
      });
      observer.observe(document.querySelector('main'));
    }""")
    page.get_by_text("Open the migration plan", exact=True).click()
    expect(nav).to_be_visible()
    page.wait_for_function("firstContentsReveal !== null")
    first_reveal = page.evaluate("firstContentsReveal")
    assert first_reveal == {"unshown": 0, "current": "Migration plan"}
    expect(nav.locator(".lf-toc-start a")).to_have_attribute("aria-current", "location")
    expect(nav.locator(".lf-toc-marker[data-lf-toc-off]")).to_have_count(0)
    page.get_by_text("Open the migration plan", exact=True).click()
    expect(nav).to_be_hidden()


def test_contents_reconciles_live_title_boundaries_and_keeps_its_links(browser, serve):
    """A retained ToC follows the current authored outline without replacing its links.

    Grouping a title changes its destination, and adding, dropping or renaming a heading
    changes the route. Surviving links retain focus.
    """
    title = '<p>Stage</p><h1 id="title">Report</h1>'
    sections = [
        f'<section id="part-{index}"><h2 id="label-{index}">Migration part {index}</h2></section>'
        for index in range(1, 13)
    ]
    source = contents_page(
        "live contents",
        title + '<h2 id="body-title">Body</h2>' + "".join(sections),
    )
    page = open_page(browser, live_url(serve(source)))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    start = nav.locator(".lf-toc-start a")
    expect(start).to_have_attribute("href", "#title")
    expect(nav.locator("a")).to_have_count(14)
    body = nav.get_by_role("link", name="Body", exact=True)
    expect(body).to_have_attribute("href", "#body-title")
    held_body = body.element_handle()
    survivor = nav.get_by_role("link", name="Migration part 12", exact=True)
    survivor.focus()
    expect(survivor).to_be_focused()
    held_survivor = survivor.element_handle()

    grouped = source.replace(
        title, f'<hgroup id="title-group">{title}</hgroup>'
    ).replace(
        '<h2 id="body-title">Body</h2>',
        '<hgroup id="body-group"><p>One section</p>'
        '<h2 id="body-title">Named body</h2></hgroup>',
    )
    (serve.page_dir / "index.html").write_text(grouped, encoding="utf-8")
    told(page)
    rendered(page)
    expect(start).to_have_attribute("href", "#title-group")
    renamed_body = nav.get_by_role("link", name="Named body", exact=True)
    expect(renamed_body).to_have_attribute("href", "#body-group")
    assert held_body.evaluate(
        "held => held === document.querySelector('#contents a[href=\"#body-group\"]')"
    )
    assert held_survivor.evaluate("held => held === document.activeElement")

    changed = grouped.replace(
        sections[5],
        '<section id="new-part"><h2>New destination</h2></section>',
    ).replace("Migration part 7", "Renamed destination")
    (serve.page_dir / "index.html").write_text(changed, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav.locator("a")).to_have_count(14)
    expect(nav.get_by_role("link", name="Migration part 6", exact=True)).to_have_count(
        0
    )
    expect(
        nav.get_by_role("link", name="New destination", exact=True)
    ).to_have_attribute("href", "#new-part")
    expect(
        nav.get_by_role("link", name="Renamed destination", exact=True)
    ).to_have_attribute("href", "#part-7")
    assert held_survivor.evaluate(
        "held => held === document.activeElement && held === "
        "document.querySelector('#contents a[href=\"#part-12\"]')"
    )

    reordered = changed.replace(
        sections[10] + sections[11], sections[11] + sections[10]
    )
    (serve.page_dir / "index.html").write_text(reordered, encoding="utf-8")
    told(page)
    rendered(page)
    expect(survivor).to_be_focused()
    assert (
        survivor.evaluate(
            "link => link.closest('li').nextElementSibling.querySelector('a').hash"
        )
        == "#part-11"
    )

    replacement = nav.get_by_role("link", name="New destination", exact=True)
    replacement.focus()
    changed_level = reordered.replace(
        "<h2>New destination</h2>", "<h3>New destination</h3>"
    )
    (serve.page_dir / "index.html").write_text(changed_level, encoding="utf-8")
    told(page)
    rendered(page)
    expect(replacement).to_have_attribute("href", "#new-part")
    expect(replacement).to_be_focused()

    renamed_body.focus()
    ungrouped = changed_level.replace(
        '<hgroup id="body-group"><p>One section</p>'
        '<h2 id="body-title">Named body</h2></hgroup>',
        '<h2 id="body-title">Named body</h2>',
    )
    (serve.page_dir / "index.html").write_text(ungrouped, encoding="utf-8")
    told(page)
    rendered(page)
    expect(renamed_body).to_have_attribute("href", "#body-title")
    expect(renamed_body).to_be_focused()

    # An address edit on the current heading changes its Lit key. The new link
    # still stands for the same place the user was on.
    page.locator("#body-title").evaluate("node => node.id = 'renamed-body'")
    expect(renamed_body).to_have_attribute("href", "#renamed-body")
    expect(renamed_body).to_be_focused()


def test_an_empty_contents_route_follows_headings_arriving_and_leaving(browser, serve):
    """A ToC with no initial outline can present one later and retire it again."""
    source = contents_page(
        "changing contents",
        '<h1>Report</h1><p id="body">The body has no section headings.</p>',
    )
    page = open_page(browser, live_url(serve(source)))
    nav = page.get_by_role("navigation", name="On this page", include_hidden=True)
    expect(nav).to_be_hidden()
    expect(nav.locator("li a")).to_have_count(0)

    headed = source.replace(
        '<p id="body">', '<h2 id="arrived">An arriving section</h2><p id="body">'
    )
    (serve.page_dir / "index.html").write_text(headed, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav).to_be_visible()
    expect(nav.get_by_role("link", name="An arriving section")).to_have_attribute(
        "href", "#arrived"
    )

    shared_destination = headed.replace(
        '<h2 id="arrived">An arriving section</h2>',
        '<hgroup id="group"><h2>First title</h2><h3>Second title</h3></hgroup>',
    )
    (serve.page_dir / "index.html").write_text(shared_destination, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav.locator("li a")).to_have_text(["First title", "Second title"])
    assert nav.locator("li a").evaluate_all(
        "links => links.map(link => link.hash)"
    ) == ["#group", "#group"]
    second = nav.get_by_role("link", name="Second title", exact=True)
    second.focus()
    reordered = shared_destination.replace(
        "<h2>First title</h2><h3>Second title</h3>",
        "<h3>Second title</h3><h2>First title</h2>",
    )
    (serve.page_dir / "index.html").write_text(reordered, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav.locator("li a")).to_have_text(["Second title", "First title"])
    expect(second).to_be_focused()

    (serve.page_dir / "index.html").write_text(headed, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav.locator("li a")).to_have_text(["An arriving section"])

    (serve.page_dir / "index.html").write_text(source, encoding="utf-8")
    told(page)
    rendered(page)
    expect(nav).to_be_hidden()
    expect(nav.locator("li a")).to_have_count(0)
    expect(nav.locator("[aria-current]")).to_have_count(0)


def test_a_table_of_contents_link_is_a_finger_s_aim(browser, serve):
    """The open outline stacks its links with no gap between them, so each link's box
    is all there is to land on. Under a finger they stood 24px tall where the layer's
    floor is 44; a mouse keeps its compact rows. The floor is padding centring the line,
    and layout truncates both to 1/64px, so a row can stand a fraction short of 44."""
    source = leaf_page(
        "contents",
        """
<h1>Migration plan</h1>
<lf-toc id="contents"></lf-toc>
<section><h2 id="prepare">Prepare</h2><p>Take a snapshot.</p></section>
<section><h2 id="verify">Verify</h2><p>Compare the totals.</p></section>
""",
    )
    url = serve(source)
    heights = "links => links.map(link => link.getBoundingClientRect().height)"
    touch = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
    )
    page = open_page(browser, url, context=touch)
    page.locator("lf-toc summary").tap()
    links = page.get_by_role("navigation", name="On this page").get_by_role("link")
    expect(links).to_have_count(2)
    assert all(h >= 43.9 for h in links.evaluate_all(heights))
    mouse = open_page(browser, url)
    resized(mouse, 760, 900)
    mouse.locator("lf-toc summary").click()
    links = mouse.get_by_role("navigation", name="On this page").get_by_role("link")
    expect(links).to_have_count(2)
    assert all(24 <= h < 30 for h in links.evaluate_all(heights))


def test_a_table_of_contents_can_stop_at_an_authored_heading_level(browser, serve):
    """The author decides which semantic levels belong in the page route.

    Deeper headings remain ordinary page headings: the contents widget neither links
    them nor gives them a fragment id. A linked heading without an id of its own takes
    one reserved for the runtime, and nothing stands beside it, so a page rule about
    which element follows which still finds the page's own."""
    source = leaf_page(
        "bounded contents",
        """
<h1>Migration plan</h1>
<lf-toc id="contents" max-level="3"></lf-toc>
<section>
  <h2 id="prepare">Prepare the readers</h2>
  <h3>Move one cohort</h3>
  <h4>Verify its checksum</h4>
</section>
""",
    )
    page = open_page(browser, serve(source))
    resized(page, 760, 900)
    toc = page.get_by_role("navigation", name="On this page")
    toc.locator("summary").click()

    assert toc.get_by_role("link").all_text_contents() == [
        "Prepare the readers",
        "Move one cohort",
    ]
    assert page.locator("main").locator("h2, h3, h4").evaluate_all(
        "nodes => nodes.map(node => [node.localName, node.getAttribute('id'), "
        "node.previousElementSibling?.className || null])"
    ) == [
        ["h2", "prepare", None],
        ["h3", "lf-contents-section-2", None],
        ["h4", None, None],
    ]
    # That id is the runtime's, so a passage in the heading is addressed by the
    # section the page wrote, which the file can resolve too.
    # The user selects the heading's words.
    page.locator("main h3").click(click_count=3)
    anchor = page.evaluate(
        """async () => {
          const { selectionAnchor } = await window.__lfCheckApi();
          return selectionAnchor(getSelection());
        }"""
    )
    assert anchor["quote"] == "Move one cohort", anchor
    assert not (anchor.get("section") or "").startswith("lf-"), anchor

    # A revision can give the heading an id of its own, or take it away again; the
    # row's link follows whichever id the heading carries.
    link = toc.get_by_role("link", name="Move one cohort")
    page.locator("main h3").evaluate("heading => { heading.id = 'move'; }")
    expect(link).to_have_attribute("href", "#move")
    page.locator("main h3").evaluate("heading => heading.removeAttribute('id')")
    expect(link).to_have_attribute("href", "#lf-contents-section-2")
    expect(page.locator("main h3")).to_have_attribute("id", "lf-contents-section-2")


# The stretch of the map's spine from the "Prepare the readers" marker to the next one.
PREPARE_REACH = """nav => {
  const link = nav.querySelector('a[href="#prepare"]');
  const rows = [...nav.querySelectorAll('.lf-toc-labels li')];
  const marker = nav.querySelectorAll('.lf-toc-marker')[rows.indexOf(link.parentElement) + 1];
  return parseFloat(marker.style.getPropertyValue('--lf-toc-reach'));
}"""


def test_generated_page_interface_reconciles_before_semantic_interaction(
    browser, serve
):
    """Generated interface paints while replay waits, then reconciles its geometry
    against the complete presented page before semantic interaction opens.

    The recorded draft makes the first section much taller during replay. The contents
    map has already painted the short authored form, so the presentation signal must
    replace that stale map in the same turn that releases durable interaction."""
    source = contents_page(
        "stable generated interface",
        """
<h1>Migration plan</h1>

<section>
  <h2 id="prepare">Prepare the readers</h2>
  <lf-draft id="notes"><pre>One short line.</pre></lf-draft>
</section>
<section>
  <h2 id="verify">Verify the readers</h2>
  <div style="height: 600px"></div>
</section>
""",
    )
    url = serve(source)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "notes",
            "action": "edit",
            "detail": {
                "value": "\n".join(
                    f"Migration checkpoint {number}." for number in range(1, 17)
                )
            },
            "answered": True,
        },
    )
    held = []
    page = browser.new_page(viewport={"width": 1400, "height": 900})
    page.add_init_script(
        """
        window.__tocFirstPaint = null;
        new MutationObserver((records, observer) => {
          if (document.body?.dataset.lfPresented !== '1') return;
          const nav = document.querySelector('.lf-toc-nav');
          window.__tocFirstPaint = {
            visible: nav.checkVisibility({visibilityProperty: true}),
            reach: ("""
        + PREPARE_REACH
        + """)(nav),
          };
          observer.disconnect();
        }).observe(document, {
          subtree: true,
          attributes: true,
          attributeFilter: ['data-lf-presented'],
        });
        """
    )
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(url, wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    assert held, "the positive control did not hold the first state response"
    nav = page.locator(".lf-toc-nav")
    expect(nav).to_be_visible()
    page.wait_for_function(
        f"nav => ({PREPARE_REACH})(nav) > 0", arg=nav.element_handle()
    )
    authored_reach = nav.evaluate(PREPARE_REACH)

    held.pop(0).continue_()
    page.wait_for_function("() => window.__tocFirstPaint !== null")
    first_paint = page.evaluate("() => window.__tocFirstPaint")
    assert first_paint["visible"], first_paint
    wait_until_ready(page)
    settled_reach = nav.evaluate(PREPARE_REACH)
    # The replayed draft must move the map beyond the tolerance, or a stale authored
    # map would pass the reconciliation check below.
    assert settled_reach != pytest.approx(authored_reach, abs=1), (
        authored_reach,
        settled_reach,
    )
    assert first_paint["reach"] == pytest.approx(settled_reach, abs=1)


def test_an_eyebrow_and_heading_keep_one_title_rhythm_through_contents(browser, serve):
    """An eyebrow is the heading's label, so its small bottom margin is the room inside
    the title while the heading level's larger top margin remains outside the pair.

    An identified section owns the contents destination while its heading supplies the
    label. The clean section fragment brings the whole title into view and needs no
    generated node between the eyebrow and heading."""
    source = leaf_page(
        "eyebrow title rhythm",
        """
<h1>Two labeled sections</h1>
<lf-toc id="contents"></lf-toc>
<div style="height: 110vh"></div>
<p id="before-two">First section follows.</p>
<section id="section-two" aria-labelledby="title-two">
  <hgroup>
    <p>release shape</p>
    <h2 id="title-two">Prepare the readers</h2>
  </hgroup>
  <p>Take a snapshot.</p>
</section>
<div style="height: 110vh"></div>
<p id="before-three">A subsection follows.</p>
<section id="section-three">
  <hgroup>
    <p>first cohort</p>
    <h3>Move the readers</h3>
  </hgroup>
  <p>Shift one cohort at a time.</p>
</section>
<div style="height: 110vh"></div>
""",
    )
    page = open_page(browser, serve(source))
    rhythm = page.evaluate(
        """() => Object.fromEntries([
          ['h2', ['section-two', 'before-two']],
          ['h3', ['section-three', 'before-three']],
        ].map(([level, [sectionId, beforeId]]) => {
          const section = document.getElementById(sectionId);
          const eyebrow = section.querySelector(':scope > hgroup > p');
          const heading = section.querySelector(`:scope > hgroup > ${level}`);
          const before = document.getElementById(beforeId);
          const between = [];
          for (let node = eyebrow.nextElementSibling; node !== heading;
               node = node.nextElementSibling) between.push(node.className);
          const eyebrowBox = eyebrow.getBoundingClientRect();
          const headingBox = heading.getBoundingClientRect();
          return [level, {
            outer: eyebrowBox.top - before.getBoundingClientRect().bottom,
            inner: headingBox.top - eyebrowBox.bottom,
            between,
          }];
        }))"""
    )
    assert rhythm == {
        "h2": {"outer": 48, "inner": 10, "between": []},
        "h3": {"outer": 32, "inner": 10, "between": []},
    }

    resized(page, 760, 900)
    toc = page.get_by_role("navigation", name="On this page")
    toc.locator("summary").click()
    assert toc.get_by_role("link").evaluate_all(
        "links => links.map(link => link.getAttribute('href'))"
    ) == ["#section-two", "#section-three"]
    expect(page.locator("#section-two")).to_have_attribute(
        "aria-labelledby", "title-two"
    )
    expect(page.locator("#section-two h2")).to_have_attribute("id", "title-two")
    toc.get_by_role("link", name="Move the readers").click()
    expect(page).to_have_url(re.compile(r"#section-three$"))
    scroll_settled(page)
    arrival = page.locator("#section-three").evaluate(
        """section => {
          const root = document.scrollingElement;
          const eyebrow = section.querySelector(':scope > hgroup > p');
          const heading = section.querySelector(':scope > hgroup > h3');
          return {
            clear: parseFloat(getComputedStyle(root).scrollPaddingTop),
            margin: parseFloat(getComputedStyle(section).scrollMarginTop),
            section: section.getBoundingClientRect().top,
            eyebrow: eyebrow.getBoundingClientRect().top,
            heading: heading.getBoundingClientRect().top,
          };
        }"""
    )
    destination_top = arrival["clear"] + arrival["margin"]
    assert arrival["section"] == pytest.approx(destination_top, abs=1)
    assert arrival["eyebrow"] == pytest.approx(destination_top, abs=1)
    assert arrival["heading"] > arrival["eyebrow"]


def test_table_of_contents_history_is_native_back_and_forward(browser, serve):
    """A map link creates an ordinary fragment-history entry on the root scrollport.

    Back restores the reading position from before the click and Forward restores the
    fragment destination. The shared travel pass reveals the destination while the
    browser retains each entry's reading position."""
    source = contents_page(
        "native contents history",
        """
<h1>Migration plan</h1>

<section><h2 id="prepare">Prepare the readers</h2><div style="height: 900px"></div></section>
<section><h2 id="move">Move the readers</h2><div style="height: 900px"></div></section>
<section><h2 id="verify">Verify the readers</h2><div style="height: 600px"></div></section>
""",
        toc_id="history-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 800)
    assert page.evaluate("history.scrollRestoration") == "auto"

    bookmark = 420
    page.evaluate(
        "top => document.scrollingElement.scrollTo({top, behavior: 'instant'})",
        bookmark,
    )
    page.wait_for_function(
        "top => Math.abs(document.scrollingElement.scrollTop - top) <= 1", arg=bookmark
    )
    navigation = page.get_by_role("navigation", name="On this page")
    move = navigation.get_by_role("link", name="Move the readers")
    rows_box = navigation.locator(".lf-toc-rows").bounding_box()
    assert rows_box is not None
    # At rest the map takes the pointer on its spine alone.
    page.mouse.move(rows_box["x"] + 2, rows_box["y"] + rows_box["height"] / 2)
    expect(move).to_have_css("opacity", "1")
    move.click()
    expect(page).to_have_url(re.compile(r"#move$"))
    page.wait_for_function(
        "() => document.getElementById('move').getBoundingClientRect().top < 150"
    )
    destination = page.evaluate("document.scrollingElement.scrollTop")
    assert destination > bookmark + 400

    page.evaluate("history.back()")
    page.wait_for_function("() => location.hash === ''")
    page.wait_for_function(
        "top => Math.abs(document.scrollingElement.scrollTop - top) <= 2", arg=bookmark
    )

    page.evaluate("history.forward()")
    page.wait_for_function("() => location.hash === '#move'")
    page.wait_for_function(
        "top => Math.abs(document.scrollingElement.scrollTop - top) <= 2",
        arg=destination,
    )


def test_the_reading_map_returns_when_a_hidden_sidebar_comes_back(browser, serve):
    """A wrapper that leaves the box tree and returns leaves the map as it found it.

    An author whose sidebar has nothing to say on a narrow shell hides it, which is
    what the developer gallery does; narrowing the window across that floor and back
    removes the map's whole wrapper and puts it back. The
    map is restored from the page's own posture, not from anything the wrapper
    remembers, because a box that has been away answers a style query with the reading
    it left with: asking the wrapper cost the user the spine for the rest of the
    session — an outline of thirteen laid rows became a fifteen-pixel heading stub that
    no settle, scroll, or further toggle brought back."""
    source = contents_page(
        "hidden sidebar map",
        """
<style>
  @media (max-width: 1000px) { #contents { display: none; } }
</style>
<h1>Migration plan for the readers already in flight</h1>

<section><h2 id="prepare">Prepare the copy</h2><p>Take a snapshot.</p></section>
<div style="height: 600px"></div>
<section><h2 id="move">Move each cohort</h2><p>Shift one cohort at a time.</p></section>
<div style="height: 600px"></div>
<section><h2 id="verify">Verify both readings</h2><p>Compare the totals.</p></section>
<div style="height: 600px"></div>
""",
    )
    context = browser.new_context(viewport={"width": 1200, "height": 900})
    page = open_page(browser, serve(source), context=context)
    toc = page.locator("#contents")
    nav = page.get_by_role("navigation", name="On this page")
    heading = nav.locator(".lf-toc-heading")

    def rows():
        return nav.locator(".lf-toc-marker").evaluate_all(
            "markers => markers.filter(marker => marker.checkVisibility()"
            " && marker.style.getPropertyValue('--lf-toc-at')).length"
        )

    map_rows = nav.locator(".lf-toc-markers")
    expect(map_rows).to_have_css("display", "block")
    expect(heading).to_be_hidden()
    settled = toc.bounding_box()
    assert settled is not None
    laid = rows()
    assert laid >= 3, f"the fixture laid only {laid} map rows to begin with"

    resized(page, 800, 900)
    # The authored media rule hides the contents element.
    expect(toc).to_have_css("display", "none")
    expect(toc).to_be_hidden()

    resized(page, 1200, 900)
    expect(toc).to_be_visible()
    expect(map_rows).to_have_css("display", "block")
    expect(heading).to_be_hidden()
    assert toc.bounding_box() == settled, (
        f"the map came back as {toc.bounding_box()} rather than {settled}"
    )
    assert rows() == laid, "the map came back without its rows"


def test_a_crowded_document_map_reveals_every_heading_on_one_fitted_scale(
    browser, serve
):
    """Crowded destinations remain a complete route when the user enters it.

    The raw document positions leave less than half a line between neighbors. The
    fitted scale keeps every heading, marker, and label distinct without overflowing."""
    sections = "\n".join(
        f"<section><h2 id='part-{index}'>Migration part {index}</h2>"
        f"<p>Move cohort {index} only after its reading is stable.</p></section>"
        for index in range(1, 31)
    )
    source = contents_page(
        "dense contents map",
        f"""
<h1>A migration with many independently verifiable steps</h1>

{sections}
<div style="height: 1200px"></div>
""",
        toc_id="dense-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    toc = page.locator("#dense-contents")

    expect(toc).to_have_attribute("data-lf-compact", "")
    nav_box = nav.bounding_box()
    assert nav_box is not None
    assert nav.evaluate("node => node.scrollHeight <= node.clientHeight + 1")
    markers = nav.locator(".lf-toc-marker").evaluate_all(
        "markers => markers.map(marker => marker.getBoundingClientRect().top)"
    )
    assert markers[-1] <= nav_box["y"] + nav_box["height"]
    # Neighbours less than half a line apart in the document stand a line apart on
    # the map, which only the fit can have done.
    line = nav.locator("li a").first.evaluate(
        "link => link.getBoundingClientRect().height"
    )
    gaps = [below - above for above, below in pairwise(markers[1:])]
    assert min(gaps) >= line - 1, (line, gaps)

    page.mouse.move(nav_box["x"] + 2, nav_box["y"] + 100)
    page.wait_for_function(
        """nav => {
          const links = [...nav.querySelectorAll('.lf-toc-start a, li a')];
          return links.every(link => getComputedStyle(link).opacity === '1'
            && link.getAnimations().every(m => m.playState === 'finished'));
        }""",
        arg=nav.element_handle(),
    )
    shown = nav.locator(".lf-toc-start a, li a").evaluate_all(
        "links => links.filter(link => getComputedStyle(link).opacity === '1')"
        ".map(link => link.textContent || link.getAttribute('aria-label'))"
    )
    assert len(shown) == nav.locator("a").count(), shown
    label_boxes = nav.locator(".lf-toc-start a, li a").evaluate_all(
        "links => links.map(link => { const box = link.getBoundingClientRect(); "
        "return {top: box.top, bottom: box.bottom}; })"
    )
    assert all(
        right["top"] >= left["bottom"] - 1 for left, right in pairwise(label_boxes)
    ), label_boxes
    first = nav.locator("li a").first
    expect(first).to_have_css("-webkit-line-clamp", "1")
    expect(first).to_have_css("pointer-events", "auto")
    href = first.get_attribute("href")
    first.click()
    expect(page).to_have_url(re.compile(rf"{re.escape(href)}$"))


def test_co_located_headings_share_the_current_title_and_lens_position(browser, serve):
    """The last title at one document position owns both readings of that position."""
    source = contents_page(
        "co-located contents destinations",
        """
<h1>A migration with a shared handoff point</h1>

<div style="height: 500px"></div>
<section style="position: relative; height: 120px">
  <h2 id="handoff" style="position: absolute; top: 0; margin: 0">Handoff</h2>
  <h3 id="checks" style="position: absolute; top: 0; margin: 0">Checks at handoff</h3>
</section>
<div style="height: 1200px"></div>
""",
        toc_id="shared-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    handoff = nav.get_by_role("link", name="Handoff", exact=True)
    checks = nav.get_by_role("link", name="Checks at handoff", exact=True)

    assert handoff.bounding_box()["y"] < checks.bounding_box()["y"]
    page.locator("#checks").evaluate(
        "node => node.scrollIntoView({block: 'start', behavior: 'instant'})"
    )
    expect(checks).to_have_attribute("aria-current", "location")
    alignment = checks.evaluate(
        "node => ({label: node.getBoundingClientRect().top "
        "+ parseFloat(getComputedStyle(node).lineHeight) / 2, "
        "lens: node.closest('nav').querySelector('.lf-toc-window')"
        ".getBoundingClientRect().top})"
    )
    assert alignment["lens"] == pytest.approx(alignment["label"], abs=2), alignment


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_the_lens_follows_the_scroll_in_every_engine(request, serve, engine):
    """The lens shows the reader's place by the browser's own scroll timeline in each
    engine Leaf supports, at the top, the middle and the foot of the document, while
    the map, once its track sticks, stands still in the window."""
    source = contents_page(
        "contents lens in every engine",
        """
<h1>A migration read in every browser</h1>

<section><h2 id="prepare">Prepare</h2><div style="height: 900px"></div></section>
<section><h2 id="move">Move</h2><div style="height: 1400px"></div></section>
<section><h2 id="verify">Verify</h2><div style="height: 700px"></div></section>
""",
        toc_id="lens-contents",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    resized(page, 1400, 900)
    lens = page.locator("#lens-contents .lf-toc-window")
    rows = page.locator("#lens-contents .lf-toc-rows")
    expect(lens).to_be_visible()
    track = []
    stood = []
    for fraction in (0, 0.5, 1):
        page.evaluate(
            "fraction => { const s = document.scrollingElement; "
            "s.scrollTop = (s.scrollHeight - s.clientHeight) * fraction; "
            "return new Promise(done => requestAnimationFrame("
            "() => requestAnimationFrame(done))); }",
            fraction,
        )
        stood.append(rows.bounding_box()["y"])
        track.append(lens.bounding_box()["y"] - stood[-1])
    top, middle, foot = track
    assert top < middle < foot and foot > top + 300, track
    # The map opens level with the page's first line and rises to its sticking line,
    # so it stands still from the middle on (layouts.css).
    assert abs(stood[2] - stood[1]) < 0.5, stood


@pytest.mark.parametrize(
    ("layout", "holder"),
    [
        # A sidebar page's track, as pr-walkthrough holds its contents.
        ("sidebar", "<section>{toc}</section>"),
        # A column's margin sidebar holding the map beside other notes.
        ("column", "{toc}<p>Owner: platform.</p>"),
    ],
)
def test_the_current_entry_follows_the_document_from_a_sticking_track(
    browser, serve, layout, holder
):
    """A track that sticks beside the body scrolls only what it holds, so the outline
    focusing it marks the section the window shows, from the page's scroll."""
    sections = "".join(
        f'<section><h2 id="{name.lower()}">{name}</h2><div style="height: 1200px">'
        "</div></section>"
        for name in ("Prepare", "Move", "Verify")
    )
    source = leaf_page(
        "contents in a sticking track",
        '<aside><div class="layout-track">'
        + holder.format(toc='<lf-toc id="track-contents"></lf-toc>')
        + "</div></aside>"
        + f'<div class="{"layout-column" if layout == "column" else ""}">'
        + f"<header><h1>A migration</h1></header>{sections}</div>",
        layout="sidebar",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    current = page.locator("#track-contents a[aria-current='location']")
    for name in ("Prepare", "Move"):
        page.locator(f"#{name.lower()}").evaluate(
            "node => node.scrollIntoView({block: 'start', behavior: 'instant'})"
        )
        expect(current).to_have_text(name)


def test_the_current_section_is_the_one_that_fills_the_window(browser, serve):
    """A heading risen into the window's top half makes its section current, and one
    lower leaves the section above it current, whose words fill the window. A short
    section reached by its link is current though the next heading stands in the top
    half too."""
    sections = "".join(
        f'<section><h2 id="{name.lower()}">{name}</h2>'
        f'<div style="height: {height}px"></div></section>'
        for name, height in (("Prepare", 1400), ("Move", 120), ("Verify", 1400))
    )
    source = contents_page("current section", f"<h1>A migration</h1>{sections}")
    page = open_page(browser, serve(source))
    resized(page, 1728, 999)
    current = page.locator("#contents a[aria-current='location']")
    move = page.locator("#move")
    for top, name in ((147, "Move"), (700, "Prepare")):
        move.evaluate(
            "(node, top) => scrollTo({behavior: 'instant', "
            "top: node.getBoundingClientRect().top + scrollY - top})",
            top,
        )
        expect(current).to_have_text(name)

    page.locator("#contents a[href='#move']").evaluate("node => node.click()")
    expect(page).to_have_url(re.compile(r"#move$"))
    expect(current).to_have_text("Move")
    assert page.locator("#verify").evaluate(
        "node => node.getBoundingClientRect().top < innerHeight / 2"
    )


def test_a_framed_page_s_current_section_is_read_against_its_own_window(browser, serve):
    """A page framed low in its host, as a window sample stands, scrolls in a window of
    its own, and its current section is the one filling that window's top half, not
    the host's."""
    sections = "".join(
        f'<section><h2 id="{name.lower()}">{name}</h2>'
        '<div style="height: 1400px"></div></section>'
        for name in ("Prepare", "Move", "Verify")
    )
    page = open_page(
        browser,
        serve(contents_page("framed contents", f"<h1>A migration</h1>{sections}")),
    )
    resized(page, 1728, 999)
    page.evaluate("""() => {
      const frame = document.createElement('iframe');
      frame.id = 'frame';
      frame.title = 'Framed';
      frame.style.cssText =
        'position: fixed; inset: 600px auto auto 0; width: 1600px; height: 800px';
      frame.src = location.href;
      document.body.append(frame);
    }""")
    embedded = page.locator("#frame").element_handle().content_frame()
    wait_until_ready(embedded)
    current = embedded.locator("#contents a[aria-current='location']")
    embedded.locator("#move").evaluate(
        "node => scrollTo({behavior: 'instant', "
        "top: node.getBoundingClientRect().top + scrollY - 100})"
    )
    expect(current).to_have_text("Move")


def test_a_route_too_long_for_its_labels_leaves_its_deepest_level_off_the_map(
    browser, serve
):
    """A route whose labels don't fit down the map even a line each leaves its deepest
    level of sections off the map, then the next, until the rest fit, and each label
    that stays stands at its marker. While the reader is in a section left off the map,
    the section above it on the map is current, and a thread in it marks that row, as a
    thread under a heading in a closed disclosure does. A taller window brings the level
    back, and at rest the map lays nothing over the document."""
    sections = "\n".join(
        f"<section><h2 id='part-{index}'>Migration part {index}</h2><p>Words.</p>"
        + "".join(
            f"<h3 id='part-{index}-{step}'>Step {index}.{step}</h3><p>Words.</p>"
            for step in range(1, 4)
        )
        + (
            "<details><summary>Rollback</summary>"
            "<h3 id='part-12-rollback'>Roll back part 12</h3><p>Words.</p></details>"
            if index == 12
            else ""
        )
        + "</section>"
        for index in range(1, 21)
    )
    source = contents_page(
        "long contents route",
        "<h1>A migration with more steps than the margin can show at once</h1>"
        + sections,
        toc_id="long-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    toc = page.locator("#long-contents")
    nav = page.get_by_role("navigation", name="On this page")
    part = nav.get_by_role("link", name="Migration part 7", exact=True)
    step = nav.locator('a[href="#part-7-2"]')
    rollback_part = nav.get_by_role("link", name="Migration part 12", exact=True)
    before_rollback = nav.locator('a[href="#part-12-3"]')
    expect(step).to_be_hidden()
    expect(part).to_have_css("visibility", "visible")
    placed = toc.evaluate(LABELS_AT_MARKERS)
    assert len(placed) == 21, placed
    assert all(abs(label - marker) <= 1 for label, marker in placed), placed

    page.locator("#part-7-2").evaluate("node => node.scrollIntoView({block: 'start'})")
    scroll_settled(page)
    expect(part).to_have_attribute("aria-current", "location")

    for anchor, text in [
        ("part-7-2", "Who runs this step?"),
        ("part-12-rollback", "When?"),
    ]:
        append_command(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": {"section": anchor},
            },
        )
    told(page)
    expect(part.locator("xpath=..")).to_have_attribute("data-lf-toc-mark", "thread")
    expect(rollback_part.locator("xpath=..")).to_have_attribute(
        "data-lf-toc-mark", "thread"
    )
    assert preview_parts(part, route="focus") == ["1 thread"]
    page.keyboard.press("Escape")

    resized(page, 1400, 1800)
    expect(step).to_be_visible()
    expect(step.locator("xpath=..")).to_have_attribute("data-lf-toc-mark", "thread")
    expect(part.locator("xpath=..")).not_to_have_attribute("data-lf-toc-mark", "thread")
    expect(before_rollback.locator("xpath=..")).to_have_attribute(
        "data-lf-toc-mark", "thread"
    )
    assert len(toc.evaluate(LABELS_AT_MARKERS)) == 81

    # In the narrowed sidebar the labels reveal as the map does, so at rest they lay
    # nothing over the document's words.
    resized(page, 1188, 600)
    page.evaluate(RELEASE_FOCUS)
    page.mouse.move(1100, 500)
    expect(nav.locator(".lf-toc-labels")).to_have_css("opacity", "0")
    title = page.locator("h1").bounding_box()
    assert page.evaluate(
        "p => document.elementFromPoint(p.x, p.y)?.closest('h1') !== null",
        {"x": title["x"] + 4, "y": title["y"] + title["height"] / 2},
    ), "the resting map covers the document's title"


def test_a_route_too_long_at_its_top_level_keeps_as_many_sections_as_fit(
    browser, serve
):
    """Where even the top level's labels don't fit down the map, the map keeps as many
    of its sections as fit, spread from the first to the last, each label at its marker
    and in the route's order."""
    source = contents_page(
        "flat contents route",
        "<h1>A migration of many single steps</h1>"
        + "".join(
            f"<section><h2 id='step-{index}'>Step {index}</h2><p>Words.</p></section>"
            for index in range(1, 121)
        ),
        toc_id="flat-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 700)
    toc = page.locator("#flat-contents")
    placed = toc.evaluate(LABELS_AT_MARKERS)
    assert 1 < len(placed) < 121, placed
    assert all(abs(label - marker) <= 1 for label, marker in placed), placed
    tops = [label for label, _ in placed]
    assert all(below > above for above, below in pairwise(tops)), tops
    nav = page.get_by_role("navigation", name="On this page")
    expect(nav.get_by_role("link", name="Step 120", exact=True)).to_be_visible()
    # One more label would not fit down the track.
    room = toc.evaluate("""toc => {
      const links = [...toc.querySelectorAll('.lf-toc-labels a')]
        .filter(link => link.checkVisibility({visibilityProperty: true}));
      const heights = links.map(link => link.getBoundingClientRect().height);
      return {
        labels: heights.reduce((sum, height) => sum + height, 0),
        more: Math.min(...heights),
        // The first label may stand half its line above the track.
        above: parseFloat(getComputedStyle(links[0]).lineHeight) / 2,
        track: toc.querySelector('.lf-toc-rows').getBoundingClientRect().height,
      };
    }""")
    assert room["labels"] + room["more"] > room["track"] + room["above"] + 1, room


def test_the_document_map_remeasures_tab_swaps_and_skips_hidden_headings(
    browser, serve
):
    """An equal-height panel swap changes the map without resizing the document.

    Both panels occupy the same outer height but put their heading at a different point.
    The active panel's heading must stand on the map at its own place and the hidden
    panel's nowhere; at the bottom, current location means the last visible heading rather than the
    last heading in DOM order."""
    source = contents_page(
        "tabbed contents map",
        """
<h1>Two routes through the same migration window</h1>
<style>#first-route, #second-route { height: 1100px; overflow: hidden; }</style>

<lf-tabs id="routes">
  <lf-tab id="first-route" label="First route">
    <h2 id="first-heading">Prepare the readers before opening the window</h2>
    <div style="height: 900px"></div>
  </lf-tab>
  <lf-tab id="second-route" label="Second route">
    <div style="height: 420px"></div>
    <h2 id="second-heading">Verify the readers after closing the window</h2>
    <div style="height: 480px"></div>
  </lf-tab>
</lf-tabs>
""",
        toc_id="tab-contents",
    )
    page = open_page(browser, serve(source))
    resized(page, 1400, 900)
    nav = page.get_by_role("navigation", name="On this page")
    first = nav.locator('a[href="#first-heading"]')
    second = nav.locator('a[href="#second-heading"]')
    # Where a heading's marker stands on the map, or None where it stands nowhere.
    at = (
        "link => { const marker = (" + MARKER_OF + ")(link.parentElement); "
        "return marker.checkVisibility({visibilityProperty: true}) "
        "? parseFloat(marker.style.getPropertyValue('--lf-toc-at')) : null; }"
    )
    main_height = page.locator("main").evaluate("node => node.scrollHeight")
    first_at = first.evaluate(at)
    assert first_at is not None
    assert second.evaluate(at) is None
    expect(first).to_be_visible()
    expect(second).to_be_hidden()

    page.evaluate(
        "document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight"
    )
    expect(first).to_have_attribute("aria-current", "location")
    expect(second).not_to_have_attribute("aria-current", "location")

    page.get_by_role("tab", name="Second route").click()
    page.wait_for_function(
        f"link => ({at})(link) !== null", arg=second.element_handle()
    )
    assert page.locator("main").evaluate("node => node.scrollHeight") == main_height
    assert first.evaluate(at) is None
    # The second panel's heading stands 420px further down the document.
    assert second.evaluate(at) > first_at + 100
    expect(first).to_be_hidden()
    expect(second).to_be_visible()
    page.evaluate(
        "document.scrollingElement.scrollTop = document.scrollingElement.scrollHeight"
    )
    expect(second).to_have_attribute("aria-current", "location")
    expect(first).not_to_have_attribute("aria-current", "location")


# Each contents row's words and the mark it wears, for the rows whose mark shows: the
# outline's dot on its rule, or the map's marker ringed in the mark's colour. Where you
# are, the map fills the marker in the accent instead, so a thread there shows only in
# its link's preview.
ROW_MARKS = """(toc) => {
  const colour = (token) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = `var(${token})`;
    const value = getComputedStyle(probe).color;
    probe.remove();
    return value;
  };
  const marks = { thread: colour('--lf-accent'), 'on-me': colour('--lf-ok') };
  const markers = [...toc.querySelectorAll('.lf-toc-marker')];
  return Object.fromEntries([...toc.querySelectorAll('.lf-toc-start, li')]
    .filter((row, index) => row.dataset.lfTocMark && (
      row.querySelector(':scope > .lf-toc-mark')?.checkVisibility()
      || (markers[index].checkVisibility({visibilityProperty: true})
        && !markers[index].hasAttribute('data-lf-current')
        && getComputedStyle(markers[index], '::before').borderTopColor
          === marks[row.dataset.lfTocMark])))
    .map((row) => [row.querySelector('a').textContent.trim(), row.dataset.lfTocMark]));
}"""
# Where each shown row's link and marker stand, which no mark may move.
ROW_BOXES = """(toc) => [...toc.querySelectorAll('li, .lf-toc-start')]
  .filter((row) => row.checkVisibility())
  .map((row) => [row.querySelector('a').getBoundingClientRect(),
    row.getBoundingClientRect()]
    .map((box) => [box.x, box.y, box.width, box.height].map(Math.round).join(',')))"""
# The rows whose outline dot stands among their words rather than on the rule before them.
MARKS_IN_WORDS = """(toc) => [...toc.querySelectorAll('.lf-toc-mark')]
  .filter((mark) => mark.checkVisibility())
  .map((mark) => {
    const holder = mark.closest('li, .lf-toc-start, summary, p');
    return [mark, holder.querySelector(':scope > a') ?? holder];
  })
  .filter(([mark, link]) => {
    const text = [...link.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
    const words = document.createRange();
    words.selectNodeContents(text);
    return mark.getBoundingClientRect().right > words.getClientRects()[0].left - 2;
  })
  .map(([, link]) => link.textContent.trim())"""
# Whether a row draws its section as changed.
# Whether a row's section is drawn as changed: on the map, its marker's stretch of the
# spine; in the column, the stretch of the outline's rule beside the row.
CHANGED = (
    """(row) => [("""
    + MARKER_OF
    + """)(row), row].some((node) => node.checkVisibility()
  && getComputedStyle(node, '::after').content !== 'none'
  && parseFloat(getComputedStyle(node, '::after').height) > 0)"""
)


def test_each_contents_row_marks_where_its_section_s_threads_on_me_and_changes_stand(
    browser, serve
):
    """The runbook fixture holds open threads on its lede and under four headings, a
    resolved one under a fifth, a question waiting on the user in two sections, and an
    earlier version. Each row of its contents wears one mark for its section, an On Me
    item outranking a thread: a halo round its marker on the map's spine, a haloed dot
    on the column outline's rule. Its link previews how many of each, which a screen
    reader hears where Tab lands on it; what stands before the first section is the map's title row's, and in the column,
    whose disclosure leaves that row out, its open toggle's. A thread arriving marks its
    section; the changes view draws each changed section as its stretch of the spine or
    the rule. No mark moves a row or stands among its words."""
    page = open_page(
        clocked(browser),
        serve(named_source("sidebar-contents")),
    )
    toc = page.locator("lf-toc")
    toggle = toc.locator(".lf-toc-toggle")
    held = {
        "Record the baseline": "thread",
        "Create the new credentials": "thread",
        "Switch the services": "on-me",
        "Ledger": "thread",
        "Retire the old password": "on-me",
    }
    # Each row's, the title row's, and the toggle's and the label's, which carry it.
    page.wait_for_function(
        "(toc) => toc.querySelectorAll(':not(.lf-toc-marker)[data-lf-toc-mark]')"
        ".length === 8",
        arg=toc.element_handle(),
    )
    # The title row is where the reader is, so the map fills its marker, and its thread
    # stays on the row for the preview.
    assert toc.evaluate(ROW_MARKS) == held
    expect(toc.locator(".lf-toc-start")).to_have_attribute("data-lf-toc-mark", "thread")
    rendered(page)
    assert toc.evaluate(MARKS_IN_WORDS) == []
    boxes = toc.evaluate(ROW_BOXES)

    # A row's preview says its counts alone, which a screen reader hears after the
    # link's name, since the link's words already say the section.
    ledger = toc.get_by_role("link", name="Ledger")
    assert preview_parts(ledger, route="focus") == ["2 threads"]
    assert ledger.evaluate(
        "(link) => (link.ariaDescribedByElements ?? []).map((tip) => tip.textContent)"
    ) == ["2 threads"]
    page.keyboard.press("Escape")
    # A row with nothing to count previews nothing past the words it shows.
    page.mouse.move(2, 2)
    access = toc.get_by_role("link", name="Confirm access")
    access_box = access.bounding_box()
    assert access_box is not None
    # The map reveals the label from its spine.
    page.mouse.move(access_box["x"] + 4, access_box["y"] + 4)
    access.hover()
    # The page's clock runs past the rest a pointer's preview waits for.
    dwelt(page)
    expect(page.locator("#lf-preview")).to_be_hidden()

    append_command(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 2,
            "text": "Who grants the vault access?",
            "anchor": {"section": "rotation-access"},
        },
    )
    told(page)
    expect(toc.locator("li", has_text="Confirm access")).to_have_attribute(
        "data-lf-toc-mark", "thread"
    )
    assert toc.evaluate(ROW_MARKS) == {**held, "Confirm access": "thread"}
    show_changes(page)
    expect(toc.locator(":not(.lf-toc-marker)[data-lf-toc-changed]")).to_have_count(3)
    rendered(page)
    assert toc.evaluate(ROW_BOXES) == boxes, "a mark moved the map"
    verify = toc.locator("li", has_text="Verify")
    assert verify.evaluate(CHANGED)
    # Versions hands focus to the panel's leaf as its Compare closes it; back on the
    # map's row, the map stands open under the pointer again.
    toc.get_by_role("link", name="Ledger").focus()
    assert preview_parts(toc.get_by_role("link", name="Switch the services")) == [
        "1 waiting on me · 1 thread · 1 change"
    ]
    # A changed stretch is a change mark, so hiding annotations hides it, as it hides
    # the change's bar in the margin (toc.css).
    page.evaluate(RELEASE_FOCUS)
    chrome = page.locator(CHROME_ROOT)
    face = (
        "(row) => getComputedStyle((" + MARKER_OF + ")(row), '::after').backgroundColor"
    )
    drawn = verify.evaluate(face)
    assert drawn != "rgba(0, 0, 0, 0)"
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(chrome).to_have_attribute("data-lf-annotations-hidden", "")
    assert verify.evaluate(face) == "rgba(0, 0, 0, 0)"
    page.keyboard.press("g")
    page.keyboard.press("Shift+H")
    expect(chrome).not_to_have_attribute("data-lf-annotations-hidden", re.compile(".*"))
    assert verify.evaluate(face) == drawn

    # Where the track stacks over the body, the outline the reader opens marks the same
    # sections in the gutter beside its rule, the changed ones on the rule.
    page.evaluate(RELEASE_FOCUS)
    resized(page, 700, 900)
    rendered(page)
    expect(toc.locator("details")).not_to_have_attribute("open", "")
    expect(toggle.locator(".lf-toc-mark")).to_be_hidden()
    toggle.click()
    expect(toc.locator("details")).to_have_attribute("open", "")
    rendered(page)
    assert toc.evaluate(ROW_MARKS) == {**held, "Confirm access": "thread"}
    expect(toggle).to_have_attribute("data-lf-toc-mark", "thread")
    expect(toggle.locator(".lf-toc-mark")).to_be_visible()
    assert toc.evaluate(MARKS_IN_WORDS) == []
    assert verify.evaluate(CHANGED)
    assert preview_parts(toggle, route="focus") == [
        "Before the first section",
        "1 thread",
    ]
    page.keyboard.press("Escape")
    # Where the only clear room beside a row holds one line, that line is its count.
    preview = page.locator("#lf-preview")
    assert preview_parts(toc.get_by_role("link", name="Verify"), route="focus") == [
        "1 change"
    ]
    expect(preview.locator("[data-lf-clamp], [data-lf-cut]")).to_have_count(0)
    page.keyboard.press("Escape")
    with_changes = toc.evaluate(ROW_BOXES)
    show_changes(page)
    expect(toc.locator("[data-lf-toc-changed]")).to_have_count(0)
    rendered(page)
    assert toc.evaluate(ROW_BOXES) == with_changes, "a mark moved the outline"


def test_the_outline_beside_the_body_marks_its_introduction_on_its_label(
    browser, serve
):
    """Beside the body the outline leaves the title row out, since the title stands
    beside it, so its "On this page" label carries the marks of what stands before the
    first section, clear of its words, and a pointer resting on it reads them."""
    source = leaf_page(
        "sidebar contents",
        '<header><h1>Review</h1></header><aside id="rail"><div class="layout-track">'
        '<lf-toc id="contents"></lf-toc></div></aside><div id="body">'
        '<p id="lede">Why the review moved.</p>'
        '<section id="s1"><h2>Inputs</h2><p id="inputs">Three teams.</p></section>'
        '<section id="s2"><h2>Outputs</h2><p>Finance.</p></section></div>',
        layout="sidebar",
    )
    comment = {"kind": "comment", "author": "user", "revision": 1, "text": "Which?"}
    page = open_page(
        browser,
        serve(
            source,
            events=[
                {**comment, "anchor": {"section": "lede"}},
                {**comment, "anchor": {"section": "inputs"}},
            ],
        ),
    )
    resized(page, 1440, 900)
    toc = page.locator("lf-toc")
    label = toc.locator(".lf-toc-heading")
    expect(toc.locator("summary")).to_be_hidden()
    expect(label).to_have_attribute("data-lf-toc-mark", "thread")
    expect(label.locator(".lf-toc-mark")).to_be_visible()
    expect(toc.locator(".lf-toc-start")).to_be_hidden()
    assert toc.evaluate(ROW_MARKS) == {"Inputs": "thread"}
    assert toc.evaluate(MARKS_IN_WORDS) == []
    assert preview_parts(label) == ["Before the first section", "1 thread"]


def test_an_anchored_on_me_thread_marks_its_contents_section_on_me(browser, serve):
    """On Me is a higher level than threads: an anchored thread waiting on the user
    marks its contents row with On Me's green halo and counts under waiting on me,
    dropping down to a plain blue thread mark once the user answers it."""
    source = leaf_page(
        "anchored on me contents",
        '<header><h1>Release check</h1></header><aside id="rail"><div class="layout-track">'
        '<lf-toc id="contents"></lf-toc></div></aside><div id="body">'
        '<section id="s-ask"><h2>Rollout</h2><p id="p-ask">Can we cut over tonight?</p></section>'
        '<section id="s-mixed"><h2>Backups</h2><p id="p-mixed">Retention is thirty days.</p></section>'
        '<section id="s-fyi"><h2>Notes</h2><p id="p-fyi">Logs rotate hourly.</p></section></div>',
        layout="sidebar",
    )
    events = [
        {
            "id": "ask-thread",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"section": "p-ask"},
            "obligation": True,
            "text": "Should we cut over tonight?",
        },
        {
            "id": "mixed-ask",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"section": "p-mixed"},
            "obligation": True,
            "text": "Keep thirty days or ninety?",
        },
        {
            "id": "mixed-fyi",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"section": "p-mixed"},
            "text": "Snapshots passed last night.",
        },
        {
            "id": "fyi-thread",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"section": "p-fyi"},
            "text": "FYI: log rotation is automatic.",
        },
    ]
    page = open_page(clocked(browser), serve(source, events=events))
    resized(page, 1440, 900)
    toc = page.locator("lf-toc")
    rollout = toc.locator("li", has_text="Rollout")
    backups = toc.locator("li", has_text="Backups")
    notes = toc.locator("li", has_text="Notes")
    expect(rollout).to_have_attribute("data-lf-toc-mark", "on-me")
    expect(backups).to_have_attribute("data-lf-toc-mark", "on-me")
    expect(notes).to_have_attribute("data-lf-toc-mark", "thread")
    assert toc.evaluate(ROW_MARKS) == {
        "Rollout": "on-me",
        "Backups": "on-me",
        "Notes": "thread",
    }
    assert preview_parts(toc.get_by_role("link", name="Rollout"), route="focus") == [
        "1 waiting on me"
    ]
    assert preview_parts(toc.get_by_role("link", name="Backups"), route="focus") == [
        "1 waiting on me · 1 thread"
    ]
    assert preview_parts(toc.get_by_role("link", name="Notes"), route="focus") == [
        "1 thread"
    ]

    # Answering the On Me thread leaves it open as an ordinary thread: the section drops
    # from On Me's green halo to a plain blue thread mark.
    append_command(
        serve.page_dir,
        {
            "id": "ask-answer",
            "kind": "reply",
            "author": "user",
            "parent": "ask-thread",
            "revision": 1,
            "text": "Yes, cut over tonight.",
        },
    )
    told(page)
    expect(rollout).to_have_attribute("data-lf-toc-mark", "thread")
    assert toc.evaluate(ROW_MARKS) == {
        "Rollout": "thread",
        "Backups": "on-me",
        "Notes": "thread",
    }
    page.keyboard.press("Escape")
    assert preview_parts(toc.get_by_role("link", name="Rollout"), route="focus") == [
        "1 thread"
    ]


def test_quoted_on_me_threads_mark_their_exact_subsection_in_contents(browser, serve):
    """Both a broader-section quoted thread and a quote-only thread land under the
    exact subsection holding their quoted paragraph in `lf-toc`, and stay on that
    subsection when answered and downgraded from On Me to ordinary threads."""
    quote = "The canary runs for twenty minutes before promotion."
    source = leaf_page(
        "quoted on me contents",
        '<header><h1>Deploy guide</h1></header><aside id="rail"><div class="layout-track">'
        '<lf-toc id="contents"></lf-toc></div></aside><div id="body">'
        '<section id="outer"><h2>Outer</h2><p>Overview text.</p>'
        f'<section id="inner"><h3>Inner</h3><p>{quote}</p></section>'
        "</section></div>",
        layout="sidebar",
    )
    events = [
        {
            "id": "broad-quote-ask",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"section": "outer", "quote": quote},
            "obligation": True,
            "text": "Keep twenty minutes?",
        },
        {
            "id": "quote-only-ask",
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "anchor": {"quote": quote},
            "obligation": True,
            "text": "Should promotion be automatic?",
        },
    ]
    page = open_page(clocked(browser), serve(source, events=events))
    resized(page, 1440, 900)
    toc = page.locator("lf-toc")
    inner = toc.locator("li", has_text="Inner")
    expect(inner).to_have_attribute("data-lf-toc-mark", "on-me")
    assert toc.evaluate(ROW_MARKS) == {"Inner": "on-me"}
    assert preview_parts(toc.get_by_role("link", name="Inner"), route="focus") == [
        "2 waiting on me"
    ]

    for parent, text in [
        ("broad-quote-ask", "Twenty minutes is right."),
        ("quote-only-ask", "Manual promotion."),
    ]:
        append_command(
            serve.page_dir,
            {
                "id": f"{parent}-reply",
                "kind": "reply",
                "author": "user",
                "parent": parent,
                "revision": 1,
                "text": text,
            },
        )
    told(page)
    expect(inner).to_have_attribute("data-lf-toc-mark", "thread")
    assert toc.evaluate(ROW_MARKS) == {"Inner": "thread"}
    page.keyboard.press("Escape")
    assert preview_parts(toc.get_by_role("link", name="Inner"), route="focus") == [
        "2 threads"
    ]


def test_a_gloss_opens_at_its_phrase_for_pointer_keyboard_and_touch(browser, serve):
    """The explanation is a glance, not a mouse-only tooltip: the phrase previews it to
    a resting pointer and to Tab, which reaches its Explain control, in the face every
    preview wears (annotations/preview.js), and a click pins it as the page's card for mouse or
    touch. The preview and the card each stay inside the viewport, Escape puts either
    away, and both the phrase and explanation remain the page's authored words."""
    source = leaf_page(
        "gloss",
        """
<h1>Rollout</h1>
<p style="margin-top: 110vh; text-align: right">
  Start with a
  <lf-gloss id="gloss-path"
    >walking skeleton<span popover>A thin, end-to-end path through the real system.</span></lf-gloss
  >.
</p>
""",
    )
    url = serve(source)
    page = open_page(browser, url)
    gloss = page.locator("#gloss-path")
    mark = gloss.get_by_role("button", name="Explain “walking skeleton”")
    bubble = page.locator("#gloss-path > [popover]")

    expect(bubble).to_be_hidden()
    affordance = gloss.evaluate(
        """el => {
          const phrase = getComputedStyle(el);
          const mark = el.querySelector('.lf-gloss-mark');
          // The phrase's words are the gloss's text, after the box its drawing stands in.
          const said = [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
          const words = document.createRange();
          words.selectNodeContents(said);
          const tokens = document.createElement('span');
          tokens.style.cssText = 'color: var(--lf-accent)';
          document.body.append(tokens);
          const tokenStyle = getComputedStyle(tokens);
          const accent = tokenStyle.color;
          tokens.remove();
          return {
            accent,
            extraWidth: el.getBoundingClientRect().width - words.getBoundingClientRect().width,
            underline: phrase.textDecorationColor,
            markOpacity: getComputedStyle(mark).opacity,
            markText: mark.textContent,
            markWidth: mark.getBoundingClientRect().width,
            pointer: phrase.cursor,
          };
        }"""
    )
    assert affordance["markText"] == ""
    assert affordance["markWidth"] == 1
    assert affordance["markOpacity"] == "0"
    assert affordance["pointer"] == "help"
    assert affordance["extraWidth"] == pytest.approx(0, abs=1)
    assert affordance["underline"] == affordance["accent"]
    preview = page.locator("#lf-preview")
    words = "A thin, end-to-end path through the real system."
    assert mark.evaluate(
        """button => button.ariaDescribedByElements?.[0] ===
          button.closest("lf-gloss").querySelector(":scope > [popover]")"""
    )
    gloss.hover()
    expect(preview).to_be_visible()
    expect(preview.locator(".lf-preview-word")).to_have_text("walking skeleton")
    expect(preview.locator(".lf-preview-detail")).to_have_text(words)
    expect(bubble).to_be_hidden()
    rect = preview.evaluate("el => el.getBoundingClientRect().toJSON()")
    viewport = page.evaluate("() => ({ width: innerWidth, height: innerHeight })")
    assert rect["left"] >= 0 and rect["right"] <= viewport["width"]
    assert rect["top"] >= 0 and rect["bottom"] <= viewport["height"]
    # WCAG's hover-content route: Escape dismisses it without the pointer moving or
    # focus going to a control the user never used.
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()

    # A press pins the page's card, which the phrase's preview no longer covers.
    # Auto popovers light-dismiss on a press outside the card. The phrase is outside
    # the card too, so the click that pins must reconcile the browser's just-closed
    # popover with the widget state before the pointer leaves.
    gloss.click(position={"x": 20, "y": 8})
    page.mouse.move(0, 0)
    expect(bubble).to_be_visible()
    expect(bubble).to_have_text(words)
    rect = bubble.evaluate("el => el.getBoundingClientRect().toJSON()")
    assert rect["left"] >= 0 and rect["right"] <= viewport["width"]
    assert rect["top"] >= 0 and rect["bottom"] <= viewport["height"]
    gloss.hover()
    expect(preview).to_be_hidden()
    gloss.click(position={"x": 20, "y": 8})
    expect(bubble).to_be_hidden()
    expect(mark).to_have_attribute("aria-expanded", "false")
    gloss.click(position={"x": 20, "y": 8})
    expect(bubble).to_be_visible()
    page.locator("h1").click()
    expect(bubble).to_be_hidden()

    page.mouse.move(0, 0)
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("Tab")
    expect(mark).to_be_focused()
    expect(preview.locator(".lf-preview-detail")).to_have_text(words)
    expect(bubble).to_be_hidden()
    expect(gloss).to_have_css("outline-style", "solid")
    page.keyboard.press("Escape")
    expect(preview).to_be_hidden()

    # Enter pins the card while the phrase's words stand selected: a press from the
    # keyboard ends no selection, so the selected words don't refuse it.
    gloss.evaluate(
        """el => {
          // The phrase's words are the gloss's text, after the box its drawing stands in.
          const said = [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim());
          const words = document.createRange();
          words.selectNodeContents(said);
          getSelection().removeAllRanges();
          getSelection().addRange(words);
        }"""
    )
    expect(mark).to_be_focused()
    page.keyboard.press("Enter")
    expect(bubble).to_be_visible()
    page.keyboard.press("Escape")
    expect(bubble).to_be_hidden()

    assert (
        gloss.evaluate(
            "el => [...el.childNodes].find((node) => node.nodeType === 3 && node.data.trim()).data.trim()"
        )
        == "walking skeleton"
    )
    page.close()

    # A real touch context, not a mouse click standing in for one: the tap pins the
    # explanation without a hover state, and a tap elsewhere light-dismisses it.
    context = browser.new_context(
        viewport={"width": 420, "height": 900}, has_touch=True
    )
    touch = open_page(browser, url, context=context)
    touch_gloss = touch.locator("#gloss-path")
    touch_bubble = touch_gloss.locator(":scope > [popover]")
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_visible()
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_hidden()
    touch_gloss.tap(position={"x": 20, "y": 8})
    expect(touch_bubble).to_be_visible()
    touch.locator("h1").tap()
    expect(touch_bubble).to_be_hidden()


def test_another_auto_popover_can_dismiss_a_gloss_before_its_open_is_reported(
    browser, serve
):
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Gloss beside another popover",
                '<h1>Rollout</h1><p><lf-gloss id="term">cohort'
                "<span popover>A group of users.</span></lf-gloss></p>"
                '<div id="other" popover>Rollout options</div>',
            )
        ),
    )
    card = page.locator("#term > [popover]")
    mark = page.get_by_role("button", name="Explain “cohort”")
    expect(mark).to_have_attribute("aria-expanded", "false")
    card.evaluate(
        """card => {
          window.glossToggle = null;
          card.addEventListener('toggle', event => {
            window.glossToggle = event.newState;
          }, {once: true});
          card.showPopover();
          document.querySelector('#other').showPopover();
        }"""
    )
    page.wait_for_function("window.glossToggle !== null")
    assert page.locator(":popover-open").evaluate_all(
        "popovers => popovers.map(popover => popover.id)"
    ) == ["other"]
    expect(mark).to_have_attribute("aria-expanded", "false")
    card.evaluate("card => card.showPopover()")
    expect(mark).to_have_attribute("aria-expanded", "true")
    card.evaluate("""card => {
      card.hidePopover();
      card.parentElement.querySelector('button').click();
    }""")
    expect(card).to_be_visible()
    expect(mark).to_have_attribute("aria-expanded", "true")


def test_a_touch_does_not_change_a_held_mouse_press_on_a_gloss(browser, serve):
    context = browser.new_context(
        viewport={"width": 520, "height": 400}, has_touch=True
    )
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Gloss press",
                '<h1>Rollout</h1><p><lf-gloss id="term" '
                'style="display:inline-block;touch-action:none;user-select:none">'
                "walking skeleton<span popover>A thin path.</span></lf-gloss></p>",
            )
        ),
        context=context,
    )
    phrase = page.locator("#term")
    card = phrase.locator(":scope > [popover]")
    phrase.tap(position={"x": 15, "y": 8})
    expect(card).to_be_visible()
    box = phrase.bounding_box()
    assert box is not None
    x, y = box["x"] + 15, box["y"] + 8
    cdp = context.new_cdp_session(page)
    page.mouse.move(x, y)
    page.mouse.down()
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": x + 25, "y": y}]},
    )
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchMove", "touchPoints": [{"x": x + 200, "y": y + 50}]},
    )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.mouse.up()
    expect(card).to_be_hidden()


def test_a_nested_platform_control_does_not_pin_its_gloss(browser, serve):
    """A nested control owns its click even when its platform contract is an ARIA role."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "gloss control",
                "<h1>Term</h1><p><lf-gloss>"
                'term <span role="button" tabindex="0">work it</span>'
                "<span popover>An explanation.</span></lf-gloss></p>",
            )
        ),
    )
    control = page.get_by_role("button", name="work it", exact=True)
    bubble = page.get_by_role("note")
    control.hover()
    # The nested control's face says its name, so the gloss around it previews.
    expect(page.locator("#lf-preview .lf-preview-detail")).to_have_text(
        "An explanation."
    )
    control.click()
    page.mouse.move(0, 0)
    page.evaluate(RELEASE_FOCUS)
    expect(bubble).to_be_hidden()


# Enough reading to stand a gloss out of the window, below or above it.
GLOSS_FILLER = "".join(f"<p>Reading context {n}.</p>" for n in range(60))


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_comment_on_a_gloss_reopens_its_explanation(request, serve, engine):
    """The explanation is the author's words in a popover, so a comment can rest on
    it like any passage. Following that comment from its thread (Show on page) opens
    the card as a press on its phrase does: the phrase comes into view and the card
    stands at it, though the phrase stood out of the window. A durable thread cannot
    point to words the page then keeps closed, or holds out of view."""
    tip = "A thin, end-to-end path through the real system."
    source = leaf_page(
        "gloss comment",
        f"""
<h1>Rollout</h1>{GLOSS_FILLER}
<p>Start with a <lf-gloss id="gloss-path">walking skeleton<span popover>{tip}</span></lf-gloss>.</p>
""",
    )
    page = open_page(
        request.getfixturevalue(engine), serve(source, anchored=[("gloss-path", tip)])
    )
    bubble = page.locator("#gloss-path > [popover]")

    expect(bubble).to_be_hidden()
    choose_threads_in_panel(page)
    open_threads(page)
    page.locator(".lf-fp-thread").click()
    page.locator(".lf-fp-head").get_by_role("button", name="Show on page").click()
    expect(bubble).to_be_in_viewport()
    expect(page.locator("#gloss-path")).to_be_in_viewport()


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_search_step_onto_a_gloss_s_words_opens_its_card_at_its_phrase(
    request, serve, engine
):
    """Search counts a gloss's explanation, and a step onto it opens the card as a
    press on the phrase does: the phrase comes into view and the card stands at it,
    while the search field keeps focus. Firefox holds a card whose phrase is out of view
    at the window's edge, so the phrase is asked too. The card closes as the next step
    goes elsewhere, and as the search ends."""
    source = leaf_page(
        "gloss search",
        f"""
<h1>Rollout</h1><p id="near">Quartzite near the top.</p>{GLOSS_FILLER}
<p>Start with a <lf-gloss id="gloss-path">walking skeleton<span popover>A thin
path through the quartzite system.</span></lf-gloss>.</p>{GLOSS_FILLER}
""",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    phrase = page.locator("#gloss-path")
    card = page.locator("#gloss-path > [popover]")
    page.keyboard.press("/")
    search = page.get_by_role("searchbox", name="Search page text")
    status = page.locator(".lf-page-search-status")
    search.fill("quartzite")
    expect(status).to_have_text("1 of 2")
    expect(card).to_be_hidden()

    search.press("Tab")
    expect(status).to_have_text("2 of 2")
    expect(card).to_be_in_viewport()
    expect(phrase).to_be_in_viewport()
    expect(search).to_be_focused()

    search.press("Shift+Tab")
    expect(status).to_have_text("1 of 2")
    expect(card).to_be_hidden()
    expect(page.locator("#near")).to_be_in_viewport()

    search.press("Tab")
    expect(card).to_be_in_viewport()
    search.press("Escape")
    expect(status).to_be_hidden()
    expect(card).to_be_hidden()


# Whether `card` takes a press in the window: the middle of what of it the window holds
# lands on it, whatever stands over it. Nothing on the card turns presses off, so a card
# that takes none isn't drawn there. A card its anchor's visibility hides takes none in
# every engine, though Chromium's computed `visibility` doesn't say so.
CARD_DRAWN = """(card) => {
  const box = card.getBoundingClientRect();
  const left = Math.max(box.left, 0), right = Math.min(box.right, innerWidth);
  const top = Math.max(box.top, 0), bottom = Math.min(box.bottom, innerHeight);
  return left < right && top < bottom && document
    .elementsFromPoint((left + right) / 2, (top + bottom) / 2)
    .some((hit) => card.contains(hit));
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_open_card_leaves_the_window_with_its_phrase(request, serve, engine):
    """A card the user opened stands at its phrase. Scrolled out of the window with the
    phrase, above it or below, the card draws nothing there, and it stands at the phrase
    again, still open, as the phrase comes back. Firefox before 163 would hold it pinned
    to the window's edge, over whatever the page shows there."""
    source = leaf_page(
        "gloss scrolled away",
        f"""
<h1>Rollout</h1>{GLOSS_FILLER}
<p>Start with a <lf-gloss id="gloss-path">walking skeleton<span popover>A thin,
end-to-end path through the real system.</span></lf-gloss>.</p>{GLOSS_FILLER}
""",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    phrase = page.locator("#gloss-path")
    card = page.locator("#gloss-path > [popover]")
    phrase.scroll_into_view_if_needed()
    phrase.click(position={"x": 20, "y": 8})
    mark = page.get_by_role("button", name="Explain “walking skeleton”")
    expect(mark).to_have_attribute("aria-expanded", "true")
    held = card.element_handle()
    page.wait_for_function(CARD_DRAWN, arg=held)

    # Past the phrase, so it stands above the window, then back before it, so it stands
    # below.
    for away in (2000, -2000):
        page.mouse.move(5, 300)
        page.mouse.wheel(0, away)
        expect(phrase).not_to_be_in_viewport()
        page.wait_for_function(f"(card) => !({CARD_DRAWN})(card)", arg=held)
        page.mouse.wheel(0, -away)
        expect(phrase).to_be_in_viewport()
        page.wait_for_function(CARD_DRAWN, arg=held)
        apart = page.evaluate(
            """([phrase, card]) => {
              const p = phrase.getBoundingClientRect(), c = card.getBoundingClientRect();
              return Math.min(Math.abs(c.top - p.bottom), Math.abs(p.top - c.bottom));
            }""",
            [phrase.element_handle(), held],
        )
        assert apart < 16, f"the card stands {apart}px from its phrase"
    expect(mark).to_have_attribute("aria-expanded", "true")


def test_a_search_that_lands_again_on_a_card_it_opened_still_closes_it(browser, serve):
    """On pr-walkthrough a step lands again on a card's words that an earlier step
    opened, which opens nothing more: the search still closes the card it opened as it
    ends."""
    page = open_page(browser, serve(named_source("pr-walkthrough")))
    card = page.locator("lf-gloss > [popover]", has_text="subprocess")
    page.keyboard.press("/")
    search = page.get_by_role("searchbox", name="Search page text")
    search.fill("subprocess")
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 1")
    expect(card).to_be_in_viewport()
    search.press("Tab")
    expect(card).to_be_in_viewport()
    search.press("Escape")
    expect(card).to_be_hidden()


@pytest.mark.watch_shifts
def test_page_search_marks_matching_contents_sections_and_tracks_the_active_match(
    browser, serve
):
    """Opening page search publishes live matches through `PageSearch`, so `lf-toc`
    marks every section holding a match on its spine or rule, distinguishes the active
    match's section, previews each section's match count, and clears cleanly on close
    without moving any row."""
    sections = (
        '<p id="intro">Lead with copper once.</p>'
        '<section id="s1"><h2>First</h2>'
        f"<p>Copper in first. {'Spacer. ' * 70}Copper again in first.</p></section>"
        '<section id="s2"><h2>Second</h2>'
        f"<p>No hit here. {'Spacer. ' * 70}</p></section>"
        '<section id="s3"><h2>Third</h2>'
        f"<p>Copper in third. {'Spacer. ' * 70}</p></section>"
    )
    page = open_page(
        browser, serve(contents_page("search toc", f"<h1>Title</h1>{sections}"))
    )
    resized(page, 1440, 900)
    rendered(page)

    toc = page.locator("#contents")
    markers = toc.locator(".lf-toc-marker")
    expect(markers).to_have_count(4)

    page.keyboard.press("/")
    field = page.get_by_role("searchbox", name="Search page text")
    expect(field).to_be_visible()
    field.fill("copper")
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 4")

    # Start row holds match 1 (active), First holds 2 matches, Second none, Third 1.
    expect(markers.nth(0)).to_have_attribute("data-lf-toc-match", "active")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(2)).not_to_have_attribute("data-lf-toc-match", re.compile(".*"))
    expect(markers.nth(3)).to_have_attribute("data-lf-toc-match", "match")

    stretch_colors = markers.evaluate_all(
        """nodes => nodes.map(node => getComputedStyle(node, '::after').backgroundColor)"""
    )
    assert stretch_colors[0] != stretch_colors[1], stretch_colors
    assert stretch_colors[1] == stretch_colors[3], stretch_colors
    assert stretch_colors[2] in ("rgba(0, 0, 0, 0)", "transparent"), stretch_colors

    # Previewing a matching section reports its match count.
    toc.locator(".lf-toc-start a").focus()
    expect(toc.locator(".lf-toc-labels")).to_have_css("opacity", "1")
    assert preview_parts(toc.get_by_role("link", name="First", exact=True)) == [
        "2 matches"
    ]
    assert (
        toc.get_by_role("link", name="Second", exact=True).evaluate(
            "link => link.lfPreview()"
        )
        is None
    )
    assert preview_parts(toc.get_by_role("link", name="Third", exact=True)) == [
        "1 match"
    ]
    page.evaluate(RELEASE_FOCUS)

    # Stepping with Tab moves the active stretch onto First, stays on First for match 3,
    # and moves to Third on match 4.
    field.focus()
    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("2 of 4")
    expect(markers.nth(0)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "active")

    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("3 of 4")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "active")

    page.keyboard.press("Tab")
    expect(page.locator(".lf-page-search-status")).to_have_text("4 of 4")
    expect(markers.nth(1)).to_have_attribute("data-lf-toc-match", "match")
    expect(markers.nth(3)).to_have_attribute("data-lf-toc-match", "active")

    # Closing search clears every search stretch from lf-toc.
    page.keyboard.press("Escape")
    expect(field).not_to_be_visible()
    expect(toc.locator("[data-lf-toc-match]")).to_have_count(0)
    page.close()

    # Open sidebar outline: head carries matches before the first section and previews them.
    sidebar = leaf_page(
        "sidebar search toc",
        '<header><h1>Title</h1></header><aside id="rail">'
        '<div class="layout-track"><section>'
        '<lf-toc id="contents"></lf-toc></section></div></aside>'
        f'<div id="body">{sections}</div>',
        layout="sidebar",
    )
    side = open_page(browser, serve(sidebar))
    resized(side, 1440, 900)
    rendered(side)
    side_toc = side.locator("#contents")
    side.keyboard.press("/")
    side.get_by_role("searchbox", name="Search page text").fill("copper")
    expect(side.locator(".lf-page-search-status")).to_have_text("1 of 4")
    heading = side_toc.locator(".lf-toc-heading")
    expect(heading).to_have_attribute("data-lf-toc-match", "active")
    assert preview_parts(heading) == ["Before the first section", "1 match"]
    expect(side_toc.locator("li").nth(0)).to_have_attribute(
        "data-lf-toc-match", "match"
    )
    expect(side_toc.locator("li").nth(1)).not_to_have_attribute(
        "data-lf-toc-match", re.compile(".*")
    )
    expect(side_toc.locator("li").nth(2)).to_have_attribute(
        "data-lf-toc-match", "match"
    )
    side.keyboard.press("Escape")
    expect(side_toc.locator("[data-lf-toc-match]")).to_have_count(0)
