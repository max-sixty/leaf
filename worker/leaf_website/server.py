"""Serve leaf.page through Leaf's canonical HTTP endpoint.

The Cloudflare Worker selects one container filesystem per browser session. This
adapter selects the product or example page directory behind a clean public route,
then hands the request to the same routes and event admission as a locally served
Leaf. Agent input comes from Leaf's shared projections; this adapter owns no parallel
state store or event semantics. Where a page store backs the site, the adapter answers
each request only once the store holds the page as the request left it, and from then
on publishes each change to the page as it lands (`storage.Publications`), so the
hosted agent and its hooks write the page as they would on any machine.

The adapter also runs the hosted agent. The Worker posts each accepted event that owes
a reply to `/_leaf/agent/start`, and `attach` starts or resumes one Codex App Server
thread rooted at the page directory and hands it the event in a Leaf delivery.
An event that arrives while a turn runs reaches that turn through the plugin's hooks,
at its next tool call or as it would stop, and one that misses it starts the next turn
when that turn ends. A repeated start for the same event starts nothing new. Earlier,
when the visitor focuses a text box, the Worker posts `/_leaf/agent/prewarm`, and the
adapter composes the page's layer while they type, so their write doesn't wait for it.
Codex has the prepared Leaf plugin installed and runs its hooks, as a terminal agent's
Codex does (`THREAD_CONFIG`). `CODEX_INSTRUCTIONS` (`hosted-agent.md`) takes the place of
Codex's own instructions, and says what the session's environment and scope are and how to
answer a visitor. Each turn is bound to its delivery id, sent as `clientUserMessageId`, so
the turn's follower knows its turn from the start. The agent answers each update with
`leaf thread reply`, as on every other harness.

`HostedTurn` follows a turn on the connection that started it. Completion ends it, and
so do a dropped connection, silence past `STREAM_SILENCE`, and any fault; for those the
follower interrupts the provider turn, since nothing else is reading it. Every ending
closes the Leaf turn and gives each update the turn read or started with, and still
owed an answer, the `turn_failed` failure answer. The ending then starts the page's next
update owed an answer (`_continue_page`), because no other code looks for it. That can be
one a hook handed the ended turn and its model never read. The same scan runs as a
container first opens a page it restored, for what the container before it left.

`write_failure_answer` writes every failure answer, whichever boundary gave up: the
Worker posts `rate_limited` or `startup_failed` to `/_leaf/agent/fail`, and the
container writes `startup_failed` for a next update it could not start and
`turn_failed` for a turn it followed. `worker/README.md`, "Hosted turns", lists the
records an operator reads.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import threading
import time
from collections.abc import Callable, Collection, Mapping
from contextlib import ExitStack, suppress
from dataclasses import replace
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol, TypedDict

import click
from starlette.responses import Response

from leaf.agents.app_server import (
    app_server_connect,
    app_server_handshake,
    app_server_request,
    follow_turn,
    private_app_server,
)
from leaf.agents.codex import (
    delivery_owed_updates,
    prepare_codex_delivery,
    record_taken,
    start_app_server_delivery,
)
from leaf.agents.delivery import (
    confirm_entered,
    deliverable,
    record_pickup,
)
from leaf.agents.inference.codex import app_server_generate, rate_limited
from leaf.agents.presence import read_work
from leaf.agents.thread import fail_answer, post_answer
from leaf.agents.thread_titles import name_thread, title_generator
from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision, revision_name
from leaf.base.harnesses.base import EmbeddedHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf.base.leases import release_lease, take_wait_lease, waiter_lease_path
from leaf.base.page_memory import Slot, memo
from leaf.base.refusals import Refused
from leaf.base.schema import PAGE_RESOURCE, REVISION_NAME
from leaf.base.server import preview_metadata
from leaf.base.service import page_claim
from leaf.base.sessions import (
    advance_turn,
    close_session_turn,
    session_live,
    session_lock_path,
    session_record,
    turn_open,
)
from leaf.base.state import flocked, launcher
from leaf.log.observation_log import append_observations
from leaf.pages.hosting import LeafHTTPServer
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.records.event_contracts import hand_over
from leaf.records.page_data import bound_data
from leaf.records.revisioning import activate_source, activated_page
from leaf.records.transaction import PageTransaction, restore_page_claim
from leaf.records.workflows import requests
from leaf.serving import drafts
from leaf.serving.http import PageEndpoint
from leaf.serving.http_assets import execution_for_revision
from leaf.serving.http_routes import PostRoute, body_gate
from leaf.serving.revision_delivery import Delivery, runtime_element
from leaf.serving.served_state.service import PageSource, PageStateService
from leaf.source.file_bindings import bound_files
from leaf.source.layer import selected_layer
from leaf.source.passages import collapse
from leaf.source.registry.storage import layer_record, require_layer
from leaf.source.revision_artifact import read_revision
from leaf_website import SITE_MANIFEST
from leaf_website.saved_choice import answer_wordless

if TYPE_CHECKING:
    from websockets.sync.client import ClientConnection

    from leaf_website.storage import Publications

PORT = 8080
# The model every hosted task runs on. Its threads are titled on Codex's title
# model (`inference.codex.CODEX_MODEL`).
HOSTED_MODEL = "gpt-6-luna"
# Every thread runs the Leaf plugin's hooks, as a user's Codex does once they trust
# them. Codex runs a plugin's hooks only once its config records their hashes, and no
# one is here to review them, so each thread skips that review, for every hook source
# its Codex home has rather than the plugin's alone. The review keeps hooks a user
# never read off their machine, and here the agent already runs with full access to
# its container (`_start_thread`'s `sandbox`), so a hook can do nothing the agent's
# own commands couldn't.
THREAD_CONFIG = {"bypass_hook_trust": True}
WEBSITE_AGENT = "Agent"
WEBSITE_AGENT_SESSION = "leaf-website-agent"


def website_harness(thread_id: str, pid: int) -> EmbeddedHarness:
    """This container's own harness declaration, for the pages it claims.

    Nothing in the environment says what this is: the container drives App
    Server itself and starts every turn, so it declares itself, supplying the
    name a user sees and the App Server process its thread runs in, which the
    session lives as long as. Leaf's claim users then dispatch on that declaration
    exactly as they do on a session the environment did imply."""
    return EmbeddedHarness(session=thread_id, agent=WEBSITE_AGENT, pid=pid)


PUBLICATION = {"agent": WEBSITE_AGENT}
# The one origin a published document names itself by. A crawler reads a canonical
# link and a card image as absolute URLs, and both halves of the site — the build's
# edge shell and this adapter — have to name the same one.
SITE_ORIGIN = "https://leaf.page"
SITE_NAME = "leaf"
# A healthy App Server stream is quiet between items, so a running turn says nothing
# for stretches — through a model request, or a `leaf` command that renders a page.
# Past this bound the silence is no longer a turn working, and since the subscription
# that would carry its completion is the one that has gone quiet, waiting longer only
# postpones telling the user. It is the bound on a turn's silence, not on its length:
# the longest a served turn has gone between two notifications, over every turn a week
# of Workers Observability holds, is twelve seconds.
STREAM_SILENCE = 120.0
# How long a dispatch waits for a turn it interrupted to report that it ended. The
# user's request is held open for this, so it is short: a turn that will not stop
# leaves the thread to the next container start rather than the user to a spinner.
TURN_ABORT_WAIT = 20.0
# How much of a refusal's own words one record carries. Long enough for the
# sentence a boundary writes, short enough that one that writes a file cannot fill
# the log with it.
FAULT_DETAIL_LIMIT = 500
# Every failure a harness's failure answer reports, and the words the user gets for it. A code
# and its wording are one fact told to two audiences — `failure` is what the deployment
# verifier and the page read, the text is what the user reads — so they are declared
# together, here, rather than split across the boundaries that give up. The voice is the harness's, not the agent's: a
# failure answer written in the agent's first person is indistinguishable from an answer,
# which is the failure this whole path exists to make visible.
FAILURE_ANSWERS = {
    "startup_failed": ("The agent could not be started. Send it again to retry."),
    "rate_limited": (
        "This public demo is busy right now. Wait a minute, then send it again."
    ),
    # This one says only what the container observed: a turn may well have run, so a
    # sentence about the message never arriving would be wrong exactly where it matters
    # most.
    "turn_failed": (
        "The agent's turn ended without an answer. Send it again to retry."
    ),
}
CROWDED = "The demo is busy, so your answer will take longer."
# The one code the container writes from its own reading of a turn it followed. The
# rest arrive from the Worker, whose type for the codes it sends leaves this one out
# (`worker/src/agent.ts`), so that a failure answer claiming a turn was observed comes only
# from the code that observed it.
CONTAINER_FAILURE = "turn_failed"
AGENT_START_PATH = "/_leaf/agent/start"
AGENT_FAIL_PATH = "/_leaf/agent/fail"
AGENT_PREWARM_PATH = "/_leaf/agent/prewarm"
LEAF_COMMAND = str(launcher())
# The private diagnostic milestones consumed by hosted reply evaluations. Their
# producer owns these names; an arm lacking them cannot supply that experiment.
HOSTED_TURN_RECORDS = {
    "terminal": "turn_stream_completed",
    "following": "turn_following_ended",
}
# All the agent is told, in place of Codex's own instructions, which are long and for a
# person's coding session. Every model request carries these, and they count toward the
# tokens a minute that all visitors share.
CODEX_INSTRUCTIONS = (
    (Path(__file__).parent / "hosted-agent.md").read_text(encoding="utf-8").strip()
)


def log_agent(event: str, **fields) -> None:
    """Emit content-free boundary readings searchable by each accepted event."""
    event_ids = fields.pop("eventIds", None)
    readings = (
        ({**fields, "eventId": event_id} for event_id in event_ids)
        if event_ids is not None
        else (fields,)
    )
    for reading in readings:
        line = json.dumps(
            {"component": "leaf-agent", "event": event, **reading},
            separators=(",", ":"),
        )
        # One write, newline included, since other threads log too.
        print(f"{line}\n", end="", flush=True)


def elapsed_ms(started: float) -> int:
    """Milliseconds since a `time.monotonic()` reading, as records' durationMs."""
    return round((time.monotonic() - started) * 1000)


