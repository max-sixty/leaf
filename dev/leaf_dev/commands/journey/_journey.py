"""What every target of `leaf-dev journey run` shares: the user, at either end, the
release ask every target answers, and for a harness target, its isolation and the
terminal typing into its session. `run.py` names the targets and runs one.

The user tells the agent that a release passed its deployment checks, asking it to
record that on the page. How the page records it is the agent's call, as with a
real user's request; this `release` step requires a reply and an activated revision
that names the release. Every target gets the same ask and the same checks.

A harness target runs this working tree's plugin in a session of its own, under a
throwaway home holding only the host's login, and the journey is also the terminal:
it asks for the page to be served (`setup`), types the user's turns, presses Escape,
and kills what a crash would. Around `release` each harness module (`_claude_code`,
`_codex`, `_pi`) runs the steps its harness can take, and after each, setup
included, checks what holds between steps on every harness (`Terminal.between`):
every comment the steps so far have named has one reply and entered the session's
context, the page's claim names the session with its turn closed, Leaf listens for
the session, and the page server titled the thread of each comment the step named. A
website target runs `release` alone, since only a terminal can start a turn or
interrupt one. What the harnesses share lives here: their
isolation and its evidence (`isolated`), the session the journey hears through every
wait, with each step more than one harness takes written once over the primitives a
harness module supplies (`Terminal`), and the user (`User`). The journey stops at
the first check that fails and keeps no sample.

Where the user is, every step alike, is the journey's one axis (`User.end`):

- over HTTP (`--http`, a harness's default): no browser starts. Every comment, the
  release ask's included, is posted as the page's tab posts one, on its section
  (`HttpEnd`). This is the journey for the agent and its harness: what each step
  checks, and every milestone a step is timed by, is on the page server's clock in
  the log;
- in Chrome (`--browser`, a website's only end): every comment is typed as a user types it,
  a page comment in the floating panel's field and an anchored one on its selected passage, each reply's showing is timed by the
  page, and the release ask's reload is checked and profiled (`BrowserEnd`). This is
  the whole journey, what the page shows the user included.

Both ends share every check: the release ask waits on the same turn, title and answer
(`run_journey`), and each end only sends the user's comments and says what it saw of
them (`reading`), the browser alone reloading the page and timing what it shows.

The timings come from where each step happened. The page server's log records when
it admitted a comment, recorded its pickup, titled its thread and admitted the
reply, and its revision files when it activated the revision the answer stands on.
A comment's `milestones` are those `leaf-dev logs response-times` reads for it
(`page_timings`), in seconds from the comment's admission, so every
target and either end is timed on one clock, the page server's. A website's page
directory is out of the journey's reach, so there it reads the log the page serves,
which says nothing of when a revision was activated.
In Chrome the browser also sees the comment admitted and the reply showing, in the
floating panel's view of its thread or on its card at its passage, which the page
records itself (`shown_reply`); `sinceSendMs` reads those from the
send. Where the journey runs the agent itself, `page_timings` also splits each reply
(`reply`, `reply_phases.reply_breakdown`) by the journey's record of the session
(Claude Code's transcript and debug log, Codex's App Server notifications, Pi's RPC
events): it attributes the whole reply to Leaf, the harness and the model, so a slow
reply shows where it went.

The release ask, a small page change and each session's first comment, reaches the
harness in one of two cases (`--case`, a harness target's option): `waiting`, idle
until Leaf's watch or hook wakes it, or `working` on the user's own turn, which
runs a 25 s shell command (`Terminal.work`) the harness finishes before it takes
the comment at that tool boundary. Each journey runs one case in a session of its
own, so both start from the same page and context. A sample (`User.sample`) carries
all of it: the user's end (`userEnd`), the `case`, `comment` for the release ask,
`steps` for each step's duration and its comments' timings, and the code version
the journey ran. A comment whose step held a permission prompt the user answered
says so (`approved`), since the prompt held the session for as long as it stood. A
comment a line fork ran on carries that fork's outcome, time and tokens (`fork`).

A failure answer ends the journey on the first ask
(`worker/README.md` owns that contract).
"""

from __future__ import annotations

import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import NamedTuple
from urllib.parse import urljoin

import click
from playwright.sync_api import BrowserContext, Locator, Page
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import TimeoutError as PlaywrightTimeout

from leaf.agents import thread_titles
from leaf.agents.delivery import DELIVERY_ID, inline_delivery, select_pickups
from leaf.agents.inference import base as inference_base
from leaf.agents.thread import successful_replies
from leaf.base.event_reader import read_events
from leaf.base.findings import Finding
from leaf.base.leases import wait_is_live
from leaf.base.server import running_server
from leaf.base.service import claim_is_active, page_claim
from leaf.base.sessions import session_live, session_record, turn_open
from leaf.commands.agent_state import cmd_page_state
from leaf.log.events import build_threads, logged_fragment
from leaf.log.observation_log import read_observations
from leaf.records.page_timings import Records, page_timings
from leaf.serving.revision_delivery import unwrap_source_template
from leaf.source.render_probes import open_render_context, open_render_page
from leaf.source.revision_artifact import revision_path
from leaf.source.structure import SourceDocument
from leaf_dev import ROOT, state_home
from leaf_dev.arms import PAYLOAD, arm_commit, extract_payload, run_directory, run_leaf
from leaf_dev.browser import WINDOWS, stand_for_person, unfold_row
from leaf_dev.page_fixtures import copy_page_logs, record_run_context
from leaf_dev.review_scenario import (
    COMMENTS,
    EDITED_NAMES,
    REQUEST,
    USER_TURN,
    activity,
    answers,
    attempt,
    claimed,
    held_turn,
    name_manager,
    picked_up,
    post,
    require,
    settled,
)
from leaf_dev.sandbox import stop_left_running
from leaf_dev.serving import PageClient
from leaf_dev.startup import startup_profile, startup_reading
from leaf_dev.website import (
    await_presentation,
    capture_script_responses,
    check,
    load_presented,
    read_state,
    said,
    sent_gesture,
)

# A turn's wait ends at `TURN_PATIENCE` unless the page says a turn is still working on
# the comment, which holds it to `TURN_LIMIT`. `TURN_LIMIT` bounds the whole pass, so
# raising it means raising `publish-site.yaml`'s `timeout-minutes` too.
TURN_PATIENCE = 300
TURN_LIMIT = 600
# How long the page gets to draw a reply the container has admitted; the runtime's own
# quiet-stream bound (`SILENCE_MS` in `runtime/host/state-feed.js`) is the same 30 s.
VISIBLE_REPLY_PATIENCE = 30_000
# How long a reply first shown by its notice gets for its own message to come into
# view, which in an open thread is the next frame or two.
VISIBLE_MESSAGE_PATIENCE = 2
# How long the page server gets to title the thread after the turn ends: as long as
# it asks again after a refusal, then the last request's own limit.
TITLE_PATIENCE = thread_titles.RETRY_FOR + inference_base.TIMEOUT
# How long a harness journey's step waits for the session, and how long a session
# must stay idle with a step's outcome before the step counts it settled.
STEP_LIMIT = 300
QUIET = 10


class HarnessTarget(NamedTuple):
    """A harness target: the name a chart row gives it (`journey_chart`), and the
    harness that names it in a sample."""

    title: str
    harness: str


HARNESS_TARGETS = {
    "claude-code": HarnessTarget("Claude Code", "claude-code"),
    "codex": HarnessTarget("Codex", "codex"),
    "pi": HarnessTarget("Pi", "pi"),
    "antigravity": HarnessTarget("Antigravity", "antigravity"),
}
# Where the harness is when the release ask reaches it (`--case`).
CASES = ("waiting", "working")


def samples_path() -> Path:
    """Where this machine keeps every sample, one JSON line each, outside any
    checkout so runs from every worktree accumulate. CI's samples stay in
    `publish-site`'s run logs."""
    return state_home() / "journey.jsonl"


