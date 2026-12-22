"""Claude Code harness implementation, session registry lookup, transcript
confirmation, and peer messaging socket."""

from __future__ import annotations

import itertools
import json
import mmap
import os
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from leaf.base.files import file_stamp, read_json
from leaf.base.harnesses.base import EnvironmentHarness
from leaf.base.machine import pid_alive, process_argv
from leaf.base.page_memory import REGISTRY_READ_S, Slot
from leaf.base.refusals import Refused
from leaf.base.sessions import (
    advance_turn,
    hooks_ran,
    session_live,
    session_lock_path,
    session_record,
    turn_closed,
)
from leaf.base.state import flocked


@dataclass(frozen=True)
class ClaudeCodeHarness(EnvironmentHarness):
    """Claude Code: a Stop hook that watches between turns and wakes the session,
    hooks that carry input into the turn, and a socket to reach it with.

    `job` is the background job directory a claim rests on (`owner`), which
    `nudge` resumes when no worker hosts the job; None for a session the user sits
    at, and for the harness the environment implies.

    A subagent the session spawns runs its shell commands in the session's own
    environment, with nothing that names the subagent (measured at 2.1.317), so a
    command it runs acts for the session; only the events of a hooks module name it,
    a fork of the conversation's too (measured at 2.1.329)."""

    job: str | None = None

    name = "claude-code"
    default_agent = "Claude"
    session_variables = ("CLAUDE_CODE_SESSION_ID",)
    identity_variables = (
        *session_variables,
        "CLAUDE_PID",
        "CLAUDE_JOB_DIR",
        "CLAUDE_CODE_HOST_SESSION_ID",
    )
    # Claude Code runs hooks on every turn and reads hook output only once every
    # hook of that event has exited; Escape before then drops the whole prompt,
    # Leaf's context with it (measured at 2.1.304 with a second prompt hook
    # sleeping 6 s). No hook says the output was taken; the transcript does
    # (`entered_context`).
    delivery_ack = "transcript"
    # Leaf's hooks module runs it as the turn completes, too late to add to the turn.
    stop_continues = False
    # It writes a larger hook context to a file and hands the turn a 2 KB preview
    # and the path instead: measured at 2.1.283 with ASCII, 9,990 characters
    # arrived whole and 10,010 did not. Which unit it counts is unmeasured, so the
    # limit counts UTF-8 bytes, the strictest reading.
    hook_context_bytes = 9_990
    inference = "claude-completion"
    sandbox_bridge = True

    def owner(self) -> dict:
        """A session the user sits at is a process, and Claude Code states it
        outright as CLAUDE_PID.

        A background job (`claude --bg`, the agents view) has no such process.
        Its turns run on daemon workers, and CLAUDE_PID names the worker hosting
        the current sitting. The daemon retires that worker about an hour after
        the job goes idle and claims a fresh one at the next wake — measured at
        Claude Code 2.1.241 from its daemon log, `bg settled … (done)` then `bg
        claimed-spare …` — while the job, the session every wake resumes, stands
        until it is deleted. So a job's owner is `job`, the directory
        CLAUDE_JOB_DIR names, and a page held by one stays served until the job
        is deleted or `leaf server stop` ends it. The fact read there is the job
        record, `state.json`, which the daemon writes as it creates the job and
        takes with it; the directory alone can stand empty, for a spare never
        assigned or a job an older daemon cleaned. The record's `sessionId` has
        to be this session's, because the variable is inherited: a session
        started under the job's own shell tool carries the job's directory and
        is a process of its own.

        A session in the Claude desktop app is a process the app treats as
        disposable: it stops every session to install an update once its
        window has been unfocused for ten minutes, and resumes one, as a new
        process, only when the user next opens it (measured at app 3.6556.1
        from its `main.log`). The session the user sees is the app's record of
        it, which CLAUDE_CODE_HOST_SESSION_ID names (`desktop_session_record`),
        so its owner is `app`, that record's path, for as long as the record
        names this session (`harness.owner_lives`). The variable is
        inherited too, so the record's `cliSessionId` has to be this session's.
        Where the app keeps no such record, the session lives as its process."""
        if job := os.environ.get("CLAUDE_JOB_DIR"):
            record = read_json(Path(job) / "state.json")
            if record is None:
                raise Refused(
                    f"CLAUDE_JOB_DIR names no job record ({job}/state.json); "
                    "leaf takes a background job's owner from it"
                )
            if record["sessionId"] == self.session:
                return {"job": str(Path(job).resolve())}
        if (
            (host := os.environ.get("CLAUDE_CODE_HOST_SESSION_ID"))
            and (path := desktop_session_record(host))
            and (app := read_json(path)) is not None
            and app["cliSessionId"] == self.session
        ):
            return {"app": str(path)}
        if (pid := self.process_pid()) is None:
            raise Refused(
                "CLAUDE_CODE_SESSION_ID names a Claude Code session but CLAUDE_PID is "
                "unset, and leaf takes the session's owner from it; run the command "
                "from the session's shell, or unset CLAUDE_CODE_SESSION_ID"
            )
        return {"pid": pid}

    @classmethod
    def process_pid(cls) -> int | None:
        return int(pid) if (pid := os.environ.get("CLAUDE_PID")) else None

    @classmethod
    def transcript_path(cls, session: str) -> Path | None:
        found = sorted(claude_code_config().glob(f"projects/*/{session}.jsonl"))
        return found[0] if found else None

    @classmethod
    def hook_payload(cls, payload: dict) -> dict:
        """Claude Code names the turn by its prompt, `prompt_id`, in every hook but
        SessionStart, and a queued prompt Escape dropped, such as a watch's wake, is
        submitted again under a new one (measured at 2.1.310), so a handover into a
        dropped prompt belongs to a turn that never ran. A typed prompt Escape drops
        goes back to the composer instead (2.1.316). Releases before 2.1.196 send no
        `prompt_id` (found in each npm release's hook input), so their turns are
        Leaf's, and a resubmitted prompt renews the dropped one's; the ack then stops
        short of its handover (`delivery.confirm_entered`), which is input again once
        the turn ends.

        Claude Code can also run a new turn under the previous turn's prompt. When
        another session's message, such as a worker's hand-back, opens a
        turn as a Stop ends, that turn's tool boundaries name the previous turn's
        `prompt_id`, and so does the prompt hook of each wake that joins it (read
        from a 2.1.330 transcript's `promptId`s). Claude Code runs a session's hooks
        in order, so a hook that names a prompt whose turn Leaf holds closed starts
        such a turn. Leaf names it by the prompt and an ordinal
        (`claude_code_turn`): a turn id Leaf holds closed never reopens
        (`sessions.advance_turn`), and what an earlier turn under the prompt was
        handed must not read as handed into this one
        (`delivery.handed_into_turn`).

        A SessionStart names no turn. One after a compaction carries the
        `prompt_id` the compaction ran under, such as a `/compact`'s own (measured
        at 2.1.345), though no turn runs and no Stop follows. Taken as a turn, it
        would stay open until the next prompt, and nothing the last turn left owed
        would wake the session meanwhile (`wake.left_owed`)."""
        prompt = payload.get("prompt_id")
        if not prompt or payload.get("hook_event_name") == "SessionStart":
            return payload

        record = session_record(payload.get("session_id") or "")
        return {**payload, "turn_id": claude_code_turn(prompt, record)}

    def reconcile_turn(self, payload: dict, expected: dict | None) -> dict | None:
        """Claude Code runs some turns under a prompt no prompt hook named: a prompt
        the user types while a turn runs gets its prompt hook at once, under the
        running turn's `prompt_id`, and when Escape then ends that turn Claude Code
        submits the typed prompt as a turn of its own under a new one (measured at
        2.1.310). Nor does a claim's new generation know Claude Code's turn. Claude
        Code runs a session's hooks in order, so a step naming a prompt the record
        does not hold is that turn starting, never a late callback, and it opens
        it."""
        turn = payload.get("turn_id")
        if (
            not turn
            or payload.get("hook_event_name") == "UserPromptSubmit"
            or (expected is not None and expected["turn"] == turn)
        ):
            return expected

        with flocked(session_lock_path(self.session)):
            record = session_record(self.session)
            if not session_live(record) or record["turn"] == turn:
                return record
            return advance_turn(self.session, turn, running=True)

    def entered_context(self, payload: dict, marker: str) -> list[str]:
        """What the session's transcript, which every hook's payload names, shows
        entered the model's context (`claude_code_entered`)."""
        path = payload.get("transcript_path")
        return claude_code_entered(Path(path), marker) if path else []

    def prompt_dropped(self, payload: dict, turn: str) -> bool:
        """Whether the transcript the payload names holds no record of the prompt
        `turn` names (`claude_code_prompt_dropped`)."""
        path = payload.get("transcript_path")
        return bool(path) and claude_code_prompt_dropped(
            Path(path), claude_code_prompt(turn)
        )

    @classmethod
    def from_claim(cls, claim: dict) -> ClaudeCodeHarness:
        return cls(session=claim["id"], agent=claim["agent"], job=claim.get("job"))

    def watches_between_turns(self) -> bool:
        """Claude Code keeps an `asyncRewake` hook in the background and wakes the
        session when it exits 2, except under plain `--print`, where it waits on
        the hook as on any other and the turn would hold until input came
        (measured at 2.1.286). A print session fed `--input-format stream-json`
        backgrounds it like an interactive one; `--output-format stream-json`
        alone does not. Only the process's own argv tells the two apart: the
        hook's input and environment are the same."""
        pid = self.process_pid()
        if pid is None:
            return False
        argv = process_argv(pid) or []
        printing = "-p" in argv or "--print" in argv
        streaming = "--input-format=stream-json" in argv or (
            ("--input-format", "stream-json") in itertools.pairwise(argv)
        )
        return not printing or streaming

    def process_runs(self) -> bool:
        """The process the hook ran under is CLAUDE_PID. A background job's daemon
        retires the job's worker about an hour after it goes idle whether or not a
        hook runs, and the hook outlives it (measured at 2.1.286: retired at 61
        minutes, the hook still running)."""
        return pid_alive(int(os.environ["CLAUDE_PID"]))

    def hooks_silent(self) -> bool:
        """Leaf's hooks module names Claude Code's process in the environment of what
        the session starts, while it delivers (`announce` in `hooks/claude-code.ts`).
        Without the name the module paused, or never loaded, as where an organization
        refuses the modules its people install (`allowManagedModsOnly`) or a setting
        turns every hook off (`disableAllHooks`)."""
        return os.environ.get("LEAF_DELIVERS") != os.environ.get("CLAUDE_PID")

    def input_reaches(self) -> bool:
        return hooks_ran(self.session)

    def input_unpicked(self, page_dir: Path, *, listening: bool) -> str:
        return "Leaf's hook puts them in your context at your next turn."

    def live_turn(self) -> dict | None:
        """The session's live status (`claude_code_live_turn`) in the registry
        listing (`claude_code_session_records`)."""
        return claude_code_live_turn(claude_code_session_records(self.session))

    def session_name(self) -> str | None:
        """The session's name: Claude Code's own after the first prompt, or the
        user's after `/rename`, without the count of what is On Me that Leaf may
        have added to it (`on_me_title`). The running worker's registry record holds
        it (`claude_code_session_name`); a background job no worker hosts keeps it
        in its job record (`claude_code_job_name`)."""
        name = claude_code_session_name(self.session) or (
            claude_code_job_name(self.job) if self.job else None
        )
        return None if name is None else uncounted_name(name)

    def nudge(
        self,
        line: Callable[[], str],
        *,
        title: str,
        on_failure: Callable[[int, str], None] | None = None,
    ) -> bool:
        """The session's socket, or, for a background job no worker hosts, the job
        itself, resumed with the message as its prompt."""
        text = line()
        return message_claude_code_session(self.session, text) or (
            self.job is not None and resume_claude_code_job(self.session, text)
        )

    def input_wakes(self) -> bool:
        """A live session takes the nudge through its socket as a turn where its
        settings accept other sessions' messages (`claude_code_accepts_peers`);
        otherwise it may hold the message behind a dialog or let it expire
        (`message_claude_code_session`), so it promises nothing. A background job no
        worker hosts is resumed with the input as its prompt
        (`resume_claude_code_job`)."""
        if claude_code_worker_runs(self.session):
            return any(
                pid_alive(record["pid"])
                and claude_code_accepts_peers(record.get("cwd"))
                for record, _address, _token in claude_code_peers(self.session)
            )
        return self.job is not None


