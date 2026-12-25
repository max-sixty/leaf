"""Leaf's Claude Code hooks module (`hooks/claude-code.ts`) drawing the session's
pages above the prompt, forking the conversation for Leaf's turn-end check as a turn
ends, and running the line fork that writes a thread's progress message.

`claude_code_driver.mjs` stands in for Claude Code around the module, which calls
the real launcher, so these hold the module and the follower it runs together."""

import json
import os
import queue
import re
import subprocess
import threading
from pathlib import Path

import pytest
from interact_support import (
    STATED_TIMEOUT,
    append_carried_log_record,
    claim_page,
    page_publisher,
    read_record,
    serving,
    session_state,
    stamp,
    wait_for,
)

from leaf.agents import delivery as delivery_model
from leaf.agents import presence as presence_model
from leaf.agents import thread as thread_model
from leaf.agents import thread_titles as thread_titles_model
from leaf.agents.inference import claude_code as claude_code_inference
from leaf.base import server as server_model
from leaf.base import service as service_model
from leaf.base import sessions as sessions_model
from leaf.base.harnesses.base import NUDGE_OPENING
from leaf.log import event_log as events_model
from leaf.log.observation_log import read_observations
from leaf.pages import hosting as hosting_model
from leaf.records import transaction as transaction_model
from leaf.serving import event_endpoint as endpoint_model
from leaf_dev.commands.preview import mark_preview

DRIVER = Path(__file__).parents[1].joinpath("claude_code_driver.mjs")