class Session(NamedTuple):
    """One user's open page, with what reaching its state takes: `headers` go with
    each state read, and `after_post` runs once a comment is admitted. `pause`
    waits, hearing the answering agent's session where the journey runs it."""

    context: BrowserContext
    page: Page
    failures: list[Finding]
    url: str
    state_url: str
    state: dict
    headers: dict[str, str]
    after_post: Callable[[dict], None] | None
    pause: Callable[[float], None] = time.sleep


def still_answering(state: dict, event_id: str) -> bool:
    """Whether the page's `activity` says a turn is at work, or held on a dialog in
    its own window, while the agent still owes the comment an answer, which
    a wall clock cannot tell."""
    activity = state.get("activity") or {}
    return activity.get("state") == "running" and event_id in (
        activity.get("answers") or ()
    )


class TurnReading(NamedTuple):
    """What one ask reached before its turn stopped answering it."""

    state: dict
    activated: dict | None
    replies: list[dict]
    answer: dict | None


class AgentProfile:
    """What the browser observed of one request: each ask's admitted comment and
    acknowledgement, the page's activity, and when the reply showed, all from the
    first send. Transport and authored work milestones come from the event log."""

    def __init__(self) -> None:
        self.started = time.monotonic()
        self.visible_reply_started_ms: float | None = None
        self.acknowledged: list[float] = []
        self.visible_reply_s: float | None = None
        self.visible_reply_by: str | None = None
        self.visible_message_s: float | None = None
        self.activities: list[tuple[float, str, str]] = []
        self.ask_count = 0
        self.reference: str | None = None
        self.event_ids: list[str] = []

    def show(self, shown: dict) -> None:
        """Time the reply to the page's reading of when and how it showed it."""
        self.visible_reply_s = (shown["at"] - self.visible_reply_started_ms) / 1000
        self.visible_reply_by = shown["by"]
        if shown["message"] is not None:
            self.visible_message_s = (
                shown["message"] - self.visible_reply_started_ms
            ) / 1000

    def acknowledge(self) -> None:
        self.acknowledged.append(time.monotonic() - self.started)

    def observe(self, state: dict) -> None:
        activity = state.get("activity") or {}
        reading = (activity.get("state") or "unknown", activity.get("detail") or "")
        if self.activities and self.activities[-1][1:] == reading:
            return
        self.activities.append((time.monotonic() - self.started, *reading))


class AgentAsks(NamedTuple):
    """The reading the pass ended on, with the asks and revision behind it."""

    turn: TurnReading
    asks: int
    revision: int
    profile: AgentProfile


def title(events: list[dict], thread: str) -> str | None:
    """The title `events` give `thread`, if any."""
    return build_threads(events, {}).get(thread, {}).get("title")


def no_record(milestone: dict) -> None:
    """The record of no session, for a reading of milestones alone."""


def input_rows(
    page: Path, until: datetime, records: Records = no_record
) -> dict[str, dict]:
    """Each input on `page` as `leaf-dev logs response-times` reads it
    (`page_timings`), by its id, from what the page held before
    `until` on its own clock: its milestones, and its reply's breakdown where
    `records` reads the answering session's record."""
    reading = page_timings(page, since=None, until=until, records=records)
    return {row["input_id"]: row for row in reading["samples"]}


def agent_profile(profile: AgentProfile, milestones: dict) -> dict:
    """One comment-to-answer profile: its `milestones` on the page server's clock
    from its admission (`input_rows`), and the browser's observations, in
    milliseconds from the first send."""

    def ms(seconds: float | None) -> float | None:
        return None if seconds is None else seconds * 1000

    return {
        "sessionReference": profile.reference,
        "eventIds": profile.event_ids,
        "asks": profile.ask_count,
        "milestones": milestones,
        "sinceSendMs": {
            "acknowledged": [ms(at) for at in profile.acknowledged],
            "responseVisible": ms(profile.visible_reply_s),
            # The reply's own message in view, which a notice holding it precedes.
            "responseMessageVisible": ms(profile.visible_message_s),
        },
        "responseShownBy": profile.visible_reply_by,
        "activity": [
            {"atMs": at * 1000, "state": state, "detail": detail}
            for at, state, detail in profile.activities
        ],
    }


def turn_failed(replies: list[dict]) -> bool:
    """Whether the harness closed the turn with one of its failure answers."""
    return any("failure" in reply for reply in replies)


def deployment_answer(events: list[dict], for_event: str) -> dict | None:
    """Return the first successful agent answer to this exact input."""
    return next(iter(successful_replies(events, for_event)), None)


def check_turn_answered(
    url: str,
    marker: str,
    turn: TurnReading,
    asks: int,
    revision: int,
    found: str | None = None,
) -> tuple[dict, dict]:
    """Require the turn to have activated a revision naming `marker` and answered,
    reading only what the server admitted. A missing activation includes the
    source-validation reading, distinguishing a rejected source from a valid source
    that never names the marker, and what was `found` of the marker in the active
    revision (`marker_found`), since a website's page is gone once the run ends."""
    state, activated, replies, answer = turn
    tried = f" to {asks} asks" if asks > 1 else ""
    reading = (state.get("activity") or {}).get("state") or "no activity"
    said = "; it replied: " + " / ".join(event["text"] for event in replies)
    activated = check(
        activated,
        f"{url} agent did not publish a revision naming ‘{marker}’{tried}; it "
        f"reached revision "
        f"{state['active']['revision']} from {revision} with the page "
        f"reading {reading}"
        + (said if replies else " and did not reply")
        + f"; source validation: {state['source_error'] or 'no error'}"
        + ("" if found is None else f"; {found}"),
    )
    check(
        replies != [],
        f"{url} agent activated but did not reply{tried}; the page read {reading}",
    )
    answer = check(
        answer,
        f"{url} agent returned an unexpected reply{tried}{said}",
    )
    return activated, answer


# The words a release's name is drawn from: short, common and distinct, so a model
# copies a pair of them as it would any two words.
RELEASE_WORDS = (
    "amber", "birch", "cedar", "coral", "delta", "ember", "fern", "flint",
    "harbor", "heron", "iris", "juniper", "lantern", "maple", "meadow", "nectar",
    "orchid", "otter", "pebble", "quartz", "raven", "river", "saffron", "summit",
    "thistle", "tundra", "valley", "walnut", "willow", "yarrow", "zephyr", "zinnia",
)  # fmt: skip


def release_name() -> str:
    """A name for the release one journey run asks about: two distinct words drawn
    at random, such as `heron-quartz`, so each run, a rerun of the same release
    included, asks for a name no earlier run's board holds. The maintainer chose a
    word pair over the release's hash, which a hosted model can miscopy by one
    character, even at git's seven; any shorter or looser hash check would widen the
    same check again. How the agent cases and joins the words is its own
    (`names_release`)."""
    return "-".join(random.sample(RELEASE_WORDS, 2))


def names_release(text: str, marker: str) -> bool:
    """Whether `text` names the release `marker`: its words in order, in any case and
    joined by any punctuation or space. An agent may write `valley-summit` as the title
    `Valley Summit`, and the theme may uppercase the eyebrow or heading that shows it."""
    words = r"[\W_]*".join(re.escape(word) for word in marker.split("-"))
    return re.search(words, text, re.IGNORECASE) is not None


def release_ask(marker: str) -> str:
    """What the user tells the agent: release `marker` passed its checks. It says what
    happened and leaves how the page shows it to the agent, as a user would, so the
    journey times the agent's own way of working rather than a scripted edit."""
    return (
        f"Release {marker} passed its deployment checks. Record that on the page, "
        "and tell me when it's done."
    )


def board_names_release(html: str, marker: str) -> bool:
    """Read board text and widget labels, excluding release-scoped resource URLs.
    A served revision holds its authored body inside `<template id="lf-source">`,
    whose content a parser keeps out of `<body>`, so read the unwrapped source."""
    body = SourceDocument(unwrap_source_template(html)).tree.select_one("body")
    return body is not None and (
        names_release(body.to_text(), marker)
        or any(
            names_release(str(element.attrs.get("label") or ""), marker)
            for element in body.find_all(True)
        )
    )