# Between a Claude Code prompt id and the ordinal of a later turn run under it.
PROMPT_TURN_MARK = "#"


def claude_code_prompt(turn: str) -> str:
    """The Claude Code prompt id that Leaf's turn `turn` runs under
    (`claude_code_turn`)."""
    return turn.partition(PROMPT_TURN_MARK)[0]


def claude_code_turn(prompt: str, record: dict | None) -> str:
    """Leaf's name for the turn a Claude Code hook naming `prompt` runs in, given the
    session's record: the latest turn run under `prompt` while it is open, and once
    it has closed, a later one under the same prompt, named by the next ordinal
    (`ClaudeCodeHarness.hook_payload`)."""
    turn = record["turn"] if record else None
    if turn is None or claude_code_prompt(turn) != prompt:
        return prompt
    if not turn_closed(record):
        return turn
    _, _, ordinal = turn.partition(PROMPT_TURN_MARK)
    return f"{prompt}{PROMPT_TURN_MARK}{int(ordinal or 1) + 1}"


def claude_code_entered(transcript: Path, marker: str) -> list[str]:
    """The hook contexts a Claude Code session's transcript at `transcript` shows
    entered the model's context, of the records holding `marker`, text that JSON
    writes unescaped, such as the opening of Leaf's inline handover.

    Claude Code writes a `hook_additional_context` record once a hook's output joins
    the conversation, and none for a prompt Escape dropped with its hooks' output;
    Escape during a tool boundary's hooks keeps that boundary's context and its
    record (measured at 2.1.310). So the record, not a later hook running, says the
    model read a handover. A missing or unreadable transcript shows nothing.

    Every hook of a session holding a page reads it, and a long session's
    transcript runs to hundreds of MB, so this maps the file and parses only the
    lines holding `marker`: 34 ms on a 200 MB transcript, where reading and
    splitting it took 105 ms and 500 MB of memory."""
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
                end = len(mapped) if end == -1 else end
                lines.append(mapped[start:end])
                at = end
    except (OSError, ValueError):
        # mmap refuses an empty file with ValueError.
        return []
    entered = []
    for line in lines:
        if b'"hook_additional_context"' not in line:
            continue
        try:
            attachment = json.loads(line).get("attachment") or {}
        except ValueError:
            continue
        entered.extend(attachment.get("content") or [])
    return entered