def bounded_detail(message: str) -> str:
    """Keep a refusal's own words, and only as much of them as a record carries.

    An exception message is not always a sentence: a spawn that never became ready
    raises with App Server's whole log as its message. A record is not where a log
    file belongs, and the reason a process exited is at the end of its log rather
    than the start, so the tail is the part worth keeping.
    """
    if len(message) <= FAULT_DETAIL_LIMIT:
        return message
    return f"…{message[-FAULT_DETAIL_LIMIT:]}"


def terminal_fault(terminal: dict) -> dict:
    """Read why a turn App Server itself reports as failed did not complete."""
    error = terminal.get("error")
    if not isinstance(error, dict) or not error.get("message"):
        return {}
    return {"detail": bounded_detail(error["message"])}


def fault_fields(error: BaseException) -> dict:
    """Record what went wrong, not only which class said so.

    A boundary this adapter does not own — App Server, the container runtime — says
    why it refused in the exception's message, and the class alone cannot carry that:
    without the message, `AppServerRequestRejected: thread/resume` and
    `AppServerRequestRejected: unknown thread` are one record. `bounded_detail` cuts a
    long message short.

    The message can quote the user. `turn/start` carries the delivery, which holds the
    user's words, so its refusal may quote them, and a `page_fault` records any
    exception that answered 500 (`record_fault`).
    """
    message = bounded_detail(str(error))
    return {"error": type(error).__name__, **({"detail": message} if message else {})}


def agent_event_fields(event_ids: tuple[str, ...]) -> dict:
    """Keep every accepted event searchable when one turn carries a batch."""
    if len(event_ids) == 1:
        return {"eventId": event_ids[0]}
    return {"eventIds": event_ids}


class _Binding(Slot):
    """A published page's immutable delivery metadata."""


def page_binding(page_dir: Path) -> dict | None:
    """Read a published page's preview metadata once while this process keeps the
    page (`leaf.base.page_memory`), refusing a page at another protocol, as reading
    its layer record does (`registry.storage.layer_record`)."""

    def bind() -> dict | None:
        require_layer(page_dir)
        return preview_metadata(page_dir)

    return memo(page_dir, _Binding).get(None, bind)


def site_metadata(page_root: str, page: dict) -> str:
    """Compose one published page's link card from its manifest entry.

    Every document already names its page as canonical, which is what tells a crawler
    that a clean route, its stamped versions and its revisions are one page. What a
    publication adds is the part that needs an origin: the absolute address an
    unfurler shows, and the image it draws beside it.

    Each declaration is marked as delivery's own, so a revision arriving at a page
    someone is reading brings the author's head across without this one riding in.
    """
    title = page["title"]
    properties = {
        "og:type": "website",
        "og:site_name": SITE_NAME,
        "og:title": title,
        "og:description": page["description"],
        "og:url": f"{SITE_ORIGIN}{page_root}/",
        "og:image": SITE_ORIGIN + page["image"],
        "og:image:alt": title,
    }
    return "".join(
        runtime_element("meta", {"property": name, "content": content})
        for name, content in properties.items()
    ) + runtime_element(
        "meta", {"name": "twitter:card", "content": "summary_large_image"}
    )


def agent_attempt(event_id: str) -> str:
    """The durable reply attempt owned by one user message."""
    return f"website-agent-{event_id}"


def input_holders(page_dir: Path, page: PageTransaction) -> dict[str, str | None]:
    """Each input the page owes an answer, in log order, with the provider thread whose
    turn has it, or None where the next turn is to take it: no turn was handed it, or
    the one that was ended before its model read it (`delivery.deliverable`).

    After them, with None, each press that asks the agent to act and owes no answer
    (`workflows.requests`), until a turn has it. It then leaves, since nothing in the log
    settles it and no turn's ending has a failure answer to write for it. One an undo
    brought back, which a turn had before, is not past the cursor."""
    work = read_work(page_dir, page.events)
    waiting = {event["id"] for event in deliverable(page, work)}
    holders = {
        item["input"]: None if item["input"] in waiting else item["delivery_session"]
        for item in work.answers
    }
    for press in requests(work.durable):
        if press["id"] in waiting and press["seq"] > page.cursor:
            holders.setdefault(press["id"], None)
    return holders


def write_failure_answer(
    page_dir: Path,
    responds: str,
    failure: str,
    *,
    only_if_unclaimed: bool = True,
) -> dict | None:
    """Write the one failure answer that tells a user no answer to their move is
    coming.

    This is the only harness writer of `failure`, so a user meets every giving-up
    boundary — the Worker's rate limiter, a dispatch that threw, a turn this
    container followed to nothing — in one shape per move: `fail_answer` writes the
    failure the move's own answer takes, whether the move was a message or an answer
    to a page Ask.

    Only the move is named. A reply's address is not always the move — a gesture on a
    widget in thread markup is answered on the thread holding it — and
    the writer resolves that from the same reading either way, so naming it here would
    be a second answer to a question the writer already answers. It would also be the
    wrong one on a repeat: the Worker retries the same request, and once the first
    failure answer has settled the move, nothing outside the log can say where its reply went.
    The durable `attempt` is what makes that repeat idempotent, and the writer consults
    it before the address.

    `only_if_unclaimed` names who is asking. A boundary that gave up before any turn
    took the move must not answer for the turn that did, so it leaves a move a turn has
    (`input_holders`) alone. The turn that took it is the one writer for which the
    pickup is its own, and it says so, because otherwise a turn that ends without an
    answer can be given a failure answer by nobody at all.
    """

    def unclaimed(page: PageTransaction) -> bool:
        return input_holders(page_dir, page).get(responds) is None

    return fail_answer(
        page_dir,
        responds,
        failure,
        FAILURE_ANSWERS[failure],
        attempt=agent_attempt(responds),
        identity={"agent": WEBSITE_AGENT, "session": WEBSITE_AGENT_SESSION},
        fence=unclaimed if only_if_unclaimed else None,
    )


