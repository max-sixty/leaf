"""A heading the page gives an address offers a link to it (records/block-controls.js)."""

import re

from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    CHROME_ROOT,
    allow_clipboard,
    copied_text,
    leaf_page,
    margins_laid_out,
    open_page,
    resized,
    select_words,
    told,
)

LINK = ".lf-chrome .lf-heading-link"
SOURCE = leaf_page(
    "Heading links",
    '<section id="rates%2Flimits"><h2>Rate limits <a id="plans" href="#words">by plan</a></h2>'
    '<p id="words">The limits, by plan.</p></section>'
    "<section><h2>Unaddressed</h2><p>Words.</p></section>",
)


def shown(page):
    return page.locator(LINK).evaluate_all(
        "nodes => nodes.filter(node => getComputedStyle(node).opacity === '1').length"
    )


def test_a_heading_copies_the_link_to_the_section_it_opens(browser, serve):
    url = live_url(serve(SOURCE))
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, url, context=context)

    # A pointer over the heading shows its link, which takes the pointer onto it.
    page.locator("section[id] > h2").hover()
    expect(page.locator(LINK)).to_have_count(1)
    assert shown(page) == 1
    expect(page.locator(LINK)).to_have_accessible_name("Copy link to section")
    link = page.url.split("#")[0] + "#rates%252Flimits"
    # The page's own address, which carries no access key (bootstrap.js), and a
    # fragment that names the section.
    assert copied_text(page.locator(LINK)) == link
    page.evaluate("link => { location.href = link }", link)
    expect(page.locator("section[id]")).to_be_focused()

    # A heading the page gave no address has no link.
    page.locator("section:not([id]) > h2").hover()
    expect(page.locator(LINK)).to_have_count(1)

    # Being on the section shows no mark, since a route such as `q` lands there to act
    # on it. Enter copies its link and shows the mark with its result, and the command
    # reference names it.
    page.evaluate("navigator.clipboard.writeText('')")
    page.locator("section[id]").focus()
    assert shown(page) == 0
    # The command can draw a fresh button, so hear its copy on the chrome.
    chrome = page.locator(CHROME_ROOT)
    assert copied_text(chrome, lambda: page.keyboard.press("Enter")) == link
    assert shown(page) == 1
    page.evaluate("navigator.clipboard.writeText('')")
    page.keyboard.press("?")
    command = page.locator(".lf-command-reference").get_by_role(
        "option", name=re.compile(r"^Copy link to section\b")
    )
    assert copied_text(chrome, command.click) == link

    # On the words inside the section, and on a link in its heading, Enter is theirs.
    page.keyboard.press("Escape")
    page.evaluate("navigator.clipboard.writeText('')")
    page.evaluate(
        "const p = document.getElementById('words'); p.tabIndex = -1; p.focus()"
    )
    page.keyboard.press("Enter")
    page.locator("#plans").focus()
    page.keyboard.press("Enter")
    expect(page).to_have_url(re.compile(r"#words$"))
    assert page.evaluate("navigator.clipboard.readText()") == ""

    # A revision that takes the section's address away takes its link with it.
    (serve.page_dir / "index.html").write_text(
        SOURCE.replace(' id="rates%2Flimits"', "")
    )
    told(page)
    page.mouse.move(2, 2)
    page.locator("h2").first.hover()
    expect(page.locator(LINK)).to_have_count(0)


def test_a_tap_shows_a_headings_link_and_a_second_tap_copies_it(browser, serve):
    url = live_url(serve(SOURCE))
    context = allow_clipboard(
        browser.new_context(
            viewport={"width": 390, "height": 844},
            has_touch=True,
            is_mobile=True,
        )
    )
    page = open_page(browser, url, context=context)
    page.evaluate("navigator.clipboard.writeText('')")
    heading = page.locator("section[id] > h2")
    # Where the link shows: right after the heading's last words, since a phone's
    # gutter has no room for it. Read once while the user is on the heading, then left.
    heading.evaluate("h => { h.tabIndex = -1; h.focus(); }")
    expect(page.locator(LINK)).to_have_count(1)
    link = page.locator(LINK).bounding_box()
    assert link
    page.evaluate("document.activeElement.blur()")
    expect(page.locator(LINK)).to_have_count(0)
    # The tap lands where the link will show. Showing the link copies nothing.
    page.touchscreen.tap(link["x"] + link["width"] / 2, link["y"] + link["height"] / 2)
    expect(page.locator(LINK)).to_have_count(1)
    assert shown(page) == 1
    assert page.evaluate("navigator.clipboard.readText()") == ""
    expect(page.locator(LINK)).to_have_accessible_name("Copy link to section")
    control = page.locator(LINK)
    expected = page.url.split("#")[0] + "#rates%252Flimits"
    assert copied_text(control, control.tap) == expected


