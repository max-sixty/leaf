"""How an agent's replies draw in a thread: an answer taking the working message's
place, the working message while the agent works, what an answer's head says it leaves,
and the widgets its markup carries."""

import json
import re

import pytest
from click.testing import CliRunner
from in_page import threads_agent_replies
from interact_support import (
    append_carried_log_record,
    append_command,
    record_claim,
    response_reference,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    HOLD_MOTION,
    PANEL_PAGE,
    SEATED_QUESTION_PAGE,
    THREAD_DIFF_PAGE,
    panel_comment,
)
from render_harness import (
    LONG_PAGE,
    expect_on_me,
    expect_preview_words,
    holding,
    leaf_page,
    open_page,
    panel_settled,
    panel_view,
    resized,
    scroll_settled,
    sending,
    stamp_page,
    told,
    write,
)

from browser.threads import (
    PANEL_NEWS,
    PANEL_REPLY,
    SEAT_FILLER,
    append_agent_reply,
    append_user_reply,
    claim_for_codex,
    open_panel_thread,
    thread_row,
)
from leaf.agents import thread as thread_model
from leaf.commands import cli as cli_model
from leaf.commands import tasks as tasks_model
from leaf.log import event_log as events_model
from leaf.log import observation_log as observation_model
from leaf.records import transaction as transaction_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import open_on_me

pytestmark = pytest.mark.shifts_unsurveyed


def card_of(root):
    """The margin card reading the thread `root`."""
    return f'.lf-margin-preview .lf-page-thread[data-lf-thread="{root}"]'


def open_margin_card(page, section):
    """Open the margin card of the thread on `section`, by its marker."""
    page.locator(f'[data-lf-margin-for="{section}"] .lf-margin-marker').click()
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_visible()


@pytest.mark.parametrize("section", [None, "title"], ids=["page", "title"])
def test_a_plain_agent_question_can_be_opened_and_answered(browser, serve, section):
    """A plain question works both on the whole page and on its title."""
    url = serve(
        leaf_page(
            "Rehearsal report",
            '<h1 id="title">Rehearsal report</h1>'
            '<p id="result">The backfill copied 310 million rows without errors.</p>',
        )
    )
    question = "Which meeting should the invitation be for?"
    opened = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "create",
            str(serve.page_dir),
            "--title",
            "Meeting details",
            "--text",
            question,
            *(["--element", section] if section else []),
        ],
    )
    assert opened.exit_code == 0, opened.output
    root = json.loads(opened.output)
    page = open_page(browser, url)
    if section:
        assert root["anchor"]["element"] == section
        open_margin_card(page, section)
        card = page.locator(card_of(root["id"]))
        reply = card.locator(".lf-thread-reply leaf-text")
    else:
        assert "anchor" not in root
        expect(page.locator('[data-lf-margin-for="title"]')).to_have_count(0)
        card = open_panel_thread(page, root["id"])
        reply = page.locator(PANEL_REPLY)
    expect(card.get_by_text(question, exact=True)).to_be_visible()
    write(reply, "Thursday's review")
    expect(reply).to_have_js_property("value", "Thursday's review")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)

    page.keyboard.press("Shift+t")
    expect(card.get_by_text(question, exact=True)).to_be_visible()
    page.keyboard.press("c")
    expect(reply).to_be_focused()
    expect(reply).to_have_js_property("value", "Thursday's review")
    with sending(page, "the meeting answer"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect(card.get_by_text("Thursday's review", exact=True)).to_be_visible()
    answer = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "reply" and event["author"] == "user"
    )
    assert answer["parent"] == root["id"]


@pytest.mark.parametrize("anchor", ["page", "title", "removed"])
def test_on_me_opens_a_message_question_and_accepts_an_answer(browser, serve, anchor):
    """On Me reaches the exact question, even when its thread has lost its passage."""
    source = leaf_page(
        "Rehearsal report",
        '<h1 id="title">Rehearsal report</h1>'
        '<p id="result">The backfill copied 310 million rows without errors.</p>',
    )
    url = serve(source)
    runner = CliRunner()
    opened = runner.invoke(
        cli_model.cli,
        [
            "thread",
            "create",
            str(serve.page_dir),
            "--title",
            "Rehearsal report",
            "--text",
            "The rehearsal is complete.",
            *(["--element", "title"] if anchor != "page" else []),
        ],
    )
    assert opened.exit_code == 0, opened.output
    root = json.loads(opened.output)
    question = "Which production maintenance window did you book?"
    asked = runner.invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            str(serve.page_dir),
            root["id"],
            "--question",
            "--text",
            question,
        ],
    )
    assert asked.exit_code == 0, asked.output
    message = json.loads(asked.output)
    if anchor == "removed":
        stamp_page(
            serve.page_dir,
            source.replace('<h1 id="title">Rehearsal report</h1>', ""),
            "Remove the old heading",
        )
    page = open_page(browser, url)
    mark = page.locator(".lf-fp-leaf")
    expect_on_me(page, 1)
    mark.click()
    row = page.locator('.lf-fp-on-item[data-lf-list="user"]')
    expect(row).to_contain_text(question)
    expect(row.get_by_role("button", name="Reply", exact=True)).to_be_visible()
    row.get_by_role("button", name="Show", exact=True).click()
    shown = page.locator(
        f'.lf-page-thread:visible .lf-msg[data-lf-event="{message["id"]}"]'
    )
    expect(shown).to_be_visible()
    expect(shown).to_contain_text("Waiting on me")
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    page.keyboard.press("m")
    expect(shown).to_be_visible()
    page.keyboard.press("c")
    reply = page.locator("leaf-text:focus")
    expect(reply).to_be_focused()
    write(reply, "02:00–02:40 UTC on Thursday")
    with sending(page, "the maintenance window"):
        page.keyboard.press("ControlOrMeta+Enter")
    expect_on_me(page, 0)
    assert any(
        event["kind"] == "reply"
        and event["author"] == "user"
        and event["text"] == "02:00–02:40 UTC on Thursday"
        for event in events_model.read_events(serve.page_dir)
    )