def fail_unanswered(
    page_dir: Path,
    session_id: str,
    started_with: list[dict],
    record: Callable[..., None],
) -> None:
    """Tell the user no answer is coming, for each move the provider thread
    `session_id` took and still owes one, once its last turn has closed: when a
    follower sees its turn end, and when a resumed thread had its last turn end with
    nobody following it.

    A turn that wrote its answers — a reply or a stamped version — settled those
    moves, and this passes over them. What is left is every other way a turn
    can end — failed, interrupted, or completed without writing an answer — where
    the page would otherwise show a move picked up by a turn that is gone, with no
    answer and nothing to redeliver it. The failure answer claims no more than the absence
    of an answer, because that is all this observed.

    The moves are the ones the thread's turns read, which include any the plugin's
    hooks handed them that the thread's transcript shows (`delivery.confirm_entered`),
    and `started_with`, the updates of the delivery a followed turn started with,
    read or not, so a fault that ends every turn can't start turns for ever. A move a
    hook handed over and no model read waits for the next turn (`input_holders`). A
    thread runs one turn at a time, and the harness's lock keeps the next from starting
    until this returns, so every such pickup belongs to a turn that has ended.
    """
    codex = CodexHarness(session=session_id, agent=WEBSITE_AGENT)
    confirm_entered(codex, {"transcript_path": codex.transcript_path(session_id)})
    with PageTransaction(page_dir) as page:
        holders = input_holders(page_dir, page)
    named = {target["responds"] for target in started_with}
    targets = [
        *started_with,
        *(
            {"page": str(page_dir), "responds": move}
            for move, holder in holders.items()
            if holder == session_id and move not in named
        ),
    ]
    settled = outstanding = 0
    fault: Exception | None = None
    for target in targets:
        # Each move is owed its own failure answer, so one that cannot be written leaves
        # the rest still to try. Its fault belongs to whoever sees it raised.
        try:
            answer = write_failure_answer(
                Path(target["page"]),
                target["responds"],
                CONTAINER_FAILURE,
                only_if_unclaimed=False,
            )
        except Exception as error:
            fault = fault or error
            outstanding += 1
            continue
        settled += answer is not None
    # A turn that answered everything it was given owes no record of how far its
    # failure answers got.
    if settled or fault is not None:
        record("turn_failure_reported", settled=settled, outstanding=outstanding)
    if fault is not None:
        raise fault


def answer_presses(
    page_dir: Path, inputs: Collection[str], record: Callable[..., None]
) -> None:
    """Have each press among `inputs` that is over end with words on the page, and record
    each one the site had to write (`saved_choice.answer_wordless`)."""
    for press in answer_wordless(page_dir, inputs):
        record("press_answered_by_site", page=page_dir.name, control=press["widget"])
    activate_source(page_dir)


def pending_agent_inputs(page_dir: Path) -> dict[str, str | None]:
    """Admit a hosted dispatch against the source and one page snapshot.

    Membership says a move still needs a turn or its answer. Its value names an existing
    provider delivery, or None where the harness may start one.
    """
    with activated_page(page_dir) as (page, activation):
        if activation.error:
            raise ValueError(activation.error)
        return input_holders(page_dir, page)


def next_unaccepted_agent_event(
    page_dir: Path,
    *,
    excluding: tuple[str, ...] = (),
) -> str | None:
    """Return the next update a turn is to take and none has (`input_holders`).

    This asks the log what the page still owes, and nothing more. Activating the source
    first and refusing a page whose `index.html` no longer opens would put a start-door
    condition in front of a reading that does not need one: the answers owed and workflows
    come out of the log either way. The refusing belongs at the door, and the door
    already holds it — `attach` reaches `pending_agent_inputs`, which raises on such a
    page — so a start there throws to a caller that writes the move's failure answer. Held here
    instead, the refusal would come before any move was named, which is the one shape
    that answers none of them: a turn whose own work left the page unopenable faults
    while closing, and the ending that has to tell its user so cannot get as far as
    asking who to tell.
    """
    with PageTransaction(page_dir) as page:
        return next(
            (
                move
                for move, holder in input_holders(page_dir, page).items()
                if move not in excluding and holder is None
            ),
            None,
        )


def mark_retry(page_dir: Path, move: str) -> None:
    """Queue `move`, which a lost container left, for the turn this container is about
    to start on it. Nothing else on this site writes a `queued` pickup, so a move that
    has one was queued by an earlier container and lost with it too, and is refused."""
    with PageTransaction(page_dir) as page:
        named = [event for event in page.events if event["id"] == move]
        if not record_pickup(
            page, named, phase="queued", session=WEBSITE_AGENT_SESSION
        ):
            raise RuntimeError("an earlier container already tried this update again")


class AgentHarness(Protocol):
    """The hosted-agent operations a website request can invoke."""

    def attach(self, page_dir: Path, event_id: str) -> str | None: ...

    def take_up(self, page_dir: Path, publish: Callable[[], None]) -> None: ...

    def failure_answer(
        self, page_dir: Path, event_id: str, failure: str
    ) -> dict | None: ...


class AgentProcess(Protocol):
    """The provider process identity passed to a delivery's page claim."""

    @property
    def pid(self) -> int: ...


# The functional form keeps schema fields out of vulture's variable scan.
TokenUsage = TypedDict(  # noqa: UP013
    "TokenUsage",
    {
        "modelRequests": int,
        "inputTokens": int,
        "cachedInputTokens": int,
        "outputTokens": int,
    },
)