def test_each_shown_link_stands_by_its_heading(browser, serve):
    """A link stands in the gutter beside its own heading wherever it shows: for the
    heading the user is on and the one under the pointer at once, after a press while
    focus stays in it, beside a heading whose author named it for a box of their own,
    which stays where the author put it, after another box anchored to a heading while
    its link showed, and beside a heading the author's stylesheet names only after its
    link first showed."""
    source = leaf_page(
        "Links",
        '<section id="a"><h2>First</h2><p>Words.</p></section>'
        '<section id="b"><h2>Second</h2><p>Words.</p></section>'
        '<section id="c"><h2 id="named">Named</h2><p>Words.</p>'
        '<p class="lf-tag">Tag</p></section>'
        '<section id="d"><h2>Fourth</h2><p>Words.</p></section>'
        '<section id="e"><h2 id="late">Late</h2><p>Words.</p></section>',
        head="<style>#named { anchor-name: --mine; } .lf-tag { position: absolute;"
        " position-anchor: --mine; top: anchor(bottom); left: anchor(right); }"
        " #late.anchored { anchor-name: --late; }</style>",
    )
    page = open_page(browser, live_url(serve(source)))
    links = page.locator(LINK)

    def standing():
        """Each shown link's heading, by the heading's text, where it stands beside
        that heading's first line."""
        return page.evaluate(
            """(selector) => [...document.querySelectorAll(selector)]
              .filter((link) => getComputedStyle(link).opacity === "1")
              .map((link) => {
                const box = link.getBoundingClientRect();
                const middle = (box.top + box.bottom) / 2;
                const heading = [...document.querySelectorAll("h2")].find((h) => {
                  const at = h.getBoundingClientRect();
                  return at.top <= middle && middle <= at.bottom &&
                    box.right <= at.left + 0.5 && at.left - box.right < 48;
                });
                return heading?.textContent ?? null;
              })
              .sort()""",
            LINK,
        )

    tag = page.locator(".lf-tag").bounding_box()
    page.locator("#named").hover()
    expect(links).to_have_count(1)
    assert standing() == ["Named"]
    assert page.locator(".lf-tag").bounding_box() == tag

    page.evaluate(
        "const h = document.querySelector('#a > h2'); h.tabIndex = -1; h.focus()"
    )
    page.locator("#b > h2").hover()
    expect(links).to_have_count(2)
    assert standing() == ["First", "Second"]

    # A press leaves focus in the link's button, which keeps it shown when the pointer
    # moves on to another heading.
    page.locator(LINK).nth(
        page.evaluate(
            """(selector) => [...document.querySelectorAll(selector)].findIndex((link) => {
              const box = link.getBoundingClientRect();
              const at = document.querySelector('#b > h2').getBoundingClientRect();
              const middle = (box.top + box.bottom) / 2;
              return at.top <= middle && middle <= at.bottom;
            })""",
            LINK,
        )
    ).click()
    page.locator("#named").hover()
    assert standing() == ["Named", "Second"]
    page.mouse.move(2, 2)
    assert standing() == ["Second"]
    assert page.locator(".lf-tag").bounding_box() == tag

    # Words selected in a heading under the pointer bring the anchored comment box,
    # which names the heading while its link shows. The link the pointer then shows
    # for an earlier heading stands by that heading, not by the one the box named.
    page.mouse.click(2, 2)
    select_words(page, "#d > h2")
    assert standing() == ["Fourth"]
    page.locator("#a > h2").hover()
    assert standing() == ["First"]

    # A rule of the author's that starts naming a heading after its link first showed,
    # here through a class the page's script adds, keeps its name and outranks the
    # runtime's sheet, so the link stands by the heading under a name beside it.
    page.locator("#late").hover()
    assert standing() == ["Late"]
    page.mouse.move(2, 2)
    page.evaluate("document.querySelector('#late').classList.add('anchored')")
    page.locator("#late").hover()
    assert standing() == ["Late"]
    names = page.locator("#late").evaluate("h => getComputedStyle(h).anchorName")
    assert "--late" in names.split(", ")