def test_an_agent_s_edit_draws_the_island_its_words_hold_in_the_same_message(
    browser, serve
):
    """One retained message gains the validated authored island an edit gives it.

    The reply is drawn as words before any edit gives it markup, so its owner must not
    freeze the absence of markup at construction. A later edit keeps that owner and
    draws the island its new words hold, in place of the one before, and words alone
    draw as prose again. The panel's view reads it: a passage's margin card draws no
    reply markup, which opens in the panel.
    """
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Answer me here")
    reply = append_agent_reply(serve.page_dir, root, "Looking at it now.")

    page = open_page(browser, url)
    thread = open_panel_thread(page, root)
    message = thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
    expect(message.locator(".lf-msg-text")).to_have_text("Looking at it now.")
    page.evaluate(
        "id => { window.__drawnMessage = document.querySelector("
        '`.lf-fp-view .lf-msg[data-lf-event="${id}"]`); }',
        reply["id"],
    )

    def ask(choice, label):
        return (
            '<lf-group id="reply-ask" label="Use this answer?">\n'
            '<h3 id="reply-ask-h">Use this answer?</h3>'
            f'<lf-options id="{choice}">'
            f'<lf-option id="{choice}-now">{label}</lf-option>'
            "</lf-options></lf-group>"
        )

    def edit(text, shows):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "edit",
                "author": "agent",
                "agent": "Codex",
                "session": "pytest-summary",
                "message": reply["id"],
                "text": text,
            },
        )
        told(page)
        # The edit shows at once, or behind the view's notice where it would move what
        # the user reads.
        notice = page.locator(f"{PANEL_NEWS}:not([hidden])")
        expect(
            notice.or_(message.locator(".lf-msg-text", has_text=shows)).first
        ).to_be_visible()
        if notice.count():
            notice.click()
        expect(message.locator(".lf-msg-text")).to_contain_text(shows)

    edit("The complete answer.\n\n" + ask("reply-choice", "Use it now"), "complete")
    expect(message.locator("#reply-choice")).to_have_count(1)

    edit(
        "The complete edited answer.\n\n" + ask("reply-later", "Use it later"),
        "edited",
    )
    expect(message.locator("#reply-later")).to_contain_text("Use it later")
    expect(page.locator("#reply-choice")).to_have_count(0)
    assert page.evaluate(
        f"""() => window.__drawnMessage === document.querySelector(
          '.lf-fp-view .lf-msg[data-lf-event="{reply["id"]}"]')"""
    ), "the reply was replaced after the edit"

    # Words alone draw as prose, the island gone with the HTML.
    edit("Withdrawn: the plan changed.", "Withdrawn")
    expect(message.locator(".lf-msg-text")).to_have_text("Withdrawn: the plan changed.")
    expect(page.locator("#reply-later")).to_have_count(0)


@pytest.mark.watch_shifts
def test_an_idle_card_replaces_progress_with_the_answer(browser, serve, request):
    """An idle card replaces progress with the answer as it arrives, and keeps
    everything above the progress in place."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Record the release", {"element": "h-how"})
    claim_for_codex(serve.page_dir, request)
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Checking the board",
        ephemeral=True,
        identity={"agent": "Codex", "session": "codex-thread"},
    )

    page = open_page(browser, url)
    open_margin_card(page, "h-how")
    thread = page.locator(card_of(root))
    expect(thread.locator(".lf-thread-working")).to_contain_text("Checking the board")
    opening = thread.locator(".lf-msg").first
    resting = opening.bounding_box()

    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Recorded the release on the board.",
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    told(page)
    answer = thread.locator(".lf-msg[data-lf-author=agent]:visible")
    expect(answer.locator(".lf-msg-text")).to_have_text(
        "Recorded the release on the board."
    )
    expect(thread.locator(".lf-thread-checkpoint")).to_have_count(0)
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    assert opening.bounding_box() == resting, "the answer moved what stood above it"


def test_an_idle_card_settles_when_a_shorter_answer_replaces_tall_progress(
    browser, serve, request
):
    """When a shorter answer replaces a tall multi-line working message, `unfoldBlock`
    skips backwards shrinking so the answer settles directly at its natural height with
    no empty gap while keeping the opening message still."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Check release.", {"element": "h-how"})
    claim_for_codex(serve.page_dir, request)
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Checking the deployment manifest across all three staging clusters and comparing "
        "every recorded revision hash against the release branch before reporting back "
        "with a concise single-line summary for the maintainer",
        ephemeral=True,
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="no-preference")
    resized(page, 1440, 900)
    open_margin_card(page, "h-how")
    thread = page.locator(card_of(root))
    expect(thread.locator(".lf-thread-working")).to_be_visible()
    opening = thread.locator(".lf-msg").first
    resting = opening.bounding_box()
    before_reply = thread.locator(".lf-thread-reply").bounding_box()

    page.evaluate("() => {" + HOLD_MOTION + "}")
    reply = thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Done.",
        identity={"agent": "Codex", "session": "codex-thread"},
    )
    told(page)
    answer = thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')
    expect(answer).to_be_visible()
    rendered(page)
    block_anims = answer.evaluate(
        "el => el.getAnimations().filter(a => a.effect?.getKeyframes().some(f => 'blockSize' in f)).length"
    )
    assert block_anims == 0, block_anims
    assert opening.bounding_box() == resting, "the answer moved what stood above it"
    after_reply = thread.locator(".lf-thread-reply").bounding_box()
    assert after_reply["y"] < before_reply["y"] - 20, (before_reply, after_reply)