def claude_code_prompt_dropped(transcript: Path, prompt: str) -> bool:
    """Whether the Claude Code transcript at `transcript` holds no record of the
    prompt whose `promptId` is `prompt`.

    Claude Code writes a prompt's record, which names its `promptId`, once the
    prompt's hooks let it through, and nothing of a prompt Escape dropped while they
    ran (measured at 2.1.316). A missing or unreadable transcript shows nothing, so
    the prompt reads as not dropped. Like `claude_code_entered`, this maps the file
    and parses only the lines holding the id, reading back from the end, since the
    prompt asked about is a recent one."""
    marker = prompt.encode()
    try:
        with (
            transcript.open("rb") as file,
            mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as mapped,
        ):
            before = len(mapped)
            while (hit := mapped.rfind(marker, 0, before)) != -1:
                start = mapped.rfind(b"\n", 0, hit) + 1
                end = mapped.find(b"\n", hit)
                line = mapped[start : len(mapped) if end == -1 else end]
                try:
                    if json.loads(line).get("promptId") == prompt:
                        return False
                except ValueError:
                    pass
                before = start
    except (OSError, ValueError):
        # mmap refuses an empty file with ValueError.
        return False
    return True


def claude_code_config() -> Path:
    """Claude Code's configuration directory."""
    return Path(os.environ.get("CLAUDE_CONFIG_DIR") or Path.home() / ".claude")


