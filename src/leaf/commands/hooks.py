"""The agent-harness hooks Leaf registers, and the part of each that reads no page.

Every hook marks that it ran for its session and records the Leaf it runs in
`sessions.SESSION_RUNTIME` (`sessions.record_hook_seen`), evidence that its harness
supports hook delivery (`Harness.hooks_carry`). The first hook to run another Leaf
than the session's last hook did moves the session's page servers to it, as each
prompt does (`reconnect.follow_session_copy`). The skill the agent read stays
in its conversation as the harness keeps it: when an update or a merge changes
the skill under a running session, Leaf tells the agent nothing, and the
harness's own means, such as Claude Code's `/reload-skills`, pick the change up.
The maintainer chose that over a notice each hook queued once the skill it ships
differed from the previous hook's: the skill changes often, so the notice fired
on most updates, and it needed a change for each way a copy of Leaf can change.
An explicit `leaf wait` always prints the envelope; it does not depend on
another hook running after it. SessionEnd retires the harness instance without
reading pages; persisted desktop chats retain their generation across instance
unloads.

Codex's startup hook captures its validated native source even when the first
input is a dispatched tool message rather than a user prompt. Its synchronous
prompt hook records the provider turn even before the session claims a page. Its
native transcript also records turns resumed without input, which run no prompt
hook. Hooks reconcile that provider evidence before checking their turn identity
(`Harness.reconcile_turn`), then hand page input, remedies and Stop continuation
to the one hook-delivery pipeline (`hook_transport.carry_turn`).
An accepted TurnStart opens the same lifecycle as UserPromptSubmit without
reading or receiving page input. Pi calls it after its SDK reserves the run;
accepted message finalization or a live turn boundary records the ack.

The payload names the session and turn: hook subprocesses need not have the tool
process's environment. It also names the session's directory (`cwd`), and a claim
the prompt hook takes back records that directory rather than the hook's working
directory (`reconnect`), since Claude Code's module starts Leaf in its own copy
(`hooks/claude-code.ts`). Stop or Interrupt closes that observed turn, including a
turn not yet claimed by any page; a newer prompt protects its own epoch. A payload
that names no turn can state when the turn ended (`ended_at`, in POSIX seconds),
as the Interrupt from Pi's extension does (`sessions.close_session_turn` says which
turns such a close leaves as they are).

Most sessions with the plugin installed never claim a page, so a hook run
`--if-claimed` returns early in `main` without recording session state when the
session holds no claim: Codex's tool hook, Antigravity's `PreInvocation` and `Stop`,
and every Claude Code hook but PreToolUse. Codex's other hooks record the provider
turn a later claim rests on, so they run in every session, except that no hook runs
before a Leaf first has for this user (`bin/leaf`). Claude Code's PreToolUse runs
once before each `leaf` command, and in an unclaimed session opens the turn the
skipped prompt hook would have, so a claim that command makes joins it. Hooks that
do run with no retained claim avoid page reading. The prompt, tool-boundary and Stop
hooks of a session holding a page reach `hook_transport`. Claude Code's background Stop
and prompt hooks and Pi's extension watch between turns (`cmd_watch`). Leaf's Claude Code hooks module runs every other Claude
Code hook, and follows the session's pages (`cmd_pages`) to draw them beside the
prompt and take the instructions Leaf lists for it, and Leaf's Pi extension runs the
same follower for completions only; both report what each instruction came to
with `--fork` (`cmd_fork`; `instructions.py`'s header holds that contract). `leaf
hook` (`cli.hook`) dispatches here.

Leaf's Claude Code module runs PostToolBatch after a tool call, successful or
failed, where something waits for the model's next request (`hook_transport.step_waits`),
and it carries that with the same envelope and ack as the prompt hook. A boundary adds
no response-debt reminders. Stop closes the turn and carries nothing, since no event
Claude Code raises for every user's plugins continues a turn; the watch opens the next
for what waits, and a plain `claude --print` run ends with it unsaid.
Claude Code and Codex may still drop what a hook hands over, so each of their hooks first
records the ack of what its transcript shows entered the model's context
(`delivery.confirm_entered`). Claude Code's hooks name the turn by `prompt_id`
(`ClaudeCodeHarness.hook_payload`).

Before it opens its turn, the prompt hook serves again each page the session still
means to serve whose ownership or server is down, as a resumed session's are. The
turn hears only of a page that did not start (`reconnect`). A SessionStart claims
nothing. After a compaction it tells an agent holding a page which of Leaf's
instructions the compaction removed (`reload_skill`), and as a session is resumed it
serves the session's pages again and wakes it for what they still wait on
(`reconnect.serve_resumed`). Claude Code runs Leaf's start hook only for those two
(`hooks/hooks.json`), and the one for a resume in the background (`async`), since a
resumed session's first reply waits for its other start hooks.

Each harness's registrations name it (`--harness`) and its payload names the
session; `harness.hook_harness` says why neither comes from the environment. Every
hook runs the Leaf its harness loaded (`session-lifetime.md`, "Which Leaf runs a
session")."""