class HostedTurn:
    """One delivery's hosted turn, from the start that made it to its accounting.

    The turn exists because `turn/start` answered with it, so the follower knows
    which turn is its own before reading a notification. `thread/start` and
    `thread/resume` subscribed the connection the turn was started on, so it
    carries everything the turn will say. The connection belongs to the turn for
    the turn's whole life, and nothing here reconnects: losing it is the turn
    ending.

    A completion notification is the ordinary ending. A connection that drops, a
    silence past `STREAM_SILENCE`, and any fault in this code are endings as well,
    and this host closes those by interrupting the provider turn, so a turn the
    page has stopped watching is not left running. Every ending closes the turn on
    the page and writes a failure answer for any move the turn was carrying that still has
    no answer.

    Boundary readings also enter the page's private diagnostic log, content-free.
    The follower's final record comes after cleanup and continuation, not just
    provider completion.
    """

    def __init__(
        self,
        harness,
        page_dir: Path,
        thread_id: str,
        delivery: dict,
        event_ids: tuple[str, ...],
        turn_id: str,
        socket,
        *,
        lifecycle: dict,
        buffered=(),
    ):
        self.harness = harness
        self.page_dir = page_dir
        self.session_id = thread_id
        self.delivery = delivery
        self.event_ids = event_ids
        self.turn_id = turn_id
        self.generation = lifecycle["generation"]
        self.socket = socket
        self.buffered = buffered
        self.fields = agent_event_fields(event_ids)
        self.fault: dict | None = None
        self.started = time.monotonic()
        self.first_notification = False
        self.crowded = False
        self.announced = False
        self.item_started_at: dict[str, int] = {}
        # What the turn's model requests read and wrote, summed over the requests.
        self.tokens: TokenUsage = {
            "modelRequests": 0,
            "inputTokens": 0,
            "cachedInputTokens": 0,
            "outputTokens": 0,
        }

    def elapsed(self) -> int:
        return elapsed_ms(self.started)

    def record(self, event: str, **fields) -> None:
        append_observations(
            self.page_dir,
            [
                {
                    "source": "server",
                    "type": event,
                    **self.fields,
                    "turnId": self.turn_id,
                    **fields,
                }
            ],
        )
        log_agent(event, **self.fields, turnId=self.turn_id, **fields)

    def epoch(self) -> dict | None:
        """The session record while it still names this turn's generation and turn,
        so an old follower never closes a newer lifetime that reuses the id."""
        current = session_record(self.session_id)
        if (
            session_live(current)
            and current["generation"] == self.generation
            and current["turn"] == self.turn_id
        ):
            return current
        return None

    def follow(self) -> None:
        """Read this turn's connection to its end, and account for how it ended."""
        try:
            self.begin()
            terminal = follow_turn(
                self.socket,
                self.session_id,
                turn_id=self.turn_id,
                buffered=self.buffered,
                silence=STREAM_SILENCE,
                on_notification=self.observe,
            )
        except Exception as error:
            terminal = self.ended(error)
        finally:
            self.socket.close()
        self.commit(terminal)

    def begin(self) -> None:
        """Record this delivery as opened in its provider turn.

        The `turn/start` request carried this delivery both as its
        `clientUserMessageId` and as its `leaf_delivery` tool output, and App Server
        answered with the turn it made from it, so the turn named here is this
        delivery's without anything having to read it back off the stream.
        """
        self.record("turn_following_started")
        if not turn_open(self.epoch()):
            raise RuntimeError("the hosted turn no longer owns its session epoch")
        if not record_taken(self.delivery, self.session_id, self.turn_id):
            raise RuntimeError("the App Server delivery no longer owns its page")
        self.record("turn_delivery_bound", deliveryId=self.delivery["id"])

    def observe(self, message: dict) -> None:
        """Record what one notification said: the turn's token use, the timing of
        each item it starts and completes, and how each of the plugin's hooks ran.

        The visitor reads two of them as progress messages (`say`): a refusal for the
        model's rate limit, unless that line is the last one said, and the agent's
        first message that Codex marks `commentary`, which says what it is about to do.
        Any other message may be the one that closes the turn, so it isn't shown."""
        method = message.get("method")
        params = message.get("params") or {}
        if not self.first_notification:
            self.first_notification = True
            self.record("turn_first_notification", durationMs=self.elapsed())
        if method == "error":
            if (
                params["willRetry"]
                and rate_limited(params["error"])
                and not self.crowded
            ):
                self.crowded = True
                self.say(CROWDED)
        elif method == "thread/tokenUsage/updated":
            request = params["tokenUsage"]["last"]
            self.tokens["modelRequests"] += 1
            for field in ("inputTokens", "cachedInputTokens", "outputTokens"):
                self.tokens[field] += request[field]
        elif method == "hook/completed" and params.get("turnId") in (
            None,
            self.turn_id,
        ):
            run = params["run"]
            self.record(
                "turn_hook_completed",
                hookEvent=run["eventName"],
                status=run["status"],
                **(
                    {"durationMs": run["durationMs"]}
                    if run.get("durationMs") is not None
                    else {}
                ),
            )
        elif method in {"item/started", "item/completed"} and (
            params.get("turnId") in (None, self.turn_id)
        ):
            item = params["item"]
            if method == "item/started":
                at = params["startedAtMs"]
                self.item_started_at[item["id"]] = at
                self.record(
                    "turn_item_started",
                    itemId=item["id"],
                    itemType=item["type"],
                    itemAtMs=at,
                )
                return
            at = params["completedAtMs"]
            started_at = self.item_started_at.pop(item["id"], None)
            self.record(
                "turn_item_completed",
                itemId=item["id"],
                itemType=item["type"],
                itemAtMs=at,
                **({"durationMs": at - started_at} if started_at is not None else {}),
                **({"status": item["status"]} if item.get("status") else {}),
                **(
                    {"exitCode": item["exitCode"]}
                    if item.get("exitCode") is not None
                    else {}
                ),
            )
            if (
                item["type"] == "agentMessage"
                and item.get("phase") == "commentary"
                and not self.announced
            ):
                self.announced = True
                self.crowded = False
                self.say(collapse(item["text"]))

    def say(self, line: str) -> None:
        """Post `line` on each comment this turn holds and hasn't answered, as the agent
        posts its own progress, so the next line or the answer there replaces it."""
        with PageTransaction(self.page_dir) as page:
            answers = read_work(self.page_dir, page.events).answers
        for item in answers:
            reference = item["answer"].get("ref")
            if reference is None or item["delivery_session"] != self.session_id:
                continue
            # The visitor can write in the thread again before the line goes in, and the
            # agent's words can be ones Leaf doesn't post.
            with suppress(Refused):
                post_answer(
                    reference,
                    line,
                    ephemeral=True,
                    identity={"agent": WEBSITE_AGENT, "session": self.session_id},
                )

    def ended(self, error: BaseException) -> dict:
        """End the provider turn this container has stopped reading, and compose its
        terminal.

        Nobody else is watching it: every follower here interrupts its turn before
        it stops, and the user's only way back to this thread is a container that
        finds it idle. Closing a connection ends no turn, and App Server runs it
        either way.
        """
        self.harness._interrupt(self.session_id, self.turn_id, **self.fields)
        self.fault = fault_fields(error)
        fault = type(error).__name__
        detail = f"{fault}: {error}" if str(error) else fault
        return {
            "id": self.turn_id,
            "status": "failed",
            "error": {"message": f"App Server turn stream failed: {detail}"},
        }

    def commit(self, terminal: dict) -> None:
        """Account for the turn on the page: its claim, a failure answer for each move it
        leaves unanswered, and words for each press it ended without any.

        Under the harness's lock, because a turn ending and a turn starting read and
        write the same page, and whichever takes the lock second reads what the
        first left. The record goes out before it, so that what it carries is how
        the turn ended rather than how accounting for it went. Closing the turn
        re-reads the page, which the turn's own work may have left unopenable, and
        the user is owed the failure answers whether or not it does, so they run from the
        `finally`.
        """
        self.record(
            HOSTED_TURN_RECORDS["terminal"],
            durationMs=self.elapsed(),
            status=terminal.get("status"),
            **self.tokens,
            **(self.fault or terminal_fault(terminal)),
        )
        with self.harness.lock:
            try:
                self.harness._finish_turn(
                    self.page_dir, self.session_id, terminal, expected=self.epoch()
                )
            finally:
                self._fail_unanswered()
            self._answer_wordless()

    def _answer_wordless(self) -> None:
        """Have each press this turn took end with words on the page (`saved_choice`)."""
        since = min(
            event["seq"]
            for batch in self.delivery["batches"]
            for event in batch["events"]
        )
        with PageTransaction(self.page_dir) as page:
            holders = input_holders(self.page_dir, page)
            taken = {event["id"] for event in page.events if event["seq"] >= since}
        waiting = {move for move, holder in holders.items() if holder is None}
        answer_presses(self.page_dir, taken - waiting, self.record)

    def _fail_unanswered(self) -> None:
        fail_unanswered(
            self.page_dir,
            self.session_id,
            delivery_owed_updates(self.delivery),
            partial(self.record, deliveryId=self.delivery["id"]),
        )