def release_words_in(html: str, marker: str) -> str:
    """Where `marker`'s words stand in a revision's source, quoted with what
    surrounds them, for a revision the board check (`board_names_release`) did not
    find naming it: an attribute, the head or a template it does not read."""
    words = marker.split("-")
    found = [
        " ".join(html[max(0, at.start() - 80) : at.end() + 80].split())
        for at in re.finditer("|".join(map(re.escape, words)), html, re.IGNORECASE)
    ]
    if not found:
        return f"its source holds no ‘{'’ or ‘'.join(words)}’"
    return f"its source holds the words {len(found)} times: " + " | ".join(
        f"…{quote}…" for quote in found[:3]
    )


def marker_found(end: HttpEnd | BrowserEnd, state: dict, marker: str) -> str:
    """Where `marker`'s words stand in the active revision `state` names."""
    source = end.source(state["active"])
    if source is None:
        return f"revision {state['active']['revision']} was not served"
    return release_words_in(source, marker)


def ask_to_record(
    session: Session, marker: str, profile: AgentProfile, ask: int
) -> dict:
    """Send one ask through the user's real anchored comment box; return its admitted comment."""
    clock = "window.__leafVerifier.startVisibleReplyClock" if ask == 1 else None
    return send_comment(session, release_ask(marker), profile, clock)


def select_passage(page: Page, passage: str) -> None:
    """Triple-click the words of the element `passage` selects, where a user aims:
    the first of its drawn words that nothing covers, which its box's centre may not
    be."""
    page.locator(passage).scroll_into_view_if_needed()
    point = uncovered_word(page, passage)
    point = check(point, f"no word of {passage} is uncovered to select")
    page.mouse.click(*point, click_count=3)


def uncovered_word(page: Page, passage: str) -> list[float] | None:
    """Where the first word of `passage` that nothing covers is drawn, if one is."""
    return page.locator(passage).evaluate(
        """element => {
          const range = element.ownerDocument.createRange();
          range.selectNodeContents(element);
          for (const line of range.getClientRects()) {
            const y = line.top + line.height / 2;
            for (let x = line.left + 4; x < line.right; x += 8) {
              const hit = element.ownerDocument.elementFromPoint(x, y);
              if (hit && element.contains(hit)) return [x, y];
            }
          }
          return null;
        }"""
    )


def write_comment(session: Session, text: str, passage: str | None = None) -> Locator:
    """Write `text`, unsent, and return the box holding it: on the page, in the floating
    panel's field, or on the element with id `passage`, by selecting its words and
    commenting on the selection."""
    page = session.page
    if passage is None:
        # The field writes a page comment while no view stands open over it. A send
        # opens its thread there, the field becoming its reply box, and a custom-layout
        # or workspace page arrives folded, so stand the panel at its resting row first.
        unfold_row(page)
        box = page.locator(".lf-fp-field leaf-text")
        box.click()
    else:
        select_passage(page, f"#{passage}")
        page.locator(".lf-response-control").click()
        box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    box.focus()
    page.keyboard.insert_text(text)
    return box


def send_comment(
    session: Session,
    text: str,
    profile: AgentProfile,
    clock: str | None,
) -> dict:
    """Write `text` (`write_comment`), send it, and return the admitted comment."""
    box = write_comment(session, text)
    return send_written(session, box, profile, clock)


def send_written(
    session: Session, box: Locator, profile: AgentProfile, clock: str | None
) -> dict:
    """Send the comment written in `box` and return it once a state read shows it
    admitted (`sent_gesture`). The send is timed from `clock`, a page expression
    returning the time, where one is given; `profile` records it."""
    page = session.page
    box.focus()
    if clock is not None:
        profile.started = time.monotonic()
        profile.visible_reply_started_ms = page.evaluate(clock)
    comment, read = sent_gesture(
        page,
        session.state_url,
        lambda: box.press("ControlOrMeta+Enter"),
        headers=session.headers,
    )
    profile.reference = read.headers.get("leaf-session-reference")
    profile.acknowledge()
    profile.observe(read.json())
    profile.event_ids.append(comment["id"])
    if session.after_post is not None:
        session.after_post(comment)
    return comment


def await_turn(
    end: HttpEnd | BrowserEnd,
    comment: dict,
    revision: int,
    marker: str,
    activated: dict | None,
    deadline: float,
    profile: AgentProfile,
) -> TurnReading:
    """Read the page until this ask is answered or nothing is answering it."""
    started = time.monotonic()
    replies: list[dict] = []
    answer = None
    current: dict = {}
    while True:
        current = end.state()
        profile.observe(current)
        events = end.events()
        replies = [
            event
            for event in events
            if event.get("kind") == "reply" and event.get("parent") == comment["id"]
        ]
        answer = deployment_answer(events, comment["id"])
        active = current["active"]
        # The turn may publish a checkpoint first, so read the document for the
        # marker rather than taking the first new revision.
        if (
            activated is None
            and active["revision"] > revision
            and end.names(active, marker)
        ):
            activated = active
        if activated is not None and answer is not None:
            break
        # A harness failure answer closes the turn; otherwise either half of a success
        # can arrive first, so one waits for the other.
        if turn_failed(replies):
            break
        if time.monotonic() >= deadline:
            break
        waited = time.monotonic() - started
        if waited >= TURN_PATIENCE and not still_answering(current, comment["id"]):
            break
        end.pause(2)
    return TurnReading(current, activated, replies, answer)


def await_title(end: HttpEnd | BrowserEnd, thread: str) -> None:
    """Read the page's log until it titles `thread` or `TITLE_PATIENCE` passes. The
    page server names a thread beside the agent's turn rather than within it, so the
    title can land after the reply that ended the turn."""
    deadline = time.monotonic() + TITLE_PATIENCE
    while title(end.events(), thread) is None and time.monotonic() < deadline:
        end.pause(1)


def ask_until_answered(end: HttpEnd | BrowserEnd, marker: str) -> AgentAsks:
    """Ask the agent once, ending on its answer or first failure answer."""
    state = end.state()
    revision = state["active"]["revision"]
    profile = AgentProfile()
    profile.ask_count = 1
    deadline = time.monotonic() + TURN_LIMIT
    comment = end.ask(marker, profile, 1)
    turn = await_turn(end, comment, revision, marker, None, deadline, profile)
    return AgentAsks(turn, 1, revision, profile)


def open_news(page: Page, thread: str) -> None:
    """Open the news `thread` holds back, if it shows any, as a reader waiting on it
    does: in the floating panel's view of the thread or on its card at its passage.
    The page times what it then shows, so when this runs changes no reading."""
    # The notice as it stands now, held by its node rather than a locator: the runtime
    # removes the notice with the news it held, and a click on a node that has left
    # the document fails at once, where a locator's would wait for a match that never
    # comes, holding up the session's prompts the journey answers between looks.
    news = page.query_selector(
        f':is(.lf-page-thread, [data-lf-thread-view])[data-lf-thread="{thread}"]'
        " .lf-thread-news"
    )
    if news is not None and news.is_visible():
        try:
            news.click()
        except PlaywrightError:
            # The notice went, its news shown, between the look and the click.
            pass


def shown_reply(page: Page, answer: dict) -> dict | None:
    """When the page first showed the user `answer`, and by which sign, as the page
    itself recorded it however the journey was occupied then
    (`leaf_dev/in_page/website.ts`), or None where it has not."""
    return page.evaluate(
        "window.__leafVerifier.replyShownAt",
        {"thread": answer["parent"], "id": answer["id"]},
    )