@pytest.mark.parametrize("place", ["phone", "desktop"])
def test_an_answer_replacing_progress_keeps_the_reader_s_place(
    webkit_browser, serve, request, place
):
    """A reader waiting at the end of a long thread, with the agent's progress under
    their turn, keeps that whole turn in sight as the answer takes the progress's place.
    A short answer stands whole below the turn, and New reply stands for one taller than
    the view. A reader who had scrolled back a little stays where they were. Safari's
    engine alone moved them (records/thread/answers.ts, `standAgain`)."""
    url = serve(LONG_PAGE)
    root = panel_comment(serve.page_dir, "Is seven years right?")
    append_agent_reply(serve.page_dir, root, "Each country sets its own period. " * 150)
    context = (
        request.getfixturevalue("iphone")
        if place == "phone"
        else webkit_browser.new_context(viewport={"width": 1440, "height": 900})
    )
    page = open_page(webkit_browser, url, context=context)
    page.emulate_media(reduced_motion="reduce")
    view = open_panel_thread(page, root, touch=place == "phone")
    reply = page.locator(PANEL_REPLY)
    new_reply = view.locator(".lf-new-reply")

    def wait_at_the_end(words):
        """The user's turn `words`, sent, and the agent's progress on it at the view's
        end."""
        reply.click()
        write(reply, words)
        with sending(page, "the turn"):
            page.keyboard.press("ControlOrMeta+Enter")
        turn = view.locator(".lf-msg", has_text=words)
        sent = turn.get_attribute("data-lf-event")
        say(sent, "Checking the plan for the countries it covers. " * 3, ephemeral=True)
        expect(view.locator(".lf-thread-working")).to_be_in_viewport(ratio=1)
        return turn, sent

    def say(sent, words, **fields):
        thread_model.post_reply(serve.page_dir, {"responds": sent}, words, **fields)
        told(page)
        rendered(page)

    for words, answer in [
        ("Which countries does it cover?", "None by name."),
        ("Can the plan say so?", "The plan now says so. " * 120),
    ]:
        turn, sent = wait_at_the_end(words)
        say(sent, answer)
        if len(answer) > 100:
            expect(new_reply).to_have_count(1)
            rendered(page)
            foot = view.locator(".lf-awaited").bounding_box()["y"]
        else:
            expect(new_reply).to_have_count(0)
            expect(view.locator(".lf-msg").last).to_be_in_viewport(ratio=1)
            foot = view.locator(".lf-msg").last.bounding_box()["y"]
        shown = turn.bounding_box()
        assert view.bounding_box()["y"] <= shown["y"], (words, shown)
        assert shown["y"] + shown["height"] <= foot + 0.5, (words, shown, foot)

    _, sent = wait_at_the_end("And the retention rules?")
    view.evaluate("view => view.scrollBy(0, -30)")
    scroll_settled(page, panel_view("thread"))
    stood = view.evaluate("view => view.scrollTop")
    say(sent, "The rules stand. " * 120)
    expect(new_reply).to_have_count(1)
    rendered(page)
    assert view.evaluate("view => view.scrollTop") == stood