class ClaudeCode:
    """One driven Claude Code process and the session its module serves."""

    def __init__(self, spawn, session: str, options: dict):
        self.session = session
        self.ended = False
        self.process = spawn(
            ["node", str(DRIVER), session, json.dumps(options)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        # Event results and redraws interleave on the driver's stdout, since the
        # follower prints while an event runs.
        self.answers = queue.Queue()
        self.diagnostics = queue.Queue()
        self.debug = queue.Queue()
        self.bands = queue.Queue()
        self.pressed = queue.Queue()
        self.forks = queue.Queue()
        self.steps = queue.Queue()
        self.completions = queue.Queue()
        self.spawns = queue.Queue()
        # What the module sets, but for whether it delivers, which has a queue apart.
        self.environ = queue.Queue()
        self.delivers = queue.Queue()
        self.commands = queue.Queue()
        threading.Thread(target=self.route, daemon=True).start()
        self.pid = self.read()["pid"]

    def route(self) -> None:
        for line in self.process.stdout:
            record = json.loads(line)
            if "diagnostic" in record:
                self.diagnostics.put(record["diagnostic"])
            elif "debug" in record:
                self.debug.put(record["debug"])
            elif "band" in record:
                self.bands.put(record["band"])
            elif "forked" in record:
                self.forks.put(record)
            elif "report" in record:
                self.steps.put(record["report"])
            elif "completed" in record:
                self.completions.put(record["completed"])
            elif "spawned" in record:
                self.spawns.put(record["spawned"])
            elif "LEAF_DELIVERS" in record.get("environ", {}):
                self.delivers.put(record["environ"]["LEAF_DELIVERS"])
            elif "LEAF_RAN" in record.get("environ", {}):
                continue
            elif "environ" in record:
                self.environ.put(record["environ"])
            elif "command" in record:
                self.commands.put(record["command"])
            elif {"copied", "toast"} & record.keys():
                self.pressed.put(record)
            else:
                self.answers.put(record)

    def read(self) -> dict:
        return self.answers.get(timeout=STATED_TIMEOUT)

    def send(self, line: dict) -> None:
        self.process.stdin.write(json.dumps(line) + "\n")
        self.process.stdin.flush()

    def emit(self, event: str, e: dict | list[dict] | None = None) -> dict:
        """Run one event through the module, and return what its hooks returned."""
        self.send({"emit": event, "e": e or {}})
        answer = self.read()
        assert answer["event"] == event, answer
        return answer

    def settle(self) -> None:
        """Wait until the module has done what it does without waiting on anything
        outside."""
        self.send({"flush": True})
        assert self.read() == {"flushed": True}

    def quit(self) -> None:
        if not self.ended:
            self.emit("session.end", {"reason": "other", "sessionId": self.session})
            self.ended = True


def holding_page(
    driven: ClaudeCode, page_dir: Path, monkeypatch, serve: bool = True
) -> None:
    """Have the session `driven` drives hold a page claimed and served from a Bash
    tool command as Claude Code runs one: its session id and its process. Claude
    Code's own environment names no session, so neither does the module's. The
    session then starts, as one does when the module loads while it holds a
    page. `serve=False` leaves the page served by an earlier session's call."""
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", driven.session)
    monkeypatch.setenv("CLAUDE_PID", str(driven.pid))
    claim_page(page_dir)
    if serve:
        serving(page_dir, 1)
    hosting_model.handoff_page(page_dir)
    # The module's prompt hook has run for the session by the time it holds a page.
    sessions_model.record_hook_seen(driven.session)
    driven.emit("session.start", {"cwd": str(page_dir), "isInteractive": True})


@pytest.fixture
def claude_code(page_dir, monkeypatch, spawn, sessionless):
    """A Claude Code session with the module loaded, holding a page."""
    driven = ClaudeCode(spawn, "cc-s1", {})
    holding_page(driven, page_dir, monkeypatch)
    yield driven
    driven.quit()


def elements(node, tag: str):
    """The elements of `tag` in a drawn tree, in the order drawn."""
    if isinstance(node, dict):
        if node["tag"] == tag:
            yield node
        for child in node["children"]:
            yield from elements(child, tag)


def band_lines(band, surface) -> list[tuple[str, ...]]:
    """Each page's line in the band, as its text and the addresses its links open,
    or none where the module draws nothing. The desktop app draws a `Link` to
    anything but https or localhost as plain text, and links any http URL in
    `Markdown` (measured at Claude Code 2.1.304)."""
    if band is None:
        return []

    def text(node) -> str:
        if isinstance(node, str):
            return node
        if node["tag"] == "Markdown":
            fullmatch_result = re.fullmatch(r"\[(.*)\]\(.*\)", node["props"]["text"])
            assert fullmatch_result is not None
            label = fullmatch_result[1]
            return re.sub(r"\\(.)", r"\1", label)
        return "".join(text(child) for child in node["children"])

    def href(node) -> list[str]:
        if isinstance(node, str):
            return []
        if node["tag"] == "Link":
            target = node["props"]["href"]
            linked = surface == "terminal" or re.match(
                r"https:|http://localhost[:/]", target
            )
            return [target] if linked else []
        if node["tag"] == "Markdown":
            fullmatch_result_2 = re.fullmatch(r"\[.*\]\((.*)\)", node["props"]["text"])
            assert fullmatch_result_2 is not None
            return [fullmatch_result_2[1]]
        return [found for child in node["children"] for found in href(child)]

    return [
        (text(line), *href(line))
        for line in band["children"]
        # What the plugins beneath drew, which the driver's bottom leaves empty.
        if line is not None
    ]


def admitted(page_dir, event: dict) -> dict:
    """The user's message, admitted to the page's log."""
    return append_carried_log_record(page_dir, event)


def test_leaves_own_rows_in_the_conversation_stay_quiet(spawn, sessionless):
    """The watch's wake, a task notification under the summary `hooks.json` names,
    draws as nothing, and Leaf's nudge, another session's message, as one dim line.
    Other rows, and Leaf's own once ctrl+o expands them, draw as Claude Code
    draws them."""
    [summary] = [
        hook["rewakeSummary"]
        for entry in json.loads((DRIVER.parents[1] / "hooks/hooks.json").read_text())[
            "hooks"
        ]["Stop"]
        for hook in entry["hooks"]
        if hook.get("asyncRewake")
    ]
    driven = ClaudeCode(spawn, "cc-rows", {})

    def drawn(origin: dict, text: str, expanded: bool = False):
        row = {
            "component": "UserMessage",
            "props": {"text": text, "origin": origin, "isExpanded": expanded},
        }
        result = driven.emit("ui.render:UserMessage", row)["result"]
        # The driver's bottom answers with the row it reached: Claude Code's drawing.
        return "engine" if result == row else result

    wake = {"kind": "task-notification"}
    nudge = f"{NUDGE_OPENING}p has new input"
    assert drawn(wake, summary) == {"tag": "Box", "props": {}, "children": []}
    assert drawn({"kind": "peer"}, nudge) == {
        "tag": "Text",
        "props": {"dimColor": True},
        "children": [summary],
    }
    assert drawn(wake, summary, expanded=True) == "engine"
    assert drawn(wake, "Stop hook feedback") == "engine"
    assert drawn({"kind": "composer"}, "hello") == "engine"
    driven.quit()


@pytest.mark.parametrize("where", ["local", "wsl", "ssh"])
def test_the_band_opens_a_page_from_the_keyboard(
    page_dir, monkeypatch, spawn, sessionless, tmp_path, where
):
    """In the terminal each line of the band ends with a button, the first focused
    as the band takes the keyboard. On the user's own machine it opens the page in
    the browser, which in WSL is Windows's. Over SSH a browser started here would
    open on the wrong machine, so it copies the link to the user's clipboard instead,
    and says so."""
    opened = tmp_path / "opened"
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    # Whichever opener the platform runs records the address it was given, its last word.
    for opener in ["rundll32.exe"] if where == "wsl" else ["open", "xdg-open"]:
        stub = bin_dir / opener
        stub.write_text(
            f'#!/bin/sh\nfor last; do :; done\nprintf %s "$last" > {opened}\n'
        )
        stub.chmod(0o755)
    env = {"PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}"}
    ssh = where == "ssh"
    if ssh:
        env["SSH_CONNECTION"] = "192.0.2.1 50000 192.0.2.2 22"
    driven = ClaudeCode(spawn, "cc-open", {"env": env})
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    band = wait_for(
        lambda: driven.bands.get(timeout=STATED_TIMEOUT)["terminal"],
        lambda drawn: band_lines(drawn, "terminal"),
        failure="the module drew no band",
    )
    server = server_model.running_server(page_dir)
    assert server is not None
    url = server["url"]
    [(_, listing)] = presence_model.live_pages({page_dir.resolve()})
    title = listing["title"]
    [button] = elements(band, "Button")
    assert button["props"]["label"] == ("[copy link]" if ssh else "[open]")
    assert button["props"]["autoFocus"] is True
    driven.send({"press": button["props"]["key"]})
    if ssh:
        assert driven.pressed.get(timeout=STATED_TIMEOUT) == {"copied": url}
        assert driven.pressed.get(timeout=STATED_TIMEOUT) == {
            "toast": f"Copied the link to {title}"
        }
        assert not opened.exists()
    else:
        wait_for(
            lambda: opened.exists() and opened.read_text(),
            lambda address: address == url,
            failure="the button opened nothing",
        )
        assert driven.pressed.empty()
    driven.quit()


def test_the_band_lists_questions_under_a_pages_line_and_folds_it_back(
    spawn, sessionless, tmp_path
):
    """While Questions has entries, a page's line has a button that lists Questions
    under the line, a name to a row, leaving the line to the agent's status and the
    unread threads; pressed again, it folds the list back into the line."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    url = "http://127.0.0.1:1/?t=k"
    page = {
        "page_key": "k",
        "url": url,
        "title": "Release",
        "questions": 3,
        "question_names": ["Which route?", "Poll interval"],
        "threads": {"open": 2, "unread": 1},
        "preview": False,
        "activity": {
            "presence": "here",
            "state": "running",
            "reason": None,
            "intervention": None,
            "detail": "Writing the notes",
        },
    }
    launcher.write_text(
        "#!/bin/sh\n"
        'case "$*" in *--pages*)\n'
        f"  echo '{json.dumps({'pages': [page], 'do': []})}'\n"
        "  exec sleep 60;;\n"
        "esac\n"
    )
    launcher.chmod(0o755)
    driven = ClaudeCode(spawn, "cc-listed", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})

    def band(expected):
        drawn = wait_for(
            lambda: driven.bands.get(timeout=STATED_TIMEOUT),
            lambda drawn: all(
                band_lines(drawn[surface], surface) == expected
                for surface in ("terminal", "desktop")
            ),
            failure=f"the band never showed {expected}",
        )
        return {
            button["props"]["label"]: button["props"]["key"]
            for button in elements(drawn["terminal"], "Button")
        }

    folded = [
        ("Leaf Release · Questions 3: Which route? · Writing the notes · 1 unread", url)
    ]
    driven.send({"press": band(folded)["[more]"]})
    listed = band(
        [
            ("Leaf Release · Writing the notes · 1 unread", url),
            ("Questions 3: Which route?",),
            ("Poll interval",),
        ]
    )
    driven.send({"press": listed["[less]"]})
    band(folded)
    driven.quit()


def test_the_band_warns_when_an_unheld_page_needs_reclaim(spawn, sessionless, tmp_path):
    """An unheld page with owed updates (`intervention: "reclaim"`) wears the warning
    tone in the Claude Code band, matching the Leaf icon, while a quiet unheld page
    stays inactive."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    pages = [
        {
            "page_key": "k-reclaim",
            "url": "http://127.0.0.1:1/?t=k1",
            "title": "Reclaim",
            "questions": 0,
            "question_names": [],
            "threads": {"open": 0, "unread": 0},
            "preview": False,
            "activity": {
                "presence": "gone",
                "state": "waiting",
                "reason": None,
                "intervention": "reclaim",
                "detail": "",
            },
        },
        {
            "page_key": "k-idle",
            "url": "http://127.0.0.1:2/?t=k2",
            "title": "Idle",
            "questions": 0,
            "question_names": [],
            "threads": {"open": 0, "unread": 0},
            "preview": False,
            "activity": {
                "presence": "gone",
                "state": "idle",
                "reason": None,
                "intervention": None,
                "detail": "",
            },
        },
    ]
    launcher.write_text(
        "#!/bin/sh\n"
        'case "$*" in *--pages*)\n'
        f"  echo '{json.dumps({'pages': pages, 'do': []})}'\n"
        "  exec sleep 60;;\n"
        "esac\n"
    )
    launcher.chmod(0o755)
    driven = ClaudeCode(spawn, "cc-reclaim", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    expected = [
        ("Leaf Reclaim", pages[0]["url"]),
        ("Leaf Idle", pages[1]["url"]),
    ]
    drawn = wait_for(
        lambda: driven.bands.get(timeout=STATED_TIMEOUT),
        lambda drawn: band_lines(drawn["terminal"], "terminal") == expected,
        failure=f"the band never showed {expected}",
    )
    tones = [
        node["props"].get("color")
        for node in elements(drawn["terminal"], "Text")
        if node.get("children") == ["Leaf"]
    ]
    assert tones == ["warning", "inactive"]
    driven.quit()


@pytest.mark.parametrize("option", [True, False], ids=["on", "off"])
def test_the_module_renames_the_session_to_show_its_questions_count(
    spawn, sessionless, tmp_path, option
):
    """Where the user turns the plugin option on, the module renames the session
    through `/rename` to the name the follower lists, which `claude agents` shows,
    once however often the follower lists it before Claude Code holds it, and again
    once the name loses the count after Claude Code held it. While a turn runs it
    keeps the name the follower last listed and asks for it as the turn ends, so a
    count that comes back during the turn renames nothing; off, it leaves the name
    alone."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    page = {
        "page_key": "k",
        "url": "http://127.0.0.1:1/?t=k",
        "title": "Release",
        "questions": 2,
        "question_names": ["Which route?", "Poll interval"],
        "threads": {"open": 0, "unread": 0},
        "preview": False,
        "activity": {
            "presence": "here",
            "state": "waiting",
            "reason": None,
            "intervention": None,
            "detail": "",
        },
    }
    bare, title = "Release notes", "🍃2 Release notes"
    # Each listing as the follower prints it, the page titled for the band to tell
    # them apart, with the turn events between: the name to take, again before
    # Claude Code holds it, none once it does; in a turn, the count dropped and back;
    # in the next, the count dropped; then, the turn over, the count again.
    steps = [
        ("Release one", title),
        ("Release two", title),
        ("Release three", None),
        "turn.start",
        ("Release four", bare),
        ("Release five", None),
        "turn.complete",
        "turn.start",
        ("Release six", bare),
        "turn.complete",
        ("Release seven", None),
        ("Release eight", title),
    ]
    listings = [step for step in steps if isinstance(step, tuple)]
    script = ["#!/bin/sh", 'case "$*" in *--pages*)']
    for n, (shown, name) in enumerate(listings):
        listed = {"pages": [{**page, "title": shown}], "do": []}
        if name:
            listed["title"] = name
        if n:
            script.append(
                f"  while [ ! -e '{tmp_path / str(n)}' ]; do sleep 0.05; done"
            )
        script.append(f"  echo '{json.dumps(listed)}'")
    launcher.write_text("\n".join([*script, "  exec sleep 60;;", "esac", ""]))
    launcher.chmod(0o755)
    driven = ClaudeCode(
        spawn,
        "cc-titled",
        {"pluginRoot": str(tmp_path), "pluginOptions": {"questions_in_title": option}},
    )
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    renames = []
    for step in steps:
        if isinstance(step, str):
            driven.emit(step, {"reason": "aborted"} if step == "turn.complete" else {})
            driven.settle()
            while not driven.commands.empty():
                renames.append((step, driven.commands.get()))
            continue
        shown, _ = step
        n = listings.index(step)
        if n:
            (tmp_path / str(n)).touch()
        wait_for(
            lambda: driven.bands.get(timeout=STATED_TIMEOUT),
            lambda band, shown=shown: any(
                line[0].startswith(f"Leaf {shown}")
                for line in band_lines(band["terminal"], "terminal")
            ),
            failure=f"the follower's listing for {shown} never arrived",
        )
        driven.settle()
        while not driven.commands.empty():
            renames.append((shown, driven.commands.get()))
    assert renames == (
        [
            ("Release one", {"command": "rename", "args": title}),
            ("turn.complete", {"command": "rename", "args": bare}),
            ("Release eight", {"command": "rename", "args": title}),
        ]
        if option
        else []
    )
    driven.quit()


@pytest.mark.parametrize("failure", ["exit", "startup", "spawn"])
def test_a_failed_pages_follower_reports_its_diagnostics(
    spawn, sessionless, tmp_path, failure
):
    """The native host runs an unavailable or failing external launcher. A follower
    that cannot spawn, cannot start, or exits with an error says so in the
    transcript, with its stderr as written, which uv opens with the error and closes
    with a hint, and the band offers a retry."""
    launcher = tmp_path / "bin" / "leaf"
    if failure == "exit":
        launcher.parent.mkdir()
        launcher.write_text(
            "#!/bin/sh\nprintf 'error: launcher failed\\nhint: try\\n' >&2\nexit 255\n"
        )
        launcher.chmod(0o755)
    driven = ClaudeCode(
        spawn,
        "cc-failure",
        {"pluginRoot": str(tmp_path), "throwSpawn": failure == "spawn"},
    )
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    diagnostic = driven.diagnostics.get(timeout=STATED_TIMEOUT)
    if failure == "spawn":
        assert diagnostic == (
            "the pages follower could not start: Error: host cannot spawn"
        )
    elif failure == "startup":
        assert diagnostic.startswith("the pages follower failed: "), diagnostic
        assert "bin/leaf" in diagnostic, diagnostic
    else:
        assert diagnostic == (
            "the pages follower exited with code 255: error: launcher failed\nhint: try"
        )
    wait_for_pause(driven)
    driven.quit()


def test_native_windows_is_told_that_leaf_cannot_run_there(
    spawn, sessionless, tmp_path
):
    """Native Windows can't start the launcher, so the module says where Leaf runs, once
    for the session, and tries nothing at a prompt nor offers to."""
    recording_launcher(tmp_path)
    driven = ClaudeCode(
        spawn, "cc-windows", {"pluginRoot": str(tmp_path), "env": {"OS": "Windows_NT"}}
    )
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    for _prompt in range(2):
        driven.emit("prompt.submit", {"text": "hi"})
    assert "native Windows can't run it" in driven.diagnostics.get(
        timeout=STATED_TIMEOUT
    )
    wait_for_pause(driven, "Leaf paused · Native Windows can't run it.")
    driven.settle()
    assert driven.diagnostics.empty()
    assert launches(tmp_path) == launches(tmp_path, follower=True) == []
    driven.quit()


def wait_for_pause(
    driven: ClaudeCode,
    says: str = "Leaf paused · Tries again at your next message or /reload-plugins.",
) -> None:
    wait_for(
        lambda: driven.bands.get(timeout=STATED_TIMEOUT),
        lambda draw: all(
            band_lines(tree, surface) == [(says,)] for surface, tree in draw.items()
        ),
        failure="the session's band never said that Leaf paused",
    )


def recording_launcher(root: Path, then: str = "", *, waiting: bool = False) -> Path:
    """A launcher at `root` that records each launch as its arguments and payload, a
    line of `launches` beside it, and then ends a follower at once with nothing
    listed, or keeps one that lists something `waiting`, or runs `then`."""
    listed = json.dumps({"pages": [], "do": [], "waiting": True})
    follower = f"echo '{listed}'; exec sleep 60" if waiting else "exit 0"
    launcher = root / "bin/leaf"
    launcher.parent.mkdir(parents=True, exist_ok=True)
    launcher.write_text(
        "#!/bin/sh\n"
        f"payload=$(cat); printf '%s\\t%s\\n' \"$*\" \"$payload\" >> '{root}/launches'\n"
        f'case "$*" in *--pages*) {follower};; esac\n' + then
    )
    launcher.chmod(0o755)
    return launcher


def launches(root: Path, *, follower: bool = False) -> list[tuple[str, dict]]:
    """What the launcher at `root` recorded (`recording_launcher`): the hooks it ran,
    or with `follower` the pages followers it started."""
    path = root / "launches"
    lines = path.read_text().splitlines() if path.exists() else []
    return [
        (args, json.loads(payload))
        for args, payload in (line.split("\t", 1) for line in lines)
        if args.endswith("--pages") == follower
    ]


HOOK = "hook --harness claude-code --if-claimed"


# What `leaf` does as it ends in a session of Claude Code's (`server/main.ts`).
LEAF_ENDED = 'printf . >> "$LEAF_RAN"'


HANDED = json.dumps(
    {"hookSpecificOutput": {"hookEventName": "E", "additionalContext": "from Leaf"}}
)


def call(command: str, tool_use_id: str = "u", **more) -> dict:
    return {"tool": "Bash", "command": command, "tool_use_id": tool_use_id, **more}


def test_the_module_runs_leaf_hook_at_each_event_its_delivery_reads(
    spawn, sessionless, tmp_path
):
    """The module runs `leaf hook --if-claimed` as a prompt is submitted, after a call
    that ran `leaf`, and as a turn ends, unless the user interrupted it;
    and hands the model what Leaf prints after the context the event already carries.
    Before a `leaf` command it runs the PreToolUse hook, and as the session ends `leaf
    session-end`. Each names the prompt the session is on, and Leaf starts in its own
    copy, so the hooks run after the agent removed the session's directory, as merging
    a worktree from inside it does, where a start in that directory would fail."""
    recording_launcher(
        tmp_path, f"case \"$*\" in *--if-claimed*) echo '{HANDED}';; esac\n"
    )
    removed = tmp_path / "merged-worktree"
    driven = ClaudeCode(
        spawn,
        "cc-hooks",
        {"pluginRoot": str(tmp_path), "promptId": "p1", "cwd": str(removed)},
    )

    def launched(event: str) -> dict:
        return {
            "hook_event_name": event,
            "session_id": driven.session,
            "transcript_path": "",
            "cwd": str(removed),
            "prompt_id": "p1",
        }

    prompt = {"text": "hi", "context": ["beneath"]}
    assert driven.emit("prompt.submit", prompt)["result"] == {
        "text": "hi",
        "context": ["beneath", "from Leaf"],
    }
    assert launches(tmp_path) == [(HOOK, launched("UserPromptSubmit"))]

    driven.emit("tool.call", call("ls"))
    assert len(launches(tmp_path)) == 1
    command = call(f"leaf() {{ {LEAF_ENDED}; }}\nleaf page state x", runs=True)
    ran = driven.emit("tool.call", command)["result"]
    assert ran == {**command, "context": ["from Leaf"]}
    assert launches(tmp_path)[1:] == [
        ("hook --harness claude-code", launched("PreToolUse")),
        (HOOK, launched("PostToolBatch")),
    ]

    for reason in ("aborted", "error"):
        driven.emit("turn.complete", {"reason": reason})
    assert launches(tmp_path)[3:] == [(HOOK, launched("Stop"))]

    driven.emit("session.end", {"reason": "clear", "sessionId": driven.session})
    ended = {"hook_event_name": "SessionEnd", "session_id": driven.session}
    assert launches(tmp_path)[-1] == ("session-end", ended)
    assert driven.diagnostics.empty()
    driven.quit()


def test_a_turn_ends_under_its_own_prompt_before_the_prompt_queued_behind_it(
    spawn, sessionless, tmp_path
):
    """Claude Code goes on to a prompt queued behind a turn while the module still hears
    the turn end. The turn's Stop hook names the turn's own prompt and runs first, so
    Leaf doesn't close the turn the queued prompt opens."""
    recording_launcher(tmp_path)
    driven = ClaudeCode(
        spawn, "cc-queued", {"pluginRoot": str(tmp_path), "promptId": "p1"}
    )
    driven.emit("turn.start")
    driven.send({"emit": "turn.complete", "e": {"reason": "error"}, "behind": "p2"})
    driven.read()
    assert [
        (payload["hook_event_name"], payload["prompt_id"])
        for _, payload in launches(tmp_path)
    ] == [("Stop", "p1"), ("UserPromptSubmit", "p2")]
    driven.quit()


def test_what_waits_goes_with_the_last_of_the_calls_running_together(
    spawn, sessionless, tmp_path
):
    """The follower says whether anything waits for the model's next request. Where it
    does, the last of the calls running side by side runs Leaf's hook and brings what
    it prints. A refused call can bring nothing, and a subagent's is handed nothing. A
    call that starts and ends while the hook runs doesn't bring the same input again."""
    # Hands over once, as Leaf does: it reads whether anything waits as it starts, and
    # records the handover as it ends.
    picked, handing, slow = (tmp_path / name for name in ("picked", "handing", "slow"))
    recording_launcher(
        tmp_path,
        f"[ -e '{picked}' ] && exit 0\n"
        f"touch '{handing}'; [ -e '{slow}' ] && sleep 1\n"
        f"touch '{picked}'; echo '{HANDED}'\n",
        waiting=True,
    )
    driven = ClaudeCode(spawn, "cc-waits", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {})
    wait_for(
        lambda: driven.emit("tool.call", call("ls"))["result"],
        lambda result: result.get("context") == ["from Leaf"],
        failure="a call never brought what the follower listed",
    )
    before = len(launches(tmp_path))
    picked.unlink()
    first, last = call("ls", "u1"), call("pwd", "u2")
    # Either can be the last to end.
    brought = driven.emit("tool.call", [first, last])["result"]
    assert brought in (
        [first, {**last, "context": ["from Leaf"]}],
        [{**first, "context": ["from Leaf"]}, last],
    )
    assert len(launches(tmp_path)) == before + 1
    for unmoved in (call("ls", deny="refused"), call("ls", agentId="a1")):
        assert driven.emit("tool.call", unmoved)["result"] == unmoved
    assert len(launches(tmp_path)) == before + 1

    picked.unlink()
    handing.unlink()
    slow.touch()
    staggered = [first, {**last, "after": str(handing)}]
    assert driven.emit("tool.call", staggered)["result"] == [
        {**first, "context": ["from Leaf"]},
        last,
    ]
    driven.quit()


LAUNCHER = DRIVER.parents[1] / "bin/leaf"


@pytest.mark.parametrize(
    ("command", "ran"),
    [
        ("{leaf} page state {page}", True),
        ("cd / && {leaf} page state {page}", True),
        ("L={leaf}; $L page state {page}", True),
        ('lf() {{ {leaf} "$@"; }}; lf page state {page}', True),
        ("sh -c '{leaf} page state {page}'", True),
        ("echo {leaf} page state {page}", False),
    ],
)
def test_a_command_that_ran_leaf_is_noticed_however_it_is_spelled(
    page_dir, spawn, sessionless, tmp_path, command, ran
):
    """After a call in which `leaf` ran, the module starts the follower and runs Leaf's
    hook, which hands over what waits. It learns that from `leaf` itself, since a
    variable, a function or a script leaves no `leaf` in the shell line to find. A call
    that only mentions Leaf starts nothing."""
    recording_launcher(tmp_path)
    driven = ClaudeCode(spawn, "cc-spelled", {"pluginRoot": str(tmp_path)})
    driven.emit("turn.start")
    followers = wait_for(
        lambda: launches(tmp_path, follower=True), bool, failure="no turn's follower"
    )
    line = command.format(leaf=LAUNCHER, page=page_dir)
    driven.emit("tool.call", call(line, runs=True))
    driven.emit("tool.call", call("ls"))
    delivered = [args for args, _ in launches(tmp_path) if args == HOOK]
    assert delivered == ([HOOK] if ran else [])
    if ran:
        wait_for(
            lambda: launches(tmp_path, follower=True),
            lambda started: len(started) > len(followers),
            failure="the command started no follower",
        )
    driven.quit()


def test_only_a_command_that_runs_leaf_gets_leaves_hook_before_it(
    spawn, sessionless, tmp_path
):
    """Leaf's hook before a command runs where the command runs `leaf`, by name or by
    path, where a command starts, and not where it only mentions Leaf, as a search or
    a commit message does: every session with the plugin installed waits on that
    hook."""
    recording_launcher(tmp_path)
    driven = ClaudeCode(spawn, "cc-matcher", {"pluginRoot": str(tmp_path)})
    runs = [
        "leaf page state x",
        "cd /x && leaf page claim p",
        '"$CLAUDE_PLUGIN_ROOT/bin/leaf" hook',
        "x=$(leaf page state p)",
        "echo a | leaf wait",
        "leaf",
    ]
    mentions = ["rg leaf src", 'git commit -m "fix leaf hook"', "ls ~/leaf", "leafy"]
    for index, command in enumerate(runs + mentions):
        driven.emit(
            "tool.call",
            {"tool": "Bash", "command": command, "tool_use_id": f"u{index}"},
        )
    before = [args for args, _ in launches(tmp_path) if "--if-claimed" not in args]
    assert len(before) == len(runs)
    driven.quit()


def test_a_subagents_call_leaves_the_main_threads_leaf_command_noticed(
    spawn, sessionless, tmp_path
):
    """A subagent's call can end after the main thread's `leaf` command did and before
    the shell call that ran it. The main thread's call still brings what waits."""
    recording_launcher(tmp_path)
    driven = ClaudeCode(spawn, "cc-beside", {"pluginRoot": str(tmp_path)})
    driven.emit("prompt.submit", {"text": "hi"})
    before = [args for args, _ in launches(tmp_path)]
    wrote, seen = tmp_path / "wrote", tmp_path / "seen"
    line = f"{LEAF_ENDED}; touch '{wrote}'; until [ -e '{seen}' ]; do sleep 0.01; done"
    # The subagent's call starts once `leaf` has ended, and holds the shell call open
    # until a second one of its calls shows that the first was looked at.
    first = call("true", "s1", agentId="a1", after=str(wrote))
    second = call(f"sleep 0.3; touch '{seen}'", "s2", agentId="a1", after=str(wrote))
    driven.emit(
        "tool.call",
        [call(line, "m1", runs=True), first, {**second, "runs": True}],
    )
    assert [args for args, _ in launches(tmp_path)] == [*before, HOOK]
    driven.quit()


@pytest.mark.parametrize("retry", ["prompt", "reload"])
@pytest.mark.parametrize("failure", ["exit", "missing", "garbled"])
def test_a_failed_hook_pauses_the_modules_launches_until_one_succeeds(
    spawn, sessionless, tmp_path, failure, retry
):
    """A hook whose launcher fails, is missing, as after Claude Code deleted the copy a
    session loaded, or prints what isn't a hook's output, pauses every launch the
    module makes: the band says so, the diagnostic goes to the transcript, the
    follower stays stopped, and the environment stops saying that the module delivers,
    which the background watch and a `leaf` command that takes a page read. A manually typed `leaf` command still runs.
    While the launcher stays broken, each prompt tries its hook alone and says nothing
    more. Repaired, the next prompt or a reload brings everything back."""
    if failure == "exit":
        recording_launcher(tmp_path, "echo 'error: broken' >&2\nexit 1\n")
    elif failure == "garbled":
        recording_launcher(tmp_path, "echo 'not a hook output'\n")
    driven = ClaudeCode(spawn, "cc-hook-failure", {"pluginRoot": str(tmp_path)})
    prompt = {"text": "hi"}
    assert driven.emit("prompt.submit", prompt)["result"] == prompt
    assert driven.delivers.get(timeout=STATED_TIMEOUT) == str(driven.pid)
    assert driven.delivers.get(timeout=STATED_TIMEOUT) is None
    diagnostic = driven.diagnostics.get(timeout=STATED_TIMEOUT)
    if failure == "exit":
        assert diagnostic == (
            "Leaf's UserPromptSubmit hook exited with code 1: error: broken"
        )
    else:
        assert diagnostic.startswith("Leaf's UserPromptSubmit hook failed: "), (
            diagnostic
        )
        if failure == "missing":
            assert "bin/leaf" in diagnostic, diagnostic
    wait_for_pause(driven)

    assert driven.emit("prompt.submit", prompt)["result"] == prompt
    manual = {"tool": "Bash", "command": "leaf --help", "tool_use_id": "u"}
    assert driven.emit("tool.call", manual)["result"] == manual
    driven.emit("turn.start")
    driven.emit("turn.complete", {"reason": "answer"})
    driven.settle()
    assert len(launches(tmp_path)) == (0 if failure == "missing" else 2)
    assert launches(tmp_path, follower=True) == []
    assert driven.steps.empty()

    (tmp_path / "launches").unlink(missing_ok=True)
    recording_launcher(tmp_path)
    assert driven.delivers.empty()
    if retry == "reload":
        request = {"command": "reload-plugins", "args": "--force"}
        assert driven.emit("command.run", request)["result"] == request
        assert driven.delivers.get(timeout=STATED_TIMEOUT) == str(driven.pid)
    driven.emit("prompt.submit", prompt)
    if retry == "prompt":
        assert driven.delivers.get(timeout=STATED_TIMEOUT) == str(driven.pid)
        driven.emit("turn.start")
    assert [args for args, _payload in launches(tmp_path)] == [HOOK]
    wait_for(
        lambda: launches(tmp_path, follower=True),
        bool,
        failure="the follower did not start again",
    )
    assert driven.diagnostics.empty()
    driven.quit()


def test_a_hook_that_fails_every_turn_is_reported_once(spawn, sessionless, tmp_path):
    """Where a prompt's hook runs and the hook that ends its turn never does, each turn
    pauses the launches again, and the transcript names that failure once."""
    recording_launcher(
        tmp_path,
        'case "$payload" in *Stop*) echo "error: broken" >&2; exit 1;; esac\n',
    )
    driven = ClaudeCode(spawn, "cc-stop-failure", {"pluginRoot": str(tmp_path)})
    for _turn in range(2):
        driven.emit("prompt.submit", {"text": "hi"})
        assert driven.delivers.get(timeout=STATED_TIMEOUT) == str(driven.pid)
        driven.emit("turn.complete", {"reason": "answer"})
        assert driven.delivers.get(timeout=STATED_TIMEOUT) is None
    driven.settle()
    assert driven.diagnostics.get(timeout=STATED_TIMEOUT) == (
        "Leaf's Stop hook exited with code 1: error: broken"
    )
    assert driven.diagnostics.empty()
    driven.quit()


def test_each_way_a_prompts_hook_fails_is_reported_once_until_it_works(
    spawn, sessionless, tmp_path
):
    """While paused, a prompt's hook that fails another way says so, and once it has
    worked, the same failure is news again. The hook that ends the pause is told that the
    module delivers, by which Leaf records that hooks run in this session."""
    fault = tmp_path / "fault"
    delivers = tmp_path / "delivers"
    recording_launcher(
        tmp_path,
        f"echo \"$LEAF_DELIVERS\" >> '{delivers}'\n"
        f"[ ! -e '{fault}' ] || {{ cat '{fault}' >&2; exit 1; }}\n",
    )
    driven = ClaudeCode(spawn, "cc-failures", {"pluginRoot": str(tmp_path)})
    prompts = ["ENOSPC", "ENOSPC", "EACCES", "EACCES", None, "ENOSPC", None]
    for why in prompts:
        fault.write_text(why) if why else fault.unlink()
        driven.emit("prompt.submit", {"text": "hi"})
    driven.settle()
    assert list(driven.diagnostics.queue) == [
        f"Leaf's UserPromptSubmit hook exited with code 1: {why}"
        for why in ["ENOSPC", "EACCES", "ENOSPC"]
    ]
    assert delivers.read_text().split() == [str(driven.pid)] * len(prompts)
    driven.quit()


@pytest.mark.parametrize("ending", ["cancelled", "timed-out"])
def test_a_hook_cancelled_or_out_of_time_pauses_nothing(
    spawn, sessionless, tmp_path, ending
):
    """Escape cancels a prompt's hooks while they run, and Claude Code stops Leaf's
    launch with them; a launch a loaded machine slows past its time is stopped too.
    Neither failed, so the module stays unpaused and runs Leaf's hook at the next
    event, which will likely work."""
    started = tmp_path / "started"
    recording_launcher(
        tmp_path,
        f"[ -e '{started}' ] || {{ touch '{started}'; exec sleep 60; }}\n",
    )
    driven = ClaudeCode(spawn, f"cc-{ending}", {"pluginRoot": str(tmp_path)})
    prompt = {"text": "hi"}
    driven.send({"emit": "prompt.submit", "e": prompt})
    wait_for(started.exists, bool, failure="Leaf's prompt hook never started")
    driven.send({"cancel": True} if ending == "cancelled" else {"elapse": 20_000})
    assert driven.read() == {"event": "prompt.submit", "result": prompt}
    assert driven.debug.get(timeout=STATED_TIMEOUT).startswith(
        "Leaf's UserPromptSubmit hook was cancelled: "
        if ending == "cancelled"
        else "Leaf's UserPromptSubmit hook ran out of its 20000 ms: "
    )

    driven.emit("prompt.submit", prompt)
    assert [args for args, _payload in launches(tmp_path)] == [HOOK] * 2
    driven.settle()
    assert driven.bands.empty()
    driven.quit()


def test_claude_code_runs_the_whole_hook_once_its_session_claims(
    page_dir, monkeypatch, spawn, sessionless
):
    """Claude Code runs Leaf's turn and tool hooks in every session the plugin is
    installed in, and most never use Leaf, so `--if-claimed` returns early until the
    session claims. The hook before a `leaf` command opens the turn the skipped
    prompt hook would have, a claim joins it, and the session's Stop hook then
    runs in full and closes it."""
    driven = ClaudeCode(spawn, "cc-claims", {})
    driven.emit("prompt.submit", {"text": "hi"})
    driven.emit("turn.complete", {"reason": "answer"})
    assert sessions_model.session_record(driven.session) is None

    command = {"tool": "Bash", "command": f"leaf page claim {page_dir}"}
    driven.emit("tool.call", {**command, "tool_use_id": "u1"})
    opened = sessions_model.session_record(driven.session)
    assert opened is not None
    assert opened["turn_closed"] is None
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", driven.session)
    monkeypatch.setenv("CLAUDE_PID", str(driven.pid))
    claim_page(page_dir)
    claim = service_model.page_claim(page_dir)
    assert claim is not None
    assert (claim["id"], claim["turn_closed"]) == (driven.session, None)

    driven.emit("turn.complete", {"reason": "answer"})
    closed = sessions_model.session_record(driven.session)
    assert closed is not None
    assert closed["turn_closed"] is not None
    driven.quit()


def test_a_follower_terminated_from_outside_stays_out_of_the_conversation(
    spawn, sessionless, tmp_path
):
    """A follower that something outside the module terminates, as happens while a
    session sits idle, did not fail: its line goes to Claude Code's debug log
    rather than the conversation the user reads."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    # As `bin/leaf` does when its uv is terminated.
    launcher.write_text("#!/bin/sh\nsh -c 'kill -TERM $$'\nexit $?\n")
    launcher.chmod(0o755)
    driven = ClaudeCode(spawn, "cc-terminated", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    assert driven.debug.get(timeout=STATED_TIMEOUT).startswith(
        "Leaf: the pages follower exited with code 143"
    )
    driven.settle()
    assert driven.diagnostics.empty()
    driven.quit()


def test_a_follower_that_ends_to_be_renewed_starts_again(spawn, sessionless, tmp_path):
    """A follower ends with EX_TEMPFAIL once the session's delivery runs another Leaf
    (`hooks.cmd_pages`), and the module starts it again, under that Leaf, without a
    word in the conversation."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    starts = tmp_path / "starts"
    page = {
        "page_key": "k",
        "url": "http://127.0.0.1:1/?t=k",
        "title": "Release",
        "questions": 0,
        "question_names": [],
        "threads": {"open": 0, "unread": 0},
        "preview": False,
        "activity": {
            "presence": "here",
            "state": "waiting",
            "reason": None,
            "intervention": None,
            "detail": "",
        },
    }
    # The first follower lists the page and ends to be renewed; the next stays.
    launcher.write_text(
        "#!/bin/sh\n"
        '[ "$1" = session-end ] && exit 0\n'
        f"echo started >> {starts}\n"
        f"echo '{json.dumps({'pages': [page], 'do': []})}'\n"
        f'[ "$(wc -l < {starts})" -gt 1 ] && exec sleep 60\n'
        "exit 75\n"
    )
    launcher.chmod(0o755)
    driven = ClaudeCode(spawn, "cc-renewed", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    wait_for(
        lambda: starts.read_text() if starts.exists() else "",
        lambda read: read.count("started") == 2,
        failure="the module did not start the follower again",
    )
    driven.settle()
    assert driven.diagnostics.empty()
    driven.quit()


def test_an_instruction_the_module_does_not_run_comes_back_failed_at_once(
    spawn, sessionless, tmp_path
):
    """An instruction whose `do` the module doesn't know, as a Leaf newer than the
    session's module can list one, is reported failed at once, without a word in the
    conversation, so whatever waits on it moves on (`instructions.py`)."""
    launcher = tmp_path / "bin" / "leaf"
    launcher.parent.mkdir()
    unknown = {"id": "x1", "do": "frobnicate", "basis": {"kind": "line"}}
    launcher.write_text(
        "#!/bin/sh\n"
        'case "$*" in *--pages*)\n'
        f"  echo '{json.dumps({'pages': [], 'do': [unknown]})}'\n"
        "  exec sleep 60;;\n"
        "esac\n"
    )
    launcher.chmod(0o755)
    driven = ClaudeCode(spawn, "cc-unknown", {"pluginRoot": str(tmp_path)})
    driven.emit("session.start", {"cwd": str(tmp_path), "isInteractive": True})
    reported = driven.steps.get(timeout=STATED_TIMEOUT)
    assert {name: reported[name] for name in ("done", "do", "basis", "failed")} == {
        "done": "x1",
        "do": "frobnicate",
        "basis": {"kind": "line"},
        "failed": 'the hooks module runs no "frobnicate"',
    }, reported
    driven.settle()
    assert driven.steps.empty() and driven.diagnostics.empty()
    driven.quit()


# The usage the driver's fork reports (`tests/claude_code_driver.mjs`).
FORK_USAGE = {
    "input_tokens": 10,
    "output_tokens": 20,
    "cache_read_input_tokens": 1000,
    "cache_creation_input_tokens": 0,
}


def test_a_turn_end_forks_the_conversation_for_the_turn_end_check(
    page_dir, monkeypatch, spawn, sessionless
):
    """As a main-loop turn the model answered ends in a session holding a live page,
    the module forks the conversation with the turn-end check's question and hands the answer
    back, makes the completion that writes the thread for each ask it names, and
    Leaf adds it to Questions in a thread of its own. A subagent's turn, or an interrupted
    one, forks nothing."""
    page = page_dir.resolve()
    reply = json.dumps(
        {
            "asks": [
                {
                    "page": str(page),
                    "title": "The retry limit",
                    "text": "Ask whether the retry limit should be 3 or 5.",
                    "passage": "",
                    "again": "",
                    "quote": "Should the retry limit be 3 or 5?",
                }
            ],
            "findings": [],
        }
    )
    message = "Should the retry limit be 3 or 5?"
    thread = f"=== 1: The retry limit for uploads\n{message}\n"
    driven = ClaudeCode(
        spawn, "cc-fork", {"forkAnswer": reply, "completeReply": thread}
    )
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    wait_for(
        lambda: band_lines(
            driven.bands.get(timeout=STATED_TIMEOUT)["terminal"], "terminal"
        ),
        bool,
        failure="the band never showed the page",
    )
    ended = {"answer": "Done.", "durationMs": 1, "isAborted": False, "turnId": "t1"}
    driven.emit("turn.complete", {**ended, "reason": "answer", "agentId": "a1"})
    driven.emit("turn.complete", {**ended, "reason": "aborted", "isAborted": True})
    driven.emit("turn.complete", {**ended, "reason": "answer"})
    forked = driven.forks.get(timeout=STATED_TIMEOUT)
    assert "<leaf-fork-check>" in forked["forked"]
    # The fork names no effort, so it thinks at the session's and reads its cache.
    assert "effort" not in forked, forked
    told = wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the turn-end check"),
        failure=lambda: (
            f"the turn-end check never reported: {list(driven.diagnostics.queue)}"
        ),
    )
    assert "asked the writer for the asks' threads" in told, told
    written = driven.completions.get(timeout=STATED_TIMEOUT)
    assert "Ask whether the retry limit should be 3 or 5." in written["prompt"]
    told = wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the turn-end check"),
        failure=lambda: (
            f"the turn-end check never wrote: {list(driven.diagnostics.queue)}"
        ),
    )
    assert "wrote 1 record, changed 0 passages and told the agent 1 line" in told, told
    assert driven.forks.empty()
    [asked] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "comment"
    ]
    assert (asked["author"], asked["title"], asked["text"], asked["question"]) == (
        "agent",
        "The retry limit for uploads",
        message,
        True,
    )
    [note] = read_observations(page_dir, types=("turn_end_check",))
    assert note["usage"] == FORK_USAGE and note["elapsedMs"] >= 0, note
    driven.quit()


