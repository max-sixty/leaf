"""A table whose rows each take an answer: Done says which rows the user ruled on, which
of those go against the agent, and which they left as proposed; Undo takes each back; and
a revision that rewrites the table keeps every ruling on its own row."""

from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    leaf_page,
    open_page,
    sending,
    stamp_page,
    tab_onto,
    undo,
    wait_for_revision,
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
    """Each row in `rows` stands as named, its answer the one marked."""
    for row, (standing, answer) in rows.items():
        expect(page.locator(f"#{row}")).to_have_attribute("data-lf-standing", standing)
        marked = page.locator(f"#{row} [aria-checked=true]")
        if answer:
            expect(marked).to_have_attribute("data-lf-answer", answer)
        else:
            expect(marked).to_have_count(0)


def test_done_tells_the_rows_the_user_ruled_on_from_those_they_left(browser, serve):
    page = open_page(browser, live_url(serve(branches(*FOUR), packages=("table",))))
    stands(
        page,
        csv=("untouched", "Delete"),
        nav=("untouched", "Delete"),
        tax=("open", ""),
        pdf=("untouched", "Keep"),
    )

    # Enter agrees with a row and goes to the next, where a digit gives another answer.
    tab_onto(page.locator("#csv"))
    page.keyboard.press("Enter")
    expect(page.locator("#nav")).to_be_focused()
    page.keyboard.press("2")
    expect(page.locator("#nav")).to_be_focused()
    stands(page, csv=("confirmed", "Delete"), nav=("changed", "Keep"))

    done = page.get_by_role("button", name="Done")
    with sending(page, "Done"):
        done.click()
    expect(done).to_have_attribute("aria-pressed", "true")
    sent = events_model.read_events(serve.page_dir)[-1]
    assert (sent["verb"], sent["answered"]) == ("done", True)
    assert sent["detail"] == {
        "answered": {"Delete": ["csv"], "Keep": ["nav"]},
        "changed": ["nav"],
        "as_proposed": {"Keep": ["pdf"]},
        "unanswered": ["tax"],
    }

    # An answer given after Done is one the agent doesn't have, so Done waits again.
    with sending(page, "a later answer"):
        page.locator("#tax [data-lf-answer=Keep]").click()
    expect(done).to_have_attribute("aria-pressed", "false")
    assert events_model.read_events(serve.page_dir)[-1]["answered"] is False

    undo(page)
    stands(page, tax=("open", ""))
    expect(done).to_have_attribute("aria-pressed", "true")
    undo(page)
    expect(done).to_have_attribute("aria-pressed", "false")
    undo(page)
    stands(page, csv=("confirmed", "Delete"), nav=("untouched", "Delete"))


def test_a_ruling_stays_on_its_row_through_a_revision(browser, serve):
    page = open_page(browser, live_url(serve(branches(*FOUR), packages=("table",))))
    with sending(page, "the change"):
        page.locator("#nav [data-lf-answer=Keep]").click()
    with sending(page, "the confirmation"):
        page.locator("#pdf [data-lf-answer=Keep]").click()

    # The agent reorders the rows, drops one, adds one and changes two proposals.
    revised = (("new", "Delete"), ("pdf", "Delete"), ("nav", "Delete"), ("csv", "Keep"))
    stamp_page(serve.page_dir, branches(*revised), "look again")
    wait_for_revision(page, 2)
    stands(
        page,
        new=("untouched", "Delete"),
        pdf=("changed", "Keep"),
        nav=("changed", "Keep"),
        csv=("untouched", "Keep"),
    )