def test_pending_progress_is_the_threads_working_message_and_never_unread(
    browser, serve, request
):
    """While the agent works, its progress shows as one dim working message above the
    reply box, not as replies: each step replaces the last and nothing counts unread.
    The answer takes the working message's place."""
    url = serve(PANEL_PAGE)
    root = panel_comment(
        serve.page_dir, "Make the banner quieter", {"element": "h-how"}
    )
    claim_for_codex(serve.page_dir, request)
    codex = {"agent": "Codex", "session": "codex-thread"}
    steps = [
        thread_model.post_reply(
            serve.page_dir,
            {"responds": root},
            text,
            ephemeral=True,
            identity=codex,
        )
        for text in ("Reading the banner's styles.", "Trying a lighter weight.")
    ]
    page = open_page(browser, url)
    # The comment's line on the agent's list says the agent's last step on it, as the
    # page's status does, rather than only that it is working.
    open_on_me(page)
    panel_settled(page, view="on-list")
    page.locator(".lf-fp-filters button").filter(has_text="On Codex").click()
    card = page.locator('.lf-fp-on-item[data-lf-list="agent"]')
    expect(card.locator(".lf-fp-on-line .lf-fp-running")).to_have_text(
        "Trying a lighter weight."
    )
    # Nothing counts unread.
    expect(thread_row(page, root)).not_to_have_attribute("data-lf-unread", "")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == "reply_visible"
                and entry.get("input_id") == root
                and entry["presentation_kind"] == "working_words"
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        open_margin_card(page, "h-how")
    thread = page.locator(card_of(root))
    line = thread.locator(".lf-thread-working")
    expect(line.locator(".lf-thread-working-head b")).to_have_text("Codex")
    expect(line.locator("time")).to_have_attribute("datetime", steps[-1]["ts"])
    expect(line.locator("time")).not_to_be_empty()
    expect(line.locator(".lf-thread-working-words")).to_have_text(
        "Trying a lighter weight"
    )
    # The status line is actual agent feedback, though no message draws a step.
    # It uses the input's exact workflow identity, not the
    # thread parent, and carries no copy of the agent's words in diagnostics. A later
    # acknowledged gesture flushes every observation made before it.
    with page.expect_response(
        lambda response: (
            response.url.endswith("/api/interaction")
            and response.ok
            and any(
                entry["type"] == "click"
                for entry in response.request.post_data_json["entries"]
            )
        )
    ):
        thread.locator(".lf-msg").first.click()
    feedback = [
        row
        for row in observation_model.read_observations(serve.page_dir)
        if row.get("type") == "reply_visible"
    ]
    assert any(
        row.get("input_id") == root
        and row["reply_kind"] == "work"
        and row["presentation_kind"] == "working_words"
        for row in feedback
    )
    assert any(
        row.get("input_id") == root
        and row["presentation_kind"] == "status_words"
        and row["reply_id"] == steps[-1]["id"]
        for row in feedback
    )
    assert not any(
        row["presentation_kind"] == "message_words"
        and row.get("reply_id") in {step["id"] for step in steps}
        for row in feedback
    )

    expect(line).to_have_attribute("data-lf-live", "")
    expect(line.get_by_role("button")).to_have_count(0)
    # A long step wraps as a message does, so all of it shows; in an idle open card
    # it grows the thread's foot, as an arriving reply would.
    height = line.evaluate("node => node.getBoundingClientRect().height")
    steps.append(
        thread_model.post_reply(
            serve.page_dir,
            {"responds": root},
            "Comparing the lighter weight against every banner the gallery shows, "
            "at each width the panel takes, before and after the change.",
            ephemeral=True,
            identity=codex,
        )
    )
    told(page)
    expect(line.locator(".lf-thread-working-words")).to_contain_text(
        "before and after the change"
    )
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    words = line.locator(".lf-thread-working-words")
    assert words.evaluate("node => node.scrollWidth <= node.clientWidth")
    assert line.evaluate("node => node.getBoundingClientRect().height") > height
    for step in steps:
        expect(thread.locator(f'.lf-msg[data-lf-event="{step["id"]}"]')).to_be_hidden()

    answer = thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Done in v4: the banner is one weight lighter.",
        identity=codex,
    )
    told(page)
    expect(line).to_have_count(0)
    expect(thread.locator(f'.lf-msg[data-lf-event="{answer["id"]}"]')).to_be_visible()
    for step in steps:
        expect(thread.locator(f'.lf-msg[data-lf-event="{step["id"]}"]')).to_be_hidden()

    # A second session can post a step on a follow-up the first hasn't taken up; the
    # face says who wrote it and when, from the step's own message.
    append_user_reply(serve.page_dir, root, "And in the dark theme?")
    proactive = thread_model.post_reply(
        serve.page_dir,
        {"parent": root},
        "Checking the contrast in the dark theme.",
        ephemeral=True,
        identity={"agent": "Claude", "session": "claude-thread"},
    )
    told(page)
    expect(line.locator(".lf-thread-working-head b")).to_have_text("Claude")
    expect(line.locator("time")).to_have_attribute("datetime", proactive["ts"])
    expect(line.locator("time")).not_to_be_empty()