class WebsiteCodexHarness:
    """Own one private App Server and attach real Leaf delivery to its tasks."""

    def __init__(
        self,
        codex_path: str | None = None,
        log_path: Path | None = None,
    ):
        self.codex_path = codex_path or shutil.which("codex")
        self.log_path = log_path
        self.server_resources = ExitStack()
        self.endpoint = ""
        self.process: subprocess.Popen | None = None
        self.lock = threading.Lock()
        self.next_request_id = 0
        self.waiter_leases = {}
        self.stop_event = threading.Event()
        self.following_threads: set[str] = set()
        # Each turn's follower while it runs, which `close` waits for.
        self.followers: set[threading.Thread] = set()

    def prewarm(self) -> threading.Thread:
        """Start App Server behind HTTP readiness instead of the first agent request."""
        thread = threading.Thread(
            target=self._prewarm,
            name="leaf-codex-prewarm",
            daemon=True,
        )
        thread.start()
        return thread

    def _prewarm(self) -> None:
        started = time.monotonic()
        log_agent("app_server_prewarm_started")
        leaf_cli = threading.Thread(
            target=self._warm_leaf_cli,
            name="leaf-cli-prewarm",
            daemon=True,
        )
        leaf_cli.start()
        try:
            with self.lock:
                self._ensure_server()
        except (OSError, RuntimeError, Refused) as error:
            log_agent(
                "app_server_prewarm_failed",
                durationMs=elapsed_ms(started),
                **fault_fields(error),
            )
            return
        log_agent(
            "app_server_prewarm_completed",
            durationMs=elapsed_ms(started),
        )

    def _warm_leaf_cli(self) -> None:
        """Populate the runtime file cache before Codex needs its first Leaf command."""
        started = time.monotonic()
        log_agent("leaf_cli_prewarm_started")
        try:
            subprocess.run(
                [LEAF_COMMAND, "--version"],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=True,
                timeout=20,
            )
        except (OSError, subprocess.SubprocessError) as error:
            log_agent(
                "leaf_cli_prewarm_failed",
                durationMs=elapsed_ms(started),
                **fault_fields(error),
            )
            return
        log_agent(
            "leaf_cli_prewarm_completed",
            durationMs=elapsed_ms(started),
        )

    def _hold_waiter(self, page_dir: Path, thread_id: str) -> None:
        if thread_id in self.waiter_leases:
            return
        path = waiter_lease_path(page_dir, thread_id)
        assert path is not None
        lease = take_wait_lease(path)
        if lease is None:
            raise RuntimeError("another Leaf waiter already owns this Codex task")
        self.waiter_leases[thread_id] = lease

    def close(self) -> None:
        """Stop the App Server and release this harness's listening proof, and return
        once each turn it followed has ended. A turn the stop cuts off writes the
        failure answers it owes as it ends, and the server's stop publishes the page only
        after this returns (`close_on_signal`), so the answer reaches the page store."""
        self.stop_event.set()
        with self.lock:
            for lease in self.waiter_leases.values():
                release_lease(lease)
            self.waiter_leases.clear()
            self.process = None
            followers = list(self.followers)
        self.server_resources.close()
        for follower in followers:
            follower.join()

    def _ensure_server(self) -> subprocess.Popen:
        if self.stop_event.is_set():
            raise RuntimeError("the website harness is closed")
        if self.codex_path is None:
            raise RuntimeError("cannot find the `codex` executable on PATH")
        if self.process is None or self.process.poll() is not None:
            self.server_resources.close()
            self.process = None
            started = time.monotonic()
            log_agent("app_server_spawn_started")
            self.endpoint, self.process = self.server_resources.enter_context(
                private_app_server(
                    self.codex_path,
                    env=os.environ
                    | {
                        "PATH": os.pathsep.join(
                            (str(Path(LEAF_COMMAND).parent), os.environ.get("PATH", ""))
                        ),
                    },
                    cwd=os.environ.get("LEAF_SITE_ROOT", "/app/site"),
                    log_path=self.log_path,
                )
            )
            log_agent("app_server_spawn_completed", durationMs=elapsed_ms(started))
        return self.process

    def _request(
        self, resources: ExitStack, method: str, params: dict
    ) -> tuple[ClientConnection, dict, list[dict]]:
        """Open a subscription whose socket the caller owns until it starts a follower."""
        socket = app_server_connect(self.endpoint)
        resources.callback(socket.close)
        pending = []
        app_server_handshake(
            socket,
            self._request_id(),
            "leaf-website",
            "Leaf website",
            pending.append,
        )
        result = self._send(socket, method, params, pending)
        return socket, result, pending

    def _follow(self, turn: HostedTurn, resources: ExitStack) -> None:
        """Transfer the request's subscription to the turn's background follower.
        The caller holds `self.lock` (`attach`)."""
        self.following_threads.add(turn.session_id)
        follower = threading.Thread(
            target=self._run_follow_turn, args=(turn,), daemon=True
        )
        self.followers.add(follower)
        try:
            follower.start()
        except BaseException:
            self.followers.discard(follower)
            self.following_threads.discard(turn.session_id)
            self._interrupt(turn.session_id, "", **agent_event_fields(turn.event_ids))
            close_session_turn(turn.session_id)
            raise
        resources.pop_all()

    def _run_follow_turn(self, turn: HostedTurn) -> None:
        """Hold one thread's delivery scheduling seat, then hand the page on.

        Handing it on is part of the ending rather than a reward for a clean one: a
        follower that faulted leaves the same page with the same moves outstanding as
        one that did not, and this is the only place either is looked at.
        """
        completed = False
        try:
            try:
                turn.follow()
            finally:
                with self.lock:
                    self.following_threads.discard(turn.session_id)
                self._continue_page(turn.page_dir, turn.event_ids)
            completed = True
        finally:
            turn.record(HOSTED_TURN_RECORDS["following"], completed=completed)
            with self.lock:
                self.followers.discard(threading.current_thread())

    def take_up(self, page_dir: Path, publish: Callable[[], None]) -> None:
        """Continue a page this container restored, as it first opens it, from what the
        container before it left unanswered. A page that owes nothing starts no scan,
        which could take a comment sent meanwhile before the Worker counts its start."""
        with PageTransaction(page_dir) as page:
            restored = frozenset(
                move
                for move, holder in input_holders(page_dir, page).items()
                if holder is None
            )
        if restored:
            threading.Thread(
                target=self._continue_page,
                args=(page_dir, (), restored, publish),
                daemon=True,
            ).start()

    def _continue_page(
        self,
        page_dir: Path,
        excluding: tuple[str, ...],
        restored: frozenset[str] = frozenset(),
        publish: Callable[[], None] = lambda: None,
    ) -> None:
        """Start the page's next unanswered move, failing each start that cannot.

        It runs once per turn ending, and once as a container first opens a page it
        restored that owes an answer (`take_up`), so a move still outstanding when it
        returns has no delivery holding it, no dispatch behind it and no later scan
        coming until another container restores the page: the page reads
        `ready` against that move until its user sends another one. A start
        that throws therefore cannot be the end of the chain. Its move gets the
        `startup_failed` failure answer — nobody else can write one, because the user's
        request for it was answered `started` on the turn that was already running,
        which ended the Worker's dispatch — and the scan runs again for the next
        move. A candidate that settled before attachment also leaves no handoff,
        so it joins `excluding` with failed starts and the scan continues.

        An accepted delivery or live follower is the handoff that ends this loop:
        that owner will continue the page when its turn ends. Merely naming a
        candidate or finding an old page claim hands nothing on.

        A move the page owed as it was `restored` starts only once `publish` has stored
        its mark (`mark_retry`), and one already marked fails, so a move that ends each
        container it reaches starts one more and no others. A move sent since is no
        container's loss yet, and starts unmarked.
        """
        while not self.stop_event.is_set():
            with self.lock:
                continuation = next_unaccepted_agent_event(
                    page_dir, excluding=excluding
                )
            if continuation is None:
                return
            try:
                if continuation in restored:
                    mark_retry(page_dir, continuation)
                    publish()
                if self.attach(page_dir, continuation) is not None:
                    return
            except Exception:
                # `attach` has already recorded its fault; what this adds is which of
                # the two owners answered for it. Every class, because what the user
                # is owed does not depend on which one: this is the top of a daemon
                # thread, and anything not caught here is a traceback on stdout and a
                # page that waits forever.
                accepted = self.failure_answer(page_dir, continuation, "startup_failed")
                log_agent(
                    "container_continuation_failure_answered",
                    eventId=continuation,
                    settled=accepted is not None,
                )
            excluding = (*excluding, continuation)

    def _finish_turn(
        self,
        page_dir: Path,
        thread_id: str,
        turn: dict,
        *,
        expected: dict | None,
    ) -> None:
        """Close one observed provider turn without inventing a Leaf response.

        How the turn ended is already on the record: `turn_stream_completed` carries
        its status and fault before this runs.
        """
        with activated_page(page_dir) as (page, activation):
            with flocked(session_lock_path(thread_id)):
                current = session_record(thread_id)
                claim = page.active_claim
                if (
                    expected is not None
                    and current == expected
                    and claim
                    and claim["id"] == thread_id
                    and claim["turn"] == turn["id"]
                ):
                    hand_over(page)
                    advance_turn(thread_id, turn["id"], running=False)
        if activation.error:
            raise ValueError(activation.error)

    def _interrupt(self, thread_id: str, turn_id: str, **fields) -> None:
        """End a provider turn nothing is watching any more.

        App Server runs the turn in a child process of this container, and a Leaf
        connection is only a reader of it: closing one ends nothing. So whenever a
        follower stops before its turn does, this says so to the provider, which
        answers with `turn/completed` for the interrupted turn and leaves the thread
        idle for the next delivery. It takes its own connection because the one the
        follower held is usually what failed.

        A turn that has already ended refuses this ("no active turn to interrupt"),
        which is a race with the ending this follower missed rather than a fault,
        and so is recorded like any other refusal and not raised.
        """
        socket = None
        try:
            socket = app_server_connect(self.endpoint)
            app_server_handshake(
                socket,
                self._request_id(),
                "leaf-website",
                "Leaf website",
            )
            self._send(
                socket,
                "turn/interrupt",
                {"threadId": thread_id, "turnId": turn_id},
            )
            log_agent("turn_interrupted", turnId=turn_id or None, **fields)
        except Exception as error:
            # This runs where a turn is already ending badly, so a fault of its own
            # would replace the ending its caller is in the middle of accounting for.
            log_agent(
                "turn_interrupt_failed",
                turnId=turn_id or None,
                **fields,
                **fault_fields(error),
            )
        finally:
            if socket is not None:
                socket.close()

    def _send(
        self,
        socket,
        method: str,
        params: dict,
        pending: list[dict] | None = None,
    ) -> dict:
        """Request on one of this harness's connections, under its own request ids."""
        return app_server_request(
            socket,
            method,
            self._request_id(),
            params,
            pending.append if pending is not None else None,
        )

    def _request_id(self) -> int:
        request_id = self.next_request_id
        self.next_request_id += 1
        return request_id

    def _start_turn(
        self,
        socket,
        page_dir: Path,
        thread_id: str,
        process: AgentProcess,
        pending: list[dict] | None = None,
    ) -> HostedTurn:
        started = time.monotonic()
        self._hold_waiter(page_dir, thread_id)
        prepared = prepare_codex_delivery(
            page_dir, website_harness(thread_id, process.pid)
        )
        prepared_events = tuple(
            event["id"]
            for batch in prepared.payload["batches"]
            for event in batch["events"]
        )
        log_agent("turn_start_started", **agent_event_fields(prepared_events))
        try:
            admitted = start_app_server_delivery(
                lambda method, params: self._send(socket, method, params, pending),
                thread_id,
                prepared.payload,
            )
        except (RuntimeError, Refused) as error:
            # No turn to follow, and after an uncertain start possibly one this
            # request made and never named. This harness owns the thread, so it tells
            # the provider to drop whatever it began rather than waiting to adopt it.
            # Its input stays unread, and the next start takes it up
            # (`prepare_codex_delivery`).
            self._interrupt(thread_id, "", **agent_event_fields(prepared_events))
            restore_page_claim(page_dir, prepared.claim_transition)
            raise RuntimeError(f"Codex App Server did not start a turn: {error}") from (
                error
            )
        turn_id = admitted["turn"]
        log_agent(
            "turn_start_acknowledged",
            **agent_event_fields(prepared_events),
            turnId=turn_id,
            durationMs=elapsed_ms(started),
        )
        # App Server answered for the turn it made from this delivery, so the follower
        # knows which turn is its own before it reads anything. The answer names a turn
        # of this delivery's rather than another request's because `turn/start` steers
        # into a turn already running, and every caller here sends one against a thread
        # it has read as not active — the container being App Server's only client,
        # nothing starts one in between.
        return HostedTurn(
            self,
            page_dir,
            thread_id,
            prepared.payload,
            prepared_events,
            turn_id,
            socket,
            lifecycle=admitted,
            buffered=tuple(pending or ()),
        )

    def _end_unfollowed_turn(
        self,
        socket,
        thread_id: str,
        pending: list[dict],
        event_id: str,
    ) -> None:
        """Stop the turn a resumed thread is running, and wait for it to end.

        This is the one turn nothing in the container can be following — every
        follower interrupts its turn before it stops — so it is a turn left by a
        container that died mid-turn, whose answer can reach nobody. The interrupt
        carries no turn id, which is the form that asks App Server to stop whatever
        is running and answers straight away; the ending itself arrives as
        `turn/completed` on this resumed subscription. Its notifications are the old
        turn's, so they go no further than this.
        """
        started = time.monotonic()
        log_agent("turn_abandoned_interrupt_started", eventId=event_id)
        self._send(
            socket,
            "turn/interrupt",
            {"threadId": thread_id, "turnId": ""},
            pending,
        )
        try:
            turn = follow_turn(
                socket,
                thread_id,
                buffered=pending,
                deadline=time.monotonic() + TURN_ABORT_WAIT,
            )
        except TimeoutError:
            raise RuntimeError(
                "the running Codex App Server turn did not stop"
            ) from None
        pending.clear()
        log_agent(
            "turn_abandoned_interrupt_completed",
            eventId=event_id,
            turnId=turn["id"],
            durationMs=elapsed_ms(started),
        )

    def _start_thread(
        self, page_dir: Path, process: AgentProcess, event_id: str
    ) -> str:
        started = time.monotonic()

        with ExitStack() as resources:
            socket, result, pending = self._request(
                resources,
                "thread/start",
                {
                    "model": HOSTED_MODEL,
                    "cwd": str(page_dir),
                    "approvalPolicy": "never",
                    # The outer Cloudflare Container is the per-user VM sandbox. Its
                    # kernel does not permit Codex's nested bubblewrap namespaces.
                    "sandbox": "danger-full-access",
                    "baseInstructions": CODEX_INSTRUCTIONS,
                    "config": {**THREAD_CONFIG, "model_reasoning_effort": "low"},
                },
            )
            turn = self._start_turn(
                socket, page_dir, result["thread"]["id"], process, pending
            )
            self._follow(turn, resources)
        log_agent(
            "thread_start_completed",
            eventId=event_id,
            durationMs=elapsed_ms(started),
        )
        return result["thread"]["id"]

    def _resume_and_start(
        self,
        page_dir: Path,
        thread_id: str,
        process: AgentProcess,
        event_id: str,
    ) -> bool:
        started = time.monotonic()
        with ExitStack() as resources:
            try:
                socket, result, pending = self._request(
                    resources,
                    "thread/resume",
                    {
                        "threadId": thread_id,
                        "cwd": str(page_dir),
                        "excludeTurns": True,
                        "config": THREAD_CONFIG,
                    },
                )
            except RuntimeError:
                return False
            if result["thread"]["status"]["type"] == "active":
                # A turn is running that this container is not following, so its
                # answer has nowhere to go and the user is waiting behind it.
                # Ending it is what makes the thread the user's again; App Server
                # says when it has, on the subscription this resume just opened.
                self._end_unfollowed_turn(socket, thread_id, pending, event_id)
            # No turn runs on the thread now, so the moves its earlier turns took
            # and left unanswered have no turn coming for them, whether the last
            # one ended just now or while no follower watched it.
            close_session_turn(thread_id)
            fail_unanswered(
                page_dir, thread_id, [], partial(log_agent, eventId=event_id)
            )
            turn = self._start_turn(socket, page_dir, thread_id, process, pending)
            self._follow(turn, resources)
        log_agent(
            "thread_resume_completed",
            eventId=event_id,
            durationMs=elapsed_ms(started),
        )
        return True

    def attach(self, page_dir: Path, event_id: str) -> str | None:
        """Deliver a pending move, returning the owner that takes the page on.

        An accepted delivery or a live follower owns the continuation, including
        an uncertain start whose pickup is not admitted yet. A source recheck that
        finds the move settled returns None when no such owner took it; an old
        page claim names only a candidate provider task, never a handoff.
        """
        started = time.monotonic()
        log_agent("container_start_received", eventId=event_id)
        try:
            with self.lock:
                inputs = pending_agent_inputs(page_dir)
                thread_id = inputs.get(event_id)
                if event_id in inputs and thread_id is None:
                    server_started = time.monotonic()
                    process = self._ensure_server()
                    log_agent(
                        "app_server_available",
                        eventId=event_id,
                        durationMs=elapsed_ms(server_started),
                    )
                    claim = page_claim(page_dir)
                    thread_id = (
                        claim["id"]
                        if claim and claim["harness"] == EmbeddedHarness.name
                        else None
                    )
                    # Startup can wait while another writer answers or withdraws the
                    # named input. Re-read after that boundary before taking a turn.
                    if thread_id not in self.following_threads:
                        inputs = pending_agent_inputs(page_dir)
                        if event_id in inputs and inputs[event_id] is None:
                            if thread_id is None or not self._resume_and_start(
                                page_dir, thread_id, process, event_id
                            ):
                                thread_id = self._start_thread(
                                    page_dir, process, event_id
                                )
                            if thread_id not in self.following_threads:
                                inputs = pending_agent_inputs(page_dir)
                attached = (
                    thread_id
                    if thread_id in self.following_threads
                    else inputs.get(event_id)
                )
        # Every class, because this only records and re-raises: the caller still meets
        # the exception it would have met, and a start that fails in a class nobody
        # listed is exactly the one worth having a record of. The connection's own
        # failures are among them: `websockets` raises `WebSocketException`, which
        # descends from `Exception` alone, for a refused handshake or a socket dropped
        # mid-request.
        except Exception as error:
            log_agent(
                "container_start_failed",
                eventId=event_id,
                durationMs=elapsed_ms(started),
                **fault_fields(error),
            )
            raise
        log_agent(
            "container_start_completed",
            eventId=event_id,
            durationMs=elapsed_ms(started),
        )
        # The Worker dispatches each move here as the page admits it, so a thread the
        # move opens is named now, even when a running turn leaves the move to the
        # next one. The page has a claim to write the title under only from the
        # first turn on, so this follows the start rather than the admission.
        if attached is not None:
            name_thread(
                title_generator(app_server_generate(self.endpoint)),
                page_dir,
                event_id,
                attached,
                log_agent,
            )
        return attached

    def failure_answer(
        self, page_dir: Path, event_id: str, failure: str
    ) -> dict | None:
        """Write the failure answer for a move the Worker could not hand to an agent at
        all, and words where the visitor pressed if it was a press.

        The lock is what keeps this from racing a turn that is starting: attachment
        holds it too, so whichever arrives second reads a page the first has already
        changed.
        """
        with self.lock:
            answer = write_failure_answer(page_dir, event_id, failure)
            with PageTransaction(page_dir) as page:
                holders = input_holders(page_dir, page)
            # A turn that has the move is the one to answer it.
            if answer is not None or holders.get(event_id, event_id) is None:
                answer_presses(
                    page_dir, {event_id}, partial(log_agent, eventId=event_id)
                )
            return answer