def test_a_stale_passage_starts_a_spawn_fork_that_repairs_the_page(
    page_dir, monkeypatch, spawn, sessionless
):
    """A stale passage the turn-end check's fork gives no few-word fix for starts a spawn fork
    of the conversation, with only Leaf's prompt, and its answer goes to Leaf once
    the fork ends, whatever turn has opened meanwhile, which tells the agent the
    words the page now reads differently. The fork's calls are left to the session's
    own permissions, in a mode that keeps them from asking the user."""
    page = page_dir.resolve()
    summary = "The cutoff now lives in jobs/cutoff.py:12, moved there in #881."
    reply = json.dumps({"asks": [], "findings": [_stale(page, summary)]})
    driven = ClaudeCode(spawn, "cc-repair", {"forkAnswer": reply, "mode": "auto"})
    holding_page(driven, page_dir, monkeypatch)
    ended = {"answer": "Done.", "durationMs": 1, "isAborted": False, "turnId": "t1"}
    driven.emit("turn.complete", {**ended, "reason": "answer"})
    started = driven.spawns.get(timeout=STATED_TIMEOUT)
    assert started.keys() == {"prompt", "subagentType", "description"}
    assert started["subagentType"] == "fork"
    assert summary in started["prompt"]
    call = {"tool": "Edit", "input": {}, "isReadOnly": False, "agentId": "agent-1"}
    assert driven.emit("tool.check", call)["result"] == call

    # A main-loop turn that opens meanwhile leaves the module waiting for the fork.
    driven.emit("turn.start", {"turnId": "t2"})
    index = page_dir / "index.html"
    old, new = "backfill.py:88</code></a>.", "cutoff.py:12</code></a>, since #881."
    index.write_text(index.read_text().replace(old, new))
    answer = json.dumps({"undone": None})
    driven.emit(
        "turn.complete",
        {**ended, "reason": "answer", "answer": answer, "agentId": "agent-1"},
    )
    told = wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the page repair"),
        failure=lambda: f"no repair reported: {list(driven.diagnostics.queue)}",
    )
    assert "changed 1 passage" in told, told
    [line] = session_state(driven.session)["queuedLines"]
    assert line.startswith(
        'Leaf\'s turn-end check changed "jobs/backfill.py:88." to '
        '"jobs/cutoff.py:12, since #881." in '
    ), line
    driven.quit()


