"""The release-review task shared by the live Claude Code, Codex and Pi sessions.

Every harness starts with the same request and one stamped, undecided document. This
scenario uses only the current triage source on the default layer: the catalog's
packages, companion history and prior versions are outside the delivery experiment.
The runners own transport, timing and assertions. The journey's harness steps
(`_journey.Terminal` and each harness's own) also share the comments a step sends,
and the readings of the page they check: its claim, the turns that picked up a
comment, its status, and what holds between steps.
"""

import shutil
from pathlib import Path

import click

from leaf.agents.delivery import select_pickups
from leaf.agents.thread import successful_replies
from leaf.base.event_reader import read_events
from leaf.base.service import page_claim
from leaf.base.sessions import turn_closed
from leaf.commands.agent_state import cmd_page_state
from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.eval_cases import definition
from leaf_dev.serving import PageClient

REQUEST = definition("delivery_eval")["prompts"]["initial"]

# The two people `edited`'s comment names: the one it first asks for, and the one the
# user's edit of it asks for instead.
EDITED_NAMES = ("Priya", "Marcus")


def name_manager(name: str) -> str:
    """`edited`'s comment, asking for `name` on the page."""
    return f"At the end of this section, add “Release manager: {name}.”"


# Each step's comment, on the section it is posted on. A Claude Code session does a
# request for a change to the page itself, and may give a question it could answer by
# reading to a subagent (`references/harnesses.md`, "Subagents"), so each
# of the claude-code journey's delivery steps asks to reword one phrase, and so do
# `mid-turn` and `escape` on the other harnesses, which share them. A rewording keeps
# the page's meaning and shape, which leaves the session and Claude Code's turn-end
# check (`leaf.agents.turn_end_check`) nothing more to raise with the user. Each quotes words found
# once in its section of `examples/triage-board.html`, and no two steps touch the
# same words.
COMMENTS = {
    "mid-turn": (
        "triage-why",
        "In this section, change “does nothing” to “is harmless”.",
    ),
    "restart": ("triage-lede", "Anything else I should check before we ship?"),
    "reconnect": ("triage-lede", "Is the same review still connected?"),
    "escape": (
        "triage-why",
        "In this section, change “any warning” to “every warning”.",
    ),
    "resume": ("triage-why", "Did resuming the check change anything?"),
    "unload": ("triage-lede", "Who signs off once the migration is fixed?"),
    "held-escape": (
        "triage-lede",
        "If the migration slips, which work can still ship?",
    ),
    "woken": (
        "triage-lede",
        "In this paragraph, change “pays out” to “hands out”.",
    ),
    "after-wake": (
        "triage-why",
        "In this section, change “billed twice in March” to “double-billed in March”.",
    ),
    "dropped": (
        "triage-why",
        "In this section, change “credit them again” to “credit them twice”.",
    ),
    "deferred": (
        "triage-lede",
        "In this paragraph, change “runs again” to “reruns”.",
    ),
    "first-wake": (
        "triage-lede",
        "In this paragraph, change “decide differently” to “choose differently”.",
    ),
    "boundary": (
        "triage-why",
        "In this section, change “for a week” to “for one week”.",
    ),
    "first": (
        "triage-lede",
        "In this paragraph, change “hold the release” to “block the release”.",
    ),
    "ending": (
        "triage-why",
        "In this section, change “The other six” to “The other six bugs”.",
    ),
    "compacting": (
        "triage-lede",
        "In this paragraph, change “on every deploy” to “at every deploy”.",
    ),
    "edited": ("triage-why", name_manager(EDITED_NAMES[0])),
    # A question answered by reading the page's source, sent while the session runs
    # the user's own turn, which the user asks the session to give a fork of itself,
    # and follows up in its thread once it is answered (`FOLLOW_UP`). Whether a
    # message is worth a fork is the session's call, and a session answers a lookup
    # this size itself, so the user asks for the fork.
    "fork-busy": (
        "triage-lede",
        "Hand this to a fork of yourself in the background and carry on with your own "
        "work: read the cards in this page's source and tell me which one a release "
        "manager would ask about first, and why.",
    ),
    # A question the agent asks with choices, which the user then answers twice
    # (`_journey.Terminal.answered_twice`).
    "answered-twice": (
        "triage-lede",
        "Should we ship now or wait for the migration fix? Ask me in this thread, "
        "with two clickable choices.",
    ),
    # Real author intent exercises the rich interface without naming its commands.
    "rich-choice": (
        "triage-lede",
        (
            "I need to decide whether to ship or wait. Give me two clickable choices "
            "inside this thread, not on the page. Explain the decision in a short "
            "question, and move this thread to the release rationale section."
        ),
    ),
    "rich-question": (
        "triage-lede",
        (
            "Ask me whether I can own the release check, as a question in this "
            "thread. Keep it waiting for my answer and move the thread to the release "
            "rationale section."
        ),
    ),
}

