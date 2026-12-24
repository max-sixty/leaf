"""Leaf's turn-end check: the question a turn-end fork is asked, the answer it must give, and
what Leaf writes from that answer and tells the agent at its next step."""

import json
from pathlib import Path

import pytest
from interact_support import append_carried_log_record, claim_page

from leaf.agents import agent_queue as agent_queue_model
from leaf.agents import instructions as instructions_model
from leaf.agents import page_repair as page_repair_model
from leaf.agents import turn_end_check as turn_end_check_model
from leaf.base import sessions as sessions_model
from leaf.base.files import require_revision
from leaf.base.harnesses import claude_code as claude_code_model
from leaf.base.refusals import Refused
from leaf.commands import hooks as hooks_model
from leaf.commands import tasks as tasks_model
from leaf.commands.agent_state import cmd_page_state
from leaf.log import event_log as events_model
from leaf.log.observation_log import read_observations
from leaf.pages import hosting as hosting_model
from leaf.pages import vendoring as vendoring_model
from leaf.records.revisioning import activate_source
from leaf.source.revision_artifact import revision_path


def hook(capsys, event: str, prompt_id: str = "p1") -> str:
    hooks_model.cmd_hook(
        "claude-code",
        {"hook_event_name": event, "session_id": "s1", "prompt_id": prompt_id},
    )
    out = capsys.readouterr().out
    return json.loads(out)["hookSpecificOutput"]["additionalContext"] if out else ""


def asked() -> dict:
    """The turn-end check's question as the hooks module gets it at a turn's end
    (`hooks.cmd_fork`), with the turn its fork reads (`turn_end_check.basis`)."""
    answer = hooks_model.cmd_fork({"session_id": "s1", "turn_end": True})
    assert answer is not None
    [check] = answer["do"]
    return {
        "prompt": check["request"]["prompt"],
        "basis": turn_end_check_model.basis("s1"),
    }


def reply(page, *titles: str, passage: str = "", again: str = "", choice="") -> str:
    return json.dumps(
        {
            "asks": [
                {
                    "page": str(page),
                    "title": title,
                    "text": f"{title}: which would you like?"
                    + (f"\n\n{choice}" if choice else ""),
                    "passage": passage,
                    "again": again,
                    "quote": title,
                }
                for title in titles
            ],
            "findings": [],
        }
    )


def take_answer(
    session: str, text: str, asked: dict | None, run: dict | None = None
) -> dict:
    """What Leaf wrote, changed and told from the fork's answer `text`, as the hooks
    module carries it: the completion writing the asks' threads (`turn_end_check.writer`)
    reported to `turn_end_check.written`, each thread the fork's title and notes for its ask,
    which `reply` words as a message."""
    applied = turn_end_check_model.take_answer(session, text, asked, run)
    for step in applied.get("do", []):
        if step["do"] != "complete":
            continue
        threads = [
            {"ask": number, "title": ask["title"], "text": ask["text"]}
            for number, ask in enumerate(step["basis"]["answer"]["asks"], 1)
        ]
        applied = turn_end_check_model.written(
            session, {"basis": step["basis"], "text": in_writers_form(threads)}
        )
    return applied


def in_writers_form(threads: list[dict]) -> str:
    """The writer's reply holding `threads`, as `turn_end_check.writer` asks for it."""
    return "\n\n".join(f"=== {t['ask']}: {t['title']}\n{t['text']}" for t in threads)


def caches(group: str = "cache") -> str:
    """A choice of the two answers the agent's reply offered, the first one it
    advised, as `threads.md` ("Ask for a pick") writes one, under ids new to the
    page."""
    return (
        f'<lf-options id="{group}">\n'
        f'<lf-option id="{group}-lru" label="Use the LRU cache" recommended><strong>Use the LRU cache</strong> '
        "81% hits</lf-option>\n"
        f'<lf-option id="{group}-ttl" label="Use the TTL cache"><strong>Use the TTL cache</strong></lf-option>\n'
        "</lf-options>"
    )