def test_where_the_fork_would_ask_the_user_leaf_passes_the_agent_the_finding(
    page_dir, monkeypatch, spawn, sessionless
):
    """In a permission mode where the repair fork's calls would ask the user, Leaf
    starts no fork and passes the agent the stale passage, saying why."""
    summary = "The cutoff now lives in jobs/cutoff.py:12, moved there in #881."
    reply = json.dumps({"asks": [], "findings": [_stale(page_dir.resolve(), summary)]})
    driven = ClaudeCode(spawn, "cc-repair-asks", {"forkAnswer": reply})
    holding_page(driven, page_dir, monkeypatch)
    ended = {"answer": "Done.", "durationMs": 1, "isAborted": False, "turnId": "t1"}
    driven.emit("turn.complete", {**ended, "reason": "answer"})
    wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the page repair"),
        failure=lambda: f"no repair reported: {list(driven.diagnostics.queue)}",
    )
    assert driven.spawns.empty()
    [line] = session_state(driven.session)["queuedLines"]
    assert summary in line, line
    assert "the session's permission mode, default, would ask the user" in line, line
    driven.quit()


def _stale(page: Path, summary: str) -> dict:
    """A stale finding on `page` that the check gives no few-word fix for."""
    return {
        "kind": "stale",
        "page": str(page),
        "summary": summary,
        "quote": "The cutoff is in jobs/cutoff.py now.",
        "edit": None,
    }