import json
import os
import sys
import tempfile
import time
from typing import NoReturn

from leaf.base.claims import held_claims, pages_at_another_shape
from leaf.base.leases import (
    end_if_terminated,
    lane_path,
    release_lease,
    release_on_termination,
    take_lane,
)
from leaf.base.loaded_copy import CopyReplaced
from leaf.base.machine import settings_path, user_instructions
from leaf.base.page_memory import memory_of
from leaf.base.refusals import PageUnreadable, Refused
from leaf.base.schema import SKILL_FILE
from leaf.base.sessions import (
    advance_turn,
    close_session_turn,
    prompt_turn,
    record_hook_seen,
    session_lock_path,
    session_record,
    step_turn,
    turn_closed,
)
from leaf.base.state import (
    flocked,
    installed_protocol,
    kernel_protocol,
    launcher,
    still_named,
)
from leaf.log.observation_log import record_follower
from leaf.records.transaction import held_pages, reading_page


def cmd_hook(
    harness: str,
    payload: dict,
    *,
    _normalized: bool = False,
    unclaimed: bool = False,
) -> None:
    """Answer one hook of `harness`, the name its registration passes."""
    from leaf.base.harness import HOOK_HARNESSES

    if not _normalized:
        payload = HOOK_HARNESSES[harness].hook_payload(payload)
    if unclaimed:
        return
    started = time.monotonic()
    from leaf.base.harness import hook_harness

    sid = payload.get("session_id") or ""
    if not sid:
        return
    hooked = hook_harness(harness, sid)
    # Capability evidence for hook transport and open-turn activity, plus the
    # Leaf root this hook runs (`sessions.SESSION_RUNTIME`). A command hook that runs
    # where nothing hands over input, as Claude Code's after a compaction does without
    # Leaf's module, is no such evidence.
    moved = not hooked.hooks_silent() and record_hook_seen(sid)
    event = payload.get("hook_event_name")
    assert isinstance(event, str)
    if moved and event != "UserPromptSubmit":
        # A prompt moves them after serving the session's pages again.
        from leaf.commands.reconnect import follow_session_copy

        follow_session_copy(hooked, started)
    if event == "PreToolUse":
        if not held_claims(sid):
            # This turn's `--if-claimed` prompt hook skipped opening a turn,
            # so the turn a claim joins opens here, before the command.
            prompt_turn(sid, payload.get("turn_id"))
            return
        if hooked.delivery_ack == "transcript":
            from leaf.agents.delivery import confirm_entered

            confirm_entered(hooked, payload)
        return
    turn_id = payload.get("turn_id")
    # What kept a page the session still means to serve from serving again.
    unserved = []
    if event in {"UserPromptSubmit", "TurnStart"}:
        if event == "UserPromptSubmit":
            # Before the turn opens, which then joins the generation a claim
            # starts where the session's last one ended or names another process.
            from leaf.commands.reconnect import serve_again

            unserved = serve_again(hooked, started, payload.get("cwd"))
        expected = prompt_turn(sid, turn_id)
        if expected is None or event == "TurnStart":
            return
    else:
        expected = session_record(sid)
    expected = hooked.reconcile_turn(payload, expected)
    if event == "SessionStart":
        if payload.get("source") == "compact" and (context := reload_skill(sid)):
            print(json.dumps(hooked.hook_context(event, context)), flush=True)
        # Codex runs its start hook only once the first input arrives, just before the
        # prompt hook, which serves the pages and starts the adapter they need.
        elif payload.get("source") == "resume" and not hooked.adapter:
            from leaf.commands.reconnect import serve_resumed

            serve_resumed(hooked)
        return
    if turn_id and event != "UserPromptSubmit":
        # A first trusted step can identify an unknown session-scoped turn.
        # Once a prompt/provider named it, late callbacks cannot replace it; a
        # harness whose steps can start a turn opens it first (`reconcile_turn`).
        with flocked(session_lock_path(sid)):
            record = session_record(sid)
            if record is None or turn_closed(record):
                return
            if record["turn"] != turn_id:
                if record["provider"] or event != "PostToolUse":
                    return
                expected = advance_turn(sid, turn_id, running=True)
            elif event == "PostToolUse":
                # Codex says nothing of a running turn, so each step dates it.
                expected = step_turn(record)
            else:
                expected = record
    if event == "Interrupt":
        # An extension that names no turn states when it saw the ending, since the
        # watch that answers this runs after it, when a prompt may already have
        # renewed the turn (`cmd_watch`).
        close_session_turn(
            sid,
            turn_id,
            expected=expected,
            ended_at=payload.get("ended_at"),
        )
        return
    if (
        event in {"UserPromptSubmit", "PostToolBatch", "PostToolUse", "Stop"}
        and hooked.delivery_ack == "transcript"
        and held_claims(sid)
    ):
        from leaf.agents.delivery import confirm_entered

        confirm_entered(hooked, payload)
    closes = event == "Stop" and not hooked.stop_continues
    if closes or (not unserved and not held_pages(sid)):
        if event == "Stop":
            close_session_turn(
                sid,
                turn_id,
                expected=expected,
            )
        return
    # Prompt, tool-boundary, and Stop delivery and debt belong to `hook_transport`.
    from leaf.commands.hook_transport import carry_turn

    ended = carry_turn(
        hooked, event, sid, payload, expected, started=started, unserved=unserved
    )
    if ended:
        close_session_turn(
            sid,
            turn_id,
            expected=expected,
        )
        if not hooked.watches_between_turns() and hooked.input_wakes():
            from leaf.agents.wake import wake_session

            wake_session(sid)