def test_the_check_asks_what_the_reply_left_and_the_next_step_hears_it(claimed, capsys):
    """Each ask the fork names opens a thread of its own on the page, the agent's
    message asking the whole question with nothing marking the fork, and lands in
    Questions until the user answers; the next tool boundary tells the agent each one
    and its words, once. A question the agent withdrew is shown to the next fork as
    settled, with its id, which is how the fork knows not to word it anew; an ask the
    fork makes under the same title is still asked, as a new question."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    assert str(page) in question["prompt"]
    assert (
        "Questions, what the page lists as waiting on the user:\n(none)"
        in question["prompt"]
    )

    # A thread the agent opened to tell rather than ask holds no ask, whatever its
    # title.
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "revision": 1,
            "title": "The retry limit",
            "text": "The suite retries each flaky test.",
        },
    )
    wrote = take_answer(
        "s1", reply(page, "The retry limit", "A PR for this branch"), question["basis"]
    )["wrote"]
    assert [
        (record["kind"], record["title"], record["text"], record["question"])
        for record in wrote
    ] == [
        ("comment", "The retry limit", "The retry limit: which would you like?", True),
        (
            "comment",
            "A PR for this branch",
            "A PR for this branch: which would you like?",
            True,
        ),
    ]
    assert {(record["author"], record["session"]) for record in wrote} == {
        ("agent", "s1")
    }
    assert not any("anchor" in record or "by" in record for record in wrote)
    questions = cmd_page_state(claimed)["work_lists"]["questions"]
    assert [row["id"] for row in questions] == [
        f"message:{record['id']}" for record in wrote
    ]

    context = hook(capsys, "PostToolBatch")
    assert (
        f'Leaf\'s turn-end check asked the user "The retry limit" in Questions, in a new '
        f"thread on {page} as a whole," in context
    )
    assert "> The retry limit: which would you like?" in context
    assert f"leaf thread resolve {page} {wrote[1]['id']}" in context
    assert hook(capsys, "PostToolBatch") == ""

    # The agent, keeping its say over the record, withdraws one as not the user's.
    append_carried_log_record(
        claimed,
        {
            "kind": "resolve",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "thread": wrote[1]["id"],
        },
    )
    question = asked()
    assert (
        f'- message:{wrote[1]["id"]}, in "A PR for this branch", closed by the agent: '
        "A PR for this branch: which would you like?" in question["prompt"]
    )
    [asked_anew] = take_answer(
        "s1", reply(page, "A PR for this branch"), question["basis"]
    )["wrote"]
    assert asked_anew["title"] == "A PR for this branch"


def test_a_question_asked_again_reopens_its_thread_under_its_id(claimed, capsys):
    """The user closed a question's thread without replying, and the agent asks it
    again in chat, as when the step they took didn't work. The next fork sees the
    closed question with its id, and an ask naming that id asks it again in its
    thread as the agent's message, which reopens the thread and puts the question
    back in Questions under its own id, standing on the new message. An id Leaf can't
    ask again leaves the ask a thread of its own."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    first = take_answer("s1", reply(page, "Reloading the plugin"), asked()["basis"])[
        "wrote"
    ][0]
    question = f"message:{first['id']}"
    append_carried_log_record(
        claimed, {"kind": "resolve", "author": "user", "thread": first["id"]}
    )
    hook(capsys, "PostToolBatch")

    basis = asked()
    assert (
        f'- {question}, in "Reloading the plugin", closed by the user: '
        "Reloading the plugin: which would you like?" in basis["prompt"]
    )
    again = take_answer(
        "s1",
        reply(page, "Reloading the plugin in the other session", again=question),
        basis["basis"],
    )["wrote"]
    assert [(r["kind"], r["parent"], r["question"]) for r in again] == [
        ("reply", first["id"], [question])
    ]
    state = cmd_page_state(claimed)
    assert {t["id"]: t["resolved"] for t in state["threads"]}[first["id"]] is None
    assert [(row["id"], row["also"]) for row in state["work_lists"]["questions"]] == [
        (question, [])
    ]
    [record] = [o for o in state["questions"] if o["id"] == question]
    assert (record["message"], record["next_actor"]) == (again[0]["id"], "user")
    # The next fork reads it in Questions in the words it is asked in now.
    assert (
        '- a reply to the agent\'s message in "Reloading the plugin": Reloading the '
        "plugin in the other session: which would you like?" in asked()["prompt"]
    )
    context = hook(capsys, "PostToolBatch")
    assert (
        f"Questions again, as {question}, with your message {again[0]['id']} in its "
        f"thread on {page}," in context
    )
    assert f"leaf thread resolve {page} {again[0]['id']}" in context

    elsewhere = take_answer(
        "s1", reply(page, "The retry limit", again="message:nowhere"), basis["basis"]
    )["wrote"]
    assert [(r["kind"], r["title"]) for r in elsewhere] == [
        ("comment", "The retry limit")
    ]


def test_an_ask_about_a_passage_quotes_it_and_says_where_the_files_miss(
    claimed, capsys
):
    """An ask about one passage opens its thread quoting the page's words the fork
    names, as `thread create --quote` would, and is asked whether or not the page's
    files hold them. The agent hears what Leaf noted of words its reading of the files
    doesn't find once, which the page shows in Threads unless it draws them once."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    basis = asked()["basis"]
    answer = json.loads(reply(page, "Where the cutoff lives", "The retry budget"))
    answer["asks"][0]["passage"] = "The cutoff lives in"
    answer["asks"][1]["passage"] = "the retry budget"
    wrote = take_answer("s1", json.dumps(answer), basis)["wrote"]
    assert [record["anchor"]["quote"] for record in wrote] == [
        "The cutoff lives in",
        "the retry budget",
    ]
    assert all(record["question"] for record in wrote)
    context = hook(capsys, "PostToolBatch")
    assert f'in a new thread quoting "The cutoff lives in" in {page},' in context
    assert f'in a new thread quoting "the retry budget" in {page},' in context
    assert context.count("Leaf's reading of the page's files finds") == 1
    assert "finds 'the retry budget' nowhere" in context


def test_an_ask_quoting_a_sentence_round_a_gloss_from_the_fork_s_text_places(
    claimed, capsys
):
    """The fork reads a gloss's explanation on a line of its own, apart from the
    sentence it sits in, so the sentence's words it quotes are words the page says
    with the explanation shut, and the ask's thread stands on them."""
    source = claimed / "index.html"
    source.write_text(
        source.read_text().replace(
            "</main>",
            '<p id="scope">A scoped <lf-gloss>static analysis<span popover>CallDiff '
            "is syntax-derived.</span></lf-gloss> of the orchestration file.</p></main>",
        )
    )
    activate_source(claimed)
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    lines = question["prompt"].splitlines()
    at = lines.index("CallDiff is syntax-derived.")
    assert lines[at - 1 : at + 2 : 2] == [
        "A scoped static analysis",
        "of the orchestration file.",
    ]
    answer = json.loads(reply(page, "How static is it"))
    answer["asks"][0]["passage"] = lines[at - 1]
    [record] = take_answer("s1", json.dumps(answer), question["basis"])["wrote"]
    assert record["anchor"]["element"] == "scope"
    assert "Leaf's reading of the page's files finds" not in hook(
        capsys, "PostToolBatch"
    )


def test_an_ask_with_listable_answers_is_a_choice_the_user_presses(claimed, capsys):
    """Where the fork's message holds a choice of the answers the agent's reply
    offered, as `threads.md` has the agent ask ("Ask for a pick"), Leaf posts it as
    the agent's command would, so the choice draws and asks in place of a
    question: it waits on the user in Questions until they pick, and a reply in words
    doesn't answer it. The agent hears the choice it now owns, and the next fork sees
    it in Questions."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    basis = asked()["basis"]
    [record] = take_answer("s1", reply(page, "LRU or TTL", choice=caches()), basis)[
        "wrote"
    ]
    assert (record["kind"], record["title"]) == ("comment", "LRU or TTL")
    assert "question" not in record

    def choice() -> dict:
        [question] = [
            o
            for o in cmd_page_state(claimed)["questions"]
            if o["message"] == record["id"]
        ]
        return question

    asking = choice()
    assert (asking["source"], asking["next_actor"]) == (
        {"kind": "widget", "id": "cache", "tag": "lf-options"},
        "user",
    )
    assert [
        row["id"] for row in cmd_page_state(claimed)["work_lists"]["questions"]
    ] == [asking["id"]]

    context = hook(capsys, "PostToolBatch")
    assert (
        f'Leaf\'s turn-end check asked the user "LRU or TTL" in Questions, in a new thread '
        f"on {page} as a whole, opened by your message {record['id']}:\n> LRU or TTL: "
        'which would you like?\n> \n> <lf-options id="cache">\n'
    ) in context
    assert "the user's answer in its widget reaches you as any answer does" in context
    assert (
        '\n- decision in the agent\'s message in "LRU or TTL": LRU or TTL: which '
        'would you like? <lf-options id="cache">' in asked()["prompt"]
    )

    append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "user",
            "parent": record["id"],
            "text": "Before I pick, how stale can a result get?",
        },
    )
    assert choice()["state"] == "waiting"


def test_a_choice_leaf_refuses_is_handed_to_the_agent(claimed, capsys):
    """A choice whose HTML Leaf refuses, here for an id the page's first choice
    already took, isn't asked: the fork has no next attempt, so the agent hears the
    message and why, and asks it itself."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    basis = asked()["basis"]
    take_answer("s1", reply(page, "LRU or TTL", choice=caches()), basis)
    hook(capsys, "PostToolBatch")
    answer = reply(page, "The cache's size", choice=caches())
    assert take_answer("s1", answer, basis)["wrote"] == []
    context = hook(capsys, "PostToolBatch")
    assert (
        "Leaf's turn-end check would have asked the user \"The cache's size\""
        in context
    )
    assert '<lf-options id="cache">' in context
    assert "cache" in context.split("It refused the message, so nothing was asked")[1]