def test_enter_copies_a_link_no_pointer_has_shown(browser, serve):
    """Enter on a decision `q` landed on copies its link, though the press itself makes
    the link's control, which has not drawn its button yet."""
    source = leaf_page(
        "A decision's link",
        '<lf-group id="q" label="Which store?"><h3 id="q-h">Which store?</h3><lf-options id="c">'
        '<lf-option id="a">Redis</lf-option><lf-option id="b">Postgres</lf-option>'
        "</lf-options></lf-group>",
    )
    url = live_url(serve(source))
    context = allow_clipboard(browser.new_context())
    page = open_page(browser, url, context=context)
    page.keyboard.press("q")
    expect(page.locator("#q")).to_be_focused()
    expected = page.url.split("#")[0] + "#q"
    chrome = page.locator(CHROME_ROOT)
    assert copied_text(chrome, lambda: page.keyboard.press("Enter")) == expected


def test_a_headings_link_takes_its_headings_scheme_from_its_first_showing(
    browser, serve
):
    """A heading's link stands in Leaf's chrome, so it takes its heading's colour scheme
    wherever it stands (records/block-controls.js, `measure`), and every colour it
    draws with takes that scheme's branch: over a region the page draws dark, the first
    hover shows a dark-scheme link. Taken only when a shown link was revealed again, the
    first showing drew the chrome's light-scheme ink, grey on the dark ground."""
    source = leaf_page(
        "Dark heading",
        '<div style="color-scheme: dark; background: #1b1b1a">'
        '<section id="panelled"><h2>Panelled</h2><p>Words.</p></section></div>',
    )
    page = open_page(browser, live_url(serve(source)))
    page.locator("#panelled > h2").hover()
    expect(page.locator(LINK)).to_have_count(1)
    assert shown(page) == 1
    scheme = page.locator(LINK).evaluate("node => getComputedStyle(node).colorScheme")
    assert scheme == "dark", f"the first link drew in the {scheme!r} scheme"


