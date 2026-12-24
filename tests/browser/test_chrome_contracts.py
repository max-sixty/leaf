"""Everyday browser contracts for shared chrome."""

import base64
import io
import json
import re
import sys
from contextlib import contextmanager
from itertools import pairwise
from types import SimpleNamespace
from urllib.parse import urljoin

import pytest
from in_page import chrome_contracts, landing, widget_preparation
from interact_support import append_carried_log_record
from PIL import Image
from playwright.sync_api import expect
from render_cases_interaction import (
    LIVE_KEYS_V1,
    live_url,
    panel_comment,
)
from render_cases_layout import (
    toggle_questions,
    with_one_question,
)
from render_cases_navigation import line_key
from render_harness import (
    CHROME_ROOT,
    LONG_PAGE,
    PANEL,
    expect_design_mode,
    expect_panel_says,
    hold_routes,
    is_problem,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_menu,
    panel_settled,
    panel_view,
    primed,
    resized,
    restyle_counts,
    scroll_settled,
    select,
    selection_field,
    sending,
    stamp_page,
    take_browser_errors,
    told,
    undo,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.serving.media import store_uploaded_media
from leaf.source.file_bindings import bind_file
from leaf.source.render_probes import rendered, wait_for_probe
from leaf_dev.browser import devtools, text_field
from leaf_dev.page_css import KEPT_IN_VIEW


def test_another_threads_reply_keeps_the_selected_thread_in_place(browser, serve):
    """A reply arriving in another thread moves nothing in the thread open in the
    panel: its last message stays where the reader left it."""
    url = serve(LONG_PAGE)
    other = panel_comment(serve.page_dir, "An earlier thread.")
    selected = panel_comment(serve.page_dir, "The selected thread.")
    for index in range(14):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "reply",
                "author": "agent",
                "agent": "Codex",
                "parent": selected,
                "text": f"Selected answer {index}. " * 5,
            },
        )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    view = open_panel_thread(page, selected)
    last_selected = view.locator(".lf-msg").last
    last_selected.scroll_into_view_if_needed()
    rendered(page)
    before = last_selected.evaluate("el => el.getBoundingClientRect().top")

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": other,
            "text": "This belongs to the other thread. " * 5,
        },
    )
    told(page)
    rendered(page)
    expect(view).to_be_visible()
    assert last_selected.evaluate(
        "el => el.getBoundingClientRect().top"
    ) == pytest.approx(before, abs=2)


class _ProblemPage:
    url = "https://leaf.test/example"
    context = SimpleNamespace(
        browser=SimpleNamespace(browser_type=SimpleNamespace(name="chromium"))
    )

    def add_init_script(self, **_):
        pass

    def expose_binding(self, *_):
        pass

    def on(self, *_):
        pass


def test_live_revision_retains_the_runtime_favicon(browser, serve):
    """In-place activation keeps the runtime-owned tab status surface."""
    second = LONG_PAGE.replace("<title>long</title>", "<title>second</title>")
    page = open_page(browser, live_url(serve(LONG_PAGE)))
    page.evaluate(
        "() => { window.__lfFavicon = document.querySelector('link[rel=icon]'); }"
    )

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    expect(page).to_have_title("second")
    assert page.evaluate(
        """() => window.__lfFavicon ===
          document.querySelector('link[rel=icon][data-lf-runtime]')"""
    ), "in-place activation replaced or removed the runtime favicon"


def test_a_revised_title_stands_alone_once_nothing_waits_on_the_user(browser, serve):
    """The tab counts what waits on the user in front of the page's title. A revision
    that retitles the page while something waits changes the title behind the count,
    and once nothing waits the tab says the revised title alone, never the one delivery
    wrote."""
    page = open_page(browser, live_url(serve(LIVE_KEYS_V1)))
    expect(page).to_have_title("(1) Live keys first")
    (serve.page_dir / "index.html").write_text(
        LIVE_KEYS_V1.replace(
            "<title>Live keys first</title>", "<title>Retitled</title>"
        )
    )
    told(page)
    expect(page).to_have_title("(1) Retitled")
    # Every reader of the page's title reads the author's, whatever the tab shows.
    assert chrome_contracts.page_name(page) == "Retitled"
    page.locator("#lk-two .lf-pick").click()
    expect(page.locator("#lk-two")).to_have_attribute("selected", "")
    expect(page).to_have_title("Retitled")


def test_a_title_a_page_script_writes_stands_behind_the_count(browser, serve):
    """A page's own script may retitle the page. Its title is the page's from then on:
    the tab counts what waits on the user in front of it, and says it alone once nothing
    waits, rather than Leaf drawing the title it found over it."""
    page = open_page(browser, live_url(serve(LIVE_KEYS_V1)))
    expect(page).to_have_title("(1) Live keys first")
    page.evaluate("document.title = 'Scripted'")
    expect(page).to_have_title("(1) Scripted")
    assert chrome_contracts.page_name(page) == "Scripted"
    # A script that adds to the title it reads adds to the page's title, not the count.
    page.evaluate("document.title += ' *'")
    expect(page).to_have_title("(1) Scripted *")
    page.locator("#lk-two .lf-pick").click()
    expect(page.locator("#lk-two")).to_have_attribute("selected", "")
    expect(page).to_have_title("Scripted *")
    # A title the script comes back to is its title again, also while the tab shows it
    # alone, so the count is in front of it once the question opens again.
    for title in ("One", "Two", "One"):
        page.evaluate(f"document.title = {title!r}")
    undo(page)
    expect(page.locator("#lk-two")).not_to_have_attribute("selected", "")
    expect(page).to_have_title("(1) One")
    assert chrome_contracts.page_name(page) == "One"


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_a_margin_reply_stands_on_its_cards_face(browser, serve, scheme):
    """The thread and its reply row paint no ground of their own as focus enters and
    leaves the thread, so the card's opaque face shows behind them: no band above the
    field, no focus tint, and nothing over the field's ring.
    """
    url = serve(LONG_PAGE)
    panel_comment(serve.page_dir, "Keep the first paragraph.", {"element": "p0"})
    page = open_page(browser, url, color_scheme=scheme)
    resized(page, 1440, 900)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
    preview = page.locator(".lf-margin-preview")
    face = preview.locator(".lf-margin-preview-card")
    thread = preview.locator(".lf-page-thread")
    surround = thread.locator(".lf-thread-reply")
    reply = text_field(preview, name="Reply", exact=True)
    expect(reply).to_be_visible()

    for state in ("resting", "editing", "outside"):
        if state == "editing":
            reply.click()
            expect(reply).to_be_focused()
        elif state == "outside":
            preview.get_by_role("button", name="Close thread card").focus()
        alpha = face.evaluate("""node => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const paint = canvas.getContext('2d');
          paint.fillStyle = getComputedStyle(node).backgroundColor;
          paint.fillRect(0, 0, 1, 1);
          return paint.getImageData(0, 0, 1, 1).data[3];
        }""")
        assert alpha == 255, (scheme, state)
        for part in (thread, surround):
            expect(part).to_have_css("background-color", "rgba(0, 0, 0, 0)")


def test_a_compact_comment_keeps_no_room_for_send_under_a_mouse(browser, serve):
    """At a narrow allocation, Space must not create a blank line while the words
    still fit. Under a mouse the words keep no room for Send, which takes the corner
    they leave free (journeys/drafts/test_send_corner.py), so they end as far inside the field
    as they start."""
    page = open_page(
        browser,
        serve(
            leaf_page("Compact comment", '<p id="passage">A passage to comment on.</p>')
        ),
    )
    resized(page, 346, 900)
    page.locator("#passage").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()

    def resting_box():
        rendered(page)
        wait_for_probe(page, "restingIn", ".lf-anchored-comment-box")
        return field.bounding_box()

    page.keyboard.insert_text("this is a nice feature; is it in leaf, or you")
    before = resting_box()
    page.keyboard.press("Space")
    after = resting_box()
    assert after["height"] == pytest.approx(before["height"], abs=1)
    assert after["y"] == pytest.approx(before["y"], abs=1)
    insets = field.evaluate("""el => {
      const style = getComputedStyle(el);
      return [parseFloat(style.borderInlineStartWidth) + parseFloat(style.paddingInlineStart),
        parseFloat(style.borderInlineEndWidth) + parseFloat(style.paddingInlineEnd)
        + (parseFloat(style.getPropertyValue('--lf-field-end-room')) || 0)];
    }""")
    assert insets[1] == pytest.approx(insets[0], abs=0.1), insets


def test_entering_and_leaving_a_floating_comment_box_restyles_only_the_chrome(
    browser, serve
):
    """The root drops its scroll padding while the user writes in a box standing in a
    plane (annotations/annotation-overlay/floating.js, `readFloatingEditor`), by a zero base.css
    writes so that entering and leaving the box restyle only the chrome; its comment
    says what a plain zero cost. Counted in the browser's own restyled elements,
    against a restyle of the whole page."""
    paragraphs = "".join(
        f"<p id='p{i}'>Paragraph {i} of the page.</p>" for i in range(600)
    )
    page = open_page(
        browser, serve(leaf_page("Floating editor", "<h1>Page</h1>" + paragraphs))
    )
    root = page.locator("html")

    def restyled(move):
        """The most elements one style recalc restyled while `move` ran."""
        counts = restyle_counts(page, lambda: (move(), rendered(page)))
        assert sum(counts), "the move must restyle something, or this proves nothing"
        return max(counts)

    # The control: a custom property changing on the root restyles every element
    # (state/root-state.js).
    whole = restyled(
        lambda: root.evaluate("html => html.style.setProperty('--lf-test-probe', '1')")
    )
    page.locator("#p1").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    expect(root).to_have_attribute("data-lf-floating-editor", "")
    # Tab leaves the field for the bar's next control.
    leaving = restyled(lambda: page.keyboard.press("Tab"))
    expect(field).not_to_be_focused()
    expect(root).not_to_have_attribute("data-lf-floating-editor", "")
    entering = restyled(field.click)
    expect(root).to_have_attribute("data-lf-floating-editor", "")
    moves = {"leaving": leaving, "entering": entering, "whole page": whole}
    assert max(leaving, entering) < whole / 4, moves


def test_opening_and_closing_page_search_restyles_only_the_chrome(browser, serve):
    """Opening search stands Select mode's picker, which hides the Design legend's
    tags (annotations/design.js, `picking`). It wrote that as a
    custom property on the root, so the first open, which wrote its first value,
    restyled every element (state/root-state.js): 6 to 11 s in Firefox on a page of thirty
    4 MB text documents, where a second open took 80 to 120 ms. Counted in the
    browser's own restyled elements, against a restyle of the whole page."""
    paragraphs = "".join(
        f"<p id='p{i}'>Paragraph {i} of the page.</p>" for i in range(600)
    )
    page = open_page(browser, serve(leaf_page("Search", "<h1>Page</h1>" + paragraphs)))
    root = page.locator("html")
    field = page.get_by_role("searchbox", name="Search page text")

    def restyled(move):
        """The most elements one style recalc restyled while `move` ran."""
        counts = restyle_counts(page, lambda: (move(), rendered(page)))
        assert sum(counts), "the move must restyle something, or this proves nothing"
        return max(counts)

    # The control: a custom property changing on the root restyles every element.
    whole = restyled(
        lambda: root.evaluate("html => html.style.setProperty('--lf-test-probe', '1')")
    )
    opening = restyled(lambda: page.keyboard.press("/"))
    expect(field).to_be_focused()
    closing = restyled(lambda: page.keyboard.press("Escape"))
    expect(field).to_be_hidden()
    moves = {"opening": opening, "closing": closing, "whole page": whole}
    assert max(opening, closing) < whole / 4, moves


def test_hiding_and_showing_annotations_restyles_only_the_chrome(browser, serve):
    """`g H` hides the annotation layer (annotations/annotation-layer.js). A custom property it set on
    `html` to hide the margin's change bars was inherited by every element and restyled
    the whole page: 2 to 3 s of Firefox's main thread on a page of 1.5 million elements,
    and 65 ms in Chromium. This counts, in the browser's own restyled elements, what
    `g H` restyles against such a property changed on `html`, so a property `g H` sets
    there again fails it. Firefox visiting the page for a rule read through a
    descendant combinator from `html` restyles nothing, and no count here sees it."""
    paragraphs = "".join(
        f"<p id='p{i}'>Paragraph {i} of the page.</p>" for i in range(600)
    )
    page = open_page(browser, serve(leaf_page("Notes", "<h1>Page</h1>" + paragraphs)))
    root = page.locator("html")
    chrome = page.locator(CHROME_ROOT)

    def restyled(move):
        """The most elements one style recalc restyled while `move` ran."""
        counts = restyle_counts(page, lambda: (move(), rendered(page)))
        assert sum(counts), "the move must restyle something, or this proves nothing"
        return max(counts)

    # The control: a custom property changing on the root restyles every element.
    whole = restyled(
        lambda: root.evaluate("html => html.style.setProperty('--lf-test-probe', '1')")
    )
    # `g` arms Go-to before the count, so it counts only the X that toggles the layer.
    page.keyboard.press("g")
    hiding = restyled(lambda: page.keyboard.press("Shift+H"))
    expect(chrome).to_have_attribute("data-lf-annotations-hidden", "")
    page.keyboard.press("g")
    showing = restyled(lambda: page.keyboard.press("Shift+H"))
    expect(chrome).not_to_have_attribute("data-lf-annotations-hidden", "")
    moves = {"hiding": hiding, "showing": showing, "whole page": whole}
    assert max(hiding, showing) < whole / 4, moves