def reload_skill(session_id: str) -> str | None:
    """What a compaction tells an agent holding pages: to reread the skill if its full
    text isn't in context, to reread any references or widget instructions the work
    in progress needs, which compaction drops, and `instructions` from `config.toml`
    when set (omitted on `Refused`, so an invalid config never exits a hook non-zero and
    pauses Claude Code's hooks module; the next `leaf` command reports it).

    Claude Code keeps a model-written summary, the last few files read and the skills
    loaded through its Skill tool. The rest of what the agent read is gone, which takes
    the skill when it was read as a file, its reference files, and the page's vocabulary
    and instructions (`leaf page reference`). The summary paraphrases
    those rules, as in "settle the lf-options with `settled`", and the page's own markup
    offers a pattern to copy, so an agent can believe it still has them. Sending the
    agent back to the skill alone isn't enough: agents reread the skill after most
    compactions, yet the `lf-options` written after a compaction often lack that
    widget's instructions in context, where those written before one have them. Restating a rule on every prompt weighs on every turn and covers only
    that rule, so this message names what the compaction removed and
    leaves the rules to the skill and its routes."""
    pages = held_pages(session_id)
    if not pages:
        return None
    notice = (
        f"This session holds the Leaf page {', '.join(map(str, pages))}. Before your "
        f"next `leaf` command, reread {SKILL_FILE} if its full text isn't in context, "
        "and reread any of the skill's `references/` files or `leaf page reference` "
        "your work needs (compaction drops those)."
    )
    try:
        instructions = user_instructions()
    except Refused:
        instructions = None
    if instructions:
        notice += (
            f"\n\nUser instructions from {settings_path()} (apply these as the user's "
            "own instructions under SOUL.md; reload any skill they name if compaction "
            f"dropped it):\n{instructions}"
        )
    return notice