def test_a_failed_fork_stays_out_of_the_conversation_and_the_next_turn_forks(
    page_dir, monkeypatch, spawn, sessionless
):
    """A fork the model refuses writes nothing and reaches only the debug log and the
    page's diagnostics, since the user never meets the turn-end check, and a turn that ended
    while it was out still forks after it. Neither waits on the band: Leaf says
    whether the session holds a page."""
    driven = ClaudeCode(spawn, "cc-fork-refused", {"forkRejects": True})
    holding_page(driven, page_dir, monkeypatch)
    ended = {"answer": "Done.", "durationMs": 1, "isAborted": False, "reason": "answer"}
    # The second ends while the first fork's question is still being asked.
    driven.emit("turn.complete", {**ended, "turnId": "t1"})
    driven.emit("turn.complete", {**ended, "turnId": "t2"})
    for _ in range(2):
        assert "<leaf-fork-check>" in driven.forks.get(timeout=STATED_TIMEOUT)["forked"]
        told = wait_for(
            lambda: driven.debug.get(timeout=STATED_TIMEOUT),
            lambda line: line.startswith("Leaf: the turn-end check"),
            failure=lambda: (
                f"the turn-end check never reported: {list(driven.diagnostics.queue)}"
            ),
        )
        assert "gave no answer (Error: the model refused the request)" in told, told
    driven.settle()
    assert driven.forks.empty()
    assert driven.diagnostics.empty()
    notes = read_observations(page_dir, types=("turn_end_check",))
    assert [note["failed"] for note in notes] == [
        "Error: the model refused the request"
    ] * 2, notes
    assert not [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "comment"
    ]
    driven.quit()