def test_a_page_mode_restyles_only_what_the_pointer_is_over(browser, serve):
    """Holding ⌥, Select mode and Design mode arm the page, and over an item the
    hand and the aim's box say a press takes it; in Draw mode and Capture area the
    crosshair says a press draws or drags out an area. An arrow on `body` for the words
    no item holds restyled every element each time the page armed or disarmed, 1.0 to
    1.2 s in Firefox on a page of thirty 4 MB text documents, and the crosshair on
    every element 2.3 to 4.8 s for Draw mode. The box's veil, which inherited,
    restyled all the item held, 370 ms over one of those documents (base.css,
    `--lf-band-gap`). Counted in the browser's own restyled elements, against a
    restyle of the whole page."""
    paragraphs = "".join(f"<p>Paragraph {i} of the section.</p>" for i in range(600))
    # Draw mode and Capture area each state a touch-action on the root (chrome.css), and
    # Chromium restyles every element it draws when that changes. The page holds the
    # root's here, so what a mode restyles is its crosshair's.
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Arming",
                "<style>html { touch-action: auto !important; }</style>"
                f'<h1>Page</h1><section id="section">{paragraphs}</section>',
            )
        ),
    )
    root = page.locator("html")
    aimed = page.locator("[data-lf-aimed]")

    def restyled(move):
        """The most elements one style recalc restyled while `move` ran."""
        counts = restyle_counts(page, lambda: (move(), rendered(page)))
        assert sum(counts), "the move must restyle something, or this proves nothing"
        return max(counts)

    # The control: a custom property changing on the root restyles every element.
    whole = restyled(
        lambda: root.evaluate("html => html.style.setProperty('--lf-test-probe', '1')")
    )
    words = page.locator("#section p").nth(3)
    box = words.bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + box["height"] / 2)
    moves = {"⌥ down": restyled(lambda: page.keyboard.down("Alt"))}
    expect(aimed).to_have_id("section")
    expect(words).to_have_css("cursor", "pointer")
    moves["⌥ up"] = restyled(lambda: page.keyboard.up("Alt"))
    expect(aimed).to_have_count(0)
    moves["picker open"] = restyled(lambda: page.keyboard.press("s"))
    expect(aimed).to_have_id("section")
    moves["picker close"] = restyled(lambda: page.keyboard.press("Escape"))
    moves["Design mode in"] = restyled(lambda: page.keyboard.press("l"))
    expect_design_mode(page)
    moves["Design mode out"] = restyled(lambda: page.keyboard.press("Escape"))
    expect_design_mode(page, on=False)
    moves["Draw mode in"] = restyled(lambda: page.keyboard.press("w"))
    expect(words).to_have_css("cursor", "crosshair")
    moves["Draw mode out"] = restyled(lambda: page.keyboard.press("Escape"))
    expect(root).not_to_have_attribute("data-lf-draw-mode", "")
    capture = panel_menu(page, "annotate").locator(
        '.lf-fp-item[data-lf-row="command:capture.area.open"]'
    )
    # Entered from the row by key, with the pointer resting on the words as for each
    # mode above: a click would leave the pointer wherever the row stood, and over the
    # section between paragraphs Chromium restyles all it holds (integration.css).
    page.mouse.move(box["x"] + 20, box["y"] + box["height"] / 2)
    capture.focus()
    moves["Capture area in"] = restyled(lambda: page.keyboard.press("Enter"))
    expect(root).to_have_attribute("data-lf-capture-area", "")
    expect(words).to_have_css("cursor", "crosshair")
    moves["Capture area out"] = restyled(lambda: page.keyboard.press("Escape"))
    expect(root).not_to_have_attribute("data-lf-capture-area", "")
    assert max(moves.values()) < whole / 4, {**moves, "whole page": whole}


@pytest.mark.shifts_unsurveyed  # The shift watch's cameras are restyles of their own.
def test_holding_alt_over_an_article_restyles_none_of_the_sections_in_it(
    browser, serve
):
    """Holding ⌥ over words standing directly in an article marks the article as the
    item a press takes (`data-lf-aimed`). If each section wrote `inherit` for the prose
    measure (layouts.css, `--lf-prose-measure`), a property that doesn't inherit,
    Chromium would restyle every section in the article each time the mark comes or
    goes. Counted in the browser's own
    restyled elements, an article of six times the sections restyles no more."""

    def restyled(sections):
        page = open_page(
            browser,
            serve(
                leaf_page(
                    "Sections",
                    '<article id="doc"><h1>Sections</h1>'
                    "<p>Words standing in the article itself.</p>"
                    + "".join(
                        f'<section id="s{g}"><h2>Section {g}</h2>'
                        f"<p>Some words about section {g}.</p></section>"
                        for g in range(1, sections + 1)
                    )
                    + "</article>",
                )
            ),
        )
        aimed = page.locator("[data-lf-aimed]")
        box = page.locator("#doc > p").bounding_box()
        page.mouse.move(box["x"] + 20, box["y"] + box["height"] / 2)
        rendered(page)
        down = restyle_counts(page, lambda: (page.keyboard.down("Alt"), rendered(page)))
        expect(aimed).to_have_id("doc")
        up = restyle_counts(page, lambda: (page.keyboard.up("Alt"), rendered(page)))
        expect(aimed).to_have_count(0)
        page.close()
        return {"⌥ down": sum(down), "⌥ up": sum(up)}

    short, long = restyled(8), restyled(48)
    for move in short:
        assert long[move] - short[move] < 10, {"8 sections": short, "48 sections": long}


def questions_page(sections: int) -> str:
    """`sections` sections of a column page's article, each with words to comment on
    and a question on the user, so its margin holds a row per section."""
    return leaf_page(
        "Questions",
        "<article>"
        + "".join(
            f'<section id="s{g}"><h2>Section {g}</h2>'
            f'<p id="p{g}">Some words about section {g}.</p>'
            f'<lf-group id="q{g}" label="Question {g}"><h3 id="q{g}-h">Question {g}</h3><lf-options id="o{g}">'
            f'<lf-option id="o{g}-1">One</lf-option>'
            f'<lf-option id="o{g}-2">Two</lf-option></lf-options></lf-group></section>'
            for g in range(1, sections + 1)
        )
        + "</article>",
    )


@contextmanager
def comment_ready(browser, serve, sections: int):
    """`questions_page(sections)` with a comment written on the first section's words,
    ready to send. What the page then draws is the same on every run: reduced motion
    keeps the card from easing in over as many frames as the host's speed allows, and
    the page's state reads are held, so a send draws from its own answer alone. On a busy
    host the news of a send can reach the page before that answer does, and the read the
    news starts draws the thread a second time."""
    page = open_page(browser, serve(questions_page(sections)))
    page.emulate_media(reduced_motion="reduce")
    page.evaluate("""() => {
      const words = document.getElementById('p1').firstChild;
      getSelection().setBaseAndExtent(words, 0, words, 10);
    }""")
    page.keyboard.press("c")
    page.locator(".lf-anchored-comment-box-draft leaf-text").focus()
    page.keyboard.insert_text("Why this section?")
    rendered(page)
    with hold_routes(page, "**/api/state*"):
        yield page