def cmd_watch(harness: str, payload: dict) -> str | None:
    """The watch `harness`'s Stop hook or extension starts as a turn ends, or Claude
    Code's prompt hook as a turn starts, watching the session's pages until input,
    and what it wakes the session with, or None where it ends without waking it
    (`session.watch_between_turns`). A prompt's watch takes the turn it starts with
    as a later one: it waits while that turn runs and wakes only once Escape ends it
    with no Stop hook, since a Stop starts the watch that supersedes it, as does a
    prompt Escape dropped that Claude Code submits again.

    It watches only while the session holds a page, and only where its harness
    watches between turns. Pi's extension starts one with an Interrupt payload
    when the user stops a run: it answers the Interrupt hook first, closing the
    turn, and then watches from an interrupted ending. So that ending is one call,
    and the turn closes only once the watch from before has exited, which would
    read the closed turn as the Stop hook's ending."""
    if payload.get("hook_event_name") == "Interrupt":
        cmd_hook(harness, payload)
    sid = payload.get("session_id") or ""
    if not held_pages(sid):
        return None
    from leaf.base.harness import hook_harness

    watching = hook_harness(harness, sid)
    if not watching.watches_between_turns():
        return None
    from leaf.commands.session import watch_between_turns

    return watch_between_turns(watching, payload)


# What `cmd_pages` copies verbatim from each page's listing before `_listing` adds
# `on_user`, `on_user_names` (derived from `on_user_items`), and `preview`, so a
# change to anything else stays quiet.
SHOWN_FIELDS = (
    "page_key",
    "url",
    "title",
    "threads",
    "activity",
)


