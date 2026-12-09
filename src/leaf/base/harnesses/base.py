"""The base `Harness` contract and shared harness shapes (`EnvironmentHarness`,
`EmbeddedHarness`).

Each concrete environment harness lives in its own sibling module under
`leaf.base.harnesses`; `leaf.base.harness` registers them and handles lookup and
dispatch. Everything below depends only on `leaf.base` primitives below harnesses.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import ClassVar, Literal

from leaf.base.sessions import hooks_ran

# How a harness confirms hook-delivered input into a turn:
# - `none`: hooks do not carry page input (the base default and embedded hosts).
# - `on_return`: the hook's return commits context to the session, so the hook
#   records pickup and receipt immediately.
# - `transcript`: the harness may still drop hook context (for example, Escape
#   before hooks finish), so the hook records an opened pickup and later hooks
#   confirm receipt from the harness's transcript (`entered_context`).
# - `record`: hooks offer from the detached adapter's shared delivery record and
#   the agent confirms deliveries via `leaf delivery read` (for pointers) or
#   `leaf delivery ack`.
DeliveryReceipt = Literal["none", "on_return", "transcript", "record"]

# The time every harness gives the prompt and Stop hooks: each registration's
# `timeout` (`hooks/codex.json`, `hooks.json`) and the bound Pi's extension and
# Claude Code's module set (`hooks/pi.ts`, `hooks/claude-code.ts`), which
# `test_hook_registration` holds to this.
HOOK_TIMEOUT_S = 20
# What Leaf's nudge to a session says after the page's path; the hooks module
# draws it by these words.
NUDGE_WORDS = "has new input, which arrives with this message."
# Cadence bounding in-place session-registry / RPC polling staleness.
REGISTRY_READ_S = 1.0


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

    - `delivery_receipt` (fixed per class): how hooks hand input into a turn and
      confirm receipt (`none`, `on_return`, `transcript`, or `record`). Also
      selects whether the detached Codex delivery adapter and record apply
      (`"record"`).
    - `watches_between_turns()` (live per session): whether a hook or extension
      runs `leaf hook --watch` between turns, so Stop lets the turn end on its
      answer rather than carrying pending input or nudging.
    - `nudge()` and `input_wakes()`: direct messaging when no watch lease holds
      the session (for example, Antigravity's `agentapi`, a turn whose prompt
      ran before the session held a page, or a retired background-job worker).

    The envelope states what the transport decides (`../../../../skills/leaf/references/conversation-loop.md`).
    """

    session: str
    agent: str

    name: ClassVar[str]
    # How a hook confirms input it hands into a turn (`DeliveryReceipt`).
    delivery_receipt: ClassVar[DeliveryReceipt] = "none"
    # The most UTF-8 bytes of hook context the harness shows the model whole, or
    # None where it shows any size.
    hook_context_bytes: ClassVar[int | None] = None
    # How Leaf asks the harness's model a tool-free structured question, which
    # `inference.dispatch.harness_generator` reads: a completion on the session's
    # own model client (Claude Code or Pi), a private App Server, or Antigravity
    # CLI; None where Leaf can't.
    inference: ClassVar[
        Literal["claude-completion", "pi-completion", "app-server", "antigravity"]
        | None
    ] = None

    @classmethod
    def mcp_meta_env(cls, meta: dict) -> dict[str, str]:
        """Harness identity variables extracted from an MCP `tools/call` `_meta`."""
        return {}

    @classmethod
    def mcp_timeout(cls) -> float:
        """Tool timeout in seconds before this harness abandons an MCP `run` call."""
        return 300.0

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

    def lifetime(self) -> dict:
        """The claim fields naming what this session's lifetime is, which is what
        the claim records and its readers act on: a lifetime that has ended makes
        ownership inactive, and a session-managed server retires
        ORPHAN_GRACE_SECS after it (`stop_when_service_ends`). `claim_is_active`
        consumes these fields without knowing which harness wrote them."""
        raise NotImplementedError

    def escape_sandbox(self) -> None:
        """Open the road out of this harness's sandbox that this session's `leaf`
        commands take, for as long as the session lives (`lifetime`). The hook
        before a command naming `leaf` calls it, outside the sandbox
        (`hooks.main`). A harness whose sandbox leaves no road out, as Codex's
        does, opens none; Codex's agent runs a confined command through Leaf's MCP
        server instead (`mcp_tool.py`)."""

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
        (`delivery_receipt` is `"on_return"` or `"transcript"`) and a hook has
        run in this instance.

        This is capability evidence for hook transport and turn activity, not
        proof that a future hook will succeed. Explicit waits deliver directly.
        """
        return self.delivery_receipt in {"on_return", "transcript"} and hooks_ran(
            self.session
        )

    def turn_takes_input(self) -> bool:
        """Whether an open turn of this session takes new input before it ends: its
        hooks hand pending input into the turn between steps and as it would end.
        Every harness's tool hook and Stop hook do, Codex's through its delivery
        record (`codex.offer_hook_delivery`), so any Leaf hook run in this session's
        instance, such as the turn's prompt hook, shows its turns take input from
        their start. The page's status reads such a turn as listening between two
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
        at a prompt, before the turn's work; at Stop, as new context that keeps
        the ending turn going.

        Every harness Leaf's hooks run under reads `additionalContext` at a prompt.
        At Stop, Claude Code continues a turn on it as it does on a block, and
        labels it "Stop hook additional context" rather than "Stop hook error":
        its schema calls that field non-error feedback after which the
        conversation continues, and a probe at 2.1.284 saw the turn go on and the
        next Stop arrive with `stop_hook_active`. Nothing Leaf's Stop hook says is
        an error, so it takes this channel where the harness has one."""
        return {
            "hookSpecificOutput": {"hookEventName": event, "additionalContext": message}
        }

    @classmethod
    def hook_payload(cls, payload: dict) -> dict:
        """A hook's payload as `hooks` reads it, with the harness's own name for the
        turn under `turn_id`, where it names one."""
        return payload

    @classmethod
    def hook_empty(cls, event: str) -> dict | None:
        """The JSON output a hook prints when it has nothing to inject into `event`,
        or None where empty stdout is the harness's no-op."""
        return None

    def reconcile_turn(self, payload: dict, expected: dict | None) -> dict | None:
        """The session's lifecycle as a hook goes on to read it, from `expected`, the
        record as the hook found it. A harness that records turns its hooks never
        see applies them here. A prompt hook reconciles after recording its own
        turn, every other hook before checking the turn its payload names."""
        return expected

    def entered_context(self, payload: dict, marker: str) -> list[str]:
        """The contexts this session's hooks handed over, of those holding
        `marker`, that the harness's own record, named in hook `payload`, shows
        in the model's context. Only a harness with `delivery_receipt == "transcript"`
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
        page_dir: Path,
        quoted: Callable[[], str],
        *,
        kind: str = "input",
        on_failure: Callable[[int, str], None] | None = None,
    ) -> bool:
        """Put this page's new input in front of the session, and say whether
        anything took it. `quoted` reads what the user said or chose in that input
        (`delivery.quoted_input`), which a harness reads only where it has a message
        to put it in.

        Only a watcher the session's own turns start stops between turns while
        its session stands, so only such a harness has anywhere to put this. A
        watcher that is a process of its own is either running, and needs no
        telling, or gone along with the session it served."""
        return False

    def input_wakes(self) -> bool:
        """Whether `nudge` would now start a turn of this session's for the page's
        next input, so the page reads its agent as taking input while no watch
        holds the lease (`activity.canonical_activity`). Only a nudge whose
        recipient takes the message says so; one it may hold or drop doesn't."""
        return False

    def live_turn(self) -> dict | None:
        """What the harness itself says about this session right now, or None where it
        says nothing a reader can take.

        `{"state": "busy" | "waiting" | "idle", "since": <iso>, "command": bool}`,
        dated by the harness's own last change: `idle` once no turn runs, `waiting`
        while a turn holds a dialog open in the session's own window, and `command`
        while no turn runs but a command the session left running in the background
        still runs (`activity.start_holds`). `activity.claimant_turn` weighs it by
        that date against the claim's turn stamps, which the hooks write and so
        cannot see a turn end that runs no hook."""
        return None

    def background_runs(self, payload: dict) -> bool | None:
        """Whether a background agent or command of this session's runs on past the
        turn the hook `payload` ends, by the harness's word as the turn ends: True or
        False where the harness says, None where it says nothing.

        The session's run of work (`sessions.advance_turn`) reads None as none, so
        it ends with the turn. Stop reads only False as none: there a start the
        ending turn wrote holds nothing, since no work goes on to carry it, and the
        turn is held once for its answer (`activity.turn_obligations`)."""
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
    `lifetime` reads."""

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
    # without its lifetime (`service.claim_reading`). Such a harness answers its
    # readers' questions; only the host's own declaration claims a page.
    pid: int | None

    name = "embedded"

    @classmethod
    def from_claim(cls, claim: dict) -> EmbeddedHarness:
        return cls(
            session=claim["id"], agent=claim["agent"], pid=claim.get("app_server")
        )

    def lifetime(self) -> dict:
        assert self.pid is not None, "only the host's own declaration claims a page"
        return {"app_server": self.pid}

    def watcher_live(self, *, listening: bool) -> bool:
        """The host is the watcher: it starts a turn for each new input. A hook
        asking runs inside a turn the host started, so the host is live."""
        return True

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        return "The harness holding this page starts its own turn for new input."

    def background_runs(self, payload: dict) -> bool:
        """The host's turn is the whole of the agent's work: App Server runs nothing
        of the session's past it, and no later turn comes unless the page sends
        input."""
        return False