# One published page as the router reads it: its URL root ("" for the site root) and
# its directory in the site build.
PageRoute = tuple[str, Path]


def page_routes(site_root: Path, pages: dict) -> tuple[PageRoute, ...]:
    """Read the build's page manifest into routes, longest root first.

    `leaf-dev site build` writes each directory relative to the build it describes,
    so it is read as given.
    """
    return tuple(
        (
            "" if public_root == "/" else public_root,
            (site_root / page["directory"]).resolve(),
        )
        for public_root, page in sorted(
            pages.items(), key=lambda item: len(item[0]), reverse=True
        )
    )


def published_page(
    routes: tuple[PageRoute, ...], path: str
) -> tuple[Path, str, str] | None:
    """Resolve a public URL to its page directory, root and inner path."""
    for page_root, page_dir in routes:
        if path in {page_root, f"{page_root}/"}:
            inside = "/"
        elif path.startswith(f"{page_root}/"):
            inside = path[len(page_root) :]
            if not (PAGE_RESOURCE.match(inside) or inside.startswith("/_leaf/agent/")):
                continue
        else:
            continue
        return page_dir, page_root, inside
    return None


def released_path(pages: dict, path: str) -> str | None:
    """The public path whose static file the Worker serves at a release-addressed
    one, `<assets>/<inside>` (`worker/src/routing.ts`, `releaseAssetRoute`), or None
    for a path no page's release names."""
    for root, page in pages.items():
        if path.startswith(page["assets"] + "/"):
            return ("" if root == "/" else root) + path[len(page["assets"]) :]
    return None


