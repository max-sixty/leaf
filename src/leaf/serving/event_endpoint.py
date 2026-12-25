"""The browser's door onto the page event log.

Transport only: what a tab is allowed to send, how a retry is answered, and the
HTTP shape of an acceptance or a refusal. Which events the log takes, and what
they mean once it has them, is `event_contracts`' to say, for this endpoint as
for every other writer.
"""

from pathlib import Path

from leaf.agents.inference.dispatch import harness_generator
from leaf.agents.thread_titles import name_admitted_thread, title_generator
from leaf.agents.wake import wake_page
from leaf.base.findings import Finding
from leaf.base.harness import claim_harness
from leaf.base.refusals import Refused
from leaf.log.event_log import AttemptConflict
from leaf.records.event_contracts import (
    EventRefused,
    admitting_registry,
    append_admitted,
    browser_command_error,
)
from leaf.records.page_view import PageView
from leaf.records.transaction import PageTransaction, requires_agent_attention
from leaf.serving.served_state.wire import served_event
from leaf.source.registry.contract import RegistryError, asks_agent
from leaf.source.registry.kernel import (
    kernel_event_kinds,
    kernel_event_ownership,
    kinds_declaring,
)

EventResponse = tuple[int, dict]


def event_rejection(event: dict, refusal: Refused, status: int = 400) -> EventResponse:
    """A final answer proving that this execution appended no event: the refusal's
    findings (`Refused.json`) under the words the browser shows its user."""
    body = {"ok": False, **refusal.json(), "error": refusal.user, "final": True}
    if event.get("attempt"):
        body["attempt"] = event["attempt"]
    return status, body


def event_fault(event: dict, error: str) -> EventResponse:
    """An answer that withholds `final`: the fault may have landed either side of
    the append, so the next identical request finds the accepted event or executes
    the attempt again. The HTTP boundary writes it, as it writes every 500."""
    body = {"ok": False, "error": error}
    if event.get("attempt"):
        body["attempt"] = event["attempt"]
    return 500, body


def with_state(answer: dict, state: dict, sent: dict) -> dict:
    """`answer` with the page's state, `state` whole and `sent` as the tab is sent it.

    The state is read after admission has released its transaction, and a refusal
    carries it too, which restores the tab from current truth, other tabs' updates
    included. An acceptance also says whether a turn starts for the event: its verb asks
    the agent to act, as `accept_event` found, or its update's task stands among those the
    agent owes an answer (`tasks.update_task`). A reader such as leaf.page's Worker,
    starting the hosted agent's turn, takes this from here rather than from the state,
    which may come as changes."""
    if answer["ok"]:
        owed = answer["event"]["id"] in state["activity"]["answers"]
        answer = {**answer, "needs_reply": answer["needs_reply"] or owed}
    return {**answer, "state": sent}


def accept_event(page_dir: Path, event: dict) -> EventResponse:
    """Validate and append one browser record. An acceptance names the event the log
    holds for it, and says as `needs_reply` whether its verb asks the agent to act
    (`contract.asks_agent`). The transport adds whether it owes an answer, and the state
    that shows it (`with_state`)."""
    # The shape check before the lease reads only the kernel's own records, which no
    # layer changes; admission inside the lease reads the page's vocabulary.
    contracts = kernel_event_kinds()
    browser_kinds = sorted(
        name for name, contract in contracts.items() if "browser" in contract
    )
    kind = event.get("kind")
    if not isinstance(kind, str) or kind not in browser_kinds:
        return event_rejection(
            event,
            EventRefused(
                Finding("unknown-kind", values={"kinds": browser_kinds}), event
            ),
        )
    # The server owns the record envelope and agent identity. Removing client
    # copies before validation prevents them from entering attempt identity too.
    for field in kernel_event_ownership()["browser_discard"]:
        event.pop(field, None)
    event.pop("through_seq", None)  # Only the Bun server refuses an unread action.
    event["author"] = "page" if kind == "error" else "user"
    if error := browser_command_error(contracts[kind], event):
        return event_rejection(event, EventRefused(error, event))
    # A fault raises out of here, before or after the append, and the transport's
    # one fault boundary answers it with `event_fault`.
    return _execute_event(page_dir, event)


def _execute_event(
    page_dir: Path,
    event: dict,
) -> EventResponse:
    """Admit and append as one log transaction, then release it before answering.

    `accept_event` checks the payload's declared shape before the page transaction. A
    `page init` can replace that declaration before this transaction is acquired, so the
    door reads the admitting vocabulary again inside the lease: that reading, not this
    endpoint's, is the one allowed to append beside the page's current vocabulary.

    Every decision whose validity depends on the log stays under the append lock
    through the write. In particular, two tabs cannot both validate an undo against
    the same event in force and append after either lock is gone.
    """
    spoken = None
    with PageTransaction(page_dir) as page:
        try:
            # A retry for an accepted attempt asks for its state; the door returns
            # that record unappended rather than appending it again.
            admitted, appended = append_admitted(page, event)
        except AttemptConflict as error:
            return event_rejection(event, error, 409)
        except (EventRefused, RegistryError) as error:
            return event_rejection(event, error)
        asks = asks_agent(admitting_registry(PageView(page_dir), admitted), admitted)
        if appended:
            claim = page.active_claim
            # Input that asks for the agent reaches it even when no watcher will.
            if requires_agent_attention(admitted):
                wake_page(page)
            if event["kind"] in kinds_declaring("message") and claim:
                spoken = admitted["id"], claim
    # A comment opens a thread with no name, and the claimant's harness names it from
    # its words while the agent is still reading them; a reply names a thread its
    # comment left untitled, as a reaction does. The request reads the thread under
    # the page's lock, so it starts once the lock is given back.
    if (
        spoken
        and (harness := claim_harness(spoken[1]))
        and (infer := harness_generator(harness))
    ):
        name_admitted_thread(
            title_generator(infer), page_dir, spoken[0], harness.session, harness.name
        )
    return 200, {"ok": True, "event": served_event(admitted), "needs_reply": asks}