# Only "scrolls" is watched for shifts: on the short page the draft moves with no input,
# which the rule accepts where the page has no scroll to give.
@pytest.mark.parametrize(
    "room", [pytest.param("scrolls", marks=pytest.mark.watch_shifts), "short"]
)
def test_a_new_step_shows_at_once_in_the_thread_being_written_in(browser, serve, room):
    """A step's words wrap, so a new step can change the working message's height. In
    the seat's thread the user writes in, the step shows as it comes, as in a chat, and
    the draft stays where it stands while the page scrolls the step's room away above
    it ("scrolls"). A page shorter than its window ("short") has no scroll to give, so
    the step shows there too and the draft moves down by it. The thread says no news
    waits either way, since progress is no unread news."""
    source = SEATED_QUESTION_PAGE
    if room == "scrolls":
        source = source.replace("</lf-test-plan>", "</lf-test-plan>" + SEAT_FILLER, 1)
    url = serve(source)
    root = panel_comment(serve.page_dir, "Which job comes first?", {"element": "jobs"})
    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Reading the jobs.",
        ephemeral=True,
    )
    page = open_page(browser, url)
    resized(page, 390, 900)
    thread = page.locator("#jobs .lf-page-thread")
    words = thread.locator(".lf-thread-working-words")
    expect(words).to_have_text("Reading the jobs")
    editor = thread.locator("leaf-text")
    write(editor, "Start with the mounts.")
    rendered(page)
    assert page.evaluate(
        "() => document.scrollingElement.scrollHeight > innerHeight"
    ) == (room == "scrolls")
    box = editor.bounding_box()

    thread_model.post_reply(
        serve.page_dir,
        {"responds": root},
        "Comparing the mounts, the bird bath and the camera against the frost "
        "dates, and what each one needs before it can start.",
        ephemeral=True,
    )
    told(page)
    expect(words).to_contain_text("what each one needs before it can start")
    expect(thread.locator(".lf-thread-news")).to_have_count(0)
    rendered(page)
    expect(editor).to_be_focused()
    moved = editor.bounding_box()["y"] - box["y"]
    if room == "scrolls":
        assert moved == pytest.approx(0, abs=0.5)
    else:
        assert moved > 0, "the step's growth had nowhere to go but under the draft"


# Whether a box's words stand whole inside it, to the fraction of a pixel that
# scrollWidth rounds away.
WORDS_FIT = """box => {
  const words = document.createRange();
  words.selectNodeContents(box);
  return words.getBoundingClientRect().width <= box.firstElementChild
    .getBoundingClientRect().width + 0.01;
}"""


def test_held_news_says_one_count_of_all_it_holds(browser, serve):
    """A seat's notice says one count of what waits, "1 new" and then "2 new", at the
    width it first stood at, while the user reads beside the thread. Its name is the
    count it shows, so a voice user saying it finds it, and its description says each
    fact. Saying the facts and, past its room, dropping the later ones behind a "+1"
    would read one piece of news three ways on three surfaces, and a name saying only
    the facts would say what the words shown never say."""
    url = serve(SEATED_QUESTION_PAGE)
    # An agent's opening message has no delivery receipt competing with the news.
    root = panel_comment(
        serve.page_dir, "Which job comes first?", {"element": "jobs"}, author="agent"
    )
    page = open_page(browser, url)
    resized(page, 390, 900)
    thread = page.locator("#jobs .lf-page-thread")
    expect(thread).to_be_visible()
    rendered(page)

    thread_model.post_reply(serve.page_dir, {"parent": root}, "The mounts come first.")
    told(page)
    notice = thread.get_by_role("button", name="1 new", exact=True)
    expect_preview_words(notice, "1 new reply")
    rendered(page)
    width = notice.bounding_box()["width"]

    append_user_reply(serve.page_dir, root, "And the bird bath?")
    told(page)
    notice = thread.get_by_role("button", name="2 new", exact=True)
    expect_preview_words(notice, "1 new reply · 1 new message")
    rendered(page)
    assert notice.bounding_box()["width"] == pytest.approx(width, abs=0.5)
    # The room "1 new" made holds "2 new" whole, figures of one width in both.
    assert notice.evaluate(WORDS_FIT), "the notice cut its count short"