def test_a_question_asked_again_with_listable_answers_is_a_choice_in_its_thread(
    claimed, capsys
):
    """A clarifying reply answered a question asked in words, the user closed its
    thread once the agent answered them, and the agent asks the question again in
    chat with answers it can list. Leaf asks it in its thread with a choice, which
    reopens the thread, rather than in words under its id."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    first = take_answer("s1", reply(page, "LRU or TTL"), asked()["basis"])["wrote"][0]
    asked_back = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "user",
            "parent": first["id"],
            "text": "How stale can a result get?",
        },
    )
    append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "parent": first["id"],
            "responds": asked_back["id"],
            "text": "Up to 41 minutes with LRU, five with TTL.",
        },
    )
    append_carried_log_record(
        claimed, {"kind": "resolve", "author": "user", "thread": first["id"]}
    )
    hook(capsys, "PostToolBatch")
    question = f"message:{first['id']}"
    [again] = take_answer(
        "s1",
        reply(page, "LRU or TTL", again=question, choice=caches()),
        asked()["basis"],
    )["wrote"]
    assert (again["kind"], again["parent"]) == ("reply", first["id"])
    assert "question" not in again
    state = cmd_page_state(claimed, include_finished=True)
    assert {t["id"]: t["resolved"] for t in state["threads"]}[first["id"]] is None
    records = {o["message"]: o for o in state["questions"]}
    assert records[first["id"]]["answered"]
    assert (records[again["id"]]["source"]["kind"], records[again["id"]]["state"]) == (
        "widget",
        "waiting",
    )
    assert (
        f"Questions again, with your message {again['id']} in the thread of {question} "
        f"on {page}, which reopens the thread if it was closed:"
    ) in hook(capsys, "PostToolBatch")


def test_a_choice_the_user_answered_with_a_question_stays_asked(claimed, capsys):
    """The user answers a choice with a question of their own, which hands the
    choice to the agent until it answers them, so Questions lists nothing. The next fork
    sees the choice as still open, which keeps it from asking the choice again when
    the agent restates it in chat. An ask that names the choice anyway posts nothing:
    the agent hears that the thread waits on its reply. The user's question is
    theirs, not one the page asked them, so the fork never sees it among the
    questions it may ask again."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    [first] = take_answer(
        "s1", reply(page, "LRU or TTL", choice=caches()), asked()["basis"]
    )["wrote"]
    asked_back = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "user",
            "parent": first["id"],
            "text": "How stale can a result get?",
        },
    )
    hook(capsys, "PostToolBatch")
    prompt = asked()["prompt"]
    assert "Questions, what the page lists as waiting on the user:\n(none)" in prompt
    assert (
        "ask none of these again:\n- decision in the agent's message in \"LRU or "
        'TTL": LRU or TTL: which would you like?' in prompt
    )
    answer = reply(
        page, "LRU or TTL", again=f"message:{first['id']}", choice=caches("again")
    )
    assert take_answer("s1", answer, asked()["basis"])["wrote"] == []
    context = hook(capsys, "PostToolBatch")
    assert (
        f"in the thread of message:{first['id']} on {page}, but that thread waits on "
        "your reply" in context
    )
    assert "leaf thread reply" in context

    append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "parent": first["id"],
            "responds": asked_back["id"],
            "text": "Up to 41 minutes with LRU, five with TTL.",
        },
    )
    prompt = asked()["prompt"]
    assert (
        "Questions, what the page lists as waiting on the user:\n- decision in the "
        'agent\'s message in "LRU or TTL"' in prompt
    )
    assert "ask none of these again" not in prompt
    assert asked_back["id"] not in prompt


@pytest.mark.parametrize("words", [False, True], ids=["choice", "words"])
def test_a_choice_the_user_closed_is_asked_again_in_its_thread(claimed, capsys, words):
    """The user closed a choice's thread without picking, and the agent asks it
    again in chat. The next fork sees the choice with the id that names it, and an ask
    naming that id asks it again in its thread, reopening it, rather than a title
    check dropping it: as a choice where the fork writes one, and otherwise in words,
    as a new question."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    [first] = take_answer(
        "s1", reply(page, "LRU or TTL", choice=caches()), asked()["basis"]
    )["wrote"]
    append_carried_log_record(
        claimed, {"kind": "resolve", "author": "user", "thread": first["id"]}
    )
    hook(capsys, "PostToolBatch")
    basis = asked()
    question = f"message:{first['id']}"
    assert (
        f'- {question}, in "LRU or TTL", closed by the user: LRU or TTL: which would '
        "you like?" in basis["prompt"]
    )
    choice = "" if words else caches("cache-again")
    [again] = take_answer(
        "s1",
        reply(page, "LRU or TTL", again=question, choice=choice),
        basis["basis"],
    )["wrote"]
    assert (again["kind"], again["parent"]) == ("reply", first["id"])
    assert again.get("question") is (True if words else None)
    state = cmd_page_state(claimed)
    assert {t["id"]: t["resolved"] for t in state["threads"]}[first["id"]] is None
    [record] = [o for o in state["questions"] if o["message"] == again["id"]]
    assert (record["state"], record["next_actor"]) == ("waiting", "user")
    # The agent hears the id the question now stands under: the reply's own where it
    # asks the choice's question anew in words.
    assert (
        f"Questions again, as {record['id']}, with your message {again['id']} in its "
        if words
        else f"Questions again, with your message {again['id']} in the thread of {question} "
    ) in hook(capsys, "PostToolBatch")
    assert not words or record["id"] == f"message:{again['id']}"


def test_a_closed_choice_asked_again_with_html_leaf_refuses_is_handed_to_the_agent(
    claimed, capsys
):
    """The fork asks a closed choice again under its title, with a choice whose HTML
    Leaf refuses, here for the id the first choice took. Leaf asks nothing in its
    thread, and the agent hears the message and why."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    [first] = take_answer(
        "s1", reply(page, "LRU or TTL", choice=caches()), asked()["basis"]
    )["wrote"]
    append_carried_log_record(
        claimed, {"kind": "resolve", "author": "user", "thread": first["id"]}
    )
    hook(capsys, "PostToolBatch")
    answer = reply(page, "LRU or TTL", again=f"message:{first['id']}", choice=caches())
    assert take_answer("s1", answer, asked()["basis"])["wrote"] == []
    assert "It refused the message, so nothing was asked" in hook(
        capsys, "PostToolBatch"
    )