def await_reply_shown(end: BrowserEnd, answer: dict) -> dict:
    """Hear the session until the page shows the user `answer`, opening any news its
    thread holds back, within `VISIBLE_REPLY_PATIENCE`; return when and how. A reply
    its notice showed first is heard a little longer, within
    `VISIBLE_MESSAGE_PATIENCE`, for when its own message came into view."""
    page = end.session.page
    deadline = time.monotonic() + VISIBLE_REPLY_PATIENCE / 1000
    while (shown := shown_reply(page, answer)) is None:
        if time.monotonic() >= deadline:
            debug = page.evaluate("window.__leafVerifier.visibleReplyDebug")
            raise RuntimeError(
                f"{end.url} reply {answer['id']} never showed, its news opened; "
                f"the page reports {json.dumps(debug)}"
            )
        open_news(page, answer["parent"])
        end.pause(0.5)
    if shown["message"] is None:
        deadline = time.monotonic() + VISIBLE_MESSAGE_PATIENCE
        while shown["message"] is None and time.monotonic() < deadline:
            end.pause(0.1)
            next_shown = shown_reply(page, answer)
            assert next_shown is not None
            shown = next_shown
    return shown


def run_journey(end: HttpEnd | BrowserEnd, version: str) -> dict:
    """Tell the agent that release `version` passed its checks and ask it to record
    that, at the user's `end`, then require an activated revision naming the release
    and an answer, and in a browser a reload presenting it. Return the journey's
    reading of the ask; a harness's user breaks its reply down once the session
    ends (`User.sample`).

    The ask names the release by a name chosen once for this run (`release_name`),
    which the page check finds in the authored board markup and the reload in the
    rendered page: where on the page the agent records it is the agent's call.
    """
    marker = release_name()
    opening = end.opening()
    turn, asks, revision, profile = ask_until_answered(end, marker)
    found = None if turn.activated else marker_found(end, turn.state, marker)
    activated, answer = check_turn_answered(
        end.url, marker, turn, asks, revision, found
    )
    await_title(end, answer["parent"])
    comment = end.reading(
        profile, end.timings()[answer["responds"]]["milestones"], answer
    )
    print(json.dumps(comment, indent=2), file=sys.stderr)
    print(
        f"✓ the agent activated revision {activated['revision']} and replied: "
        f"{answer['text']}",
        file=sys.stderr,
    )
    return {
        "version": version,
        **opening,
        "comment": comment,
        "change": {
            "marker": marker,
            "revision": activated["revision"],
            "reply": answer["text"],
        },
        **end.closing(activated, answer, marker),
    }


