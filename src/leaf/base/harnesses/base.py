"""The base `Harness` contract and shared harness shapes (`EnvironmentHarness`,
`EmbeddedHarness`).

Each concrete environment harness lives in its own sibling module under
`leaf.base.harnesses`; `leaf.base.harness` registers them and handles lookup and
dispatch. Everything below depends only on `leaf.base` primitives below harnesses.
"""

from __future__ import annotations

import mmap
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import ClassVar, Literal

from leaf.base.sessions import hooks_ran

# How a harness confirms hook-delivered input into a turn:
# - `none`: hooks do not carry page input (the base default and embedded hosts).
# - `on_return`: the hook's return commits context to the session, so the hook
#   records pickup and ack immediately.
# - `transcript`: the harness may still drop hook context (for example, Escape
#   before hooks finish), so the hook records an opened pickup and later hooks
#   record the ack from the harness's transcript (`entered_context`).
DeliveryAck = Literal["none", "on_return", "transcript"]

# The time every harness gives the prompt and Stop hooks: each registration's
# `timeout` (`hooks/codex.json`, `hooks.json`) and the bound Pi's extension and
# Claude Code's module set (`hooks/pi.ts`, `hooks/claude-code.ts`), which
# `test_hook_registration` holds to this.
HOOK_TIMEOUT_S = 20
# What opens every nudge Leaf sends a session (`wake.wake_page`); the hooks module
# draws the nudge's row by it.
NUDGE_OPENING = "leaf wake: "


def lines_holding(transcript: Path, marker: str) -> list[bytes]:
    """The lines of a harness's transcript that hold `marker`, text that JSON writes
    unescaped, oldest first; none where the transcript is missing or unreadable.

    Every hook of a session holding a page reads it, and a long session's
    transcript runs to hundreds of MB, so this maps the file: 34 ms on a 200 MB
    transcript, where reading and splitting it took 105 ms and 500 MB of memory."""
    found = marker.encode()
    lines = []
    try:
        with (
            transcript.open("rb") as file,
            mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as mapped,
        ):
            at = 0
            while (hit := mapped.find(found, at)) != -1:
                start = mapped.rfind(b"\n", 0, hit) + 1
                end = mapped.find(b"\n", hit)
                at = len(mapped) if end == -1 else end
                lines.append(mapped[start:at])
    except (OSError, ValueError):
        # mmap refuses an empty file with ValueError.
        return []
    return lines