def claude_code_sessions() -> Path:
    """Claude Code's session registry: one `<pid>.json` per running session."""
    return claude_code_config() / "sessions"


def claude_code_accepts_peers(cwd: str | None) -> bool:
    """Whether Claude Code's settings for a session started in `cwd` deliver another
    process's message straight into it (`crossSessionInbound: accept`) rather than
    holding it behind a dialog, as they do in a session that bypasses permissions.

    In 2.1.310 only the user's settings grant `accept`, while a project's settings,
    which it finds from the session's directory up to its repository's root, can
    narrow it to `hold` or `refuse`. So the user's file has to say `accept`, and any
    other value in a project file on that path reads as no. Managed policy and
    `--settings` aren't read. Each file is another program's, so one caught
    mid-write reads as no."""
    if _claude_code_inbound(claude_code_config() / "settings.json") != "accept":
        return False
    directory = Path(cwd) if cwd else None
    while directory is not None and directory != Path.home():
        for name in ("settings.json", "settings.local.json"):
            if _claude_code_inbound(directory / ".claude" / name) not in (
                None,
                "accept",
            ):
                return False
        repository = (directory / ".git").exists()
        directory = (
            None if repository or directory == directory.parent else directory.parent
        )
    return True


def _claude_code_inbound(path: Path):
    """The `crossSessionInbound` a settings file sets: None where the file or the
    key is absent, and `False` where the file can't be read whole."""
    try:
        settings = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        return False
    return settings.get("crossSessionInbound") if isinstance(settings, dict) else False