class Terminal:
    """A harness session the journey types into as the user at its terminal, and
    each step more than one harness takes, written once over what a harness module
    supplies: `session`, the harness's id for the session, which the page's claim
    names, and its primitives `say`, `work`, `hear`, `idle`, `listening`, and, where
    the harness has them, `press_escape`, `compact` and `leave`. A harness module runs the
    shared steps its harness takes among steps of its own, and records each with
    `passed`, which first requires what holds between steps (`between`).

    Every wait in a harness journey goes through `hear`, the release ask's included
    (`Session.pause`), so whatever the user at the terminal answers is answered
    whichever wait meets it, and a session that has gone fails the wait. `records`
    is the session's tool and turn record, stamped `received_at`, which a harness
    that reports it as it goes keeps in `trace`; `approved` holds the permission
    prompts answered since the last step; `running_commands` and `commands` are the
    shell commands it is running and has run, where the harness reports them;
    `counted` holds the comments the steps so far have named, by the names of the
    steps that sent them."""

    session: str

    def __init__(self) -> None:
        self.trace: list[dict] = []
        self.approved: list[str] = []
        self.running_commands: dict[str, str] = {}
        self.commands: list[str] = []
        self.counted: dict[str, str] = {}

    def hear(self, seconds: float) -> None:
        """Hear the session for `seconds`."""
        raise NotImplementedError

    def idle(self) -> bool:
        """Whether no turn of the session is running."""
        raise NotImplementedError

    def say(self, text: str) -> None:
        """Type one prompt into the idle session."""
        raise NotImplementedError

    def work(self, turn: str = USER_TURN) -> None:
        """Type the user's own `turn` (`review_scenario.USER_TURN`) and return once
        its shell command runs."""
        raise NotImplementedError

    def press_escape(self) -> None:
        """Press Escape on the running turn, as the user at the terminal does, and
        return once the turn has ended."""
        raise NotImplementedError

    def compact(self) -> Callable[[], list[dict]]:
        """Ask for the session to be compacted, as its user does, once the turn that
        runs, if one does, has ended with what it owes unanswered. Return what reads,
        once the compaction has ended, the session's records since, for
        `context_read`."""
        raise NotImplementedError

    def leave(self) -> None:
        """End the session as its user does, and return once it has."""
        raise NotImplementedError

    def listening(self) -> bool:
        """Whether Leaf listens for the session's input between its turns: whether a
        watch holds its pages."""
        return wait_is_live(None, self.session)

    def records(self) -> list[dict]:
        """The session's tool and turn record so far."""
        return self.trace

    def failure(self, what: str, limit: float) -> click.ClickException:
        """A wait for `what` that ran out at `limit`, with the session's last
        commands."""
        return click.ClickException(
            f"{what} within {limit:.0f} s. The agent's last commands:\n"
            + "\n".join(f"  {command}" for command in self.commands[-8:])
        )

    def until(
        self, done: Callable[[], object], what: str, limit: float = STEP_LIMIT
    ) -> None:
        """Hear the session until `done`."""
        deadline = time.monotonic() + limit
        while not done():
            if time.monotonic() >= deadline:
                raise self.failure(what, limit)
            self.hear(0.5)

    def settle(self, done: Callable[[], object], what: str) -> None:
        """Hear the session until it is idle with `done` true through QUIET."""
        deadline = time.monotonic() + STEP_LIMIT
        while time.monotonic() < deadline:
            self.hear(0.5)
            if self.idle() and done():
                self.hear(QUIET)
                if self.idle() and done():
                    return
        raise self.failure(what, STEP_LIMIT)

    def titled(self, page: Path, name: str, thread: str) -> str:
        """How `page`'s server titled `thread`, step `name`'s comment's, from the
        record it made in its diagnostics, hearing the session for as long as the
        request may take, or fails with the error its record of a failed request
        names. A thread's title says nothing of who made it; this says the page
        server did."""
        deadline = time.monotonic() + TITLE_PATIENCE
        while True:
            for record in read_observations(
                page, types=("thread_title_generated", "thread_title_failed")
            ):
                if record.get("thread") != thread:
                    continue
                if record["type"] == "thread_title_failed":
                    raise click.ClickException(
                        f"the page server failed to title `{name}`'s thread: "
                        f"{record['error']} {record.get('detail', '')}".strip()
                    )
                return (
                    f"titled in {record['durationMs']} ms by {record['model']}, "
                    f"{record['inputTokens']} input tokens"
                    + (f", ${record['costUsd']:.5f}" if "costUsd" in record else "")
                )
            if time.monotonic() > deadline:
                raise click.ClickException(
                    f"the page server did not title `{name}`'s thread"
                )
            self.hear(0.5)

    def between(
        self, page: Path, name: str, comments: dict[str, str] | None = None
    ) -> list[str]:
        """Require what holds after step `name`, which names `comments` (each by the
        step that sent it, with its id): every comment the steps so far have named
        answered once and picked up, with `page` claimed by the session and its turn
        closed (`settled`), Leaf listening for the session, and the page server's
        title on each of `comments`' threads (`titled`). Returns the lines the step's
        record prints of it. A harness extends it with what holds between its own
        steps besides."""
        comments = comments or {}
        self.counted |= comments

        def holds() -> bool:
            try:
                settled(page, self.session, self.counted)
            except click.ClickException:
                return False
            return True

        # A watch's wake can open a turn just after the session goes idle, so this
        # holds only through a quiet spell (`settle`), and fails naming what didn't.
        try:
            self.settle(holds, f"{name}: the session did not settle")
        except click.ClickException:
            settled(page, self.session, self.counted)
            raise
        # A watch may start a moment after the turn that answered ends, as Claude
        # Code's background Stop hook starts one.
        self.until(self.listening, f"{name}: Leaf does not listen for the session", 60)
        return [
            f"`{step}` {self.titled(page, step, thread)}"
            for step, thread in comments.items()
        ]

    def passed(
        self,
        user: User,
        page: Path,
        name: str,
        started: float,
        *comments: str,
        detail: str | None = None,
    ) -> None:
        """Record step `name`, begun at `started`, with `detail` if any, once what
        holds between steps does (`between`), with `comments` naming, by the steps
        that sent them, the comments that must hold from this step on."""
        lines = self.between(page, name, {each: user.ids[each] for each in comments})
        user.passed(name, started, *lines, *([detail] if detail else []))

    def await_command(self, text: str, what: str) -> None:
        """Hear the session until it runs a shell command containing `text`."""
        self.until(
            lambda: any(text in command for command in self.running_commands.values()),
            what,
        )

    def user_turn(self, page: Path, turn: str = USER_TURN) -> str:
        """Type the user's own `turn` (`work`), and return its id once the page's
        claim holds it open."""
        self.work(turn)
        self.until(
            lambda: turn_open(page_claim(page)),
            "the page's claim did not hold the user's turn open",
        )
        return claimed(page)["turn"]

    def setup(self, page: Path, request: str = REQUEST) -> None:
        """`setup`: the user asks for `page` to be served (`request`), and the session
        serves it, ending its turn with Leaf listening for its input. The step is
        recorded, once what holds between steps does, where the user comes in
        (`user_at`)."""
        self.say(request)
        self.settle(
            lambda: running_server(page) is not None and self.listening(),
            "setup: the page was not served with Leaf listening for the session",
        )

    def release(self, user: User) -> None:
        """`release`: the journey's timed ask (`User.release`), sent while the session
        is idle, which opens a turn that answers it, or with `--case working` during
        the user's own turn's shell command, which answers it. The step ends once the
        session settles."""
        if user.case == "working":
            self.work()
        user.release()
        self.settle(lambda: True, "release: the turn that answered did not end")

    def mid_turn(self, user: User, page: Path) -> str:
        """`mid-turn`: a comment sent during the user's turn's shell command is
        picked up in that turn, at its next tool boundary, and answered before the
        turn ends, with no turn of its own. Returns the comment's id."""
        turn = self.user_turn(page)
        comment = user.comment("mid-turn")
        self.until(self.idle, "mid-turn: the user's turn did not end")
        require(
            user.answered("mid-turn"),
            "mid-turn: the user's turn ended without answering the comment",
        )
        require(
            turn in picked_up(page, comment),
            f"mid-turn: the comment was not picked up in the user's turn {turn}",
        )
        self.settle(
            lambda: user.answered("mid-turn"), "mid-turn: the comment was not answered"
        )
        require(
            claimed(page)["turn"] == turn,
            "mid-turn: the comment started a turn of its own",
        )
        return comment

    def answered_twice(self, user: User, page: Path) -> str:
        """`answered-twice`: the agent asks a question in a thread with clickable
        choices, and the user, the session idle, answers it twice: in words naming a
        choice, then with that choice as soon as the session has taken the words in,
        before it answers them. The thread gets one answer, at the pick, which
        settles the words too, so the thread owes nothing after it. The words and
        the pick are posted as the page's tab posts them, at either end. Returns the
        step's detail: whether one delivery carried both, and the answer."""
        asked = user.comment("answered-twice")
        self.settle(
            lambda: user.answered("answered-twice"),
            "answered-twice: the agent did not ask its question",
        )
        [question] = require(
            answers(page, asked), "answered-twice: the question has no answer"
        )
        fragment = require(
            logged_fragment(question), "answered-twice: the question has no choices"
        )
        tags = [r["tag"] for r in fragment.lf_elements]
        require("lf-options" in tags, "answered-twice: the question has no lf-options")
        # The first choice's first option, the elements being in document order.
        at = tags.index("lf-options")
        choice = fragment.lf_elements[at]
        option = fragment.lf_elements[tags.index("lf-option", at)]
        label = option["attrs"].get("label", option["attrs"]["id"])
        client = PageClient(require(running_server(page), "no page server")["url"])
        words = client.post(
            {
                "kind": "reply",
                "parent": asked,
                "attempt": attempt("answered-twice-words"),
                "text": f"Let's go with “{label}”.",
            }
        )["id"]
        self.until(
            lambda: bool(picked_up(page, words)),
            "answered-twice: the session did not take the words in",
        )
        require(
            not answers(page, words),
            "answered-twice: the agent answered the words before the user picked, so "
            "the case did not arise",
        )
        pick = client.post(
            {
                "kind": "action",
                "attempt": attempt("answered-twice-pick"),
                "widget": choice["attrs"]["id"],
                "verb": "choose",
                "detail": {"value": [option["attrs"]["id"]]},
                "answered": True,
            }
        )["id"]
        self.settle(
            lambda: answers(page, words) or answers(page, pick),
            "answered-twice: the agent did not answer",
        )
        require(
            not answers(page, words),
            "answered-twice: the agent answered the words, which the pick had "
            "overtaken",
        )
        replies = answers(page, pick)
        require(
            len(replies) == 1,
            f"answered-twice: the pick has {len(replies)} answers, not one",
        )
        owed = [
            item["input"]
            for item in cmd_page_state(page)["workflows"]
            if item["input"] in (words, pick)
        ]
        require(not owed, f"answered-twice: the thread still owes {owed}")
        together = any(
            words in pickup["events"] and pick in pickup["events"]
            for pickup in select_pickups(read_events(page), phase="opened")
        )
        return (
            "`answered-twice`: "
            + (
                "one delivery carried the words and the pick"
                if together
                else "the pick reached the session after the words"
            )
            + f"; the one answer: {replies[0]['text'][:200]!r}"
        )

    def escape(self, user: User, page: Path) -> bool:
        """`escape`: Escape during the user's turn's shell command ends that turn,
        and the session stays idle, with Leaf listening for it, the page reading so
        and no turn opening, until a comment sent afterwards opens a turn that
        answers it. Returns whether the claim's turn stayed open after Escape: a
        harness that runs no end-of-turn hook on an interruption leaves it open
        until its next turn."""
        turn = self.user_turn(page)
        self.press_escape()
        self.settle(
            self.listening,
            "escape: the session did not settle listened for after Escape",
        )
        require(
            claimed(page)["turn"] == turn,
            "escape: a turn opened after Escape with no new input",
        )
        presence, state = activity(page)
        require(
            presence == "here" and state in {"waiting", "idle"},
            f"escape: the page reads {presence} and {state}, not here and idle, "
            "after Escape",
        )
        stayed = turn_open(page_claim(page), turn)
        user.comment("escape")
        self.settle(
            lambda: user.answered("escape"), "escape: the comment was not answered"
        )
        return stayed

    def edited(self, user: User, page: Path) -> str:
        """`edited`: the user's turn is handed a comment asking for one person's name on
        the page, and leaves it unanswered. While that turn runs, the user edits the
        comment to name someone else and compacts the session, which still owes the
        answer. The turn Leaf opens after that puts the second name on the page and
        not the first, and the thread gets one answer, which gives the second. The
        comment and its edit are posted as the page's tab posts them, at either end.
        Returns the step's detail: each delivery, and each other text holding either
        name, that the session read once it had compacted, and what the agent said in
        the thread."""
        first, second = EDITED_NAMES
        release = page.parent / ".leaf-edited"
        turn = self.user_turn(page, held_turn(release))
        url = require(running_server(page), "no page server")["url"]
        comment = post(url, "edited")
        self.until(
            lambda: turn in picked_up(page, comment),
            "edited: the user's turn was not handed the comment",
        )
        self.await_command(
            release.name, "edited: the user's turn did not go on to its second command"
        )
        require(
            not answers(page, comment),
            "edited: the user's turn answered the comment it was told to leave",
        )
        edit = PageClient(url).post(
            {
                "kind": "edit",
                "message": comment,
                "base": comment,
                "attempt": attempt("edited-again"),
                "text": name_manager(second),
            }
        )["id"]
        since = self.compact()
        release.touch()
        self.settle(
            lambda: bool(answers(page, edit)), "edited: the edit was not answered"
        )
        entered = list(context_read(since()))
        require(
            any("thread reply" in source for source, _ in entered),
            "edited: the comment was answered before the session compacted, so the "
            "case did not arise",
        )
        read = []
        for source, text in entered:
            held = [name for name in EDITED_NAMES if name in text]
            delivery = delivery_in(text) or delivery_in(source)
            if held or delivery:
                read.append(
                    f"{source[:160]}{f', delivery {delivery}' if delivery else ''}: "
                    f"{' and '.join(held) or 'neither name'}"
                )
        said = [
            message
            for message in build_threads(read_events(page), {})[comment]["msgs"]
            if message["author"] == "agent"
        ]
        active = user.end.state()["active"]
        detail = "\n    ".join(
            [
                (
                    f"`edited` asked for {first}, then {second}; after compacting, the "
                    "session read:"
                ),
                *read,
                "and said in the thread:",
                *(
                    f"{'progress' if message.get('ephemeral') else 'answer'}: "
                    f"{message['text']!r}"
                    for message in said
                ),
            ]
        )
        replies = [message["text"] for message in said if not message.get("ephemeral")]
        require(
            user.end.names(active, second) and not user.end.names(active, first),
            f"edited: the page does not name {second} alone\n{detail}",
        )
        require(
            len(replies) == 1,
            f"edited: the thread has {len(replies)} answers, not one\n{detail}",
        )
        require(
            second in replies[0],
            f"edited: the answer does not name {second}\n{detail}",
        )
        return detail

    def quit(self, page: Path) -> None:
        """`quit`: the user ends the session (`leave`), so Leaf records its end, its
        claim on the page is inactive and Leaf no longer listens for it."""
        self.leave()
        require(
            not session_live(session_record(self.session)),
            "quit: the session ended without Leaf's SessionEnd",
        )
        require(
            not claim_is_active(page_claim(page)),
            "quit: the ended session's claim on the page is still active",
        )
        require(not self.listening(), "quit: Leaf still listens for the ended session")