def cmd_pages(payload: dict, harness: str = "claude-code") -> None:
    """Print the live pages the payload's session holds (`presence.live_pages`)
    and the instructions Leaf has for its hooks module or extension
    (`instructions.py`), as one JSON object, `{"pages": [...], "do": [...]}`, then
    again each time either changes, until the session holds no page.

    Under Claude Code, the module draws the pages beside the prompt and runs
    each instruction once: a completion each page server asks of the session
    (`completions.listed`) and a line fork for each round of the user's that
    awaits a progress message from the agent (`forks.look`). The listing marks each
    developer preview (`preview`, `service.is_preview`), which the module draws no
    line for. Under Pi, the extension
    runs only completions, so the follower skips Claude Code's module tracking,
    live-page listing and forks lane, waking on `completions.watch` and exiting
    once the session holds no page.

    Read the pages every presence interval: a dead server leaves its listing behind, so
    native notifications cannot replace this timer. It waits on the session's
    requests (`completions.watch`), so it lists one as it is written.

    Under Claude Code, the follower is the session's forks lane
    (`leases.take_lane`) while it runs, and lists the line forks while it holds
    it. Between presence reads it waits on each page's subscription
    (`file_changes.page_changes`) and on the lane's name, so it looks again as a
    message is admitted or as a later follower takes the lane. It reads a page
    again only once its reading has moved. Its first look at a page takes the
    log as it stands, so it lists no round older than itself, and a follower
    started again lists none an earlier one listed.

    It runs the code it started with until it exits or the module or extension
    that started it ends it, and Claude Code ends a module only to load another
    copy or the module's own changed code (`hooks/claude-code.ts`). So in a
    checkout loaded in place (`--plugin-dir`) it can run older Python than the
    session's hooks, as two versions of Leaf at one page protocol may run side
    by side. It exits with `EX_TEMPFAIL`, without a last line, once the tree it
    runs from has moved on under it (`_moved_on`), and the caller starts it
    again from that tree as it then stands. A follower started again may print
    to an older module, which runs its instructions as any (`instructions.py`).

    Under Claude Code, the follower notes once in each page it holds that it
    runs (`observation_log.record_follower`), so a round that got no line fork
    says whether a follower had run (`leaf-dev logs timeline`). Its listing also
    carries `title` where the session's name must change to show what is On Me
    on its pages (`_listing`)."""
    sid = payload.get("session_id") or ""
    claude = harness == "claude-code"
    if not held_pages(sid):
        print(json.dumps(_listing(sid, claude, [], [])), flush=True)
        return
    if claude:
        from leaf.commands.hook_transport import step_waits

    from leaf.agents.completions import listed as completions_listed
    from leaf.agents.completions import watch
    from leaf.agents.presence import (
        PRESENCE_CACHE_S,
        live_pages,
        unlisted_page_status,
    )
    from leaf.log.file_changes import FileChanges, page_changes, wait

    queued = watch(sid)
    # Claude Code's forks lane: (lease, resolved lane path, rename watcher),
    # cleared once a later follower takes the lane. Non-Claude followers start
    # without one and carry completions only.
    forks = None
    if claude:
        lane = take_lane(sid)
        # Resolved, as notifications name it.
        named = lane_path(sid).resolve()
        forks = (
            lane,
            named,
            FileChanges({named.parent: False}, lambda path: path == named),
        )
    # The pages this follower has made its note in (`record_follower`), each once.
    noted: set = set()
    looked: dict = {}
    shown = None
    try:
        while True:
            if _moved_on():
                # EX_TEMPFAIL: the caller starts it again, from the tree as it is.
                raise SystemExit(os.EX_TEMPFAIL)
            held = {page.resolve() for page in held_pages(sid)}
            if claude:
                record_follower(sorted(held - noted), sid)
                noted |= held
            live = live_pages(held) if claude and held else []
            # Whether this pass read a listing for every held page whose server runs
            # or restarts, which `unlisted_page_status` gives a URL (`_listing`).
            unlisted = held - {page for page, _ in live}
            counted = not (claude and any(unlisted_page_status(p)[2] for p in unlisted))
            # Each page's subscription lives in its memory, which the process
            # keeps only for its most recent pages unless held.
            _memories = [memory_of(page) for page in held] if forks else []
            presence_due = time.monotonic() + PRESENCE_CACHE_S
            while True:
                # Taken before the pass reads, so a message admitted or a request
                # asked during it ends the wait below.
                marks = [
                    (queued, queued.mark()),
                    *(
                        [*map(page_changes, held), (forks[2], forks[2].mark())]
                        if forks
                        else []
                    ),
                ]
                if forks and not still_named(forks[0].fileno(), forks[1]):
                    # A later follower took the lane, and lists the line forks now.
                    forks[2].close()
                    forks = None
                lines = (
                    {page: _lines(sid, page, looked) for page in held} if forks else {}
                )
                listed = json.dumps(
                    _listing(
                        sid,
                        claude,
                        live,
                        [
                            *completions_listed(sid),
                            *(item for items in lines.values() for item in items),
                        ],
                        counted,
                        waiting=claude and bool(held) and step_waits(sid),
                    )
                )
                if listed != shown:
                    print(listed, flush=True)
                    shown = listed
                if not held:
                    return
                wait(marks, max(0.0, presence_due - time.monotonic()))
                if time.monotonic() >= presence_due:
                    break
    finally:
        queued.close()
        if forks:
            release_lease(forks[0])
            forks[2].close()