def test_held_progress_shows_as_the_user_arrives_by_key(browser, serve):
    """The agent's progress arriving in a seat the user reads beside waits, with no
    notice to say it, since only the working message changed. The user arriving at the
    thread by key shows it, as an arrival shows anything the thread holds."""
    url = serve(SEATED_QUESTION_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?", {"element": "jobs"})
    page = open_page(browser, url)
    resized(page, 390, 900)
    thread = page.locator("#jobs .lf-page-thread")
    expect(thread).to_be_visible()
    rendered(page)

    thread_model.post_reply(
        serve.page_dir,
        {"parent": root, "responds": root},
        "Checking the mounts.",
        ephemeral=True,
    )
    told(page)
    rendered(page)
    working = thread.locator(".lf-thread-working")
    expect(working).to_have_count(0)
    expect(thread.locator(".lf-thread-news")).to_have_count(0)

    page.keyboard.press("t")
    expect(thread).to_be_focused()
    expect(working).to_contain_text("Checking the mounts")


def test_an_answer_says_what_it_leaves_while_that_stands(browser, serve, request):
    """An answer that asks back or opens a task says so in its head, beside its time,
    for as long as the question is the user's or the task stays open, and an own task
    reads On it while its work runs, as the task does everywhere else. The own task's
    word opens its task's card in view, below a list of earlier tasks."""
    url = serve(PANEL_PAGE)
    asked = panel_comment(serve.page_dir, "Which store owns it?", {"element": "h-how"})
    tasked = panel_comment(serve.page_dir, "Rebuild the banner", {"element": "lede"})
    claim_for_codex(serve.page_dir, request)
    codex = {"agent": "Codex", "session": "codex-thread"}
    question = thread_model.post_reply(
        serve.page_dir,
        {"responds": asked},
        "The session store or the page store?",
        question=True,
        identity=codex,
    )
    # Earlier tasks stand above the reply's task in On Codex, past the list's view.
    for n in range(26):
        tasks_model.cmd_create(serve.page_dir, "page", f"Task {n}")
    own_task = thread_model.post_reply(
        serve.page_dir,
        {"responds": tasked},
        "Rebuilding it; it lands in v4.",
        task="Rebuild the banner quieter",
        identity=codex,
    )
    page = open_page(browser, url)
    for root, reply, words, section in (
        (asked, question, "Waiting on me", "h-how"),
        (tasked, own_task, "Still to do", "lede"),
    ):
        open_margin_card(page, section)
        thread = page.locator(card_of(root))
        head = thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"] .lf-msg-head')
        expect(head.locator(".lf-msg-leaves")).to_have_text(words)

    # The own task's word opens On Codex at its task with the card open: the keys land
    # on the task's line, and a pointer opens the same card.
    word = page.locator(card_of(tasked)).locator(
        f'.lf-msg[data-lf-event="{own_task["id"]}"] .lf-msg-leaves'
    )
    expect(word).to_have_accessible_name("Still to do, Open On Codex")
    item = page.locator(f".lf-fp-view .lf-fp-on-item[data-lf-key='{own_task['id']}']")
    word.focus()
    page.keyboard.press("Enter")
    expect(item).to_have_attribute("data-lf-open", "")
    expect(item.locator(".lf-fp-on-line")).to_be_focused()
    expect(item).to_be_in_viewport(ratio=1)
    page.keyboard.press("Escape")
    expect(item).not_to_have_attribute("data-lf-open", "")
    # The pointer's route starts from a list that has not yet scrolled to the task.
    open_on_me(page)
    open_margin_card(page, "lede")
    word.click()
    expect(item).to_have_attribute("data-lf-open", "")
    expect(item).to_be_in_viewport(ratio=1)

    thread_model.post_reply(
        serve.page_dir,
        {"parent": tasked, "responds": tasked},
        "rebuilding the banner",
        ephemeral=True,
        identity=codex,
    )
    told(page)
    head = page.locator(
        f'.lf-margin-preview .lf-msg[data-lf-event="{own_task["id"]}"] .lf-msg-head'
    )
    expect(head.locator(".lf-msg-leaves")).to_have_text("On it")

    tasks_model.cmd_status(serve.page_dir, own_task["id"], "done", "Rebuilt in v4")
    told(page)
    expect(head.locator(".lf-msg-leaves")).to_have_count(0)


def test_a_goal_that_waits_on_its_step_is_no_link_from_its_thread(browser, serve):
    """A task a reply opened that only waits on a question under it has no line in On
    <agent>, so its word in the thread is plain until the question is answered, and then
    opens the line the task has again."""
    url = serve(PANEL_PAGE)
    tasked = panel_comment(serve.page_dir, "Rebuild the banner", {"element": "lede"})
    goal = thread_model.post_reply(
        serve.page_dir,
        {"responds": tasked},
        "Rebuilding it; it lands in v4.",
        task="Rebuild the banner quieter",
    )
    asked = thread_model.cmd_comment(
        serve.page_dir,
        *("", "", "", "Which blue should it take?"),
        title="Banner blue",
        question=True,
        parent_task=goal["id"],
    )
    page = open_page(browser, url)
    open_margin_card(page, "lede")
    word = page.locator(card_of(tasked)).locator(
        f'.lf-msg[data-lf-event="{goal["id"]}"] .lf-msg-leaves'
    )
    expect(word).to_have_text("Still to do")
    expect(word.and_(page.get_by_role("button"))).to_have_count(0)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": asked["id"],
            "revision": 1,
            "text": "The dark one.",
        },
    )
    told(page)
    expect(word.and_(page.get_by_role("button"))).to_have_count(1)


def test_a_card_moved_on_a_board_in_a_reply_reports_delivery_on_that_reply(
    browser, serve
):
    """A board the agent sent in a reply takes a moved card as a page board does: the
    reply carrying the board reports the saved move, and the thread stays nobody's
    turn, since the move answers no question and wakes nobody. The agent's next turn in
    the thread takes the move in, and the receipt leaves with it, even while that turn
    waits behind the card's notice, since a held thread draws its messages' delivery
    as it stands."""
    url = serve(PANEL_PAGE)
    record_claim(serve.page_dir)
    root = panel_comment(serve.page_dir, "Lay the work out.")
    board = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root,
            "responds": root,
            "text": "Here is the board.\n\n"
            '<lf-board id="fb"><lf-column id="fb-todo" label="To do">'
            '<lf-card id="fb-cache" label="Cache"><strong>Cache</strong></lf-card></lf-column>'
            '<lf-column id="fb-done" label="Done"></lf-column></lf-board>',
        },
    )
    page = open_page(browser, url)
    # The unread reply is the row's mark, with no turn owed by either participant.
    status = thread_row(page, root).locator(".lf-row-end")
    expect(status).to_have_text("")
    card = open_panel_thread(page, root)
    receipt = page.locator(
        f'.lf-fp-view .lf-msg[data-lf-event="{board["id"]}"] .lf-msg-sending'
    )

    page.locator("#fb-cache .lf-grip").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    with sending(page, "the card move"):
        page.keyboard.press("Enter")
    expect(page.locator("#fb-done > #fb-cache")).to_be_visible()
    expect(receipt).to_have_text(re.compile(r"^Queued for "))
    status = thread_row(page, root).locator(".lf-row-end")
    expect(status).to_have_text("")
    card = open_panel_thread(page, root)

    [moved] = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ]
    assert not moved["attention"]
    assert moved not in transaction_model.unacknowledged(
        events_model.read_events(serve.page_dir), 0
    )

    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root,
            "text": "Cache is done, then.",
        },
    )
    told(page)
    expect(receipt).to_have_count(0)
    news = page.locator(PANEL_NEWS).filter(has_text="1 new")
    if news.count():
        news.click()
    expect(card.locator(".lf-msg").filter(has_text="Cache is done")).to_be_visible()
    expect(page.locator("#fb-done > #fb-cache")).to_be_visible()