def context_read(records: list[dict]) -> Generator[tuple[str, str]]:
    """Each text that entered a session's context in its `records`, in order, with
    where it came from: what a hook added, what a tool call returned, named by its
    command, or a message, the harness's own among them."""
    calls: dict[str, str] = {}
    for record in records:
        if record.get("subtype") == "hook_response":
            yield f"{record['hook_event']} hook", record["output"]
        if record["type"] not in ("user", "assistant"):
            continue
        content = record["message"]["content"]
        parts: list[dict] = (
            [{"type": "text", "text": content}] if isinstance(content, str) else content
        )
        for part in parts:
            if part["type"] == "tool_use":
                # Leaf's own tool takes a `leaf` command as a list, `args`.
                args = part["input"].get("args")
                calls[part["id"]] = (
                    " ".join(args)
                    if isinstance(args, list)
                    else part["input"].get("command") or part["name"]
                )
            elif part["type"] == "tool_result":
                call = " ".join(calls.get(part["tool_use_id"], "a tool").split())
                yield f"`{call}`", json.dumps(part["content"])
            elif part["type"] == "text" and record["type"] == "user":
                yield (
                    "the compaction's summary"
                    if record.get("isCompactSummary")
                    else "a message",
                    part["text"],
                )


def delivery_in(text: str) -> str | None:
    """The id of the delivery `text` hands over whole, points to or, as a command,
    reads, if it does."""
    if (inline := inline_delivery(text)) is not None:
        return inline[0]["id"]
    named = re.search(
        rf'(?:<leaf-delivery id="|delivery read )({DELIVERY_ID.pattern})', text
    )
    return named[1] if named else None


class Isolation(NamedTuple):
    """Where one harness journey's session lives: a temporary `root`, outside any
    repository so the session loads no project instructions, holding its `state`
    home, its cwd `work`, the `page` it serves and the plugin `payload`; and the
    `evidence` directory under `.tmp/journey/` that outlives it."""

    root: Path
    state: Path
    work: Path
    page: Path
    payload: Path
    evidence: Path

    @classmethod
    def under(cls, root: Path, payload: Path, evidence: Path) -> Isolation:
        """The isolation laid out under `root`, its cwd made."""
        place = cls(
            root, root / "state", root / "work", root / "work" / "page", payload,
            evidence,
        )  # fmt: skip
        place.work.mkdir()
        return place


@contextmanager
def isolated(
    target: str, environment: Callable[[Isolation], dict[str, str]]
) -> Generator[Isolation]:
    """A harness journey's isolation, with this process's environment replaced by
    `environment`'s while it lasts, so the page, claim and session records it reads
    in process are the ones the session writes, and every child inherits the
    throwaway home rather than the session running this.

    Every run keeps the page's log in its evidence directory, beside whatever the
    harness module writes there (`trace.jsonl`, its screen or log). Before reading
    the log, it stops every process the session left running
    (`sandbox.stop_left_running`), since one that writes the state home or workspace
    later would race the copy and the removal.
    The root, which holds a copy of the login, is removed when every check passes
    and kept, with its path printed, when one fails."""
    evidence = run_directory(ROOT / ".tmp" / "journey")
    # Claude Code records trust by the resolved path.
    root = Path(tempfile.mkdtemp(prefix=f"leaf-journey-{target}-")).resolve()
    place = Isolation.under(root, root / "plugin", evidence)
    extract_payload(place.payload)
    inherited = dict(os.environ)
    replaced = environment(place)
    os.environ.clear()
    os.environ.update(replaced)
    passed = False
    try:
        yield place
        passed = True
    finally:
        run_leaf(ROOT, place.state, "server", "stop", str(place.page))
        if left := stop_left_running(place.root):
            click.echo(
                "Stopped what the session left running:\n"
                + "\n".join(f"  {command}" for command in left),
                err=True,
            )
        copy_page_logs(place.page, evidence)
        os.environ.clear()
        os.environ.update(inherited)
        if passed:
            shutil.rmtree(root)
        else:
            click.echo(
                f"Kept the session, its page and its state home in {root}", err=True
            )
        click.echo(f"The run's evidence is in {evidence}", err=True)


@contextmanager
def user_at(
    browser, place: Isolation, terminal: Terminal, started: float
) -> Generator[User]:
    """The user at the page `terminal`'s session serves, at the end `browser` gives
    them: in Chrome where there is one (`BrowserEnd`), else posting as the page's tab
    does (`HttpEnd`). Records the setup step, begun at `started` (`Terminal.passed`),
    and keeps the session's trace as evidence however the journey ends."""
    record_run_context(place.page, purpose="automated", run=place.evidence)
    server = running_server(place.page)
    assert server is not None
    url = server["url"]
    end = (
        HttpEnd(url, place.page, terminal.hear)
        if browser is None
        else BrowserEnd(
            local_session(browser, url)._replace(pause=terminal.hear), place.page
        )
    )

    def forks() -> list[dict]:
        # The reader's own gap records come whatever type is asked for.
        return [
            record
            for record in read_observations(place.page, types=("fork_outcome",))
            if record["type"] == "fork_outcome"
        ]

    user = User(
        end, checkout_version(), lambda: read_events(place.page), terminal, forks
    )
    try:
        terminal.passed(user, place.page, "setup", started)
        yield user
    finally:
        with (place.evidence / "trace.jsonl").open("w") as trace:
            trace.writelines(json.dumps(record) + "\n" for record in terminal.records())