def test_an_ask_again_naming_a_message_that_asks_nothing_opens_its_own_thread(
    claimed, capsys
):
    """An ask naming, as the question it asks again, the agent's answer in a thread
    the user opened, which asks nothing, can't be asked there, whether it holds a
    choice or not, so it opens a thread of its own rather than joining that one."""
    page = claimed.resolve()
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    comment = append_carried_log_record(
        claimed, {"kind": "comment", "author": "user", "text": "Why 50,000 entries?"}
    )
    answer = append_carried_log_record(
        claimed,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "parent": comment["id"],
            "responds": comment["id"],
            "text": "It fits the 2 GB the search hosts spare.",
        },
    )
    hook(capsys, "PostToolBatch")
    basis = asked()["basis"]
    for title, choice in (("LRU or TTL", caches()), ("The cache's size", "")):
        [record] = take_answer(
            "s1",
            reply(page, title, again=f"message:{answer['id']}", choice=choice),
            basis,
        )["wrote"]
        assert (record["kind"], record["title"]) == ("comment", title)


def test_a_widget_in_a_message_reads_as_its_own_question(claimed, capsys):
    """The next fork reads a widget asking in a thread message by the question the
    widget itself asks, and by the message's words only where it asks none, as a
    choice beneath the question its message asks."""
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    append_carried_log_record(
        claimed,
        {
            "kind": "comment",
            "author": "agent",
            "agent": "Claude",
            "session": "s1",
            "revision": 1,
            "title": "Next steps",
            "text": "The benchmark is complete. Please answer below.\n\n"
            '<lf-group id="ask-cache" label="Which cache should we use?">\n<h3 id="ask-cache-h">Which cache should we use?</h3>\n'
            '<lf-options id="cache"><lf-option id="lru">LRU</lf-option>'
            '<lf-option id="ttl">TTL</lf-option></lf-options>\n</lf-group>',
        },
    )
    assert (
        '\n- decision in the agent\'s message in "Next steps": Which cache should we '
        "use?\n" in asked()["prompt"]
    )


def test_the_fork_is_asked_the_skills_account_of_the_check(claimed, capsys):
    """The fork reads the check as the skill ships it, the agent's guidance for
    asking as the agent reads it, then each page's facts, among
    them each item the agent has started with its line, which tells the fork what the
    page shows under way, and its other open tasks with what each waits on, such as a
    file the user said they'd bring on Monday."""
    hook(capsys, "UserPromptSubmit")
    own_task = tasks_model.cmd_create(claimed, "page", "Revise the plan")
    tasks_model.cmd_status(claimed, own_task["id"], "running", "revising the plan")
    held = tasks_model.cmd_create(
        claimed,
        "page",
        "Move the seating chart",
        status="on_hold",
        text="the plan file, on Monday",
    )
    prompt = asked()["prompt"]
    assert turn_end_check_model.REFERENCE.read_text().strip() in prompt
    # What it asks follows the guidance the agent reads, each paragraph sent whole.
    rule, *rest = instructions_model.guidance(turn_end_check_model.GUIDANCE)
    assert rule.startswith(
        "The user's **Questions** list holds everything waiting on them"
    )
    assert rule.endswith("doesn't belong there.")
    assert f"## Leaf's guidance for asking\n\n{rule}\n\n" in prompt
    assert all(paragraph in prompt for paragraph in rest)
    # How a message reads is the writer's to follow, not the fork's.
    assert not any(
        paragraph in prompt
        for paragraph in instructions_model.guidance(turn_end_check_model.WRITING)
        if paragraph not in rest
    )
    assert (
        "Started items, which the page shows as under way, each with its line:\n"
        f'- {own_task["id"]}, the agent\'s task "Revise the plan": "revising the plan"\n'
        "The agent's other open tasks, which the page lists in Tasks:\n"
        f'- {held["id"]}, "Move the seating chart", on hold for: the plan file, on Monday\n'
    ) in prompt
    assert "each title short plain text" in prompt


def test_each_ask_is_written_from_the_forks_notes_by_the_agents_guidance():
    """The writer reads the agent's guidance for how a message reads, each paragraph
    with the example after it, which shows the markup it asks for, as the advised
    option's `recommended`, since the writer can't open the reference. It sees each
    ask's title, the fork's notes and the passage, and neither the conversation nor
    the page, so it is told to say only what the notes say."""
    ask = {
        "page": "/p",
        "title": "The cache",
        "text": "Which cache? LRU or TTL. The agent's advice: 'LRU, at 81% hits.'",
        "passage": "Cache choice",
        "again": "",
        "quote": "LRU or TTL?",
    }
    answer = {"asks": [ask], "findings": []}
    step = turn_end_check_model.writer(
        answer, {"turn": 3, "opened": "t"}, {"elapsedMs": 9}
    )
    assert step["do"] == "complete"
    assert step["basis"] == {
        "kind": "ask",
        "turn": 3,
        "opened": "t",
        "answer": answer,
        "run": {"elapsedMs": 9},
    }
    system, request = step["request"]["system"], step["request"]
    assert system.startswith(turn_end_check_model.WRITER)
    assert "say only what the notes say" in system
    rules = instructions_model.guidance(turn_end_check_model.WRITING)
    assert all(paragraph in system for paragraph in rules)
    (choice,) = (each for each in rules if each.startswith("When a message asks"))
    assert choice.endswith("</lf-options>\nEOF\n```")
    assert 'label="Keep the account store" recommended>' in choice
    assert request["prompt"].startswith(
        "## Ask 1\n\nWorking title: The cache\n\nThe page passage it stands on: "
        "Cache choice\n\nNotes from the session:\n" + ask["text"]
    )
    assert "`=== <number>: <title>`" in request["prompt"]