def test_a_harness_failure_receipt_does_not_read_as_an_answer(browser, serve):
    """A reply saying no answer is coming is marked as one, in both faces of the head.

    Nothing else in the message says it: a harness receipt is a reply event, written
    under the thread's own agent name, in the same bubble as a real answer, and its
    prose is the only other difference. Without the mark, a user skimming a thread
    would read an apology from the agent rather than a notice that their message went
    nowhere, and the page's own record of the failure — `failure` — would go unread.
    The mark belongs in the head because that is the part of a message a user takes on
    trust.
    """
    url = serve(THREAD_DIFF_PAGE)
    answered, unanswered = (
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": text,
                "anchor": {"element": "cd-q"},
            },
        )
        for text in ("Widen the north bracket?", "And the south pair?")
    )
    answer = thread_model.post_reply(
        serve.page_dir,
        {"responds": answered["id"]},
        "Widened it to forty.",
    )
    thread_model.post_reply(
        serve.page_dir,
        {"responds": unanswered["id"]},
        "Checking the south pair.",
        ephemeral=True,
    )
    receipt = thread_model.post_reply(
        serve.page_dir,
        {"responds": unanswered["id"]},
        "The agent's turn ended without an answer to this message. "
        "Send it again to retry.",
        failure="turn_failed",
    )

    page = open_page(browser, url)
    resized(page, 1200, 900)
    inline = page.locator(f'#cd-q .lf-msg[data-lf-event="{receipt["id"]}"]')
    # The receipt, an agent message, ends the step before it.
    expect(page.locator("#cd-q .lf-thread-working")).to_have_count(0)
    expect(inline.locator(".lf-msg-failure")).to_have_text("Not answered")
    assert inline.get_attribute("data-lf-failure") == "turn_failed"
    # The real answer above it wears nothing, so the mark is a difference the user
    # can see rather than a decoration every agent message carries.
    real = page.locator(f'#cd-q .lf-msg[data-lf-event="{answer["id"]}"]')
    expect(real.locator(".lf-msg-failure")).to_have_count(0)

    # The server settled its turn, and the thread's `attention` is still the user's
    # move, for recovery. The task seats the thread, so the margin lists none
    # for it, and Threads names the action owed on the thread's row, whole.
    status = thread_row(page, unanswered["id"]).locator(".lf-row-end")
    expect(status).to_have_text("Send it again")
    assert status.evaluate("el => el.scrollWidth <= el.clientWidth"), (
        "the row clips its failure status"
    )
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    # A held resend from the thread's own card leaves its box empty while the server
    # reads it; refusal restores the draft, and the recovery still stands.
    card = page.locator(f'#cd-q .lf-page-thread[data-lf-thread="{unanswered["id"]}"]')
    draft = card.locator("leaf-text")
    write(draft, "Try the south pair again.")
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        card.get_by_role("button", name="Send", exact=True).click()
    holding(page, held, 1, "the recovery resend")
    expect(draft).to_have_js_property("value", "")
    held.pop().fulfill(json={"ok": False, "final": True, "error": "Please retry."})
    expect(draft).to_have_js_property("value", "Try the south pair again.")
    page.unroute("**/api/event")
    rendered(page)
    # The row says so still, beside the draft the refusal gave back.
    expect(thread_row(page, unanswered["id"]).locator(".lf-row-end")).to_contain_text(
        "Send it again"
    )

    # The failed answer remains distinct from the muted clock without a chip face, in
    # the colour of a warning and Leaf's italic.
    head = page.evaluate(
        """(id) => {
          const head = document.querySelector(
            `#cd-q .lf-msg[data-lf-event="${id}"] .lf-msg-head`);
          const failure = head.querySelector(".lf-msg-failure");
          const words = getComputedStyle(failure.querySelector("[data-lf-voice]"));
          return {
            failure: words.color,
            border: getComputedStyle(failure).borderTopWidth,
            style: words.fontStyle,
            clock: getComputedStyle(head.querySelector("time")).color,
          };
        }""",
        receipt["id"],
    )
    assert head["failure"] != head["clock"]
    assert head["border"] == "0px" and head["style"] == "italic"