def test_a_thread_message_gets_the_agents_progress_message_from_a_fork(
    page_dir, monkeypatch, spawn, sessionless
):
    """The pages follower lists the user's message in a new thread as it arrives,
    and the module forks the conversation with Leaf's prompt for it and hands the
    line back: it goes in as the agent's progress message."""
    said = "Checking why the poll is 2 s"
    driven = ClaudeCode(
        spawn,
        "cc-reply",
        {"forkAnswer": json.dumps({"line": said})},
    )
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    wait_for(
        lambda: band_lines(
            driven.bands.get(timeout=STATED_TIMEOUT)["terminal"], "terminal"
        ),
        bool,
        failure="the band never showed the page",
    )
    asked = admitted(
        page_dir, {"kind": "comment", "author": "user", "text": "Why 2 s?"}
    )
    forked = driven.forks.get(timeout=STATED_TIMEOUT)
    prompt = forked["forked"]
    assert prompt.startswith("<leaf-line-fork>"), prompt
    assert "Why 2 s?" in prompt
    # The fork names no effort, so it thinks at the session's and reads its cache.
    assert "effort" not in forked, forked
    told = wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the line fork for thread"),
        failure=lambda: f"the fork never reported: {list(driven.diagnostics.queue)}",
    )
    assert told == f"Leaf: the line fork for thread {asked['id']}: posted", told
    [line] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply" and event["author"] == "agent"
    ]
    assert (line["parent"], line["text"], line["session"], line["ephemeral"]) == (
        asked["id"],
        said,
        "cc-reply",
        True,
    )
    [note] = read_observations(page_dir, types=("fork_outcome",))
    assert note["usage"] == FORK_USAGE and note["elapsedMs"] >= 0, note
    assert driven.diagnostics.empty()
    driven.quit()