def send_comment(page):
    with sending(page, "the comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(page.locator(".lf-margin-preview .lf-resolve")).to_be_visible()
    rendered(page)


@pytest.mark.shifts_unsurveyed  # The shift watch's cameras are restyles of their own.
def test_a_focus_move_near_a_long_pages_end_restyles_what_focus_marks(browser, serve):
    """Shift+Tab from the last section's link to the one before it. `:focus-within`
    changes on each ancestor of the link it leaves and lands on, the column's `main`
    among them, and each `:has()` that reads focus is asked again of the elements on
    that path.
    Two shapes make each move restyle every section before the link: a
    `:has(~ …)` asked of every child of `main`, which sends Chromium back through
    every earlier sibling (the static guard beside it in test_interact_layer.py), and
    the column's room registered as a `<length-percentage>`, which Chromium counts as
    changed whenever the column restyles (layouts.css). Counted in
    the browser's own restyled elements, a page of six times the sections restyles no
    more."""

    def restyled(sections):
        page = open_page(
            browser,
            serve(
                leaf_page(
                    "Sections",
                    "<h1>Sections</h1>"
                    + "".join(
                        f'<section id="s{g}"><h2>Section {g}</h2>'
                        f"<p>Some words about section {g}.</p>"
                        f'<p>More words with a <a id="a{g}" href="#s1">link</a>.</p>'
                        "</section>"
                        for g in range(1, sections + 1)
                    ),
                )
            ),
        )
        page.locator(f"#a{sections}").focus()
        rendered(page)
        counts = restyle_counts(
            page, lambda: (page.keyboard.press("Shift+Tab"), rendered(page))
        )
        expect(page.locator(f"#a{sections - 1}")).to_be_focused()
        page.close()
        return sum(counts)

    short, long = restyled(8), restyled(48)
    assert long - short < 10, {"8 sections": short, "48 sections": long}


@pytest.mark.shifts_unsurveyed  # The shift watch's cameras are restyles of their own.
def test_entering_the_column_or_go_to_restyles_no_cell_or_link_it_passes(
    browser, serve
):
    """Focus entering the page's column marks `main` and its other ancestors, and Go-to
    marks `body`. Neither may restyle the cells and links under them that the mark
    changes nothing for. Two rules read a mark before such a subject, and each made
    one of these gestures restyle every element of a kind on the page: the fade beside
    a table's row names, which goes while focus is in the table, restyled every `th`
    and `td` as focus entered or left `main` (prose-face.css, the sticky row names), and
    the contents map's words, which show while the map is pointed at, focused or under
    Go-to, restyled every link then and as Go-to armed (toc.css). On a page of 30
    tables of 125 rows, that was 18,873 elements and about 50 ms in Chromium for each
    focus. Counted in the browser's own restyled elements, a table of six times the
    rows restyles no more."""

    def restyled(rows):
        names = "".join(
            f'<tr><th scope="row"><code>name-{r}</code></th><td>{r} days</td>'
            f'<td>Words about <a href="#rows">row {r}</a>.</td></tr>'
            for r in range(rows)
        )
        page = open_page(
            browser,
            serve(
                leaf_page(
                    "Table",
                    '<h1>Table</h1><p><a id="first" href="#rows">A link</a>.</p>'
                    '<table id="rows"><thead><tr><th>Name</th><th>Age</th>'
                    f"<th>Notes</th></tr></thead><tbody>{names}</tbody></table>",
                )
            ),
        )
        body = page.locator("body")
        entering = restyle_counts(
            page, lambda: (page.locator("#first").focus(), rendered(page))
        )
        expect(page.locator("main:focus-within")).to_have_count(1)
        page.evaluate("() => document.activeElement.blur()")
        expect(page.locator("main:focus-within")).to_have_count(0)
        # The blur's own restyles land before the Go-to count starts.
        rendered(page)
        arming = restyle_counts(
            page, lambda: (page.keyboard.press("g"), rendered(page))
        )
        expect(body).to_have_attribute("data-lf-go-to-active", "")
        page.close()
        return {"entering": sum(entering), "Go-to": sum(arming)}

    short, long = restyled(20), restyled(120)
    for gesture in short:
        assert long[gesture] - short[gesture] < 10, {"20 rows": short, "120 rows": long}


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_writing_in_a_comment_box_over_the_window_foot_moves_no_words(
    request, serve, engine
):
    """A comment box on words low in the window stands over the chrome at its foot, the
    band the root's scroll padding keeps the page's own content clear of. Chromium and
    WebKit reveal a caret in a box anchored to the page by scrolling the page, counting
    that padding, so the padding goes while the user writes in such a box
    (annotations/annotation-overlay/floating.js, `readFloatingEditor`; base.css), and typing there
    leaves the words beneath the box where they stood. The page widens its landing
    room, which deepens that band, so the box's field stands inside it whatever room
    the box keeps under its field."""
    deep_band = LONG_PAGE.replace(
        "</head>", "<style>:root { --lf-landing-room: 40px; }</style></head>"
    )
    assert deep_band != LONG_PAGE
    page = open_page(
        request.getfixturevalue(engine), serve(deep_band), init_script=KEEP_ROOTS
    )
    resized(page, 1512, 860)
    words = page.locator("#p40")
    words.evaluate("n => scrollBy(0, n.getBoundingClientRect().top - 740)")
    rendered(page)
    words.click(modifiers=["Alt"], position={"x": 40, "y": 8})
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()
    rendered(page)
    scrolled = page.evaluate("scrollY")
    page.keyboard.type("Fine")
    rendered(page)
    assert page.evaluate("scrollY") == scrolled
    # The root's landing band at the window's foot, over the floating panel's cover.
    caret = field.evaluate(f"""box => {{{CARET_AT}
      const caret = document.createRange();
      caret.setStart(at, offset);
      return caret.getBoundingClientRect().bottom;
    }}""")
    band_top = landing.band(page)["bottom"]
    assert caret > band_top, (
        "the caret stands above the foot's band, so this proves nothing",
        caret,
        band_top,
    )


# The field's shadow root is closed, so the reading keeps each root as it is attached.
KEEP_ROOTS = """(() => {
  const attach = Element.prototype.attachShadow;
  const roots = (window.__lfRoots = new WeakMap());
  Element.prototype.attachShadow = function (init) {
    const root = attach.call(this, init);
    roots.set(this, root);
    return root;
  };
})()"""

# The caret's node and offset in the field. An offset between elements has no box; the
# caret after them ends their text, which is the text the browser draws it beside.
CARET_AT = """
  const root = window.__lfRoots.get(box);
  let [{startContainer: at, startOffset: offset}] = document
    .getSelection().getComposedRanges({shadowRoots: [root]});
  while (at.nodeType === Node.ELEMENT_NODE && offset > 0) {
    at = at.childNodes[offset - 1];
    offset = at.nodeType === Node.TEXT_NODE ? at.length : at.childNodes.length;
  }"""

# How far past the caret's offset the boxes clipping the field's words let paint run.
CARET_ROOM = rf"""box => {{{CARET_AT}
  const caret = document.createRange();
  caret.setStart(at, offset);
  let clip = Infinity;
  for (let node = at.parentElement; node; node = node.parentElement) {{
    const style = getComputedStyle(node);
    const right = node.getBoundingClientRect().right;
    if (style.overflowX === 'clip') {{
      const margin = parseFloat(style.overflowClipMargin) || 0;
      clip = Math.min(clip, right + margin);
    }}
    const inset = /^inset\(([^)]+)\)$/.exec(style.clipPath);
    if (inset) {{
      const sides = inset[1].trim().split(/\s+/).map(parseFloat);
      clip = Math.min(clip, right - (sides[1] ?? sides[0]));
    }}
  }}
  return clip - caret.getBoundingClientRect().right;
}}"""

# The words of the field's first line, as the browser wraps them.
FIRST_LINE = """box => {
  const line = window.__lfRoots.get(box).querySelector('.cm-line');
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const word = document.createRange();
  const words = [];
  let top = null;
  for (let text; (text = texts.nextNode()); )
    for (const { index, 0: found } of text.data.matchAll(/\\S+/g)) {
      word.setStart(text, index);
      word.setEnd(text, index + found.length);
      top ??= word.getBoundingClientRect().top;
      if (word.getBoundingClientRect().top > top + 1) return words.join(' ');
      words.push(found);
    }
  return null;
}"""


@pytest.mark.parametrize(
    "engine,surface",
    [
        ("firefox_browser", "anchored-comment-box"),
        ("firefox_browser", "card"),
        ("firefox_browser", "panel"),
        ("browser", "anchored-comment-box"),
    ],
)
def test_a_press_in_a_box_the_chrome_holds_leaves_the_page_still(
    engine, surface, request, serve
):
    """A press in a box's words that the pointer drifts during, as a trackpad's click
    often does, starts a drag selection in the editor and leaves the page where it was,
    as does dragging on to the window's foot. The boxes are the comment box beside a
    passage, a thread card's reply and the panel's field. Each stands in a box fixed to
    the window, in the chrome, and CodeMirror's drag selection scrolls only boxes inside
    it (build/vendor.mjs, "CodeMirror scroll walk"). Taking the window for its scrollport,
    it would scroll the page at the window's foot."""
    url = serve(LONG_PAGE)
    if surface == "card":
        panel_comment(
            serve.page_dir, "A thread on the page's middle.", {"element": "p40"}
        )
    page = open_page(request.getfixturevalue(engine), url)
    words = page.locator("#p40")
    words.evaluate("n => scrollBy(0, n.getBoundingClientRect().top - 300)")
    rendered(page)
    if surface == "anchored-comment-box":
        words.click(modifiers=["Alt"], position={"x": 40, "y": 8})
        box = page.locator(".lf-response-control")
    elif surface == "card":
        page.locator('[data-lf-margin-for="p40"] .lf-margin-marker').click()
        box = page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
    else:
        box = page_comment(page)
    write(box, "Words to press among, then drift a pixel.")
    rendered(page)
    scrolled = page.evaluate("scrollY")
    assert scrolled > page.evaluate("innerHeight"), "the page must be scrolled to jump"
    at = box.bounding_box()
    x, y = at["x"] + at["width"] / 2, at["y"] + at["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 1, y)
    # A timer the page sets after the drift runs after every interval of a shorter or
    # equal delay that the drift's handler set (HTML, "timer initialisation steps"),
    # as CodeMirror's drag scroll is.
    after = page.evaluate(
        "() => new Promise((done) => setTimeout(() => done(scrollY), 250))"
    )
    assert after == scrolled
    # Dragged on to the window's foot, the selection still scrolls nothing.
    page.mouse.move(x + 1, page.evaluate("innerHeight") - 2)
    after = page.evaluate(
        "() => new Promise((done) => setTimeout(() => done(scrollY), 250))"
    )
    page.mouse.up()
    assert after == scrolled


def test_more_room_for_a_draft_at_the_pages_end_leaves_the_page_still(
    firefox_browser, serve
):
    """More room to write widens the panel's field, so a wrapped draft takes fewer
    lines, and the page stays where it was. As an editor changes height, CodeMirror
    keeps the nearest box it finds scrolling the editor at its end if it stood there.
    For the panel's field that box is the panel, fixed to the window (build/vendor.mjs,
    "CodeMirror scroll walk"), which doesn't scroll; were it the window, the page would
    move up by the lines the draft gave up. So the page is at its end."""
    page = open_page(firefox_browser, serve(LONG_PAGE), init_script=KEEP_ROOTS)
    page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
    rendered(page)
    box = page_comment(page)
    write(box, "A draft long enough to wrap over several lines of the field. " * 6)
    rendered(page)
    scrolled = page.evaluate("scrollY")
    lines = "box => window.__lfRoots.get(box).querySelector('.cm-content').offsetHeight"
    tall = box.evaluate(lines)
    page.get_by_role("button", name="More room to write", exact=True).click()
    panel_settled(page, open=False)
    rendered(page)
    assert box.evaluate(lines) < tall, (
        "the draft must take fewer lines, or this proves nothing"
    )
    assert page.evaluate("scrollY") == scrolled


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_caret_is_drawn_at_a_lines_end_and_after_a_list_bullet(
    engine, request, serve, subtests
):
    """Where the caret stands in the comment box's field, and that it shows."""
    page = open_page(
        request.getfixturevalue(engine),
        serve(
            leaf_page("Compact comment", '<p id="passage">A passage to comment on.</p>')
        ),
        init_script=KEEP_ROOTS,
    )
    # Wider right margin at 1200px seats the anchored comment box beside prose, narrowing max-width.
    resized(page, 1440, 900)
    page.locator("#passage").click(modifiers=["Alt"])
    field = page.locator(".lf-response-control")
    expect(field).to_be_focused()

    with subtests.test("a caret at a line's end paints inside the field"):
        # The caret after a line's last character stands at the very end of the text
        # column: in a box widened to its words, and in a narrow allocation.
        # Firefox paints the caret a pixel wide from that offset onward, pulled inside
        # only by a scroll container (nsCaret, `AdjustRectForClipping`), so a field
        # clipping its words at the column's end would hide it, and it would read as gone
        # under Send.
        # Chromium and WebKit pull a line-end caret back inside the line's block, and
        # WebKit has no `overflow-clip-margin` to read.
        box = page.locator(".lf-anchored-comment-box .lf-compose-field")
        least = box.bounding_box()
        page.keyboard.insert_text(
            "it's not really a feed as much as a list? I see a feed as a stream of"
            " things that keep arriving while a list is something you work down"
        )
        rendered(page)
        wrapped = box.bounding_box()
        # The first line's words are those each platform's fonts fit in the box's
        # column, so the caret after the last word ends it.
        first_line = field.evaluate(FIRST_LINE)
        assert first_line, wrapped
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.insert_text(first_line)
        page.wait_for_function(
            "line => document.querySelector('.lf-anchored-comment-box .lf-compose-field')"
            ".getBoundingClientRect().height < line",
            arg=least["height"] + 0.5,
        )
        one_line = box.bounding_box()
        # The box opens slim and widens with its first line, up to the measure its
        # wrapped words fill.
        assert least["width"] < one_line["width"] <= wrapped["width"], (
            least,
            one_line,
            wrapped,
        )
        # Adding and removing a blank line keeps the box's top and start edges fixed
        # and lands in one frame, with the caret at the column's end.
        page.keyboard.press("Shift+Enter")
        rendered(page)
        page.keyboard.press("Backspace")
        rendered(page)
        assert field.evaluate(CARET_ROOM) >= 1
        # Check the last ink at a narrow allocation too. A trailing pre-wrap space can
        # hang outside the line: its Range box is not the native caret's painted box,
        # which Chromium pulls back inside the line. Read before that space instead.
        resized(page, 346, 900)
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.insert_text("this is a nice feature; is it in leaf, or you")
        page.keyboard.press("Space")
        page.keyboard.press("ArrowLeft")
        rendered(page)
        assert field.evaluate(CARET_ROOM) >= 1

    with subtests.test("the caret after a list bullet is drawn"):
        # A new list item shows its bullet with the caret just past the hidden source
        # marker, so the browser places the caret inside the marker's text. The caret
        # takes that text's ink, so hiding the marker's glyphs must leave the ink alone,
        # however the caret arrived: continuing the list or arrows.
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        expect(field).to_have_js_property("value", "")
        page.keyboard.type("- one")
        page.keyboard.press("Shift+Enter")
        expect(field).to_have_js_property("value", "- one\n- ")
        rendered(page)
        caret, words = field.evaluate(CARET_INK)
        assert caret == words
        page.keyboard.press("ArrowLeft")
        page.keyboard.press("ArrowRight")
        rendered(page)
        caret, words = field.evaluate(CARET_INK)
        assert caret == words


# The ink the browser draws the caret in, beside the ink of the field's words.
CARET_INK = f"""box => {{{CARET_AT}
  const holder = at.nodeType === Node.TEXT_NODE ? at.parentElement : at;
  return [getComputedStyle(holder).caretColor,
    getComputedStyle(holder.closest('.cm-content')).color];
}}"""


# Two threads put the card's navigation on the row too, which a finger's larger
# controls leave least room for.
@pytest.mark.parametrize(("touch", "thread_count"), [(False, 1), (True, 2)])
def test_page_thread_dismiss_and_resolve_share_the_metadata_row(
    browser, serve, thread_count, touch
):
    context = browser.new_context(
        viewport={"width": 1000, "height": 844}, is_mobile=touch, has_touch=touch
    )
    url = serve(LONG_PAGE)
    for index in range(thread_count):
        panel_comment(serve.page_dir, f"Comment {index}.", {"element": "p0"})
    page = open_page(browser, url, context=context)
    page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').first.click()
    preview = page.locator(".lf-margin-preview:not([hidden])")
    resolve = preview.get_by_role("button", name="Resolve thread")
    dismiss = preview.get_by_role("button", name="Close thread card")
    expect(resolve).to_be_visible()
    expect(dismiss).to_be_visible()
    assert dismiss.evaluate(
        "button => button.closest('.lf-margin-thread-controls') !== null"
    )
    centers = preview.evaluate(
        """preview => ['.lf-margin-preview-expand', '.lf-resolve', '.lf-margin-preview-close']
          .map(selector => {
            const rect = preview.querySelector(selector).getBoundingClientRect();
            return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
          })"""
    )
    assert all(c["y"] == pytest.approx(centers[0]["y"], abs=1) for c in centers), (
        centers
    )
    assert centers[0]["x"] < centers[1]["x"] < centers[2]["x"], centers
    if thread_count == 2:
        row = preview.evaluate(
            """preview => {
              const actions = preview.querySelector('.lf-margin-thread-controls');
              const box = selector => preview.querySelector(selector)
                .getBoundingClientRect();
              const middle = selector => box(selector).y + box(selector).height / 2;
              return {
                nav: middle('.lf-margin-preview-nav'),
                actions: middle('.lf-thread-meta-actions'),
                rowBottom: actions.getBoundingClientRect().bottom,
                headTop: box('.lf-thread-transcript .lf-msg-head').top,
                navRight: box('.lf-margin-preview-nav').right,
                resolveLeft: box('.lf-resolve').left,
                overflow: actions.scrollWidth - actions.clientWidth,
              };
            }"""
        )
        assert row["nav"] == pytest.approx(row["actions"], abs=1), row
        assert row["headTop"] >= row["rowBottom"] - 0.5, row
        assert row["navRight"] < row["resolveLeft"], row
        assert row["overflow"] == 0, row
    dismiss.focus()
    resized(page, 1100, 844)
    expect(dismiss).to_be_focused()
    resolve.focus()
    page.keyboard.press("Tab")
    expect(dismiss).to_be_focused()


PHONE_PAGE = leaf_page(
    "phone",
    "<h1 id='t'>Phone</h1><p id='p1'>Paragraph one. " + "Filler. " * 40 + "</p>",
)


PHONE_READING_PAGE = leaf_page(
    "phone reading",
    "<h1 id='t'>Phone</h1>"
    + "<aside style='font-size: 13px'><lf-draft id='note'><pre>A draft set in the sidenote's"
    " type.</pre></lf-draft></aside>"
    + "".join(
        f"<p id='p{n}'>Paragraph {n}. "
        + "Filler words for the reading column. " * 8
        + "</p>"
        for n in range(12)
    )
    + "<p><label>Owner <input id='own-field' style='font-size: 13px'></label>"
    + " <label>Team <input id='plain-field'></label></p>",
)


def test_a_phone_comment_field_keeps_its_passage_clear(iphone, serve):
    """Phone fields keep their text size and stand clear of the words selected.

    Safari zooms the page onto a text field set under 16px as the field takes focus, and
    leaves it zoomed: tapping the field jumped the view, then left the user panning
    sideways across a page wider than the screen. So none of Leaf's own fields is
    smaller, nor a field the page wrote without a size, which takes Leaf's default face,
    and a draft, whose editor wears the words' own face, shows them on the same floor, or
    one set in a sidenote's smaller type opens a size larger than it showed. A field
    whose author gave it a size keeps that size.

    The field stands right under them or over them, without scrolling the page.
    This emulation cannot show the native iOS
    selection menu, whose placement needs actual-device verification."""
    page = open_page(None, serve(PHONE_READING_PAGE), context=iphone)
    # Include native fields in shadow roots and the panel's shared search field.
    sizes = page.evaluate("""() => {
      const sizes = {};
      const walk = (root) => {
        for (const node of root.querySelectorAll('*')) {
          if (node.matches('input:not([type=checkbox], [type=radio]), textarea, leaf-text, select')
              && node.id !== 'own-field') {
            const host = node.getRootNode().host;
            const name = (host ?? node).localName + '.' + ((host ?? node).className || '');
            sizes[name] = Math.min(
              sizes[name] ?? Infinity, parseFloat(getComputedStyle(node).fontSize));
          }
          if (node.shadowRoot) walk(node.shadowRoot);
        }
      };
      walk(document);
      return sizes;
    }""")
    assert any("lf-fp-search" in name for name in sizes), sizes
    assert min(sizes.values()) >= 16, sizes
    own = page.locator("#own-field")
    assert own.evaluate("field => parseFloat(getComputedStyle(field).fontSize)") == 13
    note = page.locator("#note")
    shown = note.locator(".lf-draft-body").evaluate(
        "body => parseFloat(getComputedStyle(body).fontSize)"
    )
    note.locator(".lf-draft-body").tap()
    editing = note.locator(".lf-draft-edit").evaluate(
        "field => parseFloat(getComputedStyle(field).fontSize)"
    )
    assert shown == editing >= 16, (shown, editing)
    page.keyboard.press("Escape")
    # Close returns focus to the draft itself. Complete that handoff
    # before installing the next native selection, which WebKit focus collapses.
    expect(note).to_be_focused()

    page.locator("#p6").evaluate("""paragraph => {
      const box = paragraph.getBoundingClientRect();
      document.scrollingElement.scrollTop += box.bottom - (innerHeight - 20);
      const range = document.createRange();
      range.setStart(paragraph.firstChild, 0);
      range.setEnd(paragraph.firstChild, "Paragraph 6".length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }""")
    expect(page.locator(".lf-response-control")).to_be_hidden()
    # A finger's selection is quoted in the panel's field, a tap on which comments on
    # it.
    comment = selection_field(page)
    box = comment.bounding_box()
    assert box and 0 <= box["y"] < page.evaluate("innerHeight"), box
    before_scroll = page.evaluate("scrollY")
    comment.tap()
    expect(page.locator(".lf-response-control")).to_be_focused()
    placed = page.evaluate("""() => {
      const bar = document.querySelector('.lf-anchored-comment-box').getBoundingClientRect();
      const words = document.createRange();
      words.setStart(document.getElementById('p6').firstChild, 0);
      words.setEnd(document.getElementById('p6').firstChild, "Paragraph 6".length);
      return {barTop: bar.top, barBottom: bar.bottom,
              wordsTop: words.getBoundingClientRect().top,
              wordsBottom: words.getBoundingClientRect().bottom};
    }""")
    assert page.evaluate("scrollY") == before_scroll
    assert (
        placed["barBottom"] <= placed["wordsTop"]
        or placed["wordsBottom"] <= placed["barTop"]
    ), placed
    assert placed["barTop"] >= 0, placed
    assert placed["barBottom"] <= page.evaluate("innerHeight"), placed


AWAITING_PAGE = leaf_page(
    "awaiting",
    "<h1 id='t'>Awaiting</h1><p id='p1'>One paragraph.</p>"
    """<script type="module">
await customElements.whenDefined("x-later");
window.__awaitedDefinition = true;
</script>
<script>
customElements.define("x-later", class extends HTMLElement {});
window.__laterRan = true;
</script>""",
)


def test_a_module_that_awaits_what_comes_later_neither_waits_forever_nor_holds_the_page(
    browser, serve
):
    """A module whose top level awaits an element a later script defines is run as a
    browser runs it, once its body reaches that `await`, so the scripts after it run,
    the page stands, and the module goes on once what it awaited has come."""
    page = open_page(browser, serve(AWAITING_PAGE))
    page.wait_for_function("() => window.__laterRan && window.__awaitedDefinition")


LISTING_PAGE = leaf_page(
    "listing",
    "<h1 id='t'>Listing</h1><x-listing id='listing'></x-listing>"
    "<details id='folded'><summary>More</summary></details>"
    """<script type="module">
import { dressCode } from "/runtime/widget-api.js";
const block = (id) => {
  const code = document.createElement("code");
  code.className = "language-python";
  code.textContent = "def load(path):\\n    return path\\n";
  const pre = Object.assign(document.createElement("pre"), {id});
  pre.append(code);
  return pre;
};
for (const [parent, id] of [
  [document.getElementById("listing"), "in-element"],
  [document.body, "in-body"],
  [document.getElementById("folded"), "in-fold"],
]) {
  const pre = block(id);
  parent.append(pre);
  dressCode(pre);
}
</script>""",
)

# Whether each block the script wrote holds its line boxes and the syntax highlights
# that colour its text.
DRESSED = """() => ['in-element', 'in-body', 'in-fold'].every((id) => {
  const code = document.querySelector(`#${id} code`);
  let coloured = 0;
  for (const [name, highlight] of CSS.highlights)
    if (name.startsWith('lf-syntax-'))
      for (const range of highlight)
        if (code?.contains(range.startContainer)) coloured++;
  return code?.querySelectorAll('[data-lf-pre-line]').length === 2 && coloured > 0;
})"""


def test_code_a_page_script_writes_and_dresses_is_boxed_and_coloured(browser, serve):
    """A code block a page's script writes, into an element of its own, into the body or
    into a closed disclosure, and dresses with `dressCode`, is boxed line by line and
    coloured, as the page's own blocks are."""
    page = open_page(browser, serve(LISTING_PAGE))
    page.wait_for_function(DRESSED)


def test_script_region_moves_reload_without_leaving_duplicate_nodes(browser, serve):
    """Head and body scripts have distinct document lifetimes; body moves patch.

    Leaf runs every authored script in `<head>`, wherever the body placed it, so a
    script stands in the document once and runs once whichever region holds it."""
    script = (
        '<script id="page-behavior" type="module">'
        "window.pageRuns = (window.pageRuns || 0) + 1;</script>"
    )
    source = leaf_page("Script lifetime", '<p id="words">Original words.</p>')
    head = source.replace("</head>", script + "</head>")
    main = source.replace("</main>", script + "</main>")
    tail = source.replace("</body>", script + "</body>")
    page = open_page(browser, live_url(serve(head)))
    origin = page.evaluate("performance.timeOrigin")
    for revision, html, reloads in [
        (2, main, True),
        (3, main.replace(script, f"<div>{script}</div>"), False),
        (4, tail, False),
        (5, tail.replace("Original words.", "Revised words."), False),
    ]:
        stamp_page(serve.page_dir, html, "Revise script placement or prose")
        wait_for_revision(page, revision)
        next_origin = page.evaluate("performance.timeOrigin")
        assert (next_origin != origin) == reloads
        origin = next_origin
        expect(page.locator("#page-behavior")).to_have_count(1)
        assert page.evaluate("window.pageRuns") == 1
    expect(page.locator("#words")).to_have_text("Revised words.")


@pytest.mark.parametrize("mode", ["overlay", "page"])
def test_the_delivered_stylesheets_read_exactly_as_their_files_do(browser, serve, mode):
    """Delivered sheets parse like their captured files in document and shadow stages.

    Page mode carries and constructs no physical annotation sheet, while shared paint,
    the passage marks among it, still reaches both trees. The selected overlay adds its
    actual annotation sheet. The chrome names the layer's mark inline, so the Leaf icon
    it masks draws with no fetch (`revision_delivery.delivery_sheets`): its rules read
    as the file's but for where each URL points, and the mark is the layer's icon.svg.
    The chrome's file is Leaf's runtime chrome followed by the layer's chrome.css,
    which carries the packages' restyling of it.
    """
    page = open_page(
        browser, serve(LONG_PAGE.replace("<body>", f'<body data-annotations="{mode}">'))
    )
    layer = urljoin(
        page.url,
        page.evaluate(
            "() => document.querySelector('script[data-lf-entry]').dataset.lfEntry"
        ),
    )
    files = {}
    names = ["chrome", "marks"]
    if mode == "overlay":
        names.append("annotation-chrome")
    for name in names:
        directory = (
            "runtime/annotations/annotation-overlay"
            if name.startswith("annotation-")
            else "runtime"
        )
        answer = page.request.get(urljoin(layer, f"{directory}/{name}.css"))
        assert answer.ok, answer.status
        files[name] = answer.text()
    restyle = page.request.get(urljoin(layer, "chrome.css"))
    assert restyle.ok, restyle.status
    files["chrome"] += restyle.text()

    readings = chrome_contracts.delivered_sheets(page, files)
    assert readings["adopted"], "the document did not adopt its chrome and marks sheets"
    assert readings["stageAdoptsMarks"], "the shadow stage did not adopt the marks"
    # Only the selected annotation layer's sheet is built.
    assert readings["annotationSheets"] == int(mode == "overlay")
    for name, reading in readings["sheets"].items():
        assert reading["delivered"], f"the page adopted no {name} rules"
        assert reading["delivered"] == reading["file"], name
    carrier = page.locator("script[data-lf-sheets]").text_content()
    selected = json.loads(carrier)
    assert ("annotations" in selected) == (mode == "overlay")
    assert page.locator("style[data-lf-annotation-theme]").count() == (
        mode == "overlay"
    )
    if mode == "page":
        assert ".lf-margin-cluster" not in carrier
        assert ".lf-margin-preview { position: fixed" not in carrier
    assert "::highlight(lf-mark)" in selected["marks"]
    assert ".lf-inspect {" in selected["chrome"]
    assert ".lf-drawing-mark path" in selected["chrome"]
    assert ".lf-change-card {" in selected["chrome"]
    mark = page.request.get(urljoin(layer, "icon.svg"))
    assert mark.ok, mark.status
    inline = f"data:image/svg+xml;base64,{base64.b64encode(mark.body()).decode()}"
    assert inline in selected["chrome"]
    assert "icon.svg" not in selected["chrome"]


def test_message_markdown_reads_a_link_scheme_as_the_attribute_resolves_it(
    browser, serve
):
    """The web-protocol guard reads the href the document will resolve, not its source.

    Character references in destinations must be interpreted before scheme
    admission. The parser's normalized attributes and flattened image alt are
    shared by message rendering and media inspection, including titles and
    autolink destinations. A refused destination retains its visible label.
    """
    url = serve(LONG_PAGE)
    pixels = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(pixels, format="PNG")
    media = store_uploaded_media(serve.page_dir, pixels.getvalue(), "image/png")
    root = panel_comment(
        serve.page_dir,
        "[press me](javascript&#58;window.leaked=true)"
        " ![blocked *image*](javascript&#58;window.leaked=true)"
        " beside [the page](https://example.com/?a=1&amp;b=2)"
        " and <https://example.com/?a=1&amp;b=2>"
        ' and ![Q&amp;A *chart* with [details](https://example.com/)](/chart.png "Sales &amp; revenue")'
        f" and ![A **media** chart]({media})",
        {"element": "p0"},
    )
    prepared = primed(
        browser,
        lambda page: page.route(
            "**/chart.png",
            lambda route: route.fulfill(
                content_type="image/png", body=pixels.getvalue()
            ),
        ),
    )
    page = open_page(prepared, url)
    view = open_panel_thread(page, root)

    prose = view.locator(".lf-msg-text").first
    # The prose goes on past these words, so they are read as a run inside it rather
    # than as the whole of its text.
    expect(prose).to_contain_text("press me blocked image beside the page")
    admitted = prose.evaluate(
        """node => [...node.querySelectorAll('a')].map(link => link.href)"""
    )
    assert admitted == [
        "https://example.com/?a=1&b=2",
        "https://example.com/?a=1&amp;b=2",
    ], admitted
    expect(prose.locator("img")).to_have_count(2)
    image = prose.locator("img").first
    expect(image).to_have_attribute("alt", "Q&A chart with details")
    expect(image).to_have_attribute("title", "Sales & revenue")

    media_button = prose.get_by_role(
        "button", name="View image: A media chart", exact=True
    )
    expect(media_button.locator("img")).to_have_attribute("alt", "A media chart")
    media_button.focus()
    page.keyboard.press("Enter")
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    expect(viewer.locator("img")).to_have_attribute("alt", "A media chart")
    page.keyboard.press("Escape")
    expect(media_button).to_be_focused()


MARKDOWN = (
    "Words, `inline code`, **strong**, *emphasis*, ~~struck~~ and a"
    " [link](https://example.com/).\n\n> A quoted line\n\n## A heading\n\n"
    "```\nfenced(code)\n```\n\nend"
)
# Each construct as the sent message draws it, and as the draft draws the same source.
# The draft is set in the box's type and the message in the body's, so sizes are
# compared as a share of each one's container; the rest is the face itself.
FACES = {
    "inline code": ("p code", "code"),
    "strong": ("strong", "strong"),
    "emphasis": ("em", "em"),
    "strikethrough": ("s", "s"),
    "link": ("a", ".lf-md-link"),
    "quote": ("blockquote", ".lf-md-quote"),
    "heading": ("h2", ".lf-md-heading"),
    "code block": ("pre", ".lf-md-code-block"),
}
FACE = [
    "font-family",
    "font-style",
    "font-weight",
    "color",
    "background-color",
    "padding-left",
    "border-top-left-radius",
    "border-left-width",
    "border-left-style",
    "border-left-color",
    "text-decoration-line",
    "text-decoration-color",
    "text-underline-offset",
]


def test_words_in_a_threaded_page_element_stay_selectable_beside_threads(
    browser, serve
):
    """Selecting annotated page text outranks the panel's selected thread.

    The panel's thread highlight must not reclaim focus during a native drag. The
    resulting passage, rather than that selected thread, is what c comments on.
    """
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Discuss this paragraph.", {"element": "p0"})
    page = open_page(browser, url)
    resized(page, 1440, 900)
    open_panel_thread(page, root)
    paragraph = page.locator("#p0")
    rect = paragraph.bounding_box()
    select(
        page,
        (rect["x"] + 2, rect["y"] + 8),
        (rect["x"] + min(rect["width"] - 2, 250), rect["y"] + 8),
    )
    selected = page.evaluate("getSelection().toString()")
    assert selected.strip() and selected in paragraph.inner_text()
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    page.keyboard.press("c")
    expect(page.locator(".lf-anchored-comment-box-draft leaf-text")).to_be_focused()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(selected)


# A wide page of a body and its side track: a long body beside a short track the page
# keeps in view, which a surface standing over the page must leave where the page put it.
WIDE_PAGE = leaf_page(
    "wide page",
    '<div id="body"><h1 id="t">Wide page</h1>'
    + "".join(
        f"<p id='p{i}'>Paragraph {i}. " + "Filler. " * 40 + "</p>" for i in range(40)
    )
    + '</div><aside id="side">'
    '<section id="rail"><h2>Rail</h2><p>Counts beside the body.</p></section></aside>',
    head=KEPT_IN_VIEW,
    layout=None,
)


SURFACE_PAGES = {
    "threads-column": ("threads", lambda: LONG_PAGE),
    "threads-wide-page": ("threads", lambda: WIDE_PAGE),
    "question": ("work-list", lambda: with_one_question(LONG_PAGE)),
}


def toggle_surface(page, surface, open=True):
    if surface == "work-list":
        toggle_questions(page, open)
    elif open:
        open_threads(page)
    else:
        page.locator(".lf-fp-close").click()
        panel_settled(page, open=False)


@pytest.mark.parametrize(
    ("case", "width"),
    [
        ("threads-column", 900),
        ("threads-wide-page", 1440),
        ("question", 1440),
    ],
)
def test_an_auxiliary_surface_stands_over_the_page_and_moves_none_of_it(
    browser, serve, case, width
):
    """Opening Threads or Questions in the panel never moves the page: each view stands
    over it, so the reading column keeps its place, its width and its wrapping, a wide
    page's side track stays where the page put it, and the document neither grows nor
    scrolls under it."""
    surface, html = SURFACE_PAGES[case]
    page = open_page(browser, serve(html(), comments=2))
    resized(page, width, 640)
    page.evaluate("() => document.scrollingElement.scrollTop = 900")
    shape = """() => {
      const main = document.querySelector('body > main').getBoundingClientRect();
      const rail = document.querySelector('#rail')?.getBoundingClientRect();
      return {
        left: main.left, width: main.width, rail: rail ? rail.left : null,
        scroll: document.scrollingElement.scrollTop,
        tall: document.documentElement.scrollHeight,
        shell: document.body.clientWidth,
      };
    }"""
    before = page.evaluate(shape)
    region = page.locator(panel_view(surface))

    toggle_surface(page, surface)
    expect(region).to_be_visible()
    assert page.evaluate(shape) == pytest.approx(before, abs=0.5)

    toggle_surface(page, surface, open=False)
    assert page.evaluate(shape) == pytest.approx(before, abs=0.5)


def test_a_dialog_a_script_closes_stays_closed(browser, serve):
    """A modal dialog Leaf draws closes for good when something other than its own
    controls closes it, here an author's script, and leaves the page usable behind it.
    About's own case is in `tests/e2e/browser/page-inspection.spec.ts`."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Scripted close",
                "<h2>A</h2><p>Body words.</p><h2>B</h2>"
                '<a id="image" href="/media/051bee487bfb5d13.png">'
                '<img src="/media/051bee487bfb5d13.png" alt="Image"></a>',
            )
        ),
    )
    resized(page, 390, 760)

    def closes(dialog, selector):
        expect(dialog).to_be_visible()
        page.evaluate(f"() => document.querySelector('{selector}').close()")
        expect(dialog).to_have_count(0)

    page.locator("body").focus()
    page.keyboard.press("?")
    closes(
        page.get_by_role("dialog", name="Keyboard shortcuts"), "#lf-command-reference"
    )

    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    closes(
        page.get_by_role("dialog", name="Page Map", exact=True), ".lf-page-map-dialog"
    )

    page.locator("#image").click()
    closes(page.get_by_role("dialog", name="Image viewer"), "#lf-media-viewer")


def test_the_page_paints_beneath_leaf_and_rises_only_through_the_top_layer(
    browser, serve
):
    """A box the page writes stacks beneath every surface Leaf lifts over the page,
    whatever its z-index: Leaf's chrome stands last in `body` at the largest z-index and
    wins the tie in tree order, so the panel with Threads open paints over a page overlay
    beside `main` at the largest z-index there is, and `stackLevel`, which paint, chips
    and landings ask where a node stacks, reads the overlay beneath the panel. The page's way over Leaf is the top layer: its own modal
    dialog paints over the panel, and reads above it."""
    page = open_page(browser, serve(LONG_PAGE))
    resized(page, 1440, 900)
    open_threads(page)
    panel = page.locator(".lf-floating-panel")
    # What the window draws at the middle of `box`: the page's overlay, Leaf, or else.
    drawn_at = """(box, over) => {
      const r = box.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === document.querySelector(over) ? 'page'
        : box.contains(hit) ? 'leaf' : hit?.localName;
    }"""
    page.evaluate("""() => {
      const overlay = document.createElement('header');
      document.querySelector('main').after(overlay);
      overlay.id = 'page-overlay';
      overlay.style.cssText = `position: fixed; inset: 0; z-index: 2147483647;
        background: rgb(255 0 0 / 0.3);`;
    }""")
    overlay = page.locator("#page-overlay")
    assert panel.evaluate(drawn_at, "#page-overlay") == "leaf"
    assert chrome_contracts.stack_level(overlay) < chrome_contracts.stack_level(panel)
    overlay.evaluate("overlay => overlay.remove()")
    page.evaluate("""() => {
      const dialog = document.querySelector('main').appendChild(
        document.createElement('dialog'));
      dialog.id = 'page-dialog';
      dialog.style.cssText =
        'width: 100vw; height: 100vh; max-width: none; max-height: none;';
      dialog.showModal();
    }""")
    dialog = page.locator("#page-dialog")
    assert panel.evaluate(drawn_at, "#page-dialog") == "page"
    assert chrome_contracts.stack_level(dialog) > chrome_contracts.stack_level(panel)
    dialog.evaluate("dialog => dialog.close()")


def test_a_page_map_update_keeps_the_row_the_user_was_on(browser, serve):
    """A state update re-rendering the open Page Map leaves the user's rows in place.

    A group arriving above the rows in view pushes them down in the list's content by
    its own height. The place the user had is the rows they were looking at, so the
    list follows them by the same amount rather than standing at the scroll offset it
    had, which would show them one group further down.
    """
    fixture = leaf_page(
        "Page Map place",
        "".join(f'<p id="place-{index}">Target {index}</p>' for index in range(30)),
    )
    page = open_page(browser, serve(fixture))
    resized(page, 1280, 600)
    chrome_contracts.offer_actions(
        page, {f"place-{index}": f"Action {index}" for index in range(29)}
    )
    chrome_contracts.offer_moving(page, "Moving action", "place-29", "place-0")
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    expect(dialog).to_be_visible()
    row = dialog.get_by_role("button", name="Action 15", exact=True)
    row.evaluate("node => node.scrollIntoView({block: 'center'})")
    top = row.evaluate("node => node.getBoundingClientRect().top")
    room = dialog.locator(".lf-page-map-list").evaluate(
        "list => list.scrollHeight - list.clientHeight - list.scrollTop"
    )
    moving = dialog.get_by_role("button", name="Moving action", exact=True)
    grown = moving.evaluate(
        "node => node.closest('.lf-page-map-group').getBoundingClientRect().height"
    )
    assert room > grown, "the list cannot follow the rows without passing its end"

    chrome_contracts.move(page)
    first = dialog.locator(".lf-page-map-action-label-word").first
    expect(first).to_have_text("Moving action")
    assert row.evaluate("node => node.getBoundingClientRect().top") == pytest.approx(
        top, abs=1
    )


@pytest.mark.parametrize("aim", ["focus", "pointer"])
@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_thread_joining_page_map_above_the_row_the_user_is_on_leaves_it_still(
    request, serve, engine, aim
):
    """A thread the agent starts joins Page Map between the first row in view and the
    row the user is on, and could push that row down by the row it added: the
    browser's scroll anchoring holds the first row in view, and not the focused one.
    The reading that brings the thread keeps the control the user is on where it
    stood once the page shows it, as it does for every surface: the focused row, or,
    with focus in the search field, which names no place, the row under the resting
    pointer, which would move were only focus to name one."""
    fixture = leaf_page(
        "Page Map focus",
        "".join(
            f'<p id="place-{index}">Target {index} of the plan.</p>'
            for index in range(30)
        ),
    )
    url = serve(fixture)
    for index in range(30):
        if index != 14:
            panel_comment(
                serve.page_dir,
                f"Question {index:02d}?",
                {"element": f"place-{index}"},
                author="agent",
            )
    page = open_page(request.getfixturevalue(engine), url)
    resized(page, 1280, 600)
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    dialog = page.get_by_role("dialog", name="Page Map", exact=True)
    expect(dialog).to_be_visible()
    rows = dialog.locator(".lf-page-map-action")
    row = rows.filter(has_text="Question 15?")
    row.evaluate("node => node.scrollIntoView({block: 'center'})")
    held = row if aim == "focus" else dialog.get_by_role("searchbox")
    held.focus()
    if aim == "pointer":
        row.hover()
    assert rows.filter(has_text="Question 13?").evaluate(
        "node => node.getBoundingClientRect().top"
        " > node.closest('.lf-page-map-list').getBoundingClientRect().top"
    ), "the row joins inside the list's view, below its first row there"
    top = row.evaluate("node => node.getBoundingClientRect().top")

    panel_comment(
        serve.page_dir, "Question 14?", {"element": "place-14"}, author="agent"
    )
    told(page)
    expect(rows.filter(has_text="Question 14?")).to_have_count(1)
    rendered(page)
    expect(held).to_be_focused()
    assert row.evaluate("node => node.getBoundingClientRect().top") == pytest.approx(
        top, abs=1
    )


def test_a_gesture_s_frame_unsettles_the_rendering_until_it_lands(browser, serve):
    """The settled reading turns false in the same turn as a gesture that queues work
    for the next frame, and true once that work has landed, so a reader after the
    gesture waits on the page rather than on a guessed number of frames. The fold itself
    — chained work, observer deliveries, cancellation — is
    tests/runtime/rendering.test.mjs."""
    url = serve(leaf_page("Settled", '<h1 id="h">Settled</h1><p id="p">Words.</p>'))
    page = open_page(browser, url)
    toggle = page.locator(".lf-fp-leaf")
    toggle.hover()
    rendered(page)
    # Read before dispatch: an earlier pointerdown capture listener may already have
    # queued the frame's work by the time a listener installed here receives the event.
    assert widget_preparation.rendering_settled(page)
    # Once the click has passed every listener, its frame's work is pending.
    chrome_contracts.read_on_next_click(page)
    toggle.click()
    assert chrome_contracts.settled_on_click(page) is False
    rendered(page)
    # Completion is the reading rendered waited on. A later slide-end scan can
    # queue new work, so a second reading need not still be settled.
    expect(page.locator(panel_view("threads"))).to_be_visible()


# The words of the field's draft, row by row as the field draws them.
WORD_ROWS = """box => {
  const content = window.__lfRoots.get(box).querySelector('.cm-content');
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const rows = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const word of node.data.matchAll(/\\S+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const top = range.getClientRects()[0].top;
      const row = rows.find((r) => Math.abs(r.top - top) < 4);
      if (row) row.words.push(word[0]);
      else rows.push({top, words: [word[0]]});
    }
  }
  return rows.map((r) => r.words.join(" "));
}"""


# A comment whose words could move as it is typed in the panel's field.
REPORTED_DRAFT = (
    "great, let's go with the more square form. I don't have a strong view of which"
    " one is better, and the other parts of this thread can wait until later"
)


def test_interrupted_background_notice_keeps_the_newer_version(browser, serve):
    """An older visible notice cannot replace a newer one already waiting."""
    page = open_page(browser, serve(leaf_page("Notice order", "<h1>Notice order</h1>")))
    chrome_contracts.notify(
        page, [("Updated to v3", True), ("Updated to v4", True), ("Saved", False)]
    )
    expect_panel_says(page, "Saved")
    expect_panel_says(page, "Updated to v4")


@pytest.mark.parametrize("viewport", [None, "width=device-width, initial-scale=1"])
def test_a_phone_starts_the_page_and_comments_on_a_selection(iphone, serve, viewport):
    """The runtime starts in WebKit; the panel's field offers to comment on a selection.

    A module feature WebKit lacks fails the whole module graph before the runtime runs:
    CSS module scripts did, and an iPhone user saw only that Leaf could not start. A
    long press that selects words hands the page no mouseup, and Playwright cannot make
    one, so the selection is placed with no pointer gesture at all."""
    source = PHONE_PAGE
    if viewport:
        source = source.replace(
            "<head>", f'<head><meta name="viewport" content="{viewport}">'
        )
    page = open_page(None, serve(source), context=iphone)
    assert page.evaluate("innerWidth") == page.viewport_size["width"]
    metas = page.locator('meta[name="viewport"]')
    expect(metas).to_have_count(1)
    expect(metas).to_have_attribute(
        "content",
        viewport
        or (
            "width=device-width, initial-scale=1, viewport-fit=cover, "
            "interactive-widget=resizes-content"
        ),
    )
    page.locator("#p1").evaluate("""paragraph => {
      const range = document.createRange();
      range.setStart(paragraph.firstChild, 0);
      range.setEnd(paragraph.firstChild, "Paragraph one".length);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }""")
    field = page.locator(".lf-response-control")
    expect(field).to_be_hidden()
    # The panel's field quotes the selection, where the finger that made it finds it,
    # and the Leaf icon keeps its place; the Leaf menu stays shut.
    comment = selection_field(page)
    expect(comment).to_have_attribute("placeholder", "Comment on “Paragraph one”")
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(page.locator(".lf-fp-leaf")).to_be_visible()
    box = comment.bounding_box()
    assert box["x"] + box["width"] <= page.evaluate("innerWidth"), box
    comment.tap()
    expect(page.locator(PANEL)).not_to_have_attribute("data-lf-open", re.compile("."))
    expect(field).to_be_focused()
    write(field, "From a phone")
    with sending(page, "the comment"):
        page.locator(".lf-anchored-comment-box").get_by_role(
            "button", name="Comment", exact=True
        ).tap()
    [comment] = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert comment["text"] == "From a phone"
    assert comment["anchor"]["quote"] == "Paragraph one", comment


# An on-screen keyboard as Safari draws it before iOS 27.3: over the page's foot, which
# shrinks the visible viewport and leaves the window its height.
OVERLAID_KEYBOARD = """(() => {
  const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height");
  let covered = 0;
  Object.defineProperty(VisualViewport.prototype, "height", {
    get() { return get.call(this) - covered; },
  });
  window.__cover = (height) => {
    covered = height;
    visualViewport.dispatchEvent(new Event("resize"));
  };
})()"""


@pytest.mark.parametrize(
    "keyboard, top, panned",
    [
        *(("shortens the window", top, 0) for top in (250, 285, 300, 420)),
        *(("stands over the page", top, 0) for top in (250, 285, 300, 420)),
        # Safari scrolls the page to the field as its keyboard opens, which can take the
        # words off the top.
        ("stands over the page", 250, 300),
    ],
)
def test_a_keyboard_leaves_every_line_of_the_commented_words_in_view(
    iphone, serve, keyboard, top, panned
):
    """Wherever a two-line selection midway down a page stands as an on-screen keyboard
    opens, both lines end up in view above it, clear of the panel and of the comment box."""
    page = open_page(
        None,
        serve(
            leaf_page(
                "Two lines",
                "<h1>Two lines</h1><p id='words' style='position: absolute; "
                f"top: {1000 + top}px; "
                "inset-inline: 16px; margin: 0'>The kiln held its heat through the night, "
                "so the second firing started warm.</p><div style='height: 3000px'></div>",
            )
        ),
        context=iphone,
        init_script=OVERLAID_KEYBOARD,
    )
    page.set_viewport_size({"width": 402, "height": 714})
    rendered(page)
    page.evaluate("scrollTo(0, 1000)")
    rendered(page)
    words = page.locator("#words")
    assert words.bounding_box()["y"] == top
    words.evaluate("(node) => getSelection().selectAllChildren(node)")
    selection_field(page).tap()
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_focused()
    if keyboard == "shortens the window":
        page.set_viewport_size({"width": 402, "height": 367})
    else:
        page.evaluate(
            "(panned) => { scrollBy(0, panned); window.__cover(347); }", panned
        )
    # Each line's box, and whether a press at its middle reaches the words.
    lines = """() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("#words"));
      return [...range.getClientRects()].map(({ x, y, width, height }) => ({
        foot: y + height,
        reached: document.elementFromPoint(x + width / 2, y + height / 2)?.id === "words",
      }));
    }"""
    page.wait_for_function(
        f"() => ({lines})().every((line) => line.reached && line.foot <= 367)"
    )
    # The box can come to rest over words that stood clear a moment before.
    rendered(page)
    stood = page.evaluate(lines)
    assert len(stood) == 2
    assert all(line["reached"] and line["foot"] <= 367 for line in stood), stood
    box = field.bounding_box()
    assert box["y"] >= 0, box
    assert box["y"] + box["height"] <= 367, box
    if keyboard == "stands over the page":
        # iOS 27.2 then stops counting the bar Safari draws over the page's foot, and the
        # box grows with what is typed.
        page.evaluate("window.__cover(247)")
        write(field, "One line more.\n" * 14)
        rendered(page)
        box = field.bounding_box()
        assert box["y"] + box["height"] <= 367, box


@pytest.mark.parametrize("keyboard", ["shortens the window", "stands over the page"])
def test_a_keyboard_leaves_the_line_a_link_opened_in_view(
    iphone, serve, tmp_path, keyboard
):
    """A link to a line of a file puts the caret there, which opens the keyboard. The box
    reaches above the keyboard, so the browser sees nothing to reveal; the caret's line
    still ends up clear of the keyboard and of the panel."""
    file = tmp_path / "notes.txt"
    file.write_text("\n".join(f"Line {n}" for n in range(1, 41)))
    url = serve(
        leaf_page(
            "Notes",
            "<h1>Notes</h1><p><a id='jump' href='#notes-file:notes:40'>line 40</a></p>"
            "<lf-file-editor id='notes-file' source='notes'></lf-file-editor>"
            "<div style='height: 1000px'></div>",
        ),
        packages=["file-editor"],
    )
    bind_file(serve.page_dir, "notes", file)
    page = open_page(None, live_url(url), context=iphone, init_script=OVERLAID_KEYBOARD)
    page.set_viewport_size({"width": 402, "height": 714})
    editor = page.get_by_role("textbox", name="File contents", exact=True)
    expect(editor).to_have_attribute("aria-readonly", "false")
    page.locator("#jump").tap()
    expect(editor).to_be_focused()
    line = editor.locator(".cm-activeLine")
    expect(line).to_have_text("Line 40")
    rendered(page)
    before = line.bounding_box()
    assert before["y"] + before["height"] > 367, before
    if keyboard == "shortens the window":
        page.set_viewport_size({"width": 402, "height": 367})
    else:
        page.evaluate("window.__cover(347)")
    page.wait_for_function(
        """(line) => {
          const { left, top, bottom } = line.getBoundingClientRect();
          return bottom <= 367 && line.contains(
            document.elementFromPoint(left + 20, (top + bottom) / 2));
        }""",
        arg=line.element_handle(),
    )


def test_turning_a_phone_leaves_a_drafts_caret_in_view(iphone, serve):
    """The keyboard leaves less room above it on a phone turned on its side, which can
    cover the line being written in a draft that reaches past both. Turned upright again,
    the page above the draft wraps to far more lines, which takes that line screens
    away."""
    words = "Paragraph {} of the letter runs on for long enough to wrap on a phone."
    paragraphs = [words.format(n) for n in range(1, 13)]
    draft = "\n\n".join(paragraphs)
    above = "".join(f"<p>{words}</p>" for words in paragraphs * 2)
    page = open_page(
        None,
        live_url(
            serve(
                leaf_page(
                    "Letter",
                    f"<h1>Letter</h1>{above}"
                    f"<lf-draft id='letter'><pre>{draft}</pre></lf-draft>"
                    "<div style='height: 600px'></div>",
                    head="<style>html { overflow-anchor: none }</style>",
                )
            )
        ),
        context=iphone,
        init_script=OVERLAID_KEYBOARD,
    )
    page.set_viewport_size({"width": 402, "height": 714})
    page.locator("lf-draft").get_by_role("button", name="Edit").tap()
    field = page.locator("lf-draft leaf-text")
    expect(field).to_be_focused()
    page.touchscreen.tap(120, 340)
    page.evaluate("window.__cover(330)")
    page.keyboard.insert_text("Hello")
    page.evaluate("window.__cover(230)")
    page.set_viewport_size({"width": 744, "height": 402})
    clear = """([node, foot]) => {
      const { left, top, bottom } = node.caretBox;
      return bottom <= foot && node.contains(
        document.elementFromPoint(left, (top + bottom) / 2));
    }"""

    def stays_clear_above(foot):
        reading = [field.element_handle(), foot]
        page.wait_for_function(clear, arg=reading)
        # The editor scrolls by what its lines gained or lost only once it is back in the
        # window, a frame or two after the caret first shows.
        for _ in range(3):
            rendered(page)
        assert page.evaluate(clear, reading)

    stays_clear_above(172)
    # Safari pans the window up behind the keyboard as the user types, as far as its foot,
    # so the panel stands past that.
    rendered(page)
    assert page.locator(PANEL).bounding_box()["y"] >= 402

    page.evaluate("window.__cover(330)")
    page.set_viewport_size({"width": 402, "height": 714})
    stays_clear_above(384)


@pytest.mark.parametrize("keyboard", ["shortens the window", "stands over the page"])
def test_shrinking_a_phone_viewport_reveals_a_covered_anchored_comment_box(
    iphone, serve, keyboard
):
    """An on-screen keyboard, whether it shortens the window or stands over the page,
    brings back a focused anchored editor the panel now covers, and the words it is
    about, moving the page no further than those take, and leaves scroll alone once the
    user has scrolled away from the editor, however the viewport changes after."""
    source = leaf_page(
        "phone shrink",
        "<h1 id='t'>Phone</h1>"
        "<div style='height: 120px'></div>"
        "<section id='mid'><h2>Middle</h2><p>Target line.</p></section>"
        "<div style='height: 109px'></div>"
        "<section id='low'><h2>Lower</h2><p>Target line.</p></section>"
        "<div style='height: 900px'></div>",
    )
    page = open_page(None, serve(source), context=iphone, init_script=OVERLAID_KEYBOARD)
    page.set_viewport_size({"width": 402, "height": 714})

    def leave(height):
        if keyboard == "shortens the window":
            page.set_viewport_size({"width": 402, "height": height})
        else:
            page.evaluate("(covered) => window.__cover(covered)", 714 - height)
        rendered(page)

    def open_anchored(section):
        page.locator(f"#{section} p").evaluate("""paragraph => {
          const range = document.createRange();
          range.setStart(paragraph.firstChild, 0);
          range.setEnd(paragraph.firstChild, "Target line".length);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }""")
        selection_field(page).tap()
        expect(field).to_be_focused()

    field = page.locator(".lf-anchored-comment-box leaf-text")
    frame = page.locator(".lf-anchored-comment-box .lf-compose-field")
    panel = page.locator(PANEL)
    editor_clear = """() => {
      const f = document.querySelector('.lf-anchored-comment-box .lf-compose-field');
      const p = document.querySelector('.lf-floating-panel');
      if (!f || !p) return false;
      const fr = f.getBoundingClientRect();
      const pr = p.getBoundingClientRect();
      const hit = document.elementFromPoint(fr.x + fr.width / 2, fr.y + fr.height / 2);
      return fr.top >= 0 && fr.bottom <= Math.min(pr.top, visualViewport.height) && Boolean(hit?.closest?.('.lf-anchored-comment-box'));
    }"""

    # Simulate interactive-widget=resizes-content shrinking the layout viewport.
    # High enough on the page, placement flips the box above its passage without scrolling.
    open_anchored("mid")
    before_flip = frame.bounding_box()
    panel_h = panel.bounding_box()["height"]
    assert before_flip["y"] + before_flip["height"] > 367 - panel_h - 14, before_flip
    leave(367)
    page.wait_for_function(editor_clear)
    # Where the panel's row now stands over the words, the page moves by that much alone.
    words = page.locator("#mid p").bounding_box()
    assert words["y"] + words["height"] <= min(367, panel.bounding_box()["y"]), words
    assert page.evaluate("Math.round(scrollY)") <= 40

    # Lower down, flipping still leaves it below the rising panel, so the page scrolls it clear.
    page.keyboard.press("Escape")
    leave(714)
    open_anchored("low")
    before = frame.bounding_box()
    assert before["y"] + before["height"] > 367 - panel_h - 14, before
    leave(367)
    page.wait_for_function(editor_clear)
    # The words it is about come up with it, clear of the panel.
    words = page.locator("#low p").bounding_box()
    assert words["y"] >= 0, words
    assert words["y"] + words["height"] <= min(367, panel.bounding_box()["y"]), words
    field.click()
    page.keyboard.type("Still reachable")
    rendered(page)

    # Scrolled away from, the box stays behind as the viewport grows and shrinks again:
    # a shrink covers only a box the window showed.
    page.evaluate("window.scrollTo(0, 900)")
    rendered(page)
    assert page.evaluate("Math.round(scrollY)") >= 800
    leave(714)
    assert page.evaluate("Math.round(scrollY)") >= 800
    leave(367)
    rendered(page)
    scroll_settled(page)
    assert page.evaluate("Math.round(scrollY)") >= 800
    # Held at the window's top until its words' foot passes (`scroll-held-in`), the box can
    # leave a frame after a scroll this long took them.
    assert all(
        is_problem(error, {"code": "moved-without-input"})
        for error in take_browser_errors(page)
    )

    # Resume writing brings the editor back clear of the panel, and Send works while
    # shrunk.
    page.keyboard.press("Escape")
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(field).to_be_focused()
    page.wait_for_function(editor_clear)
    with sending(page, "the comment"):
        page.locator(".lf-anchored-comment-box .lf-compose-submit").click()
    [event] = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    ]
    assert event["text"] == "Still reachable"


def test_a_box_stays_above_safaris_bar_once_its_height_stops_counting_it(iphone, serve):
    """iOS 27.2 draws a bar over the page above its keyboard, and about a second after the
    keyboard rises gives the window's height as if the bar covered nothing. The box being
    typed in stays above it, turns with the phone, and comes down once the keyboard goes."""
    page = open_page(
        None,
        serve(leaf_page("Phone", "<h1>Phone</h1><p>One line.</p>")),
        context=iphone,
        init_script=OVERLAID_KEYBOARD,
    )
    page.set_viewport_size({"width": 402, "height": 714})
    field = page.locator(".lf-floating-panel leaf-text").filter(visible=True)
    foot = """() => document.querySelector(".lf-floating-panel")
      .getBoundingClientRect().bottom"""
    field.tap()
    expect(field).to_be_focused()
    page.evaluate("window.__cover(330)")
    page.wait_for_function(f"({foot})() <= 384")
    page.evaluate("window.__cover(230)")
    rendered(page)
    rendered(page)
    assert page.evaluate(foot) <= 384
    page.set_viewport_size({"width": 714, "height": 402})
    page.wait_for_function(f"({foot})() <= 172")
    page.set_viewport_size({"width": 402, "height": 714})
    page.evaluate("window.__cover(330)")
    page.wait_for_function(f"({foot})() > 360")
    page.evaluate("window.__cover(0)")
    page.wait_for_function(f"({foot})() > 600")


def test_the_panels_field_stands_where_an_iphone_would_scroll_it(iphone, serve):
    """As its keyboard rises, an iPhone scrolls the page until the element that took focus
    stands midway down what the keyboard leaves, as it stood when the tap ended, though
    the panel is fixed to the window. The panel's field stands there until the next frame,
    a long draft pressed flat enough to fit, so the page stays; that frame draws it in its
    place, showing the same words. A field in the page is left to Safari."""
    page = open_page(
        None,
        serve(
            leaf_page(
                "Phone",
                "<h1>Phone</h1><p>One line.</p><leaf-text id='inline'></leaf-text>",
            )
        ),
        context=iphone,
        init_script="Object.defineProperty(navigator, 'platform', { get: () => 'iPhone' })",
    )
    # The closed root's own focused element, by its caret: the words' box is as tall as the
    # draft, and flattens with the field.
    focused = """(field) => new Promise((resolve) => {
      const read = () => {
        const box = field.getBoundingClientRect();
        const { top, bottom } = field.caretBox;
        return [(box.top + box.bottom) / 2, bottom - top, field.scrollTop];
      };
      field.blur();
      const rest = read();
      field.focus();
      const taken = read();
      requestAnimationFrame(() => resolve([rest, taken, read()]));
    })"""
    middle = page.evaluate("screen.height * 0.44 / 2")
    panel = page.locator(".lf-floating-panel leaf-text").filter(visible=True)
    panel.tap()
    write(panel, "A line.")
    rendered(page)
    rest, taken, drawn = panel.evaluate(focused)
    assert rest[0] > middle * 2, "a field below the keyboard's top"
    assert taken == pytest.approx([middle, rest[1], 0], abs=2)
    assert drawn == pytest.approx(rest, abs=1)
    write(panel, "A line of a long draft.\n\n" * 40 + "Its end.")
    rendered(page)
    rest, taken, drawn = panel.evaluate(focused)
    assert rest[2] > middle * 2, "a draft taller than what the keyboard leaves"
    assert taken[1] < rest[1] / 2
    assert taken[2] == rest[2]
    assert drawn == pytest.approx(rest, abs=1)
    rest, taken, _ = page.locator("#inline").evaluate(focused)
    assert taken[0] == pytest.approx(rest[0], abs=1)


def test_a_comments_thread_opens_where_safari_misreports_the_keyboard(iphone, serve):
    """The panel opens the thread Send starts partly behind the keyboard, before it rises
    clear of it, and doesn't take the room Safari misreports there for something it covers."""
    page = open_page(
        None,
        serve(
            leaf_page(
                "Phone", "<h1>Phone</h1><p id='words'>The kiln held its heat.</p>"
            )
        ),
        context=iphone,
        init_script=OVERLAID_KEYBOARD,
    )
    page.set_viewport_size({"width": 402, "height": 714})
    page.locator("#words").evaluate("(node) => getSelection().selectAllChildren(node)")
    selection_field(page).tap()
    field = page.locator(".lf-anchored-comment-box leaf-text")
    expect(field).to_be_focused()
    page.evaluate("window.__cover(330)")
    rendered(page)
    page.evaluate("window.__cover(230)")
    write(field, "Did it hold through the second firing as well? " * 6)
    page.locator(".lf-anchored-comment-box .lf-compose-submit").tap()
    view = page.locator(".lf-floating-panel .lf-fp-view")
    expect(view).to_be_focused()
    expect(view).to_contain_text("Did it hold")