@dataclass(frozen=True)
class Harness:
    """One agent harness, and everything Leaf's harness-neutral code differs on.

    `session` is the harness's own stable id for this session and `agent` the
    display name the page shows for it. Both are per-session; the rest of a
    harness is fixed for the program, and stated on its class.

    `name` is the one fact the claim writes down: `claim_harness` reads it back
    to rebuild this object, and a reader meeting that claim later — the page
    server, the append door, the Stop hook — asks the object rather than
    re-deriving anything from an environment that may not be the claimant's.
    Nothing compares the name outside `leaf.base.harness` and a harness's own code.

    What differs between harnesses is how a page's input reaches the session:

    - `delivery_ack` (fixed per class): how hooks hand input into a turn and
      record its ack (`none`, `on_return` or `transcript`).
    - `adapter` (fixed per class): whether a detached process of Leaf's opens the
      session's turns for input between them (`codex_run.py`).
    - `watches_between_turns()` (live per session): whether a hook or extension
      runs `leaf hook --watch` between turns, so Stop lets the turn end on its
      answer rather than carrying pending input or nudging.
    - `nudge()` and `input_wakes()`: direct messaging when no watch lease holds
      the session (for example, Antigravity's `agentapi`, a turn whose prompt
      ran before the session held a page, or a retired background-job worker).

    What the agent reads states what the transport decides (`../../agents/delivery.py`).
    """

    session: str
    agent: str

    name: ClassVar[str]
    # How a hook confirms input it hands into a turn (`DeliveryAck`).
    delivery_ack: ClassVar[DeliveryAck] = "none"
    # Whether an update of Leaf replaces the copy this harness runs, rather than
    # installing another beside it (`loaded_copy.py`).
    updates_in_place: ClassVar[bool] = True
    # Whether a detached adapter opens this session's turns for input between them.
    adapter: ClassVar[bool] = False
    # Whether what a Stop hook prints continues the turn. Where it doesn't, Stop only
    # closes it.
    stop_continues: ClassVar[bool] = True
    # The most UTF-8 bytes of hook context the harness shows the model whole, or
    # None where it shows any size.
    hook_context_bytes: ClassVar[int | None] = None
    # How Leaf asks the harness's model a structured question, which
    # `inference.dispatch.harness_generator` reads: a completion with no tools on the
    # session's own model client (Claude Code or Pi), a read-only thread on a private
    # App Server (Codex), or Antigravity CLI; None where Leaf can't.
    inference: ClassVar[
        Literal["claude-completion", "pi-completion", "app-server", "antigravity"]
        | None
    ] = None
    # Whether this harness's sandbox has a bridge road out (`bridge.py`), opened
    # outside the sandbox before a shell command naming `leaf` (`hooks.main`).
    # False where no sandbox confines `leaf` commands or the sandbox leaves no
    # road out (Codex and sandboxed Antigravity run confined commands through
    # Leaf's MCP server instead, `mcp_tool.py`).
    sandbox_bridge: ClassVar[bool] = False

    @classmethod
    def fits_hook_context(cls, context: str) -> bool:
        """Whether the harness shows `context`, a hook's whole output to the turn,
        to the model whole. Every hook hands a delivery whose context doesn't fit
        over as its pointer (`delivery.pointer_context`)."""
        return (
            cls.hook_context_bytes is None
            or len(context.encode("utf-8")) <= cls.hook_context_bytes
        )

    @classmethod
    def transcript_path(cls, session: str) -> Path | None:
        """Where this harness keeps `session`'s local transcript on disk, or None
        where it is absent or unknown. Pure path lookup; reads no transcript
        contents."""
        return None

    @classmethod
    def from_claim(cls, claim: dict) -> Harness:
        """Rebuild the claimant's harness from the record it wrote."""
        return cls(session=claim["id"], agent=claim["agent"])

    def owner(self) -> dict:
        """The claim fields naming what keeps this session alive, which is what
        the claim records and its readers act on: an owner that has ended makes
        ownership inactive, and a session-managed server retires
        ORPHAN_GRACE_SECS after it (`stop_when_service_ends`). `harness.owner_lives`
        consumes these fields without knowing which harness wrote them."""
        raise NotImplementedError

    def watches_between_turns(self) -> bool:
        """Whether a hook or extension runs `leaf hook --watch` between this
        session's turns."""
        return False

    def watcher_live(self, *, listening: bool) -> bool:
        """Whether this session's watcher can still take the page's input into a
        turn — the Stop hook's watch question, and its reason to believe a draft
        reply will be committed."""
        return listening or self.hooks_carry()

    def hooks_carry(self) -> bool:
        """Whether this harness's hooks directly carry and confirm page input
        (`delivery_ack` is `"on_return"` or `"transcript"`) and a hook has
        run in this instance.

        This is capability evidence for hook transport and turn activity, not
        proof that a future hook will succeed. Explicit waits deliver directly.
        """
        return self.delivery_ack in {"on_return", "transcript"} and hooks_ran(
            self.session
        )

    def hooks_silent(self) -> bool:
        """Whether nothing hands this session its input, as this command's environment
        shows it, so that only a `leaf wait` the agent runs brings it any. Taking a page
        says so (`hosting.handoff_page`)."""
        return False

    def turn_takes_input(self) -> bool:
        """Whether an open turn of this session takes new input before it ends: its
        hooks hand pending input into the turn between steps and as it would end.
        Every harness's tool hook and Stop hook do, so any Leaf hook run in this session's
        instance, such as the turn's prompt hook, shows its turns take input from
        their start. The page's status reads such a turn as ready between two
        waits (`activity.takes_input`)."""
        return hooks_ran(self.session)

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        """What to do about events past this page's cursor that nothing will
        carry."""
        raise NotImplementedError

    def nothing_listening(self, page_dir: Path, *, listening: bool) -> str:
        """What to do about a live page this session owes a watcher. A harness whose
        hooks carry input never owes one inside a hook, since the hook's own run is
        the watcher's proof (`watcher_live`), and neither does a host that starts
        each turn itself, so each leaves this unimplemented."""
        raise NotImplementedError

    def process_runs(self) -> bool:
        """Whether the harness process whose hook started this watch still runs. A
        watch it has orphaned can wake nobody, and would hold the session's lease
        over the input a `nudge` could still deliver."""
        return True

    @classmethod
    def run_ack(cls, command: str) -> str:
        """How the reader of this session's printed delivery runs `command`, the
        next wait after handling a batch: the verb phrase the delivery's
        `acknowledge` ends with. A wait held in a background task is the
        default."""
        return f"start `{command}` as the next background task"

    @classmethod
    def hook_context(cls, event: str, message: str) -> dict:
        """The output of hook `event` that puts `message` in the turn's context:
        at a prompt, before the turn's work; at Stop, where it continues the turn
        (`stop_continues`), as new context that keeps the ending turn going."""
        return {
            "hookSpecificOutput": {"hookEventName": event, "additionalContext": message}
        }

    @classmethod
    def hook_payload(cls, payload: dict) -> dict:
        """A hook's payload as `hooks` reads it, with the harness's own name for the
        turn under `turn_id`, where it names one."""
        return payload

    def reconcile_turn(self, payload: dict, expected: dict | None) -> dict | None:
        """The session's lifecycle as a hook goes on to read it, from `expected`, the
        record as the hook found it. A harness that records turns its hooks never
        see applies them here. A prompt hook reconciles after recording its own
        turn, every other hook before checking the turn its payload names."""
        return expected

    def entered_context(self, payload: dict, marker: str) -> list[str]:
        """The contexts this session's hooks handed over, of those holding
        `marker`, that the harness's own record, named in hook `payload`, shows
        in the model's context. Only a harness with `delivery_ack == "transcript"`
        is asked, and the asker reads its inputs out of each
        (`delivery.confirm_entered`)."""
        return []

    def prompt_dropped(self, payload: dict, turn: str) -> bool:
        """Whether the harness's own record, named in hook `payload`, shows that the
        prompt of `turn` never reached the conversation: an interrupt dropped it
        while its prompt hooks ran. False where the record can't tell."""
        return False

    def nudge(
        self,
        line: Callable[[], str],
        *,
        title: str,
        on_failure: Callable[[int, str], None] | None = None,
    ) -> bool:
        """Wake the session with `line`, what Leaf wakes it for (`wake.wake_page`), and
        say whether anything took it. A harness reads `line` only where it has a message
        to put it in, and shows the user `title` where its messages carry one.

        Only a watcher the session's own turns start stops between turns while
        its session stands, so only such a harness has anywhere to put this. A
        watcher that is a process of its own is either running, and needs no
        telling, or gone along with the session it served."""
        return False

    def input_reaches(self) -> bool:
        """Whether Leaf brings this session its input, as another process, such as the
        page's server, can tell. Where it doesn't, the page asks the user to have the
        agent read it (`activity.py`, `relay`)."""
        return True

    def moved_from(self) -> str | None:
        """The session whose conversation the harness moved into this one, ending that
        one, or None where it says of no such move. A copy of a session that can go on
        is no move."""
        return None

    def input_wakes(self) -> bool:
        """Whether `nudge` would now start a turn of this session's for the page's
        next input, so the page reads its agent as taking input while no watch
        holds the lease (`activity.canonical_activity`). Only a nudge whose
        recipient takes the message says so; one it may hold or drop doesn't."""
        return False

    def live_turn(self) -> dict | None:
        """What the harness itself says about this session right now, or None where it
        says nothing a reader can take.

        `{"state": "busy" | "terminal" | "idle", "since": <iso>}`: `idle` once no turn
        runs, and `terminal` while a turn holds a dialog open in the session's own
        terminal. `since` is the
        harness's own last change of the state, or later, which
        `activity.claimant_turn` weighs against the claim's turn stamps: the hooks
        write those, and so cannot see a turn end that runs no hook."""
        return None

    def session_name(self) -> str | None:
        """The name the harness shows for this session now, such as one the user gave
        it, or None where it shows none. Read live rather than kept in the claim,
        since a harness names a session after its first prompt and renames it when
        the user asks."""
        return None

    def sidecar_url(self) -> str | None:
        """The URL that opens this harness's embedded Leaf sidecar panel, or None
        where the harness has no live sidecar for this session."""
        return None


