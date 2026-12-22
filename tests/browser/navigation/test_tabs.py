"""View holders and tabbed sections."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import HELD_FOLD
from render_harness import (
    FEATURE_GALLERY,
    leaf_page,
    open_page,
    resized,
    scroll_settled,
    stamp_page,
    wait_for_revision,
)

from leaf.source.render_probes import rendered


# A live revision that puts a view holder above this one moves it 430px down the window,
# since a page read from its top keeps its top (`readings/reading-place.js`).
@pytest.mark.shifts_unsurveyed
@pytest.mark.parametrize(
    "placement",
    # Directly in main beside other blocks, and inside one; alone in main is the
    # first case without its neighbours.
    ["among-blocks", "nested"],
)
def test_the_gallery_tab_set_uses_the_boundary_of_its_composition(
    browser, serve, placement
):
    """Authored flow chooses the face independently of primary view history.

    The first set directly in main owns URL/history; another arriving before it
    changes that owner without framing a set the page still declares as flow.
    """
    sample = re.search(
        r'<lf-tabs id="bg-tabs">.*?</lf-tabs>', FEATURE_GALLERY.read_text(), re.DOTALL
    )
    assert sample is not None
    sample = sample[0]
    if placement != "nested":
        sample = sample.replace("<lf-tabs ", '<lf-tabs flow="page" ', 1)
    heading = "<header><h1>Project views</h1></header>"
    body = {
        "alone": heading + sample,
        "among-blocks": heading
        + "<aside><p>Contents</p></aside>"
        + sample
        + "<p>This conclusion follows the view holder.</p>",
        "nested": heading + "<section>" + sample + "</section>",
    }[placement]
    embedded = placement == "nested"
    page = open_page(
        browser,
        live_url(serve(leaf_page("Root tab gallery", body))),
    )
    tabs = page.locator("#bg-tabs")
    expect(tabs).to_have_css("border-left-width", "1px" if embedded else "0px")
    choices = tabs.get_by_role("tab")
    expect(choices).to_have_count(2)
    choices.nth(1).click()
    expect(choices.nth(1)).to_have_attribute("aria-selected", "true")
    if not embedded:
        page.wait_for_url(re.compile(r"#bg-tab-context$"))
        page.go_back()
        expect(choices.first).to_have_attribute("aria-selected", "true")
        page.go_forward()
        expect(choices.nth(1)).to_have_attribute("aria-selected", "true")
    page.reload()
    expect(tabs.get_by_role("tab").nth(1)).to_have_attribute("aria-selected", "true")
    if not embedded:
        page.evaluate("window.__retainedTabs = document.querySelector('#bg-tabs')")
        source = serve.page_dir / "index.html"
        original = source.read_text()
        # An earlier set takes over primary navigation; this one's authored flow
        # and retained panel stay as they were.
        stamp_page(
            serve.page_dir,
            original.replace(
                '<lf-tabs flow="page" id="bg-tabs">',
                '<lf-tabs id="earlier-tabs"><lf-tab id="earlier-tab" label="Earlier">'
                "<p>Earlier views.</p></lf-tab></lf-tabs>"
                '<lf-tabs flow="page" id="bg-tabs">',
            ),
            "Add an earlier view holder",
        )
        wait_for_revision(page, 2)
        expect(tabs).to_have_css("border-left-width", "0px")
        assert page.evaluate(
            "window.__retainedTabs === document.querySelector('#bg-tabs')"
        )
        stamp_page(serve.page_dir, original, "Restore page tabs")
        wait_for_revision(page, 3)
        expect(tabs).to_have_css("border-left-width", "0px")
        expect(tabs.get_by_role("tab").nth(1)).to_have_attribute(
            "aria-selected", "true"
        )


def test_overflowing_section_tabs_reveal_and_open_their_sections(browser, serve):
    """A tabbed section whose names overflow its column at desktop width offers
    working pointer and key routes."""
    sample = re.search(
        r'<lf-tabs id="bg-rollout-tabs">.*?</lf-tabs>',
        FEATURE_GALLERY.read_text(),
        re.DOTALL,
    )
    assert sample is not None
    body = (
        "<header><h1>Search rollout</h1></header>"
        '<section id="bg-view-holder"><h2>A rollout review in a narrow column</h2>'
        + sample[0]
        + "</section>"
    )
    # The gallery's own rule narrows the column, so six names overflow at desktop.
    narrow = "<style>#bg-rollout-tabs { max-inline-size: 26rem; }</style>"
    page = open_page(
        browser,
        live_url(serve(leaf_page("Rollout review", body, head=narrow)))
        + "#bg-view-holder",
    )
    resized(page, 1200, 900)
    tabs = page.locator("#bg-rollout-tabs")
    strip = tabs.locator(":scope > .lf-tabstrip")
    tabs.scroll_into_view_if_needed()
    choices = tabs.get_by_role("tab")
    expect(choices).to_have_count(6)
    expect(choices.first).to_have_attribute("aria-selected", "true")
    assert strip.evaluate("el => el.scrollWidth > el.clientWidth")

    strip.locator('.lf-tabstrip-scroll[data-lf-to="next"]').click()
    page.wait_for_function(
        "document.querySelector('#bg-rollout-tabs > .lf-tabstrip').scrollLeft > 0"
    )
    expect(choices.first).to_have_attribute("aria-selected", "true")
    # The keyboard reaches a tab from the pointer control without requiring that
    # control to take a separate stop; End then brings the last section into view.
    choices.first.click()
    page.keyboard.press("End")
    expect(choices.last).to_be_focused()
    expect(choices.last).to_have_attribute("aria-selected", "true")
    expect(page.locator("#bg-rollout-handoff-text")).to_be_visible()
    page.keyboard.press("Home")
    page.keyboard.press("ArrowRight")
    expect(choices.nth(1)).to_be_focused()
    expect(choices.nth(1)).to_have_attribute("aria-selected", "true")
    expect(page.locator("#bg-rollout-scope-text")).to_be_visible()


def test_an_inline_tab_keeps_its_panel_inside_one_visible_boundary(browser, serve):
    """The strip reads as an index inside the one frame that bounds its views.

    The strip stands on the frame's own ground, and the selected name takes the page
    tabs' rule under it rather than a face of its own, so the tab around it grows no
    second frame inside the shared surface. The strip's closing rule keeps the index
    distinct from the panel, whose enclosing frame still answers how far that
    selected view runs.
    """
    page = open_page(
        browser,
        serve(
            leaf_page(
                "bounded tabs",
                """