def test_a_box_stays_above_the_keyboard_with_safaris_toolbar_folded(iphone, serve):
    """Safari folds its toolbar as the page scrolls, and `clientHeight` stays what it was
    with the toolbar open. A box being typed in still stands above the keyboard."""
    page = open_page(
        None,
        serve(leaf_page("Phone", "<h1>Phone</h1><p>One line.</p>")),
        context=iphone,
        init_script=OVERLAID_KEYBOARD,
    )
    page.set_viewport_size({"width": 402, "height": 754})
    page.evaluate(
        """Object.defineProperty(document.documentElement, "clientHeight", {
          get: () => 714,
        })"""
    )
    field = page.locator(".lf-floating-panel leaf-text").filter(visible=True)
    field.tap()
    expect(field).to_be_focused()
    page.evaluate("window.__cover(370)")
    page.wait_for_function(
        """() => {
          const { bottom } = document.querySelector(".lf-floating-panel")
            .getBoundingClientRect();
          return bottom > 360 && bottom <= 384;
        }"""
    )


@pytest.mark.parametrize(
    "surface, scheme",
    [
        *((surface, "light") for surface in ("panel", "margin", "outlet")),
        ("outlet", "dark"),
    ],
)
def test_a_draft_wears_the_faces_its_sent_message_wears(
    browser, serve, surface, scheme
):
    """The anchored comment box's Markdown preview draws each construct the way the message will.

    The preview stands in the field's closed shadow root, where the theme's element
    rules do not reach, so it reads the faces from the theme's tokens instead of
    stating its own. Stating its own, it would draft a quote upright with a heavy dark
    rule that is sent italic with a light one, and set code a size and a chip shape away
    from how it arrives. DevTools reads the closed root, as it reads any.
    """
    if surface == "outlet":
        url = serve(
            leaf_page(
                "Draft faces",
                "<h1>Draft faces</h1>"
                '<lf-diff id="patch" source="review-patch"></lf-diff>',
            )
        )
        page_data_model.cmd_data_set(
            serve.page_dir,
            "review-patch",
            """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-return "old"
+return "new"
""",
        )
        anchor = {
            "element": "patch",
            "datum": line_key("app.py", "new", 'return "new"'),
            "source": "review-patch",
        }
    else:
        url = serve(LONG_PAGE)
        anchor = {"element": "p0"}
    panel_comment(serve.page_dir, MARKDOWN, anchor)
    page = open_page(browser, url, color_scheme=scheme)
    if surface == "outlet":
        thread = page.locator("#patch .lf-page-thread")
        box_selector = "#patch .lf-thread-reply leaf-text"
    elif surface == "margin":
        resized(page, 1440, 900)
        page.locator('.lf-margin-marker[data-lf-kinds~="comment"]').click()
        thread = page.locator(".lf-margin-preview .lf-page-thread")
        box_selector = ".lf-margin-preview .lf-thread-reply leaf-text"
    else:
        root = next(
            event["id"]
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "comment"
        )
        thread = open_panel_thread(page, root)
        box_selector = '.lf-fp-field leaf-text[name="reply"]'
    body = thread.locator(".lf-msg-body").first
    expect(body.locator("blockquote")).to_be_visible()
    # A source renderer can leave the code's colors correct while turning an inline
    # phrase into a separate block. Read its line beside the preceding prose too.
    flow = body.locator("p code").evaluate("""code => {
      const words = document.createRange();
      words.selectNode(code.previousSibling);
      return {words: words.getBoundingClientRect().top,
              code: code.getBoundingClientRect().top};
    }""")
    assert flow["code"] == pytest.approx(flow["words"], abs=4), flow
    sent = body.evaluate(
        """(body, [faces, face]) => Object.fromEntries(Object.entries(faces)
          .map(([name, [selector]]) => {
            const style = getComputedStyle(body.querySelector(selector));
            return [name, Object.fromEntries(
              [...face, "font-size"].map((p) => [p, style.getPropertyValue(p)]))];
          }))""",
        [FACES, FACE],
    )
    sent_size = body.evaluate("body => getComputedStyle(body).fontSize")
    box = page.locator(box_selector)
    if surface == "outlet":
        # Reply rests as a press; open it by user input before write() focuses it.
        box.click()
    write(box, MARKDOWN)
    box.evaluate("box => box.id = 'draft-face-editor'")
    cdp = devtools(page)
    cdp.send("DOM.enable")
    cdp.send("CSS.enable")
    document = cdp.send("DOM.getDocument", {"depth": -1, "pierce": True})["root"]

    def find(node):
        attrs = node.get("attributes", [])
        if (
            dict(zip(attrs[::2], attrs[1::2], strict=True)).get("id")
            == "draft-face-editor"
        ):
            return node
        for child in node.get("children", []) + node.get("shadowRoots", []):
            if found := find(child):
                return found
        return None

    root = find(document)["shadowRoots"][0]["nodeId"]

    def drawn(selector):
        node = cdp.send("DOM.querySelector", {"nodeId": root, "selector": selector})
        assert node["nodeId"], f"the draft draws no {selector}"
        style = {
            entry["name"]: entry["value"]
            for entry in cdp.send(
                "CSS.getComputedStyleForNode", {"nodeId": node["nodeId"]}
            )["computedStyle"]
        }
        return {name: style[name] for name in [*FACE, "font-size"]}

    draft = {name: drawn(selector) for name, (_, selector) in FACES.items()}

    # Inline constructs are sized against the words around them, and the draft's words
    # are the box's type where the message's are the body's; a code block is set at the
    # code size whatever holds it. A draft marks a heading by weight alone, at the size
    # of its words, so a heading's size is left out.
    def px(value):
        return float(value.removesuffix("px"))

    size = {
        "draft": box.evaluate("box => getComputedStyle(box).fontSize"),
        "sent": sent_size,
    }
    for face, which in ((draft, "draft"), (sent, "sent")):
        del face["heading"]["font-size"]
        for name in FACES.keys() - {"heading", "code block"}:
            share = px(face[name]["font-size"]) / px(size[which])
            face[name]["font-size"] = round(share, 3)
    differ = {
        name: {
            k: (v, sent[name][k]) for k, v in draft[name].items() if v != sent[name][k]
        }
        for name in FACES
    }
    assert not any(differ.values()), differ


