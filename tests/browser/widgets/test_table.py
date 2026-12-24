"""A table whose rows each take an answer: Done sends the rows the user answered and says
which they left, and closes the question until they answer another; Undo takes each back; a
revision that rewrites the table keeps every answer on its own row; a row the agent marks
`restated` asks again; a row a page's filter hides counts as it stands; and every answer
stays in the window whatever its width."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    expect_questions,
    leaf_page,
    next_control,
    open_page,
    resized,
    sending,
    stamp_page,
    tab_onto,
    undo,
    wait_for_revision,
    word_point,
)

from leaf.log import event_log as events_model


def branches(*rows):
    """A question over `rows`, each a branch and the answer the agent proposes for it."""
    drawn = "".join(
        f'<tr id="{name}"{f" data-answer={proposal!r}" if proposal else ""}>'
        f"<td>{name}</td><td>{index} commits</td></tr>"
        for index, (name, proposal) in enumerate(rows)
    )
    return leaf_page(
        "Branches",
        '<lf-group id="ask"><h1>Which branches should I delete?</h1>'
        '<lf-table id="branches" answers="Delete, Keep"><table>'
        "<thead><tr><th>Branch</th><th>Unmerged</th></tr></thead>"
        f"<tbody>{drawn}</tbody></table></lf-table></lf-group>",
    )


FOUR = (("csv", "Delete"), ("nav", "Delete"), ("tax", None), ("pdf", "Keep"))


def stands(page, **rows):
    """Each row in `rows` stands as named: `left`, `answered` or `changed`, with the
    answer the user gave it, or while left the one the agent proposes."""
    for row, (standing, answer) in rows.items():
        expect(page.locator(f"#{row}")).to_have_attribute("data-lf-row", standing)
        mark = "[data-lf-proposed]" if standing == "left" else "[aria-checked=true]"
        marked = page.locator(f"#{row} > [data-lf-answer]").filter(
            has=page.locator(mark)
        )
        if answer:
            expect(marked).to_have_attribute("data-lf-answer", answer)
        else:
            expect(marked).to_have_count(0)


def test_done_sends_the_rows_answered_and_closes_the_question(browser, serve):
    page = open_page(browser, live_url(serve(branches(*FOUR), packages=("table",))))
    stands(
        page,
        csv=("left", "Delete"),
        nav=("left", "Delete"),
        tax=("left", ""),
        pdf=("left", "Keep"),
    )

    # Enter agrees with a row and goes to the next, where a digit gives another answer.
    tab_onto(page.locator("#csv"))
    page.keyboard.press("Enter")
    expect(page.locator("#nav")).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#nav")).to_be_focused()
    stands(page, csv=("answered", "Delete"), nav=("changed", "Keep"))

    # Enter stays on a row the agent proposes nothing for, so holding to it passes none.
    page.keyboard.press("Enter")
    expect(page.locator("#tax")).to_be_focused()
    page.keyboard.press("Enter")
    expect(page.locator("#tax")).to_be_focused()
    stands(page, tax=("left", ""))

    # The foot says what Done sends, and leads to the first row left and the first changed.
    foot = page.locator("#branches tfoot")
    expect(foot).to_contain_text("2 answered: 1 Delete, 1 Keep")
    expect(foot.get_by_role("link", name="2 left")).to_have_attribute("href", "#tax")
    expect(foot.get_by_role("link", name="1 changed")).to_have_attribute("href", "#nav")

    done = page.get_by_role("button", name="Done")

    def sent():
        event = events_model.read_events(serve.page_dir)[-1]
        assert (event["verb"], event["attention"]) == ("done", True)
        return event["detail"], event["answered"]

    with sending(page, "a Done partway"):
        done.click()
    expect(done).to_have_attribute("aria-pressed", "true")
    expect(foot).to_contain_text("Done: 1 Delete, 1 Keep")
    assert sent() == (
        {
            "answered": {"csv": "Delete", "nav": "Keep"},
            "changed": ["nav"],
            "left": {"tax": None, "pdf": "Keep"},
        },
        True,
    )
    expect_questions(page, 0)
    expect(foot.get_by_role("link", name="2 left")).to_be_visible()

    # An answer given after Done is one the agent doesn't have, so the question opens again.
    with sending(page, "a later answer"):
        page.locator("#tax [data-lf-answer=Keep]").click()
    stands(page, tax=("answered", "Keep"))
    expect(done).to_have_attribute("aria-pressed", "false")
    expect_questions(page, 1)
    with sending(page, "the last answer"):
        page.locator("#pdf [data-lf-answer=Keep]").click()
    with sending(page, "Done with every row answered"):
        done.click()
    detail, answered = sent()
    assert (detail["left"], answered) == ({}, True)

    undo(page)
    expect(done).to_have_attribute("aria-pressed", "false")
    undo(page)
    undo(page)
    stands(page, tax=("left", ""), pdf=("left", "Keep"))
    expect(done).to_have_attribute("aria-pressed", "true")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_escape_from_a_row_s_thread_goes_back_to_the_row(request, serve, engine):
    """A comment sent from a row leaves the user on its card. Escape closes the card and
    puts them back on the row, where the arrows and the digits work the table, whether
    they sent it just now or `t` brought them to it. With the row scrolled out of sight
    it leaves them with what they are reading."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(branches(*FOUR), packages=("table",))),
    )
    card = page.locator(".lf-margin-preview")
    tab_onto(page.locator("#csv"))
    page.keyboard.press("ArrowDown")
    expect(page.locator("#nav")).to_be_focused()
    page.keyboard.press("c")
    expect(page.locator(".lf-response-control")).to_be_focused()
    page.keyboard.type("only if cheap")
    with sending(page, "the comment on the row"):
        page.keyboard.press("Enter")
    expect(card.locator(".lf-page-thread")).to_be_focused()

    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    expect(page.locator("#nav")).to_be_focused()
    page.keyboard.press("2")
    stands(page, nav=("changed", "Keep"))
    page.keyboard.press("ArrowDown")
    expect(page.locator("#tax")).to_be_focused()
    page.keyboard.press("1")
    stands(page, tax=("answered", "Delete"))

    page.keyboard.press("t")
    expect(card.locator(".lf-page-thread")).to_be_focused()
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    expect(page.locator("#nav")).to_be_focused()
    page.keyboard.press("ArrowUp")
    expect(page.locator("#csv")).to_be_focused()

    page.keyboard.press("t")
    expect(card.locator(".lf-page-thread")).to_be_focused()
    page.evaluate("""() => {
        document.body.style.paddingBottom = "4000px";
        scrollTo(0, 3000);
    }""")
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    expect(page.locator("#nav")).not_to_be_focused()