class HttpEnd:
    """The user's end with no browser: every comment, the release ask's included, is
    posted to the page served at `url` as its tab posts one (`review_scenario.post`),
    and read back from the page's state and directory `page`. This times the agent
    and its harness from the page server's clock alone, which every milestone is on.
    `pause` waits while hearing the session."""

    name = "http"

    def __init__(self, url: str, page: Path, pause: Callable[[float], None]) -> None:
        self.url, self.page, self.pause = url, page, pause

    def state(self) -> dict:
        return PageClient(self.url).state()

    def events(self) -> list[dict]:
        """The page's log."""
        return read_events(self.page)

    def source(self, active: dict) -> str:
        """The `active` revision's authored source."""
        return revision_path(self.page, active["revision"]).read_text()

    def names(self, active: dict, marker: str) -> bool:
        """Whether the `active` revision names `marker`."""
        return board_names_release(self.source(active), marker)

    def ask(self, marker: str, profile: AgentProfile, ask: int) -> dict:
        """Post the release ask, the `ask`th time; return its admitted comment."""
        profile.started = time.monotonic()
        step = "release" if ask == 1 else f"release-{ask}"
        posted = post(self.url, step, release_ask(marker))
        state = self.state()
        profile.observe(state)
        profile.event_ids.append(posted)
        return next(event for event in state["events"] if event["id"] == posted)

    def opening(self) -> dict:
        """What the release ask reads before it: nothing, with no page drawn."""
        return {}

    def closing(self, activated: dict, answer: dict, marker: str) -> dict:
        """What the release ask reads after it: nothing, with no page to reload."""
        return {}

    def write(self, name: str) -> Callable[[], tuple[str, AgentProfile]]:
        """What posts step `name`'s comment, which takes no writing first."""

        def send() -> tuple[str, AgentProfile]:
            profile = AgentProfile()
            profile.ask_count = 1
            profile.started = time.monotonic()
            profile.event_ids.append(post(self.url, name))
            return profile.event_ids[0], profile

        return send

    def wait(self, comment: str) -> None:
        """Nothing: no page shows the reply."""

    def timings(self, records: Records = no_record) -> dict[str, dict]:
        """Each input on the page as `input_rows` reads it with `records`."""
        return input_rows(self.page, datetime.now().astimezone(), records)

    def reading(self, profile: AgentProfile, milestones: dict, answer: dict) -> dict:
        """A comment's reading: its milestones on the page server's clock, with
        nothing a browser would have seen."""
        reading = agent_profile(profile, milestones)
        del reading["sinceSendMs"], reading["responseShownBy"]
        return reading

    def close(self) -> None:
        """Nothing to close."""


class BrowserEnd:
    """The user's end in Chrome: every comment typed as a user types it, a page comment
    in the floating panel's field and an anchored one on its selected passage, its send and its reply showing timed by the page
    (`shown_reply`), and the release ask's reload checked and profiled. This is the
    whole journey, what the page shows included. `page` is the page's directory, or
    None on a website, whose page directory is out of reach."""

    name = "browser"

    def __init__(self, session: Session, page: Path | None) -> None:
        self.session, self.url, self.page = session, session.url, page
        self.pause = session.pause

    def state(self) -> dict:
        return read_state(
            self.session.context.request,
            self.session.state_url,
            headers=self.session.headers,
        ).json()

    def events(self) -> list[dict]:
        """The page's log, as its server serves it (`GET /api/events`)."""
        return read_state(
            self.session.context.request,
            urljoin(self.url, "api/events"),
            headers=self.session.headers,
        ).json()

    def source(self, active: dict) -> str | None:
        """The served `active` revision's source, or None where it is not served."""
        document = self.session.context.request.get(
            urljoin(self.url, active["url"].lstrip("/"))
        )
        return document.text() if document.ok else None

    def names(self, active: dict, marker: str) -> bool:
        """Whether the served revision's authored board names `marker`."""
        source = self.source(active)
        return source is not None and board_names_release(source, marker)

    def ask(self, marker: str, profile: AgentProfile, ask: int) -> dict:
        return ask_to_record(self.session, marker, profile, ask)

    def opening(self) -> dict:
        """The page's startup profile as the user found it."""
        return {"page": startup_profile(startup_reading(self.session.page))}

    def closing(self, activated: dict, answer: dict, marker: str) -> dict:
        """Require a reload to present the activated revision naming `marker`, and
        return the reloaded page's profile."""
        with capture_script_responses(self.session.page):
            page, url, failures = self.session.page, self.url, self.session.failures
            reloaded = page.reload(wait_until="load")
            check(
                reloaded is not None and reloaded.ok,
                f"{url} did not reload after its agent turn",
            )
            await_presentation(page, url, failures)
            startup = startup_reading(page)
            # Startup can present the offline authored fallback when its first read
            # fails; the wait above then lasts until a later answer is applied. The
            # first answer can still hold an older revision, and the revision marker
            # advances as the patch begins; its presentation proof must finish
            # before the text below is a reading of that revision.
            followed_at = time.monotonic()
            try:
                page.wait_for_function(
                    "window.__leafVerifier.revisionAtLeast", arg=activated["revision"]
                )
            except PlaywrightTimeout:
                pass
            followed_in = (time.monotonic() - followed_at) * 1000
            # After the wait, so an error on the way there is reported rather than the
            # revision it never reached.
            check(not failures, f"{url} reported browser errors: {said(failures)}")
            shown = page.evaluate("window.__leafVerifier.revision")
            # The page's status says whether a page left on an older revision still
            # hears its server.
            status = page.evaluate("window.__leafVerifier.status")
            check(
                (shown or "").isdigit() and int(shown) >= activated["revision"],
                f"{url} stands on revision {shown} rather than following the activated "
                f"{activated['revision']}, with its status reading ‘{status}’",
            )
            check(
                page.evaluate(
                    "window.__leafVerifier.revisionAtLeast", activated["revision"]
                ),
                f"{url} reached revision {shown} but did not finish presenting it, "
                f"with its status reading ‘{status}’",
            )
            # The page is body less Leaf's own elements (readings/passages.js, `inPage`).
            rendered = page.evaluate(
                "() => [...document.body.children]"
                ".filter((el) => !el.matches('.lf-chrome, [data-lf-runtime]'))"
                ".map((el) => el.innerText).join('\\n')"
            )
            check(
                names_release(rendered, marker),
                f"{url} rendered a page that never names ‘{marker}’, which the agent's "
                "activated revision did",
            )
            print(
                f"  the reloaded page followed it {followed_in:.0f} ms after presentation",
                file=sys.stderr,
            )
            return {
                "changedPage": {
                    **startup_profile(startup),
                    "followedRevisionMs": followed_in,
                }
            }

    def write(self, name: str) -> Callable[[], tuple[str, AgentProfile]]:
        """Write step `name`'s comment (`COMMENTS`) on its passage, unsent, as a user
        does before the moment they mean it for; return what sends it."""
        section, text = COMMENTS[name]
        box = write_comment(self.session, text, section)

        def send() -> tuple[str, AgentProfile]:
            profile = AgentProfile()
            profile.ask_count = 1
            comment = send_written(self.session, box, profile, "Date.now()")
            return comment["id"], profile

        return send

    def wait(self, comment: str) -> None:
        """Open any news the comment's thread holds back, as a reader waiting on it
        does. The page times what it shows, so when this runs changes no reading."""
        open_news(self.session.page, comment)

    def timings(self, records: Records = no_record) -> dict[str, dict]:
        """Each input on the page as `input_rows` reads it with `records`, read on a
        website from the log the page serves, up to the time it served it on its own
        clock."""
        if self.page is not None:
            return input_rows(self.page, datetime.now().astimezone(), records)
        # The log first, so the server's clock reads no earlier than its last event.
        events = self.events()
        now = datetime.fromisoformat(self.state()["now"])
        with tempfile.TemporaryDirectory() as served:
            log = Path(served)
            (log / "events.jsonl").write_text(
                "".join(json.dumps(event) + "\n" for event in events)
            )
            return input_rows(log, now, records)

    def reading(self, profile: AgentProfile, milestones: dict, answer: dict) -> dict:
        """A comment's reading: its milestones on the page server's clock, and from
        its send, its acknowledgement and its reply showing, which must."""
        if profile.visible_reply_by is None:
            profile.show(await_reply_shown(self, answer))
        return agent_profile(profile, milestones)

    def close(self) -> None:
        self.session.context.close()