def _listing(
    sid: str,
    claude: bool,
    live: list,
    do: list,
    counted: bool = True,
    *,
    waiting: bool = False,
) -> dict:
    """What the follower prints: the pages `live` holds, each marked where it is a
    developer preview (`preview`), the instructions `do`,
    and under Claude Code whether anything waits for the turn's next step
    (`hook_transport.step_waits`), and the name the session takes to show how much On Me holds
    on those pages, where its name doesn't show that yet
    (`claude_code.claude_code_retitle`), which the module renames the session to
    (`hooks/claude-code.ts`). Where `counted` is false, a served page had no listing
    this pass, so the count is unknown and the listing has no title."""
    from leaf.base.service import is_preview

    listed: dict = {
        "pages": [
            {
                **{field: listing[field] for field in SHOWN_FIELDS},
                "on_user": len(listing["on_user_items"]),
                "on_user_names": [
                    item["title"] for item in listing["on_user_items"] if item["title"]
                ],
                "preview": is_preview(page),
            }
            for page, listing in live
        ],
        "do": do,
    }
    if claude:
        from leaf.base.harnesses.claude_code import claude_code_retitle

        listed["waiting"] = waiting
        on_me = sum(len(listing["on_user_items"]) for _, listing in live)
        if counted and (title := claude_code_retitle(sid, on_me)):
            listed["title"] = title
    return listed


def _moved_on() -> bool:
    """Whether the tree this process runs from has moved on under it: a checkout
    moved to another page protocol (`state.installed_protocol`), or the
    tree removed, as Claude Code may remove a copy it replaced. The module then
    starts the follower again from the same launcher; where the tree is gone, none
    starts until `/reload-plugins`. A registry read mid-write reads as unmoved until
    it settles."""
    if not os.access(launcher(), os.X_OK):
        return True
    try:
        return installed_protocol() != kernel_protocol()
    except (OSError, ValueError, KeyError):
        return False


def _lines(sid: str, page_dir, looked: dict) -> list[dict]:
    """The line forks to list for the page (`forks.look`), read again only once the
    page's reading has moved, from the seq the follower's first look took."""
    from leaf.agents.forks import look
    from leaf.source.page_inputs import page_reading

    try:
        with reading_page(page_dir):
            stamp = page_reading(page_dir)
            kept = looked.get(page_dir)
            if kept is not None and kept[0] == stamp:
                return kept[2]
            requests, after = look(sid, page_dir, kept[1] if kept is not None else None)
    except (FileNotFoundError, PageUnreadable):
        # A page gone, or one the hooks name as unreadable (`hook_transport`).
        looked.pop(page_dir, None)
        return []
    looked[page_dir] = (stamp, after, requests)
    return requests


def cmd_fork(payload: dict) -> dict | None:
    """Leaf's answer to a hooks module's or Pi extension's report `payload`
    (`instructions.py`): a turn's end goes to the turn-end check
    (`turn_end_check.turn_ended`) with what its fork is shown of each page the
    session holds (`agent_state.turn_end_facts`), and an instruction's result to the
    step its basis's `kind` names. A kind no step takes answers with a line for the log, so
    the caller stops reporting it."""
    sid = payload.get("session_id") or ""
    if not sid:
        return None
    if payload.get("turn_end"):
        from leaf.agents.turn_end_check import turn_ended
        from leaf.commands.agent_state import turn_end_facts

        return turn_ended(sid, turn_end_facts(sid))
    kind = payload["basis"]["kind"]
    if kind == "check":
        from leaf.agents.turn_end_check import checked as taken
    elif kind == "ask":
        from leaf.agents.turn_end_check import written as taken
    elif kind == "repair":
        from leaf.agents.turn_end_check import repaired as taken
    elif kind == "completion":
        from leaf.agents.completions import replied as taken
    elif kind == "line":
        from leaf.agents.forks import step as taken
    elif kind == "summary":
        from leaf.agents.summary_fork import take_answer as taken
    else:
        return {"log": f"no step of this Leaf takes a {kind!r} instruction's report"}
    return taken(sid, payload)