# Quotes holding quotes, code and a list, and a fence its quote ends, each line ending in
# a word.
NESTED = (
    "> alpha\n> > beta\n> gamma\n\n> ```\n> delta\n> ```\n\n"
    "> ```\n> zeta\nomega\n\n> - kappa\n> - lambda"
)
# Where each word stands in a root's content box: its left edge, its top, the left edge
# of each ruled or framed box holding it, innermost first, and how many list items,
# each drawing its marker, hold it. The source the editor leaves unseen is not a word.
WORDS_AND_RULES = """(root, words) => {
  const style = getComputedStyle(root);
  const origin = root.getBoundingClientRect().left + parseFloat(style.borderLeftWidth)
    + parseFloat(style.paddingLeft);
  const top = root.getBoundingClientRect().top;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = {};
  for (let node; (node = walker.nextNode()); ) {
    if (node.parentElement.closest('.lf-md-unseen')) continue;
    for (const word of words) {
      const at = node.data.indexOf(word);
      if (at < 0 || word in found) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + word.length);
      const r = range.getBoundingClientRect();
      const rules = [];
      let items = 0;
      for (let el = node.parentElement; el !== root; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (parseFloat(style.borderLeftWidth) > 0)
          rules.push(Math.round(el.getBoundingClientRect().left - origin));
        if (style.display === 'list-item') items++;
      }
      found[word] = {x: Math.round(r.left - origin), y: r.top - top, rules, items};
    }
  }
  return found;
}"""