def claude_code_peers(session_id: str) -> list[tuple[dict, str, str]]:
    """The session's registry records a message can be addressed to, each with its
    socket and the `peerToken` its 0600 `<pid>.<hash>.key` holds. Each record and
    key is another program's live file, so one that vanished, was caught
    mid-write or lacks a field this reads is left out."""
    sessions = claude_code_sessions()
    peers = []
    for record in claude_code_session_records(session_id):
        try:
            key_path = next(sessions.glob(f"{record['pid']}.*.key"))
            token = json.loads(key_path.read_text(encoding="utf-8"))["peerToken"]
            peers.append((record, record["messagingSocketPath"], token))
        except (OSError, ValueError, KeyError, TypeError, StopIteration):
            continue
    return peers


def claude_code_current_record(records: list[dict]) -> dict:
    """The newest of a session's registry `records` whose process still runs, or
    `{}` where none does: a worker that died without removing its record leaves a
    second one beside the live worker's."""
    stamped = [
        record
        for record in records
        if isinstance(record.get("statusUpdatedAt"), int | float)
        and isinstance(record.get("pid"), int)
        and pid_alive(record["pid"])
    ]
    return max(stamped, key=lambda item: item["statusUpdatedAt"], default={})


def claude_code_session_name(session_id: str) -> str | None:
    """The `name` of the session's current registry record
    (`claude_code_current_record`) as Claude Code holds it, a count Leaf added
    included; None where it has no record or no name."""
    name = claude_code_current_record(claude_code_session_records(session_id)).get(
        "name"
    )
    return name if isinstance(name, str) and name else None


# What marks the count of what is On Me on a session's pages, ahead of the session's
# name, where the user has Leaf add that count to the name (`on_me_title`).
ON_ME_MARK = "🍃"


def on_me_title(name: str, on_me: int) -> str:
    """The name that shows `on_me`, how much On Me holds on a session's pages: the
    count, then the session's `name`, Claude Code's or the user's, without a count
    Leaf added before (`uncounted_name`); the bare name where nothing is On Me.
    `claude agents` lists every session by its name, cut short from the end, so the
    user sees which ones wait on them without opening any."""
    named = uncounted_name(name)
    return f"{ON_ME_MARK}{on_me} {named}" if on_me else named


def uncounted_name(name: str) -> str:
    """`name` without the count `on_me_title` adds to it."""
    count, gap, rest = name.removeprefix(ON_ME_MARK).partition(" ")
    return rest if name.startswith(ON_ME_MARK) and gap and count.isdigit() else name