def test_the_writer_titles_the_thread(claimed, capsys):
    """The writer titles each thread as the agent's guidance has the agent title one, in
    place of the fork's working title, and its message is posted as it wrote it, quotes
    and apostrophes in an option's attributes included."""
    hook(capsys, "UserPromptSubmit")
    [step] = turn_end_check_model.take_answer(
        "s1", reply(claimed.resolve(), "Merging #812"), asked()["basis"]
    )["do"]
    thread = {
        "ask": 1,
        "title": "Merging #812, the LRU result cache",
        "text": 'Merge "it"?\n\n<lf-options id="merge">\n<lf-option id="merge-hold" '
        'label="Don\'t merge yet">Hold it.</lf-option>\n</lf-options>',
    }
    [record] = turn_end_check_model.written(
        "s1", {"basis": step["basis"], "text": in_writers_form([thread])}
    )["wrote"]
    assert (record["title"], record["text"]) == (thread["title"], thread["text"])


def test_each_thread_lands_on_the_ask_it_names(claimed, capsys):
    """The writer names each thread's ask, so a thread written out of order still
    lands on its own ask's passage, and an ask two threads name reaches the agent as
    one it owes rather than taking either."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    answer = json.loads(reply(page, "LRU or TTL", "Merging #812", "Reloading"))
    answer["asks"][1]["passage"] = "Ship dark."
    [step] = turn_end_check_model.take_answer(
        "s1", json.dumps(answer), asked()["basis"]
    )["do"]
    threads = [
        {"ask": 2, "title": "Merging #812, the cache", "text": "Merge #812?"},
        {"ask": 1, "title": "LRU or TTL", "text": "LRU or TTL?"},
        {"ask": 3, "title": "Reloading the plugin", "text": "Reload it?"},
        {"ask": 3, "title": "Rollout day", "text": "Which day?"},
    ]
    done = turn_end_check_model.written(
        "s1", {"basis": step["basis"], "text": in_writers_form(threads)}
    )
    first, second = done["wrote"]
    assert (first["text"], second["text"]) == ("LRU or TTL?", "Merge #812?")
    assert second["anchor"]["quote"] == "Ship dark." and "anchor" not in first
    assert "Reloading: which would you like?" in done["told"][-1]
    assert "the writer wrote no thread for it" in done["told"][-1]


def test_a_checks_lines_wait_for_its_asks_threads(claimed, capsys):
    """An answer with an ask and a finding applies once the ask's thread is written,
    so both lines go out together, as one answer's."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    answer = json.loads(reply(page, "LRU or TTL"))
    answer["findings"] = [
        {
            "kind": "unshown",
            "page": str(page),
            "summary": "The benchmark job runs, and no page shows it.",
            "quote": "I started the benchmark",
            "edit": None,
        }
    ]
    applied = turn_end_check_model.take_answer(
        "s1", json.dumps(answer), question["basis"]
    )
    [step] = applied["do"]
    assert (applied["told"], agent_queue_model.queued("s1")) == ([], [])
    threads = [{"ask": 1, "title": "LRU or TTL", "text": "LRU or TTL?"}]
    done = turn_end_check_model.written(
        "s1", {"basis": step["basis"], "text": in_writers_form(threads)}
    )
    [record] = done["wrote"]
    [questions] = cmd_page_state(claimed)["work_lists"]["questions"]
    assert questions["id"] == f"message:{record['id']}"
    asked_line, found_line = done["told"]
    assert "Leaf's turn-end check asked the user" in asked_line
    assert agent_queue_model.queued("s1") == [asked_line, found_line]


def test_an_ask_whose_message_isnt_written_reaches_the_agent(claimed, capsys):
    """A writer that gives no reply Leaf can read, as from a failed call or a reply
    with no thread, asks nothing: the agent hears the fork's notes and why, so it asks
    the user itself, and the answer's findings still apply. The
    module's report after Leaf's own step failed applies nothing, since that step
    may have applied part of the answer already."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    answer = json.loads(reply(page, "LRU or TTL"))
    answer["findings"] = [
        {
            "kind": "unshown",
            "page": str(page),
            "summary": "The benchmark job runs, and no page shows it.",
            "quote": "I started the benchmark",
            "edit": None,
        }
    ]
    [step] = turn_end_check_model.take_answer(
        "s1", json.dumps(answer), question["basis"]
    )["do"]
    retold = {"failed": "Leaf's step failed: boom", "step_failed": True}
    skipped = turn_end_check_model.written("s1", {"basis": step["basis"], **retold})
    assert (skipped["wrote"], skipped["told"], agent_queue_model.queued("s1")) == (
        [],
        [],
        [],
    )
    [note] = read_observations(claimed, types=("turn_end_check",))
    assert note["failed"] == (
        "Leaf applied nothing from this report: Leaf's step failed: boom"
    )
    assert "writer" in note
    for report, why in [
        ({"failed": "api-error"}, "the writer gave no reply: api-error"),
        ({"text": "I can't write that."}, "the writer wrote no thread for it"),
    ]:
        done = turn_end_check_model.written("s1", {"basis": step["basis"], **report})
        assert done["wrote"] == []
        unasked, found = done["told"]
        assert (
            'Leaf\'s turn-end check would have asked the user "LRU or TTL" in Questions on'
            in unasked
        )
        assert "from these notes" in unasked and why in unasked
        assert "> LRU or TTL: which would you like?" in unasked
        assert "The benchmark job runs, and no page shows it." in found
        assert cmd_page_state(claimed)["work_lists"]["questions"] == []
        assert agent_queue_model.queued("s1")[-2:] == [unasked, found]


def test_a_message_written_after_another_turn_opened_asks_nothing(claimed, capsys):
    """The writer reports after the fork, so a turn the user opened meanwhile drops
    its ask, as a turn opened before the fork's answer does: that turn's agent has
    the newer reading."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    [step] = turn_end_check_model.take_answer(
        "s1", reply(page, "LRU or TTL"), question["basis"]
    )["do"]
    hook(capsys, "UserPromptSubmit", prompt_id="p2")
    threads = [{"ask": 1, "title": "LRU or TTL", "text": "LRU or TTL?"}]
    done = turn_end_check_model.written(
        "s1", {"basis": step["basis"], "text": in_writers_form(threads)}
    )
    assert (done["wrote"], done["told"]) == ([], [])
    [note] = read_observations(claimed, types=("turn_end_check",))
    assert note["dropped"] == "another turn opened since the fork was made"