def test_a_long_threads_message_gets_a_summary_fork_beside_its_line_fork(
    page_dir, monkeypatch, spawn, sessionless
):
    """A message in a thread long enough that Leaf suggests a range to summarize gets
    a second fork, which the module makes beside the line fork and hands back on its
    own: Leaf writes its answer as the agent's summary of that range."""
    driven = ClaudeCode(
        spawn,
        "cc-reply",
        {
            "forkAnswer": {
                "<leaf-line-fork>": json.dumps({"line": "Checking"}),
                "<leaf-summary-fork>": json.dumps(
                    {"from": "q0", "through": "q5", "text": "The earlier discussion."}
                ),
            }
        },
    )
    # The thread's history, written before the follower first reads the page, gets
    # no line fork.
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", driven.session)
    monkeypatch.setenv("CLAUDE_PID", str(driven.pid))
    claim_page(page_dir)
    # Ids the fork's answer names as the range it chose.
    opened = admitted(
        page_dir, {"kind": "comment", "author": "user", "id": "q0", "text": "Q0?"}
    )
    thread_model.post_reply(page_dir, {"responds": opened["id"]}, "A0.")
    for n in range(1, 6):
        asked = admitted(
            page_dir,
            {
                "kind": "reply",
                "author": "user",
                "parent": opened["id"],
                "id": f"q{n}",
                "text": f"Q{n}?",
            },
        )
        thread_model.post_reply(page_dir, {"responds": asked["id"]}, f"A{n}.")
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    wait_for(
        lambda: band_lines(
            driven.bands.get(timeout=STATED_TIMEOUT)["terminal"], "terminal"
        ),
        bool,
        failure="the band never showed the page",
    )
    admitted(
        page_dir,
        {"kind": "reply", "author": "user", "parent": opened["id"], "text": "Q6?"},
    )
    prompts = {
        driven.forks.get(timeout=STATED_TIMEOUT)["forked"].split("\n")[0]
        for _ in range(2)
    }
    assert prompts == {"<leaf-line-fork>", "<leaf-summary-fork>"}, prompts
    told = wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the summary fork for thread"),
        failure=lambda: f"the fork never reported: {list(driven.diagnostics.queue)}",
    )
    assert told == f"Leaf: the summary fork for thread {opened['id']}: summarized"
    [summary] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "summary"
    ]
    assert (summary["from"], summary["through"], summary["text"]) == (
        "q0",
        "q5",
        "The earlier discussion.",
    )
    [note] = read_observations(page_dir, types=("summary_fork",))
    assert note["usage"] == FORK_USAGE, note
    assert driven.diagnostics.empty()
    driven.quit()


def test_a_line_fork_whose_step_leaf_could_not_take_posts_nothing(
    page_dir, monkeypatch, spawn, sessionless
):
    """Where Leaf's step for the line fork's answer fails, as when Leaf's process
    does, the module reports the instruction once more as failed, marked as Leaf's
    own failure, and Leaf records that the line fork failed and posts nothing, while
    the message stays the session's input."""
    driven = ClaudeCode(
        spawn,
        "cc-unrouted",
        {
            "forkAnswer": json.dumps({"line": "Checking the version"}),
            # The report of the fork's answer, not the one saying that step failed.
            "stepFails": {"do": "light-fork", "failed": None},
        },
    )
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    wait_for(
        lambda: band_lines(
            driven.bands.get(timeout=STATED_TIMEOUT)["terminal"], "terminal"
        ),
        bool,
        failure="the band never showed the page",
    )
    asked = admitted(
        page_dir, {"kind": "comment", "author": "user", "text": "Which Python?"}
    )
    [routed] = wait_for(
        lambda: read_observations(page_dir, types=("fork_outcome",)),
        bool,
        failure=lambda: f"Leaf never routed the thread: {list(driven.debug.queue)}",
    )
    assert routed["outcome"] == "failed", routed
    assert routed["why"].startswith("the fork failed: Leaf's step failed"), routed
    retold = wait_for(
        lambda: driven.steps.get(timeout=STATED_TIMEOUT),
        lambda report: "failed" in report,
        failure="the module never reported the step's failure",
    )
    assert retold["step_failed"] is True, retold
    assert not [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "reply"
    ]
    with transaction_model.PageTransaction(page_dir) as page:
        assert [event["id"] for event in delivery_model.deliverable(page)] == [
            asked["id"]
        ]
    driven.quit()