def published_revision_root(
    page_dir: Path, source: PageSource, page: Mapping[str, Any], revision: int
) -> str | None:
    """Where the release publishes resources matching `revision`'s execution
    (`live_shell`), comparing execution identities inside this process because the
    release built its directories under the checkout's source-module runtime while
    the container runs the compiled kernel. An execution leaves out the document's own
    text, and the release publishes the whole of Effect UI only beside a revision that
    names it (`bundle-runtime.mjs`, `namesEffectUi`), so the two documents must agree
    on that as well. A page an earlier release wrote can name another layer than the
    release's copy of the same revision, whose registry would have the tab reload on
    each load, so it matches nothing."""

    def names_effect_ui(number: int) -> bool:
        return b"/effect-ui.js" in source.artifact(number).html

    published = set(page["revisions"])
    if published and source.layer(revision)["identity"] != page["layer"]:
        return None
    identity = execution_for_revision(page_dir, source, revision)
    for other, other_name in source.revision_names.items():
        stem = other_name.removesuffix(".html")
        if (
            stem in published
            and execution_for_revision(page_dir, source, other) == identity
            and names_effect_ui(other) == names_effect_ui(revision)
        ):
            return f"{page['assets']}/revisions/{stem}"
    return None


class WebsitePageEndpoint(PageEndpoint):
    """Bind every clean website route to one initialized page directory."""

    # Every website endpoint serves its site's release.
    release: str

    def __init__(
        self,
        request,
        server,
        *,
        routes: tuple[PageRoute, ...],
        pages: dict,
        release: str,
        agent_harness: AgentHarness | None,
        publications: Publications | None = None,
    ) -> None:
        super().__init__(request, server, release=release)
        self.routes = routes
        self.pages = pages
        self.agent_harness = agent_harness
        self.publications = publications

    def _answer(self, route, prepare=None) -> Response:
        """Answer as any page server does, once the page store holds the page as the
        route left it (`storage.Publications`). A publication that fails fails the
        request, as any fault does. A read changes nothing of the visitor's, so it waits
        for a publication already under way, as of the agent's last edit, only where the
        store lacks an event of theirs (`Publications.settle`)."""
        publications = self.publications
        if publications is None:
            answer = super()._answer(route, prepare)
        else:

            def published() -> Response:
                if publications.open(self.page_dir):
                    assert self.agent_harness is not None
                    self.agent_harness.take_up(
                        self.page_dir, partial(publications.settle, self.page_dir)
                    )
                answer = route()
                publications.settle(
                    self.page_dir, wait=self.method not in {"GET", "HEAD"}
                )
                return answer

            answer = super()._answer(published, prepare)
        # Stamp a body digest on live in-memory answers so the Worker can detect
        # and retry responses corrupted across the container TCP relay.
        if (
            self.page_snapshot is None
            and self.method != "HEAD"
            and type(answer) is Response
            and answer.body
        ):
            answer.headers["Leaf-Body-SHA256"] = hashlib.sha256(answer.body).hexdigest()
        return answer

    def page_state(self, view_revision: int | None = None) -> dict:
        state = super().page_state(view_revision)
        state["release"] = self.release
        return state

    def authorized(self) -> bool:
        # The outer Worker has already selected this browser's isolated container.
        return True

    def record_fault(self, error: Exception) -> None:
        """Keep the container's own copy of a fault the browser was told about.

        Cloudflare reads this container's stdout, so the reason a page answered 500
        survives the browser that asked. Without it the operational log holds the
        Worker's reading of that request — its route and its status — and nothing
        that says which boundary refused or why.
        """
        log_agent(
            "page_fault",
            route=self.page_root or "/",
            method=self.method,
            path=self.path,
            **fault_fields(error),
        )

    def _delivery_headers(self) -> dict[str, str]:
        # Every response this adapter sends is already inside this user's private
        # container. Say so at the canonical HTTP boundary as the outer Worker does;
        # the local adapter has no Worker in front of it to add the same reading. Each
        # also names the release this image runs, which the tab holds to its
        # document's (`transport/server-client.js`).
        return {
            "Leaf-Session": "active",
            "Leaf-Release": self.release,
            **super()._delivery_headers(),
        }

    def _delivery(self, artifact, revision: int) -> Delivery:
        return replace(
            super()._delivery(artifact, revision),
            head=site_metadata(self.page_root, self.pages[self.page_root or "/"]),
        )

    def _published_root(self, revision: int) -> str | None:
        return published_revision_root(
            self.page_dir, self.source, self.pages[self.page_root or "/"], revision
        )

    # A published revision's documents and samples load its graph from the release, so
    # a page the container saved while asleep needs no container to load it.
    def _document_asset_root(self, revision: int) -> str:
        return self._published_root(revision) or super()._document_asset_root(revision)

    def sample_asset_root(self, revision: int) -> str | None:
        return self._published_root(revision) or super().sample_asset_root(revision)

    # The routes below are for the Worker, which refuses every `/_leaf/` path from
    # outside and sends the event its own admission returned. The container's own agent
    # can reach them too, but what it posts lands in this visitor's page, which it can
    # already write, so they read the body as given.
    def _start_agent(self) -> Response:
        assert self.agent_harness is not None
        thread_id = self.agent_harness.attach(self.page_dir, self.posted["event"])
        if thread_id is None:
            return self.json({"status": "settled"})
        return self.json({"status": "started", "thread": thread_id})

    def _fail_agent(self) -> Response:
        assert self.agent_harness is not None
        try:
            accepted = self.agent_harness.failure_answer(
                self.page_dir, self.posted["event"], self.posted["failure"]
            )
        except Refused as error:
            return self.refuse(str(error))
        if accepted is None:
            return self.json({"status": "settled"})
        return self.json({"status": "appended", "event": accepted["id"]})

    # The Worker posts here when the visitor focuses a text box, so the write they are
    # about to send finds the page's layer composed: this process keeps a composition
    # (`layer.selected_layer`), and on one vCPU composing it takes about 0.9 s, which
    # would otherwise come out of that write. Only a focus asks for it, so a write with
    # no focus before it, such as a first click, doesn't share the CPU with composing.
    def _prewarm_agent(self) -> Response:
        started = time.monotonic()
        if (record := layer_record(self.page_dir)) is not None:
            selected_layer(record, self.page_dir)
        log_agent("layer_prewarm_completed", durationMs=elapsed_ms(started))
        return self.content(204, "application/json", b"")

    POST_ROUTES: Mapping[str, PostRoute] = {
        **PageEndpoint.POST_ROUTES,
        AGENT_START_PATH: PostRoute(_start_agent, (body_gate,)),
        AGENT_FAIL_PATH: PostRoute(_fail_agent, (body_gate,)),
        AGENT_PREWARM_PATH: PostRoute(_prewarm_agent),
    }

    def _released_resource(self) -> Response | None:
        """A published revision's resource at its release address, as the Worker
        serves the static tree the build wrote there (`live_shell`): the same bytes,
        delivered by the same code at the same address, so a published page starts
        here as at the edge. None for any other path, which the release names nothing
        at."""
        match = re.fullmatch(
            rf"/revisions/(?P<name>{REVISION_NAME})/(?P<resource>.+)", self.path
        )
        if match is None or self.method not in {"GET", "HEAD"}:
            return None
        revision = int(match["revision"])
        page = self.pages[self.page_root or "/"]
        if (
            self.source.revision_names.get(revision) != match["name"] + ".html"
            or match["name"] not in page["revisions"]
        ):
            return None
        root = f"{page['assets']}/revisions/{match['name']}"
        response = self.revision_resource(
            self.source.artifact(revision), "/" + match["resource"], root
        )
        if response is not None:
            response.headers.update(
                {
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Expose-Headers": "*",
                }
            )
        return response

    def _select_page(self) -> Response | None:
        if self.method == "GET" and self.path == "/health":
            return self.content(200, "text/plain; charset=utf-8", b"ok\n")
        # A release address names a published revision's resource and nothing else,
        # so it is answered here, whole, and never reaches the page's own routes.
        released = released_path(self.pages, self.path)
        selected = published_page(self.routes, released or self.path)
        if selected is None:
            return self.not_found()
        page_dir, page_root, inside = selected
        preview = page_binding(page_dir)
        self.page_dir = page_dir
        self.preview = preview
        self.publication = PUBLICATION
        self.page_root = page_root
        self.path = inside
        if released is not None:
            return self._released_resource() or self.not_found()
        return None


