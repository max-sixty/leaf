"""The panel's Threads list: what each row says."""

import re

import pytest
from interact_support import append_carried_log_record, record_claim
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    PHOTO_THREAD,
    WORKSHOP_THREAD_EVENTS,
    WORKSHOP_THREADS_PAGE,
    panel_comment,
)
from render_harness import (
    open_page,
    resized,
    take_browser_errors,
    told,
)

from browser.threads import thread_row
from leaf.agents import thread as thread_model
from leaf.commands import tasks as tasks_model
from leaf.source.render_probes import rendered

pytestmark = pytest.mark.shifts_unsurveyed


def test_thread_rows_name_action_in_existing_status(browser, serve):
    """Each row names its thread and, on the same line after it, the state it stands
    in: the action owed where the user owes one."""
    page = open_page(
        browser, serve(WORKSHOP_THREADS_PAGE, events=WORKSHOP_THREAD_EVENTS)
    )
    resized(page, 1440, 900)
    asked = thread_row(page, PHOTO_THREAD)
    expect(asked.locator(".lf-fp-label")).to_contain_text(
        "I moved the practice exercise before lunch."
    )
    expect(asked.locator(".lf-row-end")).to_have_text("Your turn")
    line = asked.evaluate(
        """row => {
          const label = row.querySelector('.lf-fp-label').getBoundingClientRect();
          const value = row.querySelector('.lf-row-end').getBoundingClientRect();
          const center = rect => rect.top + rect.height / 2;
          return {beside: Math.abs(center(label) - center(value)) < 2,
                  after: label.right <= value.left};
        }"""
    )
    assert line == {"beside": True, "after": True}, line


@pytest.mark.parametrize("width", [1440, 390])
def test_a_long_state_gives_way_to_the_threads_names(browser, serve, width):
    """A list's rows share one column for their states. A long one is cut before any
    row's name has fewer than about forty characters, which tell threads apart by their
    opening words."""
    url = serve(PANEL_PAGE)
    words = "Can the retry cap be raised for the overnight job, or is forty the limit?"
    held = panel_comment(serve.page_dir, words, {"element": "how-cap"})
    other = panel_comment(serve.page_dir, words, {"element": "how-store"})
    tasks_model.cmd_create(
        serve.page_dir,
        held,
        "Raise the cap",
        status="on_hold",
        text="the overnight job's owner to say how long a run may take",
    )
    page = open_page(browser, url)
    resized(page, width, 844)
    for thread in (held, other):
        shown = thread_row(page, thread).evaluate(
            """row => {
              const name = row.querySelector('.lf-fp-label');
              const state = row.querySelector('.lf-row-end').getBoundingClientRect();
              const box = name.getBoundingClientRect();
              return {characters: Math.floor(
                        name.textContent.length * name.clientWidth / name.scrollWidth),
                      parted: box.right <= state.left,
                      inside: state.right <= row.getBoundingClientRect().right};
            }"""
        )
        assert shown["characters"] >= 38, shown
        assert shown["parted"] and shown["inside"], shown


def test_an_agent_reply_says_when_the_user_owes_an_answer(browser, serve):
    """An open thread and a request to its user are different facts. A complete
    answer stays available for follow-up without the row saying the user owes one; a
    reply asking a question (`question`) says so until the user answers. A decision
    widget says so the same way: its own current projection puts the thread on the
    user."""
    url = serve(PANEL_PAGE)
    answered = panel_comment(serve.page_dir, "Why forty?", {"element": "how-cap"})
    asked = panel_comment(serve.page_dir, "What remains?", {"element": "how-store"})
    thread_model.post_reply(
        serve.page_dir,
        {"responds": answered},
        "Forty is what the slowest supported device can hold.",
    )
    thread_model.post_reply(
        serve.page_dir,
        {"responds": asked},
        "One choice remains: which store should own the result?",
        question=True,
    )
    page = open_page(browser, url)
    expect(thread_row(page, asked).locator(".lf-row-end")).to_have_text("Your turn")
    expect(thread_row(page, answered).locator(".lf-row-end")).not_to_contain_text(
        "Your turn"
    )
    # The complete answer is news, since nothing on arrival shows it (the question's
    # reply is shown, and so read, at once), and the row's mark says so, in words to
    # assistive tech alone.
    expect(thread_row(page, answered)).to_have_attribute("data-lf-unread", "")
    expect(thread_row(page, answered)).to_have_accessible_name(re.compile(r"^New Why"))

    thread_model.post_reply(
        serve.page_dir,
        {"parent": answered},
        "Choose the backend here.\n\n"
        '<lf-group id="backend-decision" label="Which backend?">\n<h3 id="backend-decision-h">Which backend?</h3>'
        '<lf-options id="backend">'
        '<lf-option id="backend-sqlite" label="SQLite"><strong>SQLite</strong></lf-option>'
        '<lf-option id="backend-postgres" label="Postgres"><strong>Postgres</strong></lf-option>'
        "</lf-options></lf-group>",
    )
    told(page)
    expect(thread_row(page, answered).locator(".lf-row-end")).to_contain_text(
        "Your turn"
    )


def test_an_answer_without_a_title_leaves_the_opening_words(browser, serve):
    """An answer that names nothing leaves the row on the thread's opening words."""
    url = serve(PANEL_PAGE)
    opening = "Which room is the workshop in?"
    root = panel_comment(serve.page_dir, opening, {"element": "h-how"})
    page = open_page(browser, url)
    label = thread_row(page, root).locator(".lf-fp-label")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "revision": 1,
            "parent": root,
            "responds": root,
            "text": "The terrace room.",
        },
    )
    told(page)
    rendered(page)
    expect(label).to_have_text(opening)
    assert not take_browser_errors(page)


def test_a_thread_nobody_picked_up_reads_its_opening_words(browser, serve):
    """A comment no agent has picked up past the pickup grace has nothing naming
    it, so its row reads the comment and says it waits for pickup."""
    url = serve(PANEL_PAGE)
    record_claim(serve.page_dir)
    opening = "Is the workshop room accessible?"
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": opening,
            "ts": "2026-01-01T09:00:00-08:00",
        },
    )["id"]
    page = open_page(browser, url)
    row = thread_row(page, root)
    expect(row.locator(".lf-row-end")).to_have_text(re.compile(r"^Still queued for "))
    expect(row.locator(".lf-fp-label")).to_have_text(opening)
    assert not take_browser_errors(page)