def claude_code_retitle(session_id: str, on_me: int) -> str | None:
    """The name the session takes to show `on_me` (`on_me_title`), or None where its
    name already shows it, or it has none yet. A name with no count stays as it is
    while nothing is On Me, so Claude Code's own naming of the session goes on."""
    name = claude_code_session_name(session_id)
    if name is None:
        return None
    title = on_me_title(name, on_me)
    return None if title == name else title


def claude_code_live_turn(records: list[dict]) -> dict | None:
    """A session's live status from its current registry record
    (`claude_code_current_record`): `terminal` where Claude Code says `waiting`, while
    a turn holds a dialog open in its terminal (a permission prompt, a question),
    `busy` while a turn runs or an agent the session started works in the background,
    and `idle` otherwise, `shell` included: Claude Code says that where it would say
    `idle` while a command of the session's runs, a background command or a Monitor
    among them (read in 2.1.331's source).

    Its `idle` is the one reading of a turn's end that an interrupt moves: Escape
    ends a turn without running the Stop hook, and the record turns `idle` at that
    moment (measured at Claude Code 2.1.283). `busy` is weaker: a background job's
    record stays `busy` across turn endings while its background work runs, so it
    does not prove a turn is running. It says the session works, in its turn or,
    after the turn ends, in the background (`activity.Turn.step`). The record belongs to the
    worker hosting the session's current sitting, so a background job whose worker has
    retired has none."""
    record = claude_code_current_record(records)
    state = {"busy": "busy", "waiting": "terminal", "idle": "idle", "shell": "idle"}
    if record.get("status") not in state:
        return None
    return {
        "state": state[record["status"]],
        "since": datetime.fromtimestamp(record["statusUpdatedAt"] / 1000)
        .astimezone()
        .isoformat(),
    }