def test_a_draft_nests_its_blocks_as_its_sent_message_does(browser, serve):
    """A quote inside a quote, and code inside a quote, stand in the draft where they will
    in the message, each beside its quote's rule. A preview drawing every quoted line
    with one class, which CodeMirror merges, would show a nested quote with one rule at
    one inset and a lazy line as back at the first level; a code block's frame would
    replace its quote's rule and inset, and indented code in a quote would show its four
    spaces. A fence its quote ended, lacking the code's padding below it, would let the
    next block rise on sending. A list
    in a quote kept its source markers as words, where the message draws bullets."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, NESTED, {"element": "p0"})
    page = open_page(browser, url, init_script=KEEP_ROOTS)
    view = open_panel_thread(page, root)
    words = [
        "alpha",
        "beta",
        "gamma",
        "delta",
        "zeta",
        "omega",
        "kappa",
        "lambda",
    ]
    sent = view.locator(".lf-msg-text").first.evaluate(WORDS_AND_RULES, words)
    box = page.locator('.lf-fp-field leaf-text[name="reply"]')
    # The caret stays after the last word, away from every container's source.
    write(box, NESTED)
    rendered(page)
    draft = box.evaluate(
        f"""(box, words) => ({WORDS_AND_RULES})(
          window.__lfRoots.get(box).querySelector('.cm-content'), words)""",
        words,
    )
    # Each word's line is read from the word above it, so one gap flags once.
    step = {
        name: [round(read[b]["y"] - read[a]["y"]) for a, b in pairwise(read)]
        for name, read in (("sent", sent), ("draft", draft))
    }
    assert step["draft"] == pytest.approx(step["sent"], abs=1), step
    for read in (sent, draft):
        for place in read.values():
            del place["y"]
    assert draft == sent


# A rule under a line and in a list item, entities, a backslash ending a line, spaces
# leading a paragraph and a quoted line, a tab in code, and task items, each followed
# by a word.
SPELLED = (
    "alpha &amp; bravo &copy; charlie\ndelta\\\necho\n---\n   foxtrot\n"
    "> golf\n>    hotel\n\n- lima\n  ***\n  mike\n- november\n\noscar\n\n"
    "```\n\tpapa\n```\n\n- [ ] india\n- [x] juliet\n- kilo"
)
# The words a root shows, the source the editor leaves unseen aside, a box's state as
# its word.
SHOWN_WORDS = """root => {
  const words = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node; (node = walker.nextNode()); ) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (node.type === 'checkbox') words.push(node.checked ? '[done]' : '[open]');
      continue;
    }
    if (!node.parentElement.closest('.lf-md-unseen')) words.push(node.data);
  }
  return words.join(' ').split(/\\s+/).filter(Boolean).join(' ');
}"""


def test_a_draft_draws_what_its_message_shows_for_the_source(browser, serve):
    """A draft shows the characters its message shows, where the message shows them.
    Paragraphs keep their indentation. Both views draw rules, entities, line breaks,
    tabs in code and task boxes alike. Pressing a task box reveals its brackets."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, SPELLED, {"element": "p0"})
    page = open_page(browser, url, init_script=KEEP_ROOTS)
    view = open_panel_thread(page, root)
    words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"]
    words += ["lima", "mike", "november", "oscar", "papa", "india", "juliet", "kilo"]
    message = view.locator(".lf-msg-text").first
    sent = message.evaluate(WORDS_AND_RULES, words)
    assert sent["foxtrot"]["x"] > sent["alpha"]["x"]
    sent_words = message.evaluate(SHOWN_WORDS)
    box = page.locator('.lf-fp-field leaf-text[name="reply"]')
    # The caret stays after the last word, away from every construct's source.
    write(box, SPELLED)
    rendered(page)
    content = "window.__lfRoots.get(box).querySelector('.cm-content')"
    draft = box.evaluate(
        f"(box, words) => ({WORDS_AND_RULES})({content}, words)", words
    )
    draft_words = box.evaluate(f"box => ({SHOWN_WORDS})({content})")
    assert draft_words == sent_words
    step = {
        name: [round(read[b]["y"] - read[a]["y"]) for a, b in pairwise(read)]
        for name, read in (("sent", sent), ("draft", draft))
    }
    assert step["draft"] == pytest.approx(step["sent"], abs=1), step
    for read in (sent, draft):
        for place in read.values():
            del place["y"]
    assert draft == sent
    # The box's centre once it holds still, where the field takes the press.
    centre = f"""box => {{
      const r = {content}.querySelector('input[type=checkbox]').getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      return [x, y, box.getRootNode().elementFromPoint(x, y) === box];
    }}"""
    task = None
    while task != (task := box.evaluate(centre)):
        rendered(page)
    assert task[2], "the field doesn't hold the task's box under the pointer"
    page.mouse.click(*task[:2])
    expect(box).to_be_focused()
    rendered(page)
    brackets = SPELLED.index("[ ]")
    pressed = box.evaluate(
        f"box => [box.selectionStart, {content}.querySelectorAll('input').length]"
    )
    assert brackets <= pressed[0] <= brackets + 3 and pressed[1] == 1, pressed


