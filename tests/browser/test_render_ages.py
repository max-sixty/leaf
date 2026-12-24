"""An age an author writes (`lf-age`) is drawn over the time they wrote, which stays
the page's words."""

from datetime import UTC, datetime, timedelta

import pytest
from in_page import anchors
from interact_support import SHADOW_STAGE, SHADOW_STAGE_MODULE
from model_folds import leaf_page
from render_harness import consume_browser_errors, open_page


def _ages_page():
    recent = (datetime.now(UTC) - timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    return leaf_page(
        "Ages",
        f'<h1>Runs</h1><p id="ran">The import last ran <lf-age datetime="{recent}"'
        ">recent run</lf-age>, and nothing has failed since.</p>",
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_an_age_is_quoted_by_the_time_its_author_wrote(engine, request, serve):
    """The reader sees how long ago, and the page's reading keeps the time the file
    holds: a double-click on the age's figure quotes that time, so a comment on an age
    keeps its passage when the age ticks. Firefox selects the figure because a
    zero-width no-break space leads the drawn words (age.js): with them flush against
    their host's start it selects nothing there."""
    page = open_page(request.getfixturevalue(engine), serve(_ages_page()))
    age = page.locator("#ran lf-age")
    drawn = age.evaluate("age => age.shadowRoot.textContent.trim()")
    assert drawn == "3d ago", drawn
    box = age.bounding_box()
    # Its first word, the figure.
    page.mouse.dblclick(box["x"] + 6, box["y"] + box["height"] / 2)
    anchor = anchors.selected_passage(page)
    assert anchor and anchor["quote"] == "recent run", anchor


def test_a_folded_row_holding_an_age_stands_where_a_move_puts_it(browser, serve):
    """Rows that a widget reorders, as a new reading does, are laid out in their new
    order. That holds for a folded row that holds an age and whose words were restyled
    while it was folded, as Leaf restyles a comment's marked words when a reading
    rewrites them. Chromium before 161.0.8208 laid such a row out in its old place while
    the age's own tree held a sheet (surfaces.css, `lf-age`)."""
    recent = (datetime.now(UTC) - timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    rows = "".join(
        f'<li id="room-{n}"><details><summary>Room {n}</summary><p>Note {n}</p>'
        f'<lf-age datetime="{recent}"></lf-age></details></li>'
        for n in range(4)
    )
    # A sibling rule ending in `*`, which Chromium's fault also needs, as Leaf's frame
    # trim holds one; it need match nothing.
    sibling_rule = "<style>i + * { color: inherit; }</style>"
    page = open_page(
        browser,
        serve(leaf_page("Rooms", f'<ol id="rooms">{rows}</ol>', head=sibling_rule)),
    )
    tops = page.evaluate(
        """async () => {
          const frame = () =>
            new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const rooms = document.getElementById("rooms");
          const row = document.getElementById("room-2");
          row.querySelector("p").style.color = "red";
          rooms.moveBefore(row, rooms.firstElementChild);
          await frame();
          return [...rooms.children].map((li) => [li.id, li.getBoundingClientRect().top]);
        }"""
    )
    by_place = [key for key, _ in sorted(tops, key=lambda row: row[1])]
    assert by_place == [key for key, _ in tops], tops
    # The script's move has no input behind it, so the shift watch reports the rows.
    consume_browser_errors(page, {"code": "moved-without-input"})


def test_an_age_keeps_its_words_on_one_line_in_either_tree(browser, serve):
    """An age never breaks across two lines, in the page and in a widget's shadow tree,
    whose words inherit the kernel's rule on the age (surfaces.css), which both trees
    read."""
    recent = (datetime.now(UTC) - timedelta(days=3)).strftime("%Y-%m-%dT%H:%M:%SZ")
    age = f'<lf-age datetime="{recent}"></lf-age>'
    url = serve(
        leaf_page(
            "Ages",
            f'<p id="page-age">Ran {age}.</p>'
            f'<lf-shadow-stage id="stage"><p>Ran {age}.</p></lf-shadow-stage>',
        ),
        layer_registry=SHADOW_STAGE,
        layer_widgets={"lf-shadow-stage.js": SHADOW_STAGE_MODULE},
    )
    page = open_page(browser, url)
    page.wait_for_function(
        "() => document.querySelector('#stage').shadowRoot?.querySelector('lf-age')"
        "?.shadowRoot?.querySelector('time')"
    )
    spaces = page.evaluate(
        """() => [
          document.querySelector("#page-age lf-age"),
          document.querySelector("#stage").shadowRoot.querySelector("lf-age"),
        ].map((age) => getComputedStyle(age.shadowRoot.querySelector("time")).whiteSpace)"""
    )
    assert spaces == ["nowrap", "nowrap"], spaces