def claude_code_session_records(session_id: str) -> list[dict]:
    """The registry records Claude Code publishes for a session, found by id.

    A session is found by id each time rather than written into the claim,
    because a background job's worker pid, and the record with it, changes over
    the job's life; a worker that died without removing its record leaves a
    second one.

    Every state read asks this of each claimed page, so the registry listing
    (`claude_code_registry`) is reused for at most `REGISTRY_READ_S` while the
    directory's own stamp holds, well inside the presence cache's interval. A
    record added or removed moves the stamp at once. Claude Code rewrites a
    record's status in place, which leaves the stamp alone (measured at 2.1.309),
    so a status read here can be up to `REGISTRY_READ_S` old. The listing is the
    machine's rather than a page's, so the process keeps the last one, replaced
    whole."""
    sessions = claude_code_sessions()
    try:
        stamp = sessions.stat().st_mtime_ns
    except OSError:
        return []
    records = _registry_listing.get(
        (sessions, stamp, time.monotonic() // REGISTRY_READ_S),
        claude_code_registry,
    )
    return [record for record in records if record.get("sessionId") == session_id]


# The machine's registry listing; one time bucket bounds in-place record staleness.
_registry_listing = Slot()


# Each registry record as last read, by path, beside the stamp it was read at.
_registry_records: dict[Path, tuple] = {}


def claude_code_registry() -> list[dict]:
    """Every record in Claude Code's session registry, as it stands now.

    Each session writes `sessions/<pid>.json` in its config directory, carrying
    `sessionId`, `pid`, its live `status` and when it last changed
    (`statusUpdatedAt`, epoch milliseconds), and `messagingSocketPath`. Each
    record is another program's live file, and a session can exit between
    listing and reading it, so a file that vanished or was caught mid-write is
    passed over. Every page's server asks this for as long as it runs, and the
    registry holds every session the user has open, so a record is parsed again only
    once its stamp moves."""
    global _registry_records
    current = {}
    for path in claude_code_sessions().glob("*.json"):
        stamp = file_stamp(path, changed=True)
        kept = _registry_records.get(path)
        if kept is None or kept[0] != stamp:
            try:
                kept = (stamp, json.loads(path.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                continue
        current[path] = kept
    _registry_records = current
    return [record for _stamp, record in current.values() if isinstance(record, dict)]


def desktop_session_record(host_session: str) -> Path | None:
    """The Claude desktop app's record of the session it calls `host_session`
    (`local_<uuid>`), filed under the signed-in account and organization, or
    None where the app keeps none. It holds the session's `cliSessionId` and
    `isArchived`, which removing the session from the app's sidebar sets while
    the record stays (measured at app 3.6556.1)."""
    sessions = Path.home() / "Library/Application Support/Claude/claude-code-sessions"
    return next(sessions.glob(f"*/*/{host_session}.json"), None)


def claude_code_job_lives(job_dir: str) -> bool:
    """Whether a Claude Code background job still exists: its `state.json`
    record stands in `job_dir`."""
    return (Path(job_dir) / "state.json").is_file()


def claude_code_job_name(job_dir: str) -> str | None:
    """The `name` of the background job's record in `job_dir`, a count Leaf added
    included, or None where the record or its name is missing. The daemon keeps the
    session's name there, renames included, after it retires the job's worker
    (read at 2.1.352)."""
    record = read_json(Path(job_dir) / "state.json")
    name = record.get("name") if record else None
    return name if isinstance(name, str) and name else None


def claude_code_app_lives(session_id: str, record_path: str) -> bool:
    """Whether a Claude desktop app session still lives: its record at
    `record_path` stands, is not archived, and still names `session_id`."""
    app = read_json(Path(record_path))
    return (
        app is not None and not app["isArchived"] and app["cliSessionId"] == session_id
    )


def resume_claude_code_job(session_id: str, text: str) -> bool:
    """Wake a background job whose worker has retired, with `text` as its next
    prompt, and say whether Claude Code took it.

    The daemon retires an idle job's worker after about an hour, and its socket
    goes with it. `claude --bg --resume <session> <prompt>` claims a fresh worker
    for the same job and session, with the options the job was started with, and
    runs the prompt there, which fires its prompt hook (measured at 2.1.286). With
    a worker still running, the same command would start a copy, so a job any live
    worker hosts is left alone.

    The command is started and not awaited: it takes about a second, the nudge
    runs under the page's lock, and the turn it starts takes that lock in its
    prompt hook. So True means only that it started, as a socket taking the frames
    is all `message_claude_code_session` can say."""
    if claude_code_worker_runs(session_id):
        return False
    import subprocess

    try:
        subprocess.Popen(
            ["claude", "--bg", "--resume", session_id, text],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
    except OSError:
        return False
    return True


def claude_code_worker_runs(session_id: str) -> bool:
    """Whether a live process hosts the session: a registry record whose pid runs."""
    return any(
        isinstance(record.get("pid"), int) and pid_alive(record["pid"])
        for record in claude_code_session_records(session_id)
    )


def message_claude_code_session(session_id: str, text: str) -> bool:
    """Put `text` into a Claude Code session as a user message, through the
    messaging socket every session binds, and say whether a socket took it.

    Each of the session's peers (`claude_code_peers`) names a socket and the token
    it authenticates. The socket reads newline JSON and answers nothing: an auth
    line, then a user frame whose `session_id` makes a socket that has since passed
    to another session drop it.

    The recipient decides delivery. Measured on Claude Code 2.1.274: a session
    in a prompting permission mode queues the text as a user turn, which wakes
    it when idle and fires its UserPromptSubmit hook with the text as the
    prompt. A session that bypasses permissions holds a message from any process
    outside its own process tree behind a deliver-or-deny dialog, unless its
    user set `crossSessionInbound` to `accept`, and a headless session lets the
    held message expire. The server `leaf server start` spawns runs in a process
    session of its own, so it is outside that tree. Nothing reports the outcome
    to the sender, so True means only that a listening socket took the frames.
    A session can exit between reading its record and connecting, so a socket
    nobody listens on is skipped."""
    import socket

    for _record, address, token in claude_code_peers(session_id):
        frames = (
            {"type": "auth", "token": token},
            {
                "type": "user",
                "session_id": session_id,
                "message": {"role": "user", "content": text},
            },
        )
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as peer:
                peer.settimeout(1)
                peer.connect(address)
                peer.sendall("".join(json.dumps(f) + "\n" for f in frames).encode())
        except (OSError, TypeError):
            continue
        return True
    return False