LIMIT = "CLAUDE_CODE_AUTO_BACKGROUND_TIMEOUT_MS"


def test_a_session_holding_a_page_has_its_long_commands_moved_to_the_background(
    page_dir, monkeypatch, spawn, sessionless
):
    """While the session holds a page, the module sets Claude Code's own limit on how
    long a main-agent foreground command holds the turn to 90 s, after which Claude
    Code moves it to the background and the page's input reaches the session. A
    `leaf` command may take a page on, so the limit
    is set before that command's result returns, ahead of the session's next call,
    and taken back once the follower finds the session holds no page. A limit the
    user set stays as it was, Leaf's own value included."""
    pageless = ClaudeCode(spawn, "cc-pageless", {})
    pageless.emit("prompt.submit", {"text": "hi"})
    pageless.emit("tool.call", call(LEAF_ENDED, runs=True))
    assert pageless.environ.get_nowait() == {LIMIT: "90000"}
    assert pageless.environ.get(timeout=STATED_TIMEOUT) == {LIMIT: None}
    pageless.quit()

    driven = ClaudeCode(spawn, "cc-limited", {})
    holding_page(driven, page_dir, monkeypatch)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    # The follower's listing of the live page sets it, as in a session resumed
    # holding one.
    assert driven.environ.get(timeout=STATED_TIMEOUT) == {LIMIT: "90000"}
    driven.quit()

    own = ClaudeCode(spawn, "cc-own-limit", {"env": {LIMIT: "90000"}})
    own.emit("prompt.submit", {"text": "hi"})
    own.emit("tool.call", call(LEAF_ENDED, runs=True))
    # The follower finds no page and ends, and the band is drawn empty.
    own.bands.get(timeout=STATED_TIMEOUT)
    own.settle()
    assert own.environ.empty()
    own.quit()


def test_the_band_draws_no_line_for_a_developer_preview(
    page_dir, initialized_page, monkeypatch, spawn, sessionless, tmp_path
):
    """A session shows the user a developer preview, such as an example for Leaf's
    catalog, from a page they work on together, so the band draws no line for the
    preview. The session still holds it, so its long commands are limited while the
    preview is the only page it holds."""
    preview = initialized_page(tmp_path / "preview", ())
    mark_preview(Path("example.html"), preview, Path("leaf"), True, "authored")
    driven = ClaudeCode(spawn, "cc-preview", {})
    holding_page(driven, preview, monkeypatch)
    server_id = read_record(preview / "service.json")["server_id"]
    page_publisher(preview, server_id).refresh()
    assert driven.environ.get(timeout=STATED_TIMEOUT) == {LIMIT: "90000"}
    driven.settle()
    while not driven.bands.empty():
        drawn = driven.bands.get()
        assert all(band_lines(drawn[s], s) == [] for s in ("terminal", "desktop"))
    claim_page(page_dir)
    serving(page_dir, 2)
    hosting_model.handoff_page(page_dir)
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    server = server_model.running_server(page_dir)
    assert server is not None
    [(_, listing)] = presence_model.live_pages({page_dir.resolve()})
    line = [(f"Leaf {listing['title']}", server["url"])]
    wait_for(
        lambda: driven.bands.get(timeout=STATED_TIMEOUT),
        lambda drawn: all(
            band_lines(drawn[surface], surface) == line
            for surface in ("terminal", "desktop")
        ),
        failure="the band never showed the working page alone",
    )
    driven.quit()


def test_leaf_hears_nothing_from_a_subagent_and_hands_it_nothing(
    page_dir, monkeypatch, spawn, sessionless
):
    """A subagent the session spawns runs the module's hooks under its parent's
    session, naming itself, and Leaf neither hears from it nor hands it input, since the
    main session passes it what it needs. The module reports none of its calls or turns,
    so the first report Leaf hears is that of the main thread's turn ending after them;
    and none of its calls brings the user's message, which the main thread's next call
    does once the follower has said that it waits."""
    driven = ClaudeCode(spawn, "cc-subagent", {})
    holding_page(driven, page_dir, monkeypatch)
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "Which Python?"}
    )
    subagent = {"agentId": "a1"}
    driven.emit("tool.call", call(LEAF_ENDED, runs=True, **subagent))
    ended = {"answer": "Done.", "durationMs": 1, "isAborted": False, "turnId": "t1"}
    driven.emit("turn.complete", {**ended, "reason": "answer", **subagent})
    driven.emit("turn.complete", {**ended, "reason": "answer"})
    first = driven.steps.get(timeout=STATED_TIMEOUT)
    assert first.get("turn_end") is True, first
    wait_for(
        lambda: driven.debug.get(timeout=STATED_TIMEOUT),
        lambda line: line.startswith("Leaf: the turn-end check"),
        failure=lambda: (
            f"the turn-end check never reported: {list(driven.diagnostics.queue)}"
        ),
    )
    driven.settle()
    later = list(driven.steps.queue)
    assert not any(step.get("turn_end") for step in later), later

    # The next turn's prompt brings the first message, so what follows can come only by
    # a call.
    [first_brought] = driven.emit("prompt.submit", {"text": "go on"})["result"][
        "context"
    ]
    assert asked["text"] in first_brought
    asked = append_carried_log_record(
        page_dir, {"kind": "comment", "author": "user", "text": "And which uv?"}
    )

    def handed(**more) -> str:
        return str(
            driven.emit("tool.call", call("ls", **more))["result"].get("context")
        )

    def main_threads_call() -> str:
        assert asked["text"] not in handed(agentId="a1")
        return handed()

    wait_for(
        main_threads_call,
        lambda context: asked["text"] in context,
        failure="the main thread's calls never brought the message",
    )
    [_first, pickup] = [
        event
        for event in events_model.read_events(page_dir)
        if event["kind"] == "pickup"
    ]
    assert pickup["events"] == [asked["id"]]
    driven.quit()


def test_a_comment_is_titled_by_a_completion_on_the_sessions_own_model(
    page_dir, monkeypatch, spawn, sessionless
):
    """As a comment opens an untitled thread, its page server asks the claimant's
    model for a title through the session's pages follower; the module makes the
    completion on the session's own client and hands the reply back through the
    launcher, and the title goes in in the claimant's voice. The provider's first
    answer is a 429, which the module reports with its status, so the page server
    asks again (`thread_titles.RETRY_INTERVAL`). The comment's line fork hands it
    to the session meanwhile."""
    monkeypatch.setattr(thread_titles_model, "RETRY_INTERVAL", 0.1)
    driven = ClaudeCode(
        spawn,
        "cc-title",
        {
            "completeReply": '{"title": "Poll interval"}',
            "completeRefusals": 1,
            "forkAnswer": json.dumps({"line": "Checking"}),
        },
    )
    holding_page(driven, page_dir, monkeypatch)
    assert stamp(page_dir, "first").exit_code == 0
    server_id = read_record(page_dir / "service.json")["server_id"]
    page_publisher(page_dir, server_id).refresh()
    wait_for(
        lambda: band_lines(
            driven.bands.get(timeout=STATED_TIMEOUT)["terminal"], "terminal"
        ),
        bool,
        failure="the band never showed the page",
    )
    status, body = endpoint_model.accept_event(
        page_dir, {"kind": "comment", "revision": 1, "text": "Why does it poll 2 s?"}
    )
    assert status == 200, body
    refused = driven.completions.get(timeout=STATED_TIMEOUT)
    assert refused["model"] == claude_code_inference.CLAUDE_CODE_MODEL
    assert "Why does it poll 2 s?" in refused["prompt"]
    assert driven.completions.get(timeout=STATED_TIMEOUT) == refused
    [title] = wait_for(
        lambda: [
            event
            for event in events_model.read_events(page_dir)
            if event["kind"] == "thread_title"
        ],
        bool,
        failure=lambda: f"no title: {read_observations(page_dir)}",
    )
    assert (title["thread"], title["title"], title["session"]) == (
        body["event"]["id"],
        "Poll interval",
        "cc-title",
    )
    [logged] = wait_for(
        lambda: read_observations(page_dir, types=("thread_title_generated",)),
        bool,
        failure="the title was never recorded",
    )
    assert (logged["refusals"], logged["inputTokens"]) == (1, 300)
    assert logged["apiDurationMs"] >= 0
    assert driven.diagnostics.empty()
    driven.quit()