def test_a_second_press_clears_a_rows_answer(browser, serve):
    """The mark a row has, or its number, pressed again clears it, as an option does. An
    answer cleared after Done leaves Done to press again."""
    page = open_page(browser, live_url(serve(branches(*FOUR), packages=("table",))))
    done = page.get_by_role("button", name="Done")
    keep = page.locator("#csv [data-lf-answer=Keep]")
    with sending(page, "an answer"):
        keep.click()
    with sending(page, "another"):
        page.locator("#nav [data-lf-answer=Keep]").click()
    with sending(page, "Done"):
        done.click()
    expect(done).to_have_attribute("aria-pressed", "true")

    with sending(page, "the answer cleared"):
        keep.click()
    stands(page, csv=("left", "Delete"), nav=("changed", "Keep"))
    expect(done).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#branches tfoot")).to_contain_text("1 answered: 1 Keep")

    page.locator("#csv").focus()
    with sending(page, "the answer by its number"):
        page.keyboard.press("2")
    stands(page, csv=("changed", "Keep"))
    with sending(page, "cleared by its number"):
        page.keyboard.press("2")
    stands(page, csv=("left", "Delete"))
    with sending(page, "Done with what is left"):
        done.click()
    assert events_model.read_events(serve.page_dir)[-1]["detail"]["answered"] == {
        "nav": "Keep"
    }


def test_a_row_says_what_its_answer_rests_on(browser, serve):
    """The arrows go from row to row, and a row a screen reader lands on says its name,
    its facts under their columns and where its answer stands, short of what a
    disclosure in it holds."""
    folded = branches(*FOUR).replace(
        "<td>1 commits</td>",
        "<td>1 commits<details><summary>Which</summary>Move the bar</details></td>",
    )
    page = open_page(browser, serve(folded, packages=("table",)))
    row = page.locator("#nav")
    expect(row).to_have_accessible_name("nav, Unmerged: 1 commits")
    expect(row).to_have_accessible_description("proposed Delete")
    expect(page.locator("#tax")).to_have_accessible_description("")
    with sending(page, "an answer"):
        row.locator("[data-lf-answer=Keep]").click()
    expect(row).to_have_accessible_description("answered Keep")