<h1 id="heading">Parallel work</h1>
<p id="shared">This context belongs to every view.</p>
<section id="views-section">
<lf-tabs id="views">
  <lf-tab id="implementation" label="Implementation">
    <section id="implementation-section">
      <h2 id="implementation-heading">Build the narrow path</h2>
      <p id="implementation-end">This closing line still belongs to Implementation.</p>
    </section>
  </lf-tab>
  <lf-tab id="research" label="Research">
    <section id="research-section">
      <h2 id="research-heading">Test the broad premise</h2>
      <p id="research-end">This closing line still belongs to Research.</p>
    </section>
  </lf-tab>
</lf-tabs>
</section>
<section id="next-section"><h2 id="next-heading">Whole-page conclusion</h2></section>
""",
            )
        ),
    )
    boundary = page.evaluate(
        """() => {
          const tabs = document.querySelector('#views');
          const strip = tabs.querySelector('.lf-tabstrip');
          const panel = tabs.querySelector('lf-tab:not([hidden])');
          const box = element => element.getBoundingClientRect().toJSON();
          const drawn = element => ['Top', 'Right', 'Bottom', 'Left'].map(edge => {
            const style = getComputedStyle(element);
            return parseFloat(style[`border${edge}Width`]) > 0
              && style[`border${edge}Color`] !== 'rgba(0, 0, 0, 0)';
          });
          return {
            tabs: box(tabs), strip: box(strip),
            opening: box(panel.querySelector('h2')),
            closing: box(panel.querySelector('p:last-child')),
            next: box(document.querySelector('#next-section')),
            frame: drawn(tabs), divider: drawn(strip),
            ruled: [...strip.querySelectorAll('.lf-tab-name')].map(name => drawn(name)[2]),
            names: [...strip.querySelectorAll('.lf-tab-name')].map(name => box(name).height),
          };
        }"""
    )
    assert all(boundary["frame"]), boundary
    assert boundary["divider"] == [False, False, True, False], boundary
    assert boundary["ruled"] == [True, False], boundary
    assert boundary["names"][0] == boundary["names"][1], boundary
    assert boundary["opening"]["top"] - boundary["strip"]["bottom"] >= 16, boundary
    assert boundary["opening"]["left"] - boundary["tabs"]["left"] >= 16, boundary
    assert boundary["tabs"]["right"] - boundary["opening"]["right"] >= 16, boundary
    assert boundary["tabs"]["bottom"] - boundary["closing"]["bottom"] >= 16, boundary
    assert boundary["next"]["top"] > boundary["tabs"]["bottom"], boundary

    selected = page.locator('#views [aria-selected="true"]')
    selected.focus()
    page.keyboard.press("Tab")
    page.keyboard.press("Shift+Tab")
    expect(selected).to_be_focused()
    focus = selected.locator(".lf-tab-name").evaluate(
        """element => {
          const style = getComputedStyle(element);
          return {width: parseFloat(style.outlineWidth), style: style.outlineStyle};
        }"""
    )
    assert focus["width"] > 0 and focus["style"] != "none", focus


def test_a_pressed_tab_stops_naming_the_key_that_opens_it(browser, serve):
    """The strip names Enter and Space while focus stands on a closed tab. A press
    focuses the tab before it opens it, and a person's press spans frames, so the strip
    reads the focused closed tab first and must drop those keys once the tab opens."""
    body = (
        "<header><h1>Two views</h1></header><section><h2>Views</h2>"
        '<lf-tabs id="views"><lf-tab id="views-one" label="One"><p>First view.</p>'
        '</lf-tab><lf-tab id="views-two" label="Two"><p>Second view.</p></lf-tab>'
        "</lf-tabs></section>"
    )
    page = open_page(browser, live_url(serve(leaf_page("Two views", body))))
    strip = page.locator("#views > .lf-tabstrip")
    tab = page.locator("#views").get_by_role("tab", name="Two")
    box = tab.bounding_box()
    assert box is not None
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    rendered(page)
    expect(strip).to_have_attribute("aria-keyshortcuts", re.compile(r"\bEnter\b"))
    page.mouse.up()
    expect(tab).to_have_attribute("aria-selected", "true")
    rendered(page)
    assert "Enter" not in strip.get_attribute("aria-keyshortcuts")


def test_a_link_into_a_tab_lands_while_another_widget_is_still_drawing(browser, serve):
    """A link to a place in a tab the set doesn't show opens the tab and lands on the
    place once the set has drawn it, however long another widget on the page takes to
    draw what it opened."""
    url = live_url(
        serve(
            leaf_page(
                "Views",
                '<h1 id="top">Views</h1>'
                '<p><a id="to-later" href="#later-note">The later note</a></p>'
                '<lf-held-fold id="fold"><p>Folded words.</p></lf-held-fold>'
                '<div style="height:1600px"></div>'
                '<lf-tabs id="views">'
                '<lf-tab id="first" label="First"><p>The first view.</p></lf-tab>'
                '<lf-tab id="later" label="Later"><div style="height:800px"></div>'
                '<p id="later-note">The later note.</p></lf-tab>'
                "</lf-tabs>"
                '<div style="height:1600px"></div>',
            ),
            **HELD_FOLD,
        )
    )
    page = open_page(browser, url)
    # The fold opens, and its widget goes on drawing what it opened.
    page.evaluate(
        """() => document.querySelector('#fold [hidden="until-found"]')
            .dispatchEvent(new Event('beforematch'))"""
    )
    page.wait_for_function("typeof window.__drawFold === 'function'")
    page.click("#to-later")
    note = page.locator("#later-note")
    expect(note).to_be_focused()
    expect(page.locator("#views").get_by_role("tab", name="Later")).to_have_attribute(
        "aria-selected", "true"
    )
    scroll_settled(page)
    expect(note).to_be_in_viewport()
    assert page.locator("#fold [data-stand-in]").count() == 1