def test_a_bounded_log_in_an_agent_reply_follows_its_end_as_a_reading_region(
    browser, serve
):
    """A reply's markup is painted where the thread draws it, not by the page's install,
    so a log bounded at its end in a reply, left to the install, would be neither held
    at its end nor the box scrolling its lines until some later revision swept the
    page."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "What did the deploy do?")
    markup = (
        "<table><caption>Deploy checks</caption><tr><th>Check</th><th>Result</th></tr>"
        "<tr><td>Smoke test</td><td>Passed</td></tr></table>"
        '<details><summary>Deploy log</summary><div data-bound="end">'
        + "".join(
            f"<p>Line {n}: the deploy copied shard {n} to the new key format.</p>"
            for n in range(60)
        )
        + "</div></details>"
    )
    reply = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(serve.page_dir, root),
            "--text",
            "Here is its log." + "\n\n" + (markup),
        ],
    )
    assert reply.exit_code == 0, reply.output
    page = open_page(browser, url)
    resized(page, 1400, 900)
    card = open_panel_thread(page, root)
    expect(card.get_by_role("cell", name="Passed", exact=True)).to_be_visible()
    disclosure = card.locator(".lf-msg-body summary").filter(has_text="Deploy log")
    disclosure.click()
    expect(card.locator(".lf-msg-body details")).to_have_attribute("open", "")
    disclosure.press("Space")
    expect(card.locator(".lf-msg-body details")).not_to_have_attribute("open", "")
    disclosure.press("Enter")
    log = card.locator(".lf-msg-body [data-lf-bound]")
    expect(log).to_be_visible()
    rendered(page)
    held = threads_agent_replies.scrolled_to_end(log)
    assert held == {"scroller": True, "atEnd": True}, held


@pytest.mark.parametrize("mode", ["closed", "CLOSED"])
def test_a_field_in_a_closed_shadow_root_of_a_reply_keeps_every_letter(
    browser, serve, mode
):
    """A field in a declared shadow root a reply's markup writes closed, in any case as
    HTML allows, keeps every letter typed in it: Leaf sees that focus is in the field,
    and leaves the letters to it rather than taking them as its keys."""
    url = serve(PANEL_PAGE)
    root = panel_comment(serve.page_dir, "Which shade?")
    append_agent_reply(
        serve.page_dir,
        root,
        "Name one:",
        f'<div><template shadowrootmode="{mode}">'
        '<input aria-label="Shade" autocomplete="off"></template></div>',
    )
    page = open_page(browser, url)
    field = open_panel_thread(page, root).get_by_role("textbox", name="Shade")
    field.click()
    page.keyboard.type("awning")
    expect(field).to_have_value("awning")


# The open thread view's user messages and working message in the order they stand, each
# user message by its words.
TRANSCRIPT_ORDER = """view => [...view.querySelectorAll('.lf-msg[data-lf-author=user], .lf-thread-working')]
    .filter((node) => node.checkVisibility())
    .map((node) => node.matches('.lf-thread-working')
        ? 'working'
        : node.querySelector('.lf-msg-text')?.innerText.trim())"""


# The run's height above the user's message: the steps `ids` names, as they show, and
# its face.
def test_a_thread_shows_only_the_agent_s_newest_step_where_it_was_said(browser, serve):
    """Of the agent's steps in a row, a thread shows only the newest, as its working
    message where the step was said, with no disclosure offering the steps before it.
    A message of the user's after it leaves it standing above that message."""
    url = serve(SEATED_QUESTION_PAGE)
    root = panel_comment(serve.page_dir, "Which job comes first?", {"element": "jobs"})
    for text in ("Reading the jobs.", "Comparing the frost dates."):
        thread_model.post_reply(
            serve.page_dir, {"parent": root, "responds": root}, text, ephemeral=True
        )
    append_user_reply(serve.page_dir, root, "And the camera?")
    page = open_page(browser, url)
    resized(page, 390, 900)
    thread = page.locator("#jobs .lf-page-thread")
    face = thread.locator(".lf-thread-working")
    message = thread.locator(".lf-msg[data-lf-author=user]", has_text="And the camera?")
    expect(face).to_have_count(1)
    expect(face).to_contain_text("Comparing the frost dates")
    assert face.bounding_box()["y"] < message.bounding_box()["y"]
    expect(thread.locator(".lf-summary-expand")).to_have_count(0)


def test_an_older_answer_keeps_newer_work_visible_without_its_progress_history(
    browser, serve
):
    """Answering an earlier input hides progress without breaking the thread while
    another input's workflow still runs."""
    url = serve(PANEL_PAGE)
    record_claim(serve.page_dir)
    root = panel_comment(serve.page_dir, "First task")
    newer = append_command(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root,
            "text": "New task",
        },
    )
    progress = thread_model.post_reply(
        serve.page_dir,
        {"responds": newer["id"]},
        "Checking the new task.",
        ephemeral=True,
    )
    answer = append_command(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root,
            "responds": root,
            "text": "First task done.",
        },
    )
    page = open_page(browser, url)
    thread = open_panel_thread(page, root)
    expect(thread.locator(f'.lf-msg[data-lf-event="{answer["id"]}"]')).to_be_visible()
    # The newer input's work still runs, so its working message is live.
    working = thread.locator(".lf-thread-working")
    expect(working).to_contain_text("Checking the new task")
    expect(working).to_have_attribute("data-lf-live", "")
    expect(thread.locator(f'.lf-msg[data-lf-event="{progress["id"]}"]')).to_be_hidden()
    expect(
        thread.get_by_role("button", name=re.compile("progress message"))
    ).to_have_count(0)
    expect(thread.get_by_text("New task", exact=True)).to_be_visible()