def test_a_key_stands_clear_of_the_name_under_it(browser, serve):
    """The room over an answer's name is the key's, whatever the page pads its cells by."""
    padded = branches(*FOUR).replace(
        '<lf-table id="branches"',
        '<style>th, td { padding: 4px 10px }</style><lf-table id="branches"',
    )
    page = open_page(browser, serve(padded, packages=("table",)))
    page.locator("#csv").focus()
    page.keyboard.press("ArrowDown")
    for name in page.locator("th.lf-table-answer").all():
        key = name.locator(".lf-key-badge").last.bounding_box()
        words = name.evaluate(
            """cell => { const range = document.createRange();
            range.selectNode([...cell.childNodes].find((node) => node.nodeType === 3));
            return range.getBoundingClientRect().y }"""
        )
        assert key["y"] + key["height"] <= words + 1, (key, words)


def test_a_ruling_stays_on_its_row_through_a_revision(browser, serve):
    page = open_page(browser, live_url(serve(branches(*FOUR), packages=("table",))))
    with sending(page, "the change"):
        page.locator("#nav [data-lf-answer=Keep]").click()
    with sending(page, "the confirmation"):
        page.locator("#pdf [data-lf-answer=Keep]").click()

    # The agent changes two proposals, and gives one row's place to another, whose one cell
    # makes it no less a row.
    revised = (("csv", "Keep"), ("nav", "Delete"), ("new", "Delete"), ("pdf", "Delete"))
    page_two = branches(*revised).replace("<td>2 commits</td>", "")
    stamp_page(serve.page_dir, page_two, "look again")
    wait_for_revision(page, 2)
    stands(
        page,
        csv=("left", "Keep"),
        nav=("changed", "Keep"),
        new=("left", "Delete"),
        pdf=("changed", "Keep"),
    )