def test_a_headings_link_follows_the_last_line_when_narrow_and_stacks_below_pins(
    browser, serve
):
    """When the left gutter is too narrow for a heading's link, the link stands right
    after the heading's last line of words (leaving the top-right corner free for
    standing margin pins) and stacks below root-lane margin clusters so a pin always
    wins pointer hits when they overlap."""
    source = leaf_page(
        "Narrow section with pin",
        # A section rather than a group, whose Comment mark (`<ThreadMark />`) would carry
        # the comment on it in place of a margin pin.
        '<section id="q-narrow">'
        '<h3 style="line-height: 1">How should a failed network fetch for a bundled widget module behave? (F9)</h3>'
        "<p>Fallback content stays readable beside the error.</p>"
        "</section>"
        '<p style="margin: 0">Directly above the tight heading.</p>'
        '<div style="display: flex">'
        '<h3 id="tight" style="width: 48px; flex: none; margin: 0">Hi</h3>'
        '<div style="flex: 1">Neighbour content beside the narrow heading.</div>'
        "</div>"
        '<p style="margin: 0">Directly below the tight heading.</p>',
    )
    events = [
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "c-narrow",
            "text": "Which is simpler?",
            "anchor": {"element": "q-narrow"},
        },
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "c-tight",
            "text": "Note on tight section",
            "anchor": {"element": "tight"},
        },
    ]
    url = live_url(serve(source, events=events))
    context = browser.new_context(viewport={"width": 680, "height": 800})
    page = open_page(browser, url, context=context)
    margins_laid_out(page)

    pin_cluster = page.locator('.lf-margin-cluster[data-lf-margin-for="q-narrow"]')
    pin_marker = pin_cluster.locator(".lf-margin-marker")
    expect(pin_cluster).to_have_attribute("data-lf-place", "pin")

    def last_line(selector):
        return page.evaluate(
            """(sel) => {
                const h = document.querySelector(sel);
                const r = document.createRange();
                r.selectNodeContents(h);
                const rects = [...r.getClientRects()].filter(b => b.width && b.height);
                const last = rects.at(-1);
                return { top: last.top, bottom: last.bottom, right: last.right };
            }""",
            selector,
        )

    # Hovering the wrapped narrow heading places the link right after its last line,
    # clear of both the words and the top-right pin.
    heading = page.locator("#q-narrow > h3")
    heading.hover(position={"x": 20, "y": 12})
    link = page.locator(f"{LINK}.lf-heading-link-shown")
    expect(link).to_have_count(1)
    link_box = link.bounding_box()
    pin_box = pin_marker.bounding_box()
    line_narrow = last_line("#q-narrow > h3")
    assert 3.5 <= link_box["x"] - line_narrow["right"] < 8, (link_box, line_narrow)
    assert link_box["x"] + link_box["width"] <= pin_box["x"] - 3.5, (
        link_box,
        pin_box,
    )
    link_mid_y = link_box["y"] + link_box["height"] / 2
    line_mid_y = (line_narrow["top"] + line_narrow["bottom"]) / 2
    assert abs(link_mid_y - line_mid_y) <= 2, (link_box, line_narrow)

    # A heading focused at desktop width stands in the left gutter; narrowing the window
    # re-measures that already-shown link after the wrapped last line.
    page.mouse.move(2, 2)
    expect(link).to_have_count(0)
    resized(page, 1280, 800)
    page.evaluate(
        "const h = document.querySelector('#q-narrow > h3'); h.tabIndex = -1; h.focus()"
    )
    expect(link).to_have_count(1)
    h3_wide = heading.bounding_box()
    link_wide = link.bounding_box()
    assert link_wide["x"] + link_wide["width"] <= h3_wide["x"] + 0.5, (
        link_wide,
        h3_wide,
    )
    resized(page, 680, 800)
    link_narrow = link.bounding_box()
    line_after_resize = last_line("#q-narrow > h3")
    assert 3.5 <= link_narrow["x"] - line_after_resize["right"] < 8, (
        link_narrow,
        line_after_resize,
    )
    resized_mid_y = link_narrow["y"] + link_narrow["height"] / 2
    resized_line_mid_y = (line_after_resize["top"] + line_after_resize["bottom"]) / 2
    assert abs(resized_mid_y - resized_line_mid_y) <= 2, (
        link_narrow,
        line_after_resize,
    )

    # Even when a very narrow heading leaves no room beside its pin and the two overlap,
    # the root-lane margin pin stacks above the heading link and wins pointer hits.
    page.keyboard.press("Escape")
    expect(link).to_have_count(0)
    tight_h3 = page.locator("#tight")
    tight_h3.scroll_into_view_if_needed()
    tight_h3.evaluate("h => { h.tabIndex = -1; h.focus(); }")
    expect(link).to_have_count(1)
    tight_pin = page.locator(
        '.lf-margin-cluster[data-lf-margin-for="tight"] .lf-margin-marker'
    )
    tight_box = tight_pin.bounding_box()
    tight_link_box = link.bounding_box()
    overlap_left = max(tight_box["x"], tight_link_box["x"])
    overlap_right = min(
        tight_box["x"] + tight_box["width"],
        tight_link_box["x"] + tight_link_box["width"],
    )
    overlap_top = max(tight_box["y"], tight_link_box["y"])
    overlap_bottom = min(
        tight_box["y"] + tight_box["height"],
        tight_link_box["y"] + tight_link_box["height"],
    )
    assert overlap_left < overlap_right and overlap_top < overlap_bottom, (
        tight_box,
        tight_link_box,
    )
    overlap_x = (overlap_left + overlap_right) / 2
    overlap_y = (overlap_top + overlap_bottom) / 2
    hit = page.evaluate(
        """([x, y]) => {
            const stack = document.elementsFromPoint(x, y);
            const pinIndex = stack.findIndex(e => e.closest?.('.lf-margin-cluster'));
            const linkIndex = stack.findIndex(e => e.closest?.('.lf-heading-link'));
            return { pinIndex, linkIndex };
        }""",
        [overlap_x, overlap_y],
    )
    assert hit["pinIndex"] >= 0 and hit["linkIndex"] >= 0, hit
    assert hit["pinIndex"] < hit["linkIndex"], hit