# The field's height and the top of each of its lines in it, which revealing a line's
# source leaves where they stood. Read once the step has rendered: the caret's reveal
# can carry them a fraction of a pixel, and a scroll bringing the caret into view moves
# the field and its lines together.
STILL = """box => {
  const { top, height } = box.getBoundingClientRect();
  return [height, ...[...window.__lfRoots.get(box).querySelectorAll('.cm-line')]
    .map(line => line.getBoundingClientRect().top - top)];
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_arrow_keys_step_onto_a_drawn_rule(engine, request, serve, subtests):
    """Up and Down step onto a rule's line, which then shows its source on that line,
    and nothing moves. A rule's line that was a stroke's height while the caret was away
    would grow to a line's height as its source showed, growing the field and moving
    every line below it."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    # Rules between paragraphs, with and without blank lines around them.
    for source in ("P\n\n---\n\nQ", "P\n***\nQ"):
        with subtests.test(source=source):
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.press("Backspace")
            expect(field).to_have_js_property("value", "")
            write(field, source)
            rendered(page)
            still = field.evaluate(STILL)
            rule = next(at for at in range(len(source)) if source[at] in "-*")
            landed = []
            for key in ["ArrowUp"] * source[rule:].count("\n") + [
                "ArrowUp",
                "ArrowDown",
            ]:
                page.keyboard.press(key)
                landed.append(field.evaluate("box => box.selectionStart"))
                rendered(page)
                assert field.evaluate(STILL) == pytest.approx(still, abs=0.5), landed
            on_rule = [rule <= at <= rule + 3 for at in landed]
            # Up from the last line reaches the rule, Up leaves it, Down comes back.
            assert on_rule[-3:] == [True, False, True], landed


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_arrow_keys_show_the_quote_marker_the_caret_reaches(engine, request, serve):
    """Up and Down at the start of a quote's lines show the `>` of the line the caret
    reaches and hide the one it left, and nothing moves. CodeMirror moves one line's
    marker element to the other line and swaps its `> ` for that line's, which the
    browser fixture's write watch read as rewriting a marker unchanged."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    write(field, "> one\n> two\n> three")
    page.keyboard.press("Home")
    rendered(page)
    still = field.evaluate(STILL)
    shown = """box => [...window.__lfRoots.get(box).querySelectorAll('.cm-line')].map(
      line => !line.querySelector('.lf-md-quote-marker').matches('.lf-md-unseen'))"""
    seen = [field.evaluate(shown)]
    for key in ["ArrowUp", "ArrowUp", "ArrowDown"]:
        page.keyboard.press(key)
        rendered(page)
        seen.append(field.evaluate(shown))
        assert field.evaluate(STILL) == pytest.approx(still, abs=0.5), seen
    assert seen == [
        [False, False, True],
        [False, True, False],
        [True, False, False],
        [False, True, False],
    ]


# The caret's left edge in the field's content: a collapsed range at it, measured on
# the text node holding it in the line it stands on.
CARET_X = """box => {
  const root = window.__lfRoots.get(box);
  const content = root.querySelector('.cm-content');
  const at = box.selectionStart;
  const line = box.value.slice(0, at).split('\\n').length - 1;
  let column = at - box.value.lastIndexOf('\\n', at - 1) - 1;
  const row = content.querySelectorAll('.cm-line')[line];
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  range.setStart(row, 0);
  for (let node; (node = walker.nextNode()); ) {
    if (column <= node.data.length) { range.setStart(node, column); break; }
    column -= node.data.length;
  }
  const rect = range.getBoundingClientRect();
  const left = rect.top || rect.left ? rect.left : row.getBoundingClientRect().left;
  return [line, at - box.value.lastIndexOf('\\n', at - 1) - 1,
          left - content.getBoundingClientRect().left];
}"""


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_arrow_keys_keep_their_column_across_a_fence(engine, request, serve, subtests):
    """Up through a fence and its code visits every line, keeping the caret as near
    the column it set out from as each line allows, as CodeMirror's own motion does.
    A step onto a short line that placed the caret by the character column it carried,
    which a blank line resets to 0, would do so on every short line, and code lines, a
    pixel shorter than prose, would count as short. A fence's line shows its source, and
    nothing moves: a line standing for the code box's padding while the caret was away
    would grow to a code line as the caret arrived, growing the field and moving every
    line."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    source = (
        "Para above the fence.\n\n```\ncode line that is long\n```\n\n"
        "after the fence, too"
    )
    for column in (0, 14):
        with subtests.test(column=column):
            write(field, source)
            last = source.rindex("\n") + 1
            field.evaluate("(box, at) => box.setSelectionRange(at, at)", last + column)
            # An arrow there and back reads the place as the user's, and sets the goal.
            page.keyboard.press("ArrowRight" if column == 0 else "ArrowLeft")
            page.keyboard.press("ArrowLeft" if column == 0 else "ArrowRight")
            *_, goal = field.evaluate(CARET_X)
            rendered(page)
            still = field.evaluate(STILL)
            lines = source.split("\n")
            landed = []
            for _ in range(len(lines) - 1):
                page.keyboard.press("ArrowUp")
                landed.append(field.evaluate(CARET_X))
                rendered(page)
                assert field.evaluate(STILL) == pytest.approx(still, abs=0.5), landed
            assert [line for line, _, _ in landed] == list(
                range(len(lines) - 2, -1, -1)
            )
            for (line, at, x), text in zip(landed, reversed(lines[:-1]), strict=True):
                if column == 0:
                    assert at == 0, (line, landed)
                # A line shorter than the goal holds the caret at its end, a blank one
                # at 0; code's characters are wider than prose's, so the caret is a
                # character off.
                elif len(text) > column + 2:
                    assert x == pytest.approx(goal, abs=9), (line, landed, goal)