def test_a_row_marked_restated_asks_again_with_the_rest_kept(browser, serve):
    url = live_url(serve(branches(*FOUR), packages=("table",)))
    page = open_page(browser, url)
    for row in ("csv", "nav", "tax", "pdf"):
        with sending(page, f"{row} kept"):
            page.locator(f"#{row} [data-lf-answer=Keep]").click()
    with sending(page, "Done with every row answered"):
        page.get_by_role("button", name="Done").click()
    expect_questions(page, 0)

    # The agent rewrites one row and puts a new one in another's place, and marks both.
    revised = branches(*FOUR[:3], ("late", "Delete"))
    for row in ("nav", "late"):
        revised = revised.replace(f'<tr id="{row}"', f'<tr id="{row}" restated')
    page.close()
    stamp_page(serve.page_dir, revised, "two to look at")
    page = open_page(browser, url)
    expect_questions(page, 1)
    stands(
        page,
        csv=("changed", "Keep"),
        nav=("left", "Delete"),
        tax=("answered", "Keep"),
        late=("left", "Delete"),
    )

    # The keys go from the question to the first row it asks about, past the answered one.
    page.keyboard.press("q")
    expect(page.locator("#ask")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#nav")).to_be_focused()

    for row in ("nav", "late"):
        with sending(page, f"{row} answered"):
            page.locator(f"#{row} [data-lf-answer=Delete]").click()
    with sending(page, "Done again"):
        page.get_by_role("button", name="Done").click()
    expect_questions(page, 0)


def test_a_row_asked_again_and_answered_as_before_waits_for_done(browser, serve):
    """The answer the user gave before is still one they haven't sent since the agent
    asked again: Done stands open, the question stays on them, and one press sends it."""
    url = live_url(serve(branches(*FOUR), packages=("table",)))
    page = open_page(browser, url)
    for row in ("csv", "nav", "tax", "pdf"):
        with sending(page, f"{row} kept"):
            page.locator(f"#{row} [data-lf-answer=Keep]").click()
    with sending(page, "Done with every row answered"):
        page.get_by_role("button", name="Done").click()
    expect_questions(page, 0)

    page.close()
    stamp_page(
        serve.page_dir,
        branches(*FOUR).replace('<tr id="csv"', '<tr id="csv" restated'),
        "one to look at again",
    )
    page = open_page(browser, url)
    done = page.get_by_role("button", name="Done")
    expect(done).to_have_attribute("aria-pressed", "false")
    with sending(page, "the same answer"):
        page.locator("#csv [data-lf-answer=Keep]").click()
    expect(page.locator(".lf-table-sum")).to_contain_text("4 answered: 4 Keep")
    expect(done).to_have_attribute("aria-pressed", "false")
    expect_questions(page, 1)

    with sending(page, "Done again"):
        done.click()
    expect(done).to_have_attribute("aria-pressed", "true")
    expect_questions(page, 0)


def test_a_filter_that_swaps_rows_of_one_height_moves_the_count(browser, serve):
    """The table keeps its size as the rows showing change, and the count and the rows'
    Tab stop still follow the rows that show."""
    swapped = branches(*FOUR).replace(
        '<lf-table id="branches"',
        "<style>body:has(#a:checked) :is(#csv, #tax),"
        "body:has(#b:checked) :is(#nav, #pdf) { display: none }</style>"
        '<label><input id="a" type="radio" name="which"> A</label>'
        '<label><input id="b" type="radio" name="which"> B</label>'
        '<lf-table id="branches"',
    )
    page = open_page(browser, serve(swapped, packages=("table",)))
    table = page.locator("#branches")
    page.locator("#a").check()
    expect(table.locator("tfoot")).to_contain_text("2 hidden")
    expect(page.locator("#nav")).to_have_attribute("tabindex", "0")
    page.locator("#b").check()
    expect(page.locator("#csv")).to_have_attribute("tabindex", "0")
    table.get_by_role("link", name="2 left").click()
    expect(page.locator("#csv")).to_be_focused()


def test_a_hidden_row_counts_as_it_stands(browser, serve):
    page = open_page(
        browser,
        live_url(
            serve(
                branches(*FOUR).replace(
                    '<lf-table id="branches"',
                    "<style>body:has(#mine:checked) :is(#csv, #tax) { display: none }"
                    '</style><label><input id="mine" type="checkbox"> Only mine</label>'
                    '<lf-table id="branches"',
                ),
                packages=("table",),
            )
        ),
    )
    with sending(page, "an answer on a row about to hide"):
        page.locator("#csv [data-lf-answer=Keep]").click()
    page.locator("#mine").check()
    expect(page.locator("#csv")).to_be_hidden()

    # The keys pass a hidden row by, and Enter on the last one showing leads to Done.
    tab_onto(page.locator("#nav"))
    page.keyboard.press("ArrowDown")
    expect(page.locator("#pdf")).to_be_focused()
    page.keyboard.press("Enter")
    done = page.get_by_role("button", name="Done")
    expect(done).to_be_focused()

    # Done sends what stands in the whole table, the hidden rows included. The count of
    # those left is of the rows in view, and leads to one of them.
    foot = page.locator("#branches tfoot")
    expect(foot).to_contain_text("2 answered: 2 Keep")
    expect(foot).to_contain_text("1 hidden")
    expect(foot.get_by_role("link", name="1 left")).to_have_attribute("href", "#nav")
    expect(foot.get_by_role("link", name="1 hidden")).to_have_count(0)
    with sending(page, "Done with rows hidden"):
        page.keyboard.press("Enter")
    assert events_model.read_events(serve.page_dir)[-1]["detail"] == {
        "answered": {"csv": "Keep", "pdf": "Keep"},
        "changed": ["csv"],
        "left": {"nav": "Delete", "tax": None},
    }


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_done_opens_the_foot_clear_of_the_leaf_icon(engine, request, serve):
    """On a left-to-right page that ends in a full-width table, a press reaches Done with
    the panel folded to the Leaf icon at the window's bottom right. Counts that gain a
    line beside Done don't move it, and Tab goes from it to their links."""
    source = branches(*FOUR).replace(
        "</head>",
        "<style>body, main, lf-group { margin: 0; padding: 0; max-width: none }"
        " lf-table, table { width: 100%; max-width: none }"
        " h1 { margin-block-start: 1200px }</style></head>",
    )
    page = open_page(
        request.getfixturevalue(engine), live_url(serve(source, packages=("table",)))
    )
    page.keyboard.press(".")
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    done = page.get_by_role("button", name="Done", exact=True)
    with sending(page, "a first answer"):
        page.locator("#csv [data-lf-answer=Delete]").click()
    for width in (1280, 700, 390):
        resized(page, width, 900)
        page.evaluate("scrollTo(0, document.documentElement.scrollHeight)")
        box = done.bounding_box()
        middle = [box["x"] + box["width"] / 2, box["y"] + box["height"] / 2]
        assert done.evaluate(
            "(done, at) => done.contains(document.elementFromPoint(...at))", middle
        ), width
    # The narrowest window whose counts still take one line, in this machine's font.
    counts = page.locator("#branches tfoot").get_by_role("status")
    width = 700
    resized(page, width, 900)
    line = counts.bounding_box()["height"]
    while counts.bounding_box()["height"] == line:
        width -= 20
        resized(page, width, 900)
    resized(page, width + 20, 900)
    box = done.bounding_box()
    with sending(page, "an answer"):
        page.locator("#nav [data-lf-answer=Keep]").click()
    expect(counts).to_contain_text("1 changed")
    assert counts.bounding_box()["height"] > line
    assert done.bounding_box() == box
    done.focus()
    for link in ("1 changed", "2 left"):
        page.keyboard.press(next_control(engine))
        expect(page.get_by_role("link", name=link)).to_be_focused()


def test_every_answer_stays_in_the_window(browser, serve):
    names = ("Branch", "Author", "Last commit", "Unmerged", "Files", "Worth knowing")
    cells = ("quarterly-report-export", "Priya", "9 months ago", "1,240,300", "18")
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Branches",
                    '<lf-group id="ask"><h1>Which branches should I delete?</h1>'
                    '<lf-table id="branches" answers="Delete, Keep"><table><thead><tr>'
                    + "".join(f"<th>{name}</th>" for name in names)
                    + '</tr></thead><tbody><tr id="csv" data-answer="Delete">'
                    + "".join(
                        f"<td>{cell}</td>"
                        for cell in (*cells, "The importer it replaces still runs")
                    )
                    + "</tr></tbody></table></lf-table></lf-group>",
                ),
                packages=("table",),
            )
        ),
    )
    keep = page.locator("#csv [data-lf-answer=Keep]")
    forms = set()
    for width in (400, 720, 760, 800, 840, 880, 920, 1000, 1200):
        resized(page, width, 900)
        box = keep.bounding_box()
        assert box is not None
        assert box["x"] + box["width"] <= width, width
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (
            width
        )
        forms.add(page.locator("#branches thead").is_visible())
    assert forms == {True, False}

    resized(page, 400, 900)
    commit = word_point(page.locator("#csv td").nth(2), "ago")
    page.mouse.dblclick(commit["x"], commit["y"])
    assert page.evaluate("getSelection().toString()").strip() == "ago"
    page.keyboard.press("Escape")
    resized(page, 1200, 900)

    # Its whole cell takes the press, below the first line of a tall row too.
    with sending(page, "a press low in the cell"):
        box = keep.bounding_box()
        assert box is not None
        keep.click(position={"x": box["width"] / 2, "y": box["height"] - 4})
    stands(page, csv=("changed", "Keep"))


@pytest.mark.parametrize("engine", ["browser", "webkit_browser"])
def test_a_finger_goes_to_the_first_row_left(engine, request, serve):
    """The count of rows left is a finger's target, clear of Done above it."""
    lent = request.getfixturevalue(engine)
    page = open_page(
        lent,
        live_url(serve(branches(*FOUR), packages=("table",))),
        context=lent.new_context(
            viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True
        ),
    )
    with sending(page, "an answer"):
        page.locator("#csv [data-lf-answer=Delete]").tap()
    left = page.get_by_role("link", name="3 left")
    box = left.bounding_box()
    done = page.get_by_role("button", name="Done", exact=True).bounding_box()
    assert round(min(box["width"], box["height"])) >= 44, box
    assert box["y"] >= done["y"] + done["height"]
    page.touchscreen.tap(box["x"] + 2, box["y"] + box["height"] - 2)
    expect(page).to_have_url(re.compile("#nav$"))