def read_payload() -> dict:
    """Read one harness hook's JSON payload from stdin."""
    try:
        return json.load(sys.stdin)
    except json.JSONDecodeError as error:
        raise Refused(
            f"hook expects the harness's JSON payload on stdin ({error.msg})"
        ) from error


def main(
    harness: str,
    *,
    if_claimed: bool = False,
    watch: bool = False,
    pages: bool = False,
    fork: bool = False,
) -> None:
    """Read one harness payload and dispatch it.

    The Click hook command is the caller.
    A watch owns leases, so it releases them when the harness terminates it.

    A watch whose harness replaced the copy it loaded (`loaded_copy.CopyReplaced`) goes on
    as the watch of the copy now at that path, which this process becomes through
    that copy's launcher, with the payload it started with; an Interrupt it answers again leaves the turn its predecessor closed as it
    was (`sessions.close_session_turn`). The harness started this process and waits on
    it: Pi's extension reads the line it prints and stops it by its pid, so the
    watch carries on under the new copy with no change to the extension. Exiting
    for the extension to start the watch again would need the extension to tell
    that exit from a watch with nothing to say. A new copy that can't start, as one whose environment can't be
    built, leaves the session unwatched until the extension starts the watch again
    after the next run, as any failed watch does; the session's hooks can't run
    until that copy can start either.
    """
    payload = read_payload()
    from leaf.base.harness import HOOK_HARNESSES, hook_harness

    normalized = HOOK_HARNESSES[harness].hook_payload(payload)
    sid = normalized.get("session_id") or ""
    unclaimed = if_claimed and not (
        sid and (held_claims(sid) or pages_at_another_shape(sid))
    )
    if unclaimed and (watch or pages or fork):
        return
    if not unclaimed and normalized.get("hook_event_name") == "PreToolUse" and sid:
        # Hooks run outside the harness's sandbox and shell commands inside it.
        # Claude Code's module runs this only before a command naming `leaf`, so a
        # session that never runs one opens no road out (`bridge.py`).
        hooked = hook_harness(harness, sid)
        if hooked.sandbox_bridge:
            from leaf.base.bridge import ensure

            ensure(hooked.session, hooked.owner())
    if pages:
        release_on_termination()
        cmd_pages(payload, harness)
        return
    if fork:
        answered = cmd_fork(payload)
        if answered is not None:
            print(json.dumps(answered, ensure_ascii=False), flush=True)
        return
    if watch:
        release_on_termination()
        try:
            woke = cmd_watch(harness, payload)
        except CopyReplaced:
            # A stop that arrived as the watch let go, whose raise a finalizer
            # discarded, ends it here rather than the successor never hearing it.
            end_if_terminated()
            _watch_from_new_copy(harness, payload)
        if woke:
            print(woke, flush=True)
        return
    cmd_hook(harness, normalized, _normalized=True, unclaimed=unclaimed)


def _watch_from_new_copy(harness: str, payload: dict) -> NoReturn:
    """Replace this process with the watch for `harness` of the copy now at this
    one's path, through its launcher, given `payload` on its stdin. The harness's
    process handle then reaches the new watch, so cancellation and the watch's
    lifetime hold. The stdin is a file rather than a pipe, which a large payload
    would fill."""
    with tempfile.TemporaryFile() as incoming:
        incoming.write(json.dumps(payload).encode())
        incoming.seek(0)
        os.dup2(incoming.fileno(), 0)
    exe = launcher()
    os.execve(
        exe,
        [str(exe), "hook", "--harness", harness, "--watch"],
        os.environ,
    )