def site_endpoint(
    site_root: Path,
    agent_harness: AgentHarness | None = None,
    publications: Publications | None = None,
) -> partial[WebsitePageEndpoint]:
    """Bind every page directory in one site build to the endpoint a request becomes,
    publishing each page it serves through `publications` where a page store backs the
    site."""
    root = site_root.resolve()
    manifest = json.loads((root / SITE_MANIFEST).read_text(encoding="utf-8"))
    return partial(
        WebsitePageEndpoint,
        routes=page_routes(root, manifest["pages"]),
        pages=manifest["pages"],
        release=manifest["release"],
        agent_harness=agent_harness or WebsiteCodexHarness(),
        publications=publications,
    )


def initial_state(
    page_dir: Path,
    release: str,
    view_revision: int | None = None,
) -> dict:
    """Build the canonical state shared by users before any private mutation."""
    revision = latest_revision(page_dir)
    assert revision is not None
    latest = read_revision(page_dir, revision)
    # A file the page grants and no markup shows stays out of the public state.
    captured = capture_page_snapshot(
        page_dir,
        latest.document,
        revision,
        url=f"/revisions/{revision_name(page_dir, revision)}.html",
        process=False,
        data=bound_data(page_dir, latest.registry, read_events(page_dir)),
    )
    state = PageStateService(
        page_dir,
        source=captured,
        preview=preview_metadata(page_dir),
        publication=PUBLICATION,
    ).page_state(view_revision)
    state["release"] = release
    # A capture binds no files, but a first visit shows this state until the visitor's
    # container answers, so it names the page's files as a live page's state does.
    state["files"] = bound_files(page_dir)
    return state


def close_on_signal(
    httpd: LeafHTTPServer,
    agent_harness: WebsiteCodexHarness,
    publications: Publications | None,
) -> None:
    """Close the App Server on the path a stop signal takes out of this process.

    uvicorn handles the signal while the serving loop runs: it stops the loop, puts
    the handler that was there before it back, and re-raises the signal — so the
    process dies where it stood and an ordinary `finally` never runs. The App Server
    is in a session of its own, so nothing else reaps it: inside a container that is
    invisible, because the container takes every process away with it, but
    `leaf-dev journey run website-adapter` runs this adapter on a developer's machine and
    stops it exactly this way, where an unreaped App Server would outlive the run
    that started it and keep its memory.

    The handler runs at the re-raise, once serving has ended, and then dies of the
    signal it was sent rather than turning it into an ordinary return. It closes the
    listening socket first, so a request arriving while the App Server closes is
    refused at once, as after the process ends, rather than waiting on a listener
    nothing serves.
    """

    def stop(signum, _frame):
        httpd.server_close()
        try:
            agent_harness.close()
            if publications is not None:
                publications.close()
        finally:
            signal.signal(signum, signal.SIG_DFL)
            signal.raise_signal(signum)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)


@click.command()
@click.option(
    "--port",
    type=click.IntRange(0, 65535),
    default=PORT,
    help="HTTP port; 0 lets the OS choose a private local listener.",
)
def main(port: int) -> None:
    os.environ.setdefault("LEAF_AGENT", WEBSITE_AGENT)
    site_root = Path(os.environ.get("LEAF_SITE_ROOT", "/app/site"))
    os.environ["LEAF_SITE_ROOT"] = str(site_root)
    from leaf_website.stalls import watch_stalls
    from leaf_website.storage import restore

    publications = restore(site_root)
    if publications is not None:
        drafts.host = publications.hold_drafts
    agent_harness = WebsiteCodexHarness()
    httpd = LeafHTTPServer(
        ("0.0.0.0", port), site_endpoint(site_root, agent_harness, publications)
    )
    log_agent("container_http_ready", port=httpd.server_address[1])
    close_on_signal(httpd, agent_harness, publications)
    watch_stalls(httpd.server_address[1], log_agent)
    agent_harness.prewarm()
    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
        agent_harness.close()
        if publications is not None:
            publications.close()