def test_a_finding_reaches_the_agent_whatever_turn_opened_since(claimed, capsys):
    """A finding only the agent can act on reaches it at its next step with the
    fork's summary, the turn the fork read and the words the finding rests on. It
    still reaches the agent once another turn has opened, since the agent judges
    whether it holds, but Leaf then writes nothing: the asks beside it are dropped,
    and its fix isn't made, since that turn's agent may be editing the page."""
    page = claimed.resolve()
    source = (claimed / "index.html").read_text()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    hook(capsys, "UserPromptSubmit", "p2")
    before = len(events_model.read_events(claimed))
    answer = json.loads(reply(page, "Pick one?"))
    answer["findings"] = [
        {
            "kind": "stale",
            "page": str(page),
            "summary": "The lede still gives the old cutoff of 30 days.",
            "quote": "Let's make the cutoff 14 days.",
            "edit": {"words": "Ship dark.", "replacement": "Ship behind a flag."},
        }
    ]
    done = take_answer("s1", json.dumps(answer), question["basis"])
    assert done["wrote"] == [] and done["changed"] == [] and "dropped" in done
    assert len(events_model.read_events(claimed)) == before
    assert (claimed / "index.html").read_text() == source
    context = hook(capsys, "PostToolBatch")
    assert (
        "read a turn before the user's latest message and found the page holding what "
        "no longer fits the work on "
        f"{page}: The lede still gives the old cutoff of 30 days." in context
    )
    assert "(session s1):\n> Let's make the cutoff 14 days." in context
    assert "Leaf changed nothing for this" in context
    assert "Pick one?" not in context


def test_nothing_the_check_finds_wakes_the_agent(
    claimed, interactive, capsys, monkeypatch
):
    """Leaf's upkeep of the page waits for the agent's next step: a finding only the
    agent can act on is queued as an ask Leaf wrote is, and neither wakes an idle
    session nor nudges one no watch follows."""
    nudged = []
    monkeypatch.setattr(
        claude_code_model.ClaudeCodeHarness,
        "nudge",
        lambda harness, line, **_kw: nudged.append(line()) or True,
    )
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    question = asked()
    sessions_model.close_session_turn("s1")
    answer = json.loads(reply(page, "Pick one?"))
    answer["findings"] = [
        {
            "kind": "unshown",
            "page": str(page),
            "summary": "The backfill runs, and no page shows it.",
            "quote": "Started the backfill in the background.",
        }
    ]
    done = take_answer("s1", json.dumps(answer), question["basis"])
    assert agent_queue_model.queued("s1") == done["told"]
    assert len(done["told"]) == 2
    assert nudged == []
    hook(capsys, "UserPromptSubmit", "p2")
    assert agent_queue_model.queued("s1") == []


def _stale(page, words: str, replacement: str) -> str:
    return json.dumps(
        {
            "asks": [],
            "findings": [
                {
                    "kind": "stale",
                    "page": str(page),
                    "summary": "The plan has moved on.",
                    "quote": "Let's change the plan.",
                    "edit": {"words": words, "replacement": replacement},
                }
            ],
        }
    )


def _reads(page_dir) -> str:
    """The page's words as the user reads them."""
    events = events_model.read_events(page_dir)
    reading = page_repair_model.reading(page_dir, events, require_revision(page_dir))
    return reading.passages().text


def _fixed(capsys, page_dir, words: str, replacement: str) -> dict:
    """What Leaf changed for a stale finding whose fix is `words` → `replacement`,
    asked at the end of the turn it answers, with the page activated as its server
    activates it."""
    activate_source(page_dir)
    hook(capsys, "UserPromptSubmit")
    question = asked()
    return take_answer(
        "s1", _stale(page_dir.resolve(), words, replacement), question["basis"]
    )


@pytest.mark.parametrize(
    ("words", "replacement", "old", "new", "shown"),
    [
        (
            "Ship dark.",
            "Ship behind a flag.",
            "dark.",
            "behind a flag.",
            "Flag first Ship behind a flag.",
        ),
        # The quote crosses a link and a code span; the word that changes doesn't.
        (
            "The cutoff lives in jobs/backfill.py:88.",
            "The cutoff now lives in jobs/backfill.py:88.",
            "lives",
            "now lives",
            "The cutoff now lives in jobs/backfill.py:88.",
        ),
    ],
)
def test_the_fork_fixes_a_few_stale_words_and_tells_the_agent(
    claimed, capsys, words, replacement, old, new, shown
):
    """The fork reads the page as the user does, a block to a line, and where a few
    of its words have gone stale, Leaf swaps in the fork's words, activates the page
    and tells the agent the old and new words, so the agent can change them back."""
    page = claimed.resolve()
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    question = asked()
    assert (
        "What the page says now, as the user reads it, one block per line:\n"
        "Plan\nThe cutoff lives in jobs/backfill.py:88.\n"
    ) in question["prompt"]
    done = take_answer("s1", _stale(page, words, replacement), question["basis"])
    assert done["changed"] == [{"page": str(page), "old": old, "new": new}]
    assert done["wrote"] == []
    assert shown in _reads(claimed)
    assert (
        f'Leaf\'s turn-end check changed "{old}" to "{new}" in {page}/index.html '
        "and activated it " in hook(capsys, "PostToolBatch")
    )


MOVED = "The cutoff now lives in jobs/cutoff.py:12, moved there in #881."


def _unfixed(page, edit: dict | None = None) -> str:
    """The fork's answer naming one stale passage with no few-word fix, or with
    `edit`."""
    finding = {
        "kind": "stale",
        "page": str(page),
        "summary": MOVED,
        "quote": "The cutoff is in jobs/cutoff.py now.",
        "edit": edit,
    }
    return json.dumps({"asks": [], "findings": [finding]})