# Where each row of the field's first line starts, as the browser wraps it: the offset
# of each character standing below the one before it. The line is plain words, so its
# text is its source.
ROW_STARTS = """box => {
  const line = window.__lfRoots.get(box).querySelector('.cm-line');
  const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  const character = document.createRange();
  const rows = [];
  let top = -Infinity, at = 0;
  for (let text; (text = texts.nextNode()); at += text.length)
    for (let i = 0; i < text.length; i++) {
      character.setStart(text, i);
      character.setEnd(text, i + 1);
      const { top: y } = character.getBoundingClientRect();
      if (y > top + 1) rows.push(at + i), (top = y);
    }
  return rows;
}"""

# The start of the row the browser draws the caret on. One offset both ends a row and
# starts the next, and the browser's own line-boundary motion moves from the row it
# draws the caret on, so it stays where the caret starts that row and goes back to the
# row above's start where the caret ends it.
CARET_ROW = """async box => {
  const root = window.__lfRoots.get(box);
  const selection = root.getSelection?.() ?? document.getSelection();
  const focus = () => [selection.focusNode, selection.focusOffset];
  const before = focus();
  const heard = new Promise((done) => document.addEventListener(
    'selectionchange', () => setTimeout(done), { once: true }));
  selection.modify('move', 'backward', 'lineboundary');
  if (focus().some((value, at) => value !== before[at])) await heard;
  return box.selectionStart;
}"""

# The keys that take the caret to its row's start and end: Cmd+Left and Cmd+Right on a
# Mac, Home and End elsewhere.
ROW_START, ROW_END = (
    ("Meta+ArrowLeft", "Meta+ArrowRight")
    if sys.platform == "darwin"
    else ("Home", "End")
)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_line_keys_step_by_the_rows_a_wrapped_line_shows(
    engine, request, serve, subtests
):
    """The key to a row's start goes to the start of the row the caret stands on and
    draws the caret there, and a second press of it or of the key to the row's end
    leaves the caret at its row's edge, as a textarea's does. With Shift, those keys, Up
    and Down move the selection's end one row at a time. Where a line wraps, one offset
    ends a row and starts the next, and each key's motion says which of the two the
    caret stands at; the caret is drawn there, and the next key steps from that row.
    Down collapses a selection to where its highlight ended. On a line's first row,
    the key to the row's start stops at the line's first word, and a second press goes
    on to its list or quote marker."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    write(
        field,
        "The quick brown fox jumps over the lazy dog while the cat watches from the "
        "window sill and wonders whether any of this is worth getting up for on a "
        "Saturday afternoon in late November when the light is already going. " * 2,
    )
    rendered(page)
    rows = field.evaluate(ROW_STARTS)
    assert len(rows) >= 4, rows

    def select(anchor, head):
        field.evaluate("(box, [a, h]) => box.setSelectionRange(a, h)", [anchor, head])

    def end():
        return field.evaluate(
            "box => box.selectionDirection === 'backward'"
            " ? box.selectionStart : box.selectionEnd"
        )

    def pressed(keys):
        landed = []
        for key in keys:
            page.keyboard.press(key)
            landed.append(end())
        return landed

    with subtests.test("the key to a row's start goes there and draws the caret there"):
        # The key to a row's end leaves the caret ending a row, where Firefox keeps
        # drawing a caret at a row's edge until something says otherwise.
        select(rows[1] + 5, rows[1] + 5)
        page.keyboard.press(ROW_END)
        select(rows[2] + 5, rows[2] + 5)
        assert pressed([ROW_START]) == [rows[2]], rows
        assert field.evaluate(CARET_ROW) == rows[2], rows

    with subtests.test("a second press leaves the caret at its row's edge"):
        select(rows[2] + 5, rows[2] + 5)
        assert pressed([ROW_START, ROW_START]) == [rows[2], rows[2]], rows
        select(rows[1] + 5, rows[1] + 5)
        first, second = pressed([ROW_END, ROW_END])
        # A row ends before the space it wraps at in Chromium, after it in Firefox.
        assert rows[2] - 1 <= first == second <= rows[2], (rows, first, second)

    with subtests.test("Shift+Down and Shift+Up move the selection's end a row"):
        select(rows[1], rows[1])
        assert pressed(["Shift+ArrowDown", "Shift+ArrowDown", "Shift+ArrowUp"]) == [
            rows[2],
            rows[3],
            rows[2],
        ], rows

    with subtests.test("Shift and the key to a row's start end a selection there"):
        select(rows[0], rows[2] + 5)
        start = f"Shift+{ROW_START}"
        assert pressed([start, start, "Shift+ArrowUp"]) == [
            rows[2],
            rows[2],
            rows[1],
        ], rows

    with subtests.test("Down collapses a selection to where its highlight ended"):
        select(rows[1] + 5, rows[1] + 5)
        page.keyboard.press(ROW_END)
        page.keyboard.press("Shift+ArrowLeft")
        page.keyboard.press("ArrowDown")
        assert pressed([ROW_START]) == [rows[1]], rows

    with subtests.test("a second press goes on to a line's marker"):
        for source in ("- First line", "> First line"):
            write(field, source)
            select(8, 8)
            assert pressed([ROW_START, ROW_START, ROW_START]) == [2, 0, 0], source


def test_a_new_line_in_an_open_fence_starts_in_its_code(browser, serve, subtests):
    """A line begun at the end of a fence not yet closed is a line of its code from the
    start, in the draft or in a list item, its indent unseen as the message drops it.
    The parser's reading of the fence stops before the draft's blank last line, so a
    preview following it would draw that line, with the caret on it, below the code's
    frame as prose, and move it into the frame on the first key; in an item, the code
    would then show the item's indent."""
    page = open_page(browser, serve(LONG_PAGE), init_script=KEEP_ROOTS)
    field = page_comment(page)
    # The last line's box from the fence's, which the field's growth carries with it,
    # and where the words of each line start.
    last_line = r"""box => {
      const lines = [...window.__lfRoots.get(box).querySelectorAll('.cm-line')];
      const fence = lines.find(line => line.textContent.includes('```'))
        .getBoundingClientRect();
      const r = lines.at(-1).getBoundingClientRect();
      const style = getComputedStyle(lines.at(-1));
      const words = lines.slice(-2).map(line => {
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let node; (node = walker.nextNode()); ) {
          const at = node.data.search(/\S/);
          if (node.parentElement.closest('.lf-md-unseen') || at < 0) continue;
          const range = document.createRange();
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          return range.getBoundingClientRect().left;
        }
      });
      return {box: [r.left - fence.left, r.top - fence.top, r.width],
        face: [style.fontFamily, style.backgroundColor], words};
    }"""
    for name, lines in (
        ("draft", ["```", "one", ""]),
        ("item", ["- item", "  ```", "  one", "  "]),
    ):
        with subtests.test(where=name):
            page.keyboard.press("ControlOrMeta+a")
            page.keyboard.press("Backspace")
            expect(field).to_have_js_property("value", "")
            for at, text in enumerate(lines):
                if at:
                    # A user retyping the line types over what continuing the list put
                    # there.
                    before = field.evaluate("box => box.value")
                    page.keyboard.press("Shift+Enter")
                    added = len(field.evaluate("box => box.value")) - len(before) - 1
                    for _ in range(added):
                        page.keyboard.press("Shift+ArrowLeft")
                page.keyboard.type(text)
            expect(field).to_have_js_property("value", "\n".join(lines))
            rendered(page)
            empty = field.evaluate(last_line)
            page.keyboard.type("two")
            expect(field).to_have_js_property("value", "\n".join(lines) + "two")
            rendered(page)
            typed = field.evaluate(last_line)
            assert typed["box"] == pytest.approx(empty["box"], abs=0.5), (empty, typed)
            assert typed["face"] == empty["face"]
            one, two = typed["words"]
            assert two == pytest.approx(one, abs=0.5), typed


# Keys typed into a draft, Shift+Enter as `⏎`, Backspace as `⌫`, ArrowLeft as `←`, Tab
# as `⇥`, Shift+Tab as `⇤` and undo as `↶`, and the draft they leave.
KEYS = {
    "⏎": "Shift+Enter",
    "⌫": "Backspace",
    "←": "ArrowLeft",
    "⇥": "Tab",
    "⇤": "Shift+Tab",
    "↶": "ControlOrMeta+z",
}


def type_drafts(page, field, drafts):
    """Type each draft's keys into an emptied field; return the draft each leaves."""
    left = {}
    for name, (typed, _) in drafts.items():
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.press("Backspace")
        expect(field).to_have_js_property("value", "")
        for key in typed:
            if key in KEYS:
                page.keyboard.press(KEYS[key])
            else:
                page.keyboard.type(key)
        left[name] = field.evaluate("box => box.value")
    return left


CONTINUED = {
    "fence in a quote": ("> ```⏎x⏎```⏎after", "> ```\n> x\n> ```\n> after"),
    "fence in an item": ("- a⏎```⏎x⏎```⏎more", "- a\n- ```\n  x\n  ```\n  more"),
    "leaving a list": ("- a⏎⏎b", "- a\n\nb"),
    "leaving a quote": ("> a⏎⏎b", "> a\n\nb"),
    "leaving a nested quote": ("> > a⏎⏎b", "> > a\n>\n> b"),
    "outdenting a nested item": (
        "1. a⏎b⏎⇥c⏎⏎d",
        "1. a\n2. b\n   1. c\n3. d",
    ),
    "splitting an item": ("- one two←←←⏎", "- one \n- two"),
    "leaving a list, then its quote": ("> - a⏎⏎⏎x", "> - a\n\nx"),
    "continuing a task": ("- [ ] a⏎b", "- [ ] a\n- [ ] b"),
    "leaving a task list": ("- [ ] a⏎⏎b", "- [ ] a\n\nb"),
}


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_pasted_fence_is_left_by_the_keys_a_user_tried(engine, request, serve):
    """The keys a user presses to get out of a fence they pasted into: Up and Down, then
    their marks typed at the end of the code. A paste that lost its first line to the
    opening marks, a Down that reached no line below the code, or marks that closed
    nothing would leave the fence open. Each key does what it says, and the closing
    marks stand in the code's box with the words after them outside it.
    field-editor.test.mjs holds the rest of the ways in and out."""
    page = open_page(
        request.getfixturevalue(engine), serve(LONG_PAGE), init_script=KEEP_ROOTS
    )
    field = page_comment(page)
    page.keyboard.type("it says:")
    page.keyboard.press("Shift+Enter")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("```")
    # A key puts the text on the clipboard, as a copy elsewhere would, without taking
    # focus from the field: a page may copy only during a user's gesture.
    page.evaluate(
        """text => {
          addEventListener('copy', event => {
            event.clipboardData.setData('text/plain', text);
            event.preventDefault();
            event.stopImmediatePropagation();
          }, {capture: true, once: true});
          addEventListener('keydown', event => {
            event.preventDefault();
            document.execCommand('copy');
          }, {capture: true, once: true});
        }""",
        "Read access\nRead and write",
    )
    page.keyboard.press("F9")
    page.keyboard.press("ControlOrMeta+v")
    code = "it says:\n\n```\nRead access\nRead and write"
    expect(field).to_have_js_property("value", code)
    for key in ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown"]:
        page.keyboard.press(key)
    page.keyboard.type("is it admin?")
    expect(field).to_have_js_property("value", f"{code}\n```\nis it admin?")
    page.keyboard.press("ControlOrMeta+a")
    page.keyboard.press("Backspace")
    write(field, "```\ncode")
    page.keyboard.type("```after")
    expect(field).to_have_js_property("value", "```\ncode\n```\nafter")
    rendered(page)
    assert field.evaluate(
        """box => [...window.__lfRoots.get(box).querySelectorAll('.cm-line')].map(line =>
          [line.textContent, line.classList.contains('lf-md-code-block')])"""
    ) == [["```", True], ["code", True], ["```", True], ["after", False]]


def test_words_on_a_fences_opening_line_show_in_the_draft_and_the_message(
    browser, serve
):
    """Words on a message fence's opening line are the code's first line, unless one word
    names the language of the code below. Read as the fence's info string, they would
    be hidden by the draft once the caret left the line, and dropped by the message."""
    page = open_page(browser, serve(LONG_PAGE), init_script=KEEP_ROOTS)
    field = page_comment(page)
    typed = "```Read access to code\n    Read and write"
    write(field, typed)
    field.evaluate("box => box.setSelectionRange(box.value.length, box.value.length)")
    rendered(page)
    # What the preview draws in view on each line, read with the marks it hides left out.
    shown = """box => [...window.__lfRoots.get(box).querySelectorAll('.cm-line')].map(line => {
      const copy = line.cloneNode(true);
      copy.querySelectorAll('.lf-md-unseen').forEach(node => node.remove());
      return copy.textContent;
    })"""
    assert field.evaluate(shown) == ["Read access to code", "    Read and write"]
    # The two lines of code stand in one box, aligned, the first holding the box's
    # padding as the code's first line does in a message.
    aligned = """box => {
      const [one, two] = window.__lfRoots.get(box).querySelectorAll('.cm-line');
      const left = line => {
        const range = document.createRange();
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        const node = walker.nextNode();
        range.setStart(node, 0);
        range.setEnd(node, 1);
        return range.getBoundingClientRect().left;
      };
      return [left(one), left(two), parseFloat(getComputedStyle(one).paddingBlockStart)];
    }"""
    one, two, padding = field.evaluate(aligned)
    assert one == pytest.approx(two, abs=0.5)
    assert padding > 0
    with sending(page, "Read access to code"):
        page.keyboard.press("Enter")
    code = page.locator(".lf-msg-body pre code").last
    expect(code).to_have_text("Read access to code\n    Read and write\n")


# The last draft stays in the field for its preview to be read.
NESTING = {
    "taking it out again": ("- one⏎⇥two⇤", "- one\n- two"),
    "nesting in a quote": ("> - one⏎⇥two", "> - one\n>   - two"),
    "nesting a numbered item": ("1. one⏎⇥two", "1. one\n   1. two"),
    "the first item": ("- one⇥", "- one"),
    "undoing a nest": ("- one⏎⇥↶", "- one\n- "),
    "nesting a new item": ("- one⏎⇥two", "- one\n  - two"),
}


BANDED_PAGE = leaf_page(
    "Bands",
    "".join(
        f'<section id="band-{n}" style="min-height: 420px">'
        f"<h2>Location {n}</h2><p>Body {n}</p></section>"
        for n in range(1, 13)
    ),
)
BANDED_EVENTS = [
    {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "text": f"Band note {n}",
        "anchor": {"element": f"band-{n}"},
    }
    for n in range(1, 13)
]


def open_page_map(page):
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    return page.locator(".lf-page-map-list"), ".lf-page-map-action"


def open_threads_list(page):
    open_threads(page)
    return page.locator(panel_view("threads")), ".lf-fp-thread"


def open_reference(page):
    page.keyboard.press("?")
    return page.locator(".lf-command-reference-results"), ".lf-command-reference-row"