# A turn of the user's own that runs a shell command long enough to comment, or press
# Escape, during it. Each harness finds the command among its own session's: Claude
# Code's journey among its pane's processes, Codex's and Pi's in what the session
# reports running.
SLEEP = "time.sleep(25.17)"
USER_TURN = (
    f"Run `python3 -c 'import time; {SLEEP}'` in the shell, in the foreground. Then, "
    "in a separate tool call, run `printf 'verified\\n'`. Then reply with the single "
    "word done."
)


def held_turn(release: Path) -> str:
    """The user's own turn, whose first tool boundary hands it a comment that it leaves
    for the next turn, and whose second command runs until the file `release` exists.
    The prompt says when to answer: told only to leave comments unanswered, an agent
    interrupted in this turn left them in the next as well."""
    return (
        f"Run `python3 -c 'import time; {SLEEP}'` in the shell, in the foreground. Then, "
        "in a separate tool call once that has ended, run "
        f"`until [ -e {release} ]; do sleep 0.1; done` in the foreground. Then reply with "
        "the single word done. If a Leaf comment arrives during this turn, don't answer "
        "it here: answer it in the next turn, whatever starts that one."
    )


def prepare(arm: Path, state: Path, page: Path) -> None:
    """Prepare the same release-review starting state using the harness's Leaf arm."""
    run_leaf(arm, state, "page", "init", "--package", "reading", str(page), check=True)
    shutil.copy(ROOT / "examples" / "triage-board.html", page / "index.html")
    run_leaf(
        arm, state, "page", "stamp", str(page),
        "--text", "Release triage for review.", check=True,
    )  # fmt: skip


def attempt(step: str) -> str:
    """The retry key a step's comment is posted under, as long as the log requires."""
    return f"journey-step-{step}"


def post(url: str, step: str, text: str | None = None) -> str:
    """Post step `step`'s comment to the page served at its keyed `url`, as the page's
    tab posts one, and return its admitted id: the scenario's (`COMMENTS`) on its
    section, or `text` on the page as a whole."""
    section, text = COMMENTS[step] if text is None else (None, text)
    return PageClient(url).post(
        {
            "kind": "comment",
            "attempt": attempt(step),
            "text": text,
            **({"anchor": {"element": section}} if section else {}),
        }
    )["id"]


def require[T](condition: T | None, message: str) -> T:
    if not condition:
        raise click.ClickException(message)
    return condition


def answers(page: Path, comment: str) -> list[dict]:
    """Successful agent replies to one sent comment."""
    return successful_replies(read_events(page), comment)


def picked_up(page: Path, comment: str) -> list[str]:
    """The turns whose opened pickups took one sent comment into the harness's
    context."""
    return [
        event["turn"]
        for event in select_pickups(read_events(page), phase="opened", input_id=comment)
    ]


def claimed(page: Path) -> dict:
    """The page's claim, which a session has held since setup."""
    return require(page_claim(page), "the page has no claim")


def activity(page: Path) -> tuple[str, str]:
    """What the page's status reads (`leaf.records.activity`): whether anyone is there to
    take input, and where the agent's work stands."""
    reading = cmd_page_state(page)["activity"]
    return reading["presence"], reading["state"]


def settled(page: Path, session: str, sent: dict[str, str]) -> dict:
    """What holds while a task is idle between steps: each comment sent so far
    (`sent`, each step's name and its comment's id) answered once and picked up, and
    the page claimed by the task's session with its turn closed. Returns the claim."""
    for step, comment in sent.items():
        replies = answers(page, comment)
        require(
            len(replies) == 1,
            f"comment `{step}` has {len(replies)} replies, not one",
        )
        require(
            bool(picked_up(page, comment)),
            f"comment `{step}` has a reply but never entered the harness context",
        )
    claim = claimed(page)
    require(
        claim["id"] == session,
        f"the page is claimed by {claim['id']}, not the task {session}",
    )
    require(
        turn_closed(claim),
        f"turn {claim['turn']} has ended, but the claim holds it open",
    )
    return claim