def test_a_repair_fork_tells_the_agent_the_words_it_changed(claimed, capsys):
    """A stale passage Leaf has no few-word fix for starts the page's repair fork, a
    fork of the conversation kept to the page's source and companions, with the
    passage as the check found it. Once it ends, Leaf activates what it saved and
    tells the agent, at its next step and without waking it, the words the page now
    reads differently, read from the page rather than the repair fork's account, with
    what the repair fork says it left undone."""
    page = claimed.resolve()
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    question = asked()
    applied = turn_end_check_model.take_answer("s1", _unfixed(page), question["basis"])
    assert (applied["told"], applied["changed"]) == ([], [])
    [step] = applied["do"]
    assert step["do"] == "spawn-fork"
    assert MOVED in step["request"]["prompt"]

    source = claimed / "index.html"
    source.write_text(
        source.read_text().replace(
            "jobs/backfill.py:88</code></a>.",
            "jobs/cutoff.py:12</code></a>, since #881.",
        )
    )
    undone = "The link still points at backfill.py."
    answer = json.dumps({"undone": undone})
    report = {"done": step["id"], "basis": step["basis"], "answer": answer}
    done = turn_end_check_model.repaired("s1", report)
    assert done["changed"] == [
        {"old": "jobs/backfill.py:88.", "new": "jobs/cutoff.py:12, since #881."}
    ]
    assert "The cutoff lives in jobs/cutoff.py:12, since #881." in _reads(claimed)
    assert done["told"] == [
        f'Leaf\'s turn-end check changed "jobs/backfill.py:88." to '
        f'"jobs/cutoff.py:12, since #881." in {page}/index.html and activated it '
        f"({MOVED.rstrip('.')}). Revert or edit it if wrong, and carry it into any "
        f"file you build this page from.\nThe repair left this undone: {undone}"
    ]
    assert done["told"][0] in hook(capsys, "PostToolBatch")
    [noted] = read_observations(claimed, types=("page_repair",))
    assert (noted["run"], noted["outcome"]) == (step["id"], "changed")


def test_a_repair_that_changes_nothing_tells_the_agent_why(claimed, capsys):
    """A repair that changes none of the page's words, as where the repair fork
    leaves the fix to the agent, and one a turn opened since the fork read the
    conversation each reach the agent as the finding, with why, for it to act on at
    its next step. A repair whose report Leaf fails to apply tells the agent the
    revision to compare the page with."""
    page = claimed.resolve()
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    question = asked()
    [step] = turn_end_check_model.take_answer("s1", _unfixed(page), question["basis"])[
        "do"
    ]
    users_call = "Which cutoff the page leads with is the user's call."
    for report, why in [
        (
            {"answer": json.dumps({"undone": users_call})},
            f"The repair fork changed none of the page's words: {users_call}",
        ),
        (
            {"answer": "I changed nothing."},
            "The repair fork changed none of the page's words: I changed nothing.",
        ),
        (
            {"failed": "aborted"},
            "The repair fork gave no answer: aborted.",
        ),
    ]:
        done = turn_end_check_model.repaired(
            "s1", {"done": step["id"], "basis": step["basis"], **report}
        )
        [line] = done["told"]
        assert f"{MOVED}{_rests()}\n{why}\nLeaf changed nothing" in line
    unread = {"failed": "Leaf failed", "step_failed": True}
    done = turn_end_check_model.repaired(
        "s1", {"done": step["id"], "basis": step["basis"], **unread}
    )
    [line] = done["told"]
    revision = step["basis"]["revision"]
    assert f"at revision {revision} and couldn't read what came of it" in line
    assert str(revision_path(Path(step["basis"]["page"]), revision)) in line
    assert line in agent_queue_model.queued("s1")

    hook(capsys, "UserPromptSubmit", "p2")
    later = turn_end_check_model.take_answer("s1", _unfixed(page), question["basis"])
    assert "do" not in later
    assert "a turn before the user's latest message" in later["told"][0]


def _rests() -> str:
    return (
        "\nIt rests on these words in this session's transcript (session s1):\n"
        "> The cutoff is in jobs/cutoff.py now."
    )


def test_the_fork_reads_a_long_page_up_to_the_cap(claimed, capsys, monkeypatch):
    """A page's text past `PAGE_TEXT_CHARS` is cut at a line, and the fork is told how
    much it doesn't see, so it reports no work as unshown that the rest could show."""
    monkeypatch.setattr(turn_end_check_model, "PAGE_TEXT_CHARS", 10)
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    prompt = asked()["prompt"]
    rest = len(_reads(claimed)) - len("Plan\n")
    assert (
        "one block per line:\nPlan\n[Leaf cut the page's text here, leaving out its "
        f"last {rest} characters. Report no work as unshown that they could show.]\n"
    ) in prompt
    assert "The cutoff lives" not in prompt


def test_a_fix_leaf_cant_place_goes_to_the_repair_fork(claimed, capsys):
    """A fix Leaf can't place, here one whose changing words cross markup, leaves the
    source as it was, and the repair fork gets the passage with the check's fix."""
    words = "The cutoff lives in jobs/backfill.py:88."
    replacement = "The cutoff lives in jobs/backfill.py:90!"
    source = (claimed / "index.html").read_text()
    done = _fixed(capsys, claimed, words, replacement)
    assert (done["changed"], done["told"]) == ([], [])
    assert (claimed / "index.html").read_text() == source
    [step] = done["do"]
    assert f'"{words}" to "{replacement}"' in step["request"]["prompt"]


def test_a_message_naming_missing_media_is_handed_to_the_agent(claimed, capsys):
    """A message is checked as `thread create` checks one. One Leaf refuses, here for
    a picture the page hasn't got, isn't asked, and the agent hears it and why; the
    fork's other asks are asked."""
    page = claimed.resolve()
    hook(capsys, "UserPromptSubmit")
    answer = json.loads(reply(page, "The retry limit", "The chart"))
    answer["asks"][1]["text"] = "Does ![the chart](/media/0123456789abcdef.png) read?"
    [record] = take_answer("s1", json.dumps(answer), asked()["basis"])["wrote"]
    assert record["title"] == "The retry limit"
    context = hook(capsys, "PostToolBatch")
    assert 'Leaf\'s turn-end check would have asked the user "The chart"' in context
    assert "0123456789abcdef.png" in context.split("It refused the message")[1]