class User:
    """The user across a journey's steps, at one end (`HttpEnd` or `BrowserEnd`):
    the release ask, each later step's comment, and how long each step took. A
    harness module drives the steps and checks them; `events` reads the page's log,
    `forks` the `fork_outcome` records its forks left in the page's diagnostics
    (`leaf.agents.forks.route`), and `terminal` is the session, where the journey runs
    them."""

    def __init__(
        self,
        end: HttpEnd | BrowserEnd,
        version: str,
        events: Callable[[], list[dict]] | None = None,
        terminal: Terminal | None = None,
        forks: Callable[[], list[dict]] | None = None,
    ) -> None:
        self.end, self.version = end, version
        self.events, self.terminal, self.forks = events, terminal, forks
        self.case = "waiting"
        self.ids: dict[str, str] = {}
        self.profiles: dict[str, AgentProfile] = {}
        self.sent: list[str] = []
        self.steps: list[dict] = []
        self.release_reading: dict = {}

    def release(self) -> None:
        """The ask every target answers, timed (`run_journey`); a harness sends it in
        the journey's `case` (`Terminal.release`)."""
        self.release_reading = run_journey(self.end, self.version)
        self.ids["release"] = self.release_reading["comment"]["eventIds"][-1]

    def release_alone(self) -> None:
        """A website's steps: the release ask alone, since only a terminal can start
        a turn or interrupt one."""
        started = time.monotonic()
        self.release()
        self.passed("release", started)

    def comment(self, name: str) -> str:
        """Send step `name`'s comment (`COMMENTS`) on its passage; return its id."""
        return self.write(name)()

    def write(self, name: str) -> Callable[[], str]:
        """Make step `name`'s comment ready to send, as a user writes one before the
        moment they mean it for; return what sends it, which returns its id."""
        send = self.end.write(name)

        def sent() -> str:
            self.ids[name], self.profiles[name] = send()
            self.sent.append(name)
            return self.ids[name]

        return sent

    def answered(self, name: str) -> bool:
        """Whether the agent has answered step `name`'s comment, the user meanwhile
        opening any news its thread holds back where a page shows it."""
        self.end.wait(self.ids[name])
        assert self.events is not None
        return deployment_answer(self.events(), self.ids[name]) is not None

    def fork(self, name: str) -> dict | None:
        """The record of the last line fork that ran on step `name`'s comment, if one
        has."""
        if self.forks is None:
            return None
        return next(
            (
                record
                for record in reversed(self.forks())
                if self.ids[name] in record["inputs"]
            ),
            None,
        )

    def passed(self, name: str, started: float, *details: str) -> None:
        """Record step `name`, begun at `started`, with the comments sent during it
        and the permission prompts the user answered, and print it with `details`. A
        prompt holds the session for as long as it stands, so a step's readings with
        one are not like those without, and say so (`sample`)."""
        approved = self.terminal.approved if self.terminal is not None else []
        seconds = time.monotonic() - started
        step: dict = {"step": name, "seconds": round(seconds, 1), "comments": self.sent}
        if approved:
            step["approved"] = list(approved)
            approved.clear()
        self.steps.append(step)
        timings = [self.timing(sent) for sent in self.sent]
        self.sent = []
        click.echo(
            f"{name}: passed in {seconds:.0f} s"
            + "".join(f"\n  approved: {prompt}" for prompt in step.get("approved", []))
            + "".join(f"\n  {line}" for line in [*timings, *details]),
            err=True,
        )

    def timing(self, name: str) -> str:
        """When step `name`'s comment was picked up and answered, after its
        admission (`input_rows`), and what a line fork that ran on it did."""
        milestones = self.end.timings()[self.ids[name]]["milestones"]
        fork = self.fork(name)
        return (
            f"`{name}` "
            + (
                f"picked up after {milestones['opened']['elapsed_s']:.1f} s"
                if "opened" in milestones
                else "never picked up"
            )
            + f", answered after {milestones['answered']['elapsed_s']:.1f} s"
            + (f"; {fork_summary(fork)}" if fork is not None else "")
        )

    def sample(self) -> dict:
        """The journey's reading: the user's end, the release ask's, and each step's
        duration and the timings of the comments it sent (`end.reading`), each marked
        with the permission prompts answered during its step. Where the journey runs
        the session, each comment also carries what a line fork that ran on it did,
        and its reply's breakdown as `input_rows` reads it with the session's whole
        record, read here: the call that replied ends after the reply does, and a
        record read while the session writes it can end in a partial line."""
        events = self.events() if self.events is not None else []
        rows: dict[str, dict] = {}
        if self.terminal is not None:
            session, records = self.terminal.session, self.terminal.records()
            rows = self.end.timings(
                lambda milestone: records if milestone["session"] == session else None
            )

        def replied(name: str) -> dict:
            """What a line fork that ran on step `name`'s comment did, and where the
            session's reply to it went."""
            fork = self.fork(name)
            reading: dict[str, dict | None] = (
                {}
                if fork is None
                else {"fork": {key: fork[key] for key in FORK_READING if key in fork}}
            )
            if self.terminal is not None:
                reading["reply"] = rows[self.ids[name]]["reply"]
            return reading

        comments = {}
        for name, profile in self.profiles.items():
            answer = deployment_answer(events, self.ids[name])
            answer = check(answer, f"`{name}` has no answer")
            reading = self.end.reading(
                profile, rows[self.ids[name]]["milestones"], answer
            )
            comments[name] = {**reading, **replied(name)}
        release = self.release_reading
        if "release" in self.ids:
            release = {
                **release,
                "comment": {**release["comment"], **replied("release")},
            }
        for step in self.steps:
            for name in step["comments"]:
                if "approved" in step:
                    comments[name]["approved"] = step["approved"]
            if step["step"] == "release" and "approved" in step:
                release = {
                    **release,
                    "comment": {**release["comment"], "approved": step["approved"]},
                }
        steps = [
            {**step, "comments": {name: comments[name] for name in step["comments"]}}
            for step in self.steps
        ]
        return {"userEnd": self.end.name, "case": self.case, **release, "steps": steps}


# What a sample keeps of a fork's `fork_outcome` record (`leaf.agents.forks.route`).
FORK_READING = ("outcome", "why", "elapsedMs", "usage")
# The usage counts a fork reports, as a step prints them.
FORK_TOKENS = (
    ("input_tokens", "in"),
    ("output_tokens", "out"),
    ("cache_read_input_tokens", "cache read"),
    ("cache_creation_input_tokens", "cache written"),
)


def fork_summary(record: dict) -> str:
    """A line fork's `fork_outcome` record as a step prints it: what came of it, in how
    long, on how many tokens, why no line went in where none did, and the line the
    fork wrote where it answered."""
    usage = record.get("usage") or {}
    tokens = ", ".join(
        f"{usage[key]} {name}" for key, name in FORK_TOKENS if key in usage
    )
    return (
        f"a fork's {record['outcome']}"
        + (f" after {record['elapsedMs']:.0f} ms" if "elapsedMs" in record else "")
        + (f" on {tokens} tokens" if tokens else "")
        + (f": {record['why']}" if "why" in record else "")
        + (f': "{record["text"]}"' if "text" in record else "")
    )


def checkout_version() -> str:
    """The commit this working tree's plugin is (`arm_commit`), marked where the
    working tree's plugin differs from it."""
    commit = arm_commit(None)
    changed = subprocess.run(
        ["git", "-C", ROOT, "status", "--porcelain", "--", *PAYLOAD],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return f"{commit}+working-tree" if changed else commit


def local_session(browser, url: str) -> Session:
    """A user's session, in a MacBook's window, on the page a local server serves at
    its keyed `url`."""
    width, height = WINDOWS["macbook"].size
    context = open_render_context(browser, viewport={"width": width, "height": height})
    stand_for_person(context)
    page = open_render_page(context)
    failures, _ = load_presented(page, url)
    state_url = PageClient(url).state_url
    state = read_state(context.request, state_url).json()
    return Session(context, page, failures, url, state_url, state, {}, None)