class EnvironmentHarness(Harness):
    """A harness the environment implies, by the variable its session id arrives
    in. It also names the display default a launch that set no LEAF_AGENT gets.
    A harness that declares itself, as an embedded harness does, states neither.

    `identity_variables` is every variable the harness reads to know which
    session this is and how long it lives: its session variables, then the ones
    `owner` reads."""

    default_agent: ClassVar[str]
    session_variables: ClassVar[tuple[str, ...]]
    identity_variables: ClassVar[tuple[str, ...]]

    @classmethod
    def process_pid(cls) -> int | None:
        """The harness process this environment says the session runs in, or None
        where it says none: what `session_harness` ranks a nested harness by."""
        raise NotImplementedError


@dataclass(frozen=True)
class EmbeddedHarness(Harness):
    """A harness that drives Codex App Server in its own process and starts the
    turns itself — the shape <https://leaf.page/> runs in its per-user
    container.

    No environment implies this one: such a harness knows what it is and declares
    itself, supplying its own display name and the App Server process its thread
    runs in. App Server ends an idle thread's Codex session as it unloads it, and
    the host resumes the thread for the page's next input, so the session lives as
    long as that process does rather than as long as Codex keeps the thread
    loaded.

    The host starts each turn with the page's input and observes its completion
    directly. It installs the ordinary Leaf plugin for the agent's skills, tools
    and hooks, so Codex's tool and Stop hooks offer input that arrives later to the
    running turn; its remedies describe host-owned delivery rather than asking the
    agent to start another watcher."""

    # None in a harness rebuilt from a claim of a passed generation, which reads
    # without its owner (`service.claim_reading`). Such a harness answers its
    # readers' questions; only the host's own declaration claims a page.
    pid: int | None

    name = "embedded"

    @classmethod
    def from_claim(cls, claim: dict) -> EmbeddedHarness:
        return cls(
            session=claim["id"], agent=claim["agent"], pid=claim.get("app_server")
        )

    def owner(self) -> dict:
        assert self.pid is not None, "only the host's own declaration claims a page"
        return {"app_server": self.pid}

    def watcher_live(self, *, listening: bool) -> bool:
        """The host is the watcher: it starts a turn for each new input. A hook
        asking runs inside a turn the host started, so the host is live."""
        return True

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        return "The harness holding this page starts its own turn for new input."