def test_the_check_drops_an_answer_once_another_turn_opened(claimed, capsys):
    """The user spoke since the fork read the turn, so what it found may be what they
    are answering now."""
    hook(capsys, "UserPromptSubmit")
    question = asked()
    hook(capsys, "UserPromptSubmit", "p2")
    before = len(events_model.read_events(claimed))
    dropped = take_answer(
        "s1", reply(claimed.resolve(), "Pick one?"), question["basis"]
    )
    assert "dropped" in dropped
    assert len(events_model.read_events(claimed)) == before
    assert agent_queue_model.queued("s1") == []


def test_each_fork_leaves_a_note_in_the_pages_diagnostics(claimed, capsys):
    """Claude Code keeps no copy of a fork's exchange, so each page the session holds
    notes what the fork named there and what came of it, with the fork's tokens and
    time, whatever it found: nothing, records and a fix, no answer, or one Leaf
    refuses."""
    page = claimed.resolve()
    activate_source(claimed)
    hook(capsys, "UserPromptSubmit")
    question = asked()
    run = {
        "done": "check",
        "do": "light-fork",
        "basis": {"kind": "check", **question["basis"]},
        "usage": {"output_tokens": 9},
        "elapsed_ms": 1200,
    }

    def notes() -> list[dict]:
        return read_observations(claimed, types=("turn_end_check",))

    turn_end_check_model.checked(
        "s1", {**run, "answer": '{"asks": [], "findings": []}'}
    )
    answer = json.loads(reply(page, "Pick one?"))
    answer["findings"] = json.loads(_stale(page, "Ship dark.", "Ship behind a flag."))[
        "findings"
    ]
    done = turn_end_check_model.checked("s1", {**run, "answer": json.dumps(answer)})
    assert done["log"] == "the turn-end check asked the writer for the asks' threads"
    [step] = done["do"]
    thread = {"ask": 1, "title": "Picking one", "text": "Pick one?"}
    written = turn_end_check_model.written(
        "s1",
        {
            "basis": step["basis"],
            "text": in_writers_form([thread]),
            "usage": {"output_tokens": 4},
        },
    )
    assert written["log"].startswith(
        "the turn-end check wrote 1 record, changed 1 passage"
    )
    turn_end_check_model.checked("s1", {**run, "failed": "the fork was aborted"})
    refusal = turn_end_check_model.checked(
        "s1", {**run, "answer": "Nothing to report."}
    )
    assert refusal["refused"] and "the turn-end check wrote nothing" in refusal["log"]

    empty, found, failed, refused = notes()
    assert all(row["run"] == run["done"] for row in (empty, found, failed, refused))
    assert {
        name: empty.get(name)
        for name in ("session", "turn", "asks", "findings", "usage", "elapsedMs")
    } == {
        "session": "s1",
        "turn": question["basis"]["turn"],
        "asks": [],
        "findings": [],
        "usage": {"output_tokens": 9},
        "elapsedMs": 1200,
    }
    [forked] = answer["asks"]
    kept = {"title": forked["title"], "text": forked["text"]}
    assert found["asks"] == [
        {**forked, "title": thread["title"], "text": thread["text"], "notes": kept}
    ]
    assert found["findings"] == answer["findings"]
    assert found["changed"] == [{"old": "dark.", "new": "behind a flag."}]
    assert found["told"] == 2
    assert found["wrote"] == [record["id"] for record in written["wrote"]]
    assert (found["usage"], found["writer"]) == (
        {"output_tokens": 9},
        {"usage": {"output_tokens": 4}},
    )
    assert failed["failed"] == "the fork was aborted" and "asks" not in failed
    assert refused["answer"] == "Nothing to report." and refused["refused"]


@pytest.mark.parametrize(
    "text",
    [
        "Nothing to report.",
        '{"asks": [], "findings": [], "extra": 1}',
        '{"asks": [], "findings": [{"kind": "stale", "page": "p", "summary": " ", '
        '"quote": "", "edit": null}]}',
        '{"asks": [], "findings": [{"kind": "stale", "page": "p", "summary": "s", '
        '"quote": "", "edit": {"words": " ", "replacement": "x"}}]}',
        '{"asks": [{"page": "p", "title": "x"}]}',
        '{"asks": [{"page": "p", "title": "x", "text": "", "passage": "", '
        '"quote": ""}]}',
        '{"asks": [{"page": "p", "kind": "step", "title": "x", "text": "Run it.", '
        '"passage": "", "quote": ""}]}',
    ],
)
def test_an_answer_outside_the_schema_writes_nothing(text):
    with pytest.raises(Refused):
        instructions_model.read_answer(text, turn_end_check_model.ANSWER)


def test_a_finding_needs_no_edit():
    """A fork that leaves `edit` off a finding it can't fix loses none of its answer."""
    answer = {
        "asks": [],
        "findings": [{"kind": "settled", "page": "p", "summary": "s", "quote": ""}],
    }
    assert (
        instructions_model.read_answer(json.dumps(answer), turn_end_check_model.ANSWER)
        == answer
    )


def test_a_fenced_answer_is_read():
    answer = {"asks": [], "findings": []}
    fenced = f"```json\n{json.dumps(answer)}\n```"
    assert instructions_model.read_answer(fenced, turn_end_check_model.ANSWER) == answer


def test_closed_pages_are_omitted_from_the_turn_end_check_and_receive_no_writes(
    claimed, tmp_path, capsys
):
    """Closing a page drops its claim so the turn-end check neither reads its
    text into the fork nor writes asks or diagnostics to it."""
    hook(capsys, "UserPromptSubmit")
    hosting_model.cmd_close(claimed)
    assert hooks_model.cmd_fork({"session_id": "s1", "turn_end": True}) is None

    sibling = tmp_path / "open-sibling"
    vendoring_model.cmd_init(sibling)
    claim_page(sibling)
    question = asked()
    assert str(sibling.resolve()) in question["prompt"]
    assert str(claimed.resolve()) not in question["prompt"]

    events_before = len(events_model.read_events(claimed))
    done = take_answer(
        "s1", reply(claimed.resolve(), "Should stay skipped"), question["basis"]
    )
    assert done["wrote"] == []
    assert len(events_model.read_events(claimed)) == events_before
    assert read_observations(claimed, types=("turn_end_check",)) == []
