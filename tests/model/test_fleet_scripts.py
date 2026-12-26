"""The Fleet package's scripts: `start.ts` initializes and serves a persistent Fleet page
with an agent session holding it, `launch.ts` starts an agent session for a launch
request, JSON in and JSON out, each harness started where it keeps sessions, in the
branch's own worktree, with none of the caller session's identity, `end.ts` ends
the session holding a page the way its harness ends one, and `sessions.ts` lists the
sessions each harness runs, keeps Fleet's list of them, and messages one."""

from __future__ import annotations

import json
import os
import shutil
import signal
import socket
import stat
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

import pytest
from fleet_support import BUN, SCRIPTS
from interact_support import STATED_TIMEOUT, running_http_server

from leaf.base import harness as harness_model

PROMPT = "--fix the flaky bench test; don't `rm -rf` anything"


def fake(bin_dir: Path, name: str, body: str) -> Path:
    """A program on the test's PATH that records each run as a JSON line in
    `<name>.jsonl` beside it, then runs `body`."""
    path = bin_dir / name
    path.write_text(
        f"#!{sys.executable}\n"
        "import json, os, sys\n"
        f"with open({str(bin_dir / f'{name}.jsonl')!r}, 'a') as log:\n"
        "    log.write(json.dumps({'argv': sys.argv[1:], 'cwd': os.getcwd(),"
        " 'env': dict(os.environ)}) + '\\n')\n" + body,
        encoding="utf-8",
    )
    path.chmod(0o755)
    return path


def runs(bin_dir: Path, name: str) -> list[dict]:
    log = bin_dir / f"{name}.jsonl"
    if not log.exists():
        return []
    return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]


def fakes(tmp_path: Path) -> Path:
    """A PATH holding git and a fake `claude` alone, so the developer's own `wt` or
    `claude` never runs."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    (bin_dir / "git").symlink_to(shutil.which("git") or "/usr/bin/git")
    fake(
        bin_dir,
        "claude",
        "print('backgrounded · 1a2b3c4d')\n"
        "print('  claude attach 1a2b3c4d    open in this terminal')\n",
    )
    return bin_dir


def with_codex(script: str, codex: Path, body: str = "main(process.argv.slice(1))"):
    """The command that runs `script`'s `main`, or `body`, with the Codex app's binary at
    `codex`, so that a test never reaches the developer's own app."""
    return [
        *BUN,
        "-e",
        f"""import {{ CODEX }} from {json.dumps(str(SCRIPTS / "lib/harnesses.ts"))};
import {{ linesOf, runCommand }} from {json.dumps(str(SCRIPTS / "lib/command.ts"))};
import * as script from {json.dumps(str(SCRIPTS / script))};
const input = linesOf(Bun.stdin.stream());
CODEX.app = {json.dumps(str(codex.parent / "ChatGPT.app"))};
CODEX.binary = {json.dumps(str(codex))};
await runCommand(() => script.{body});""",
        "--",
    ]


def repository(tmp_path: Path) -> Path:
    """A git repository with one commit."""
    repo = tmp_path / "work" / "repo"
    repo.mkdir(parents=True)
    git = ["git", "-c", "user.name=Test", "-c", "user.email=test@example.test"]
    subprocess.run([*git, "init", "-q", str(repo)], check=True)
    subprocess.run(
        [*git, "-C", str(repo), "-c", "commit.gpgsign=false", "commit", "-q"]
        + ["--allow-empty", "-m", "start"],
        check=True,
    )
    return repo


def launch(
    bin_dir: Path, request: object, codex: Path | None = None, /, **env: str
) -> tuple[int, dict]:
    """Run `launch.ts` for a Fleet page in the test's directory."""
    script = (
        with_codex("launch.ts", codex) if codex else [*BUN, str(SCRIPTS / "launch.ts")]
    )
    result = subprocess.run(
        [*script, str(bin_dir.parent)],
        input=request if isinstance(request, str) else json.dumps(request),
        env={**os.environ, "PATH": f"{bin_dir}{os.pathsep}/usr/bin:/bin", **env},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.stderr == "", result.stderr
    return result.returncode, json.loads(result.stdout)


def test_claude_code_starts_in_a_new_branch_worktree_as_a_session_of_its_own(
    tmp_path: Path,
) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    # Named by a directory inside it, the repository still gets its worktree beside
    # the checkout, not inside it.
    inside = repo / "src"
    inside.mkdir()
    plugin_bin = tmp_path / ".claude/plugins/cache/market/leaf/1.0/bin"
    identity = {name: "caller" for name in harness_model.IDENTITY_VARIABLES}
    code, result = launch(
        bin_dir,
        {
            "prompt": PROMPT,
            "repo": str(inside),
            "harness": "claude-code",
            "branch": "fix/flake",
            "model": "haiku",
        },
        **identity,
        PATH=f"{bin_dir}{os.pathsep}{plugin_bin}{os.pathsep}/usr/bin:/bin",
        ANTHROPIC_BASE_URL="https://proxy.example.test",
    )

    worktree = repo.parent / "repo.fix-flake"
    assert (code, result) == (
        0,
        {
            "ok": True,
            "harness": "claude-code",
            "session_id": "1a2b3c4d",
            "cwd": str(worktree.resolve()),
        },
    )
    branch = subprocess.run(
        ["git", "-C", str(worktree), "branch", "--show-current"],
        capture_output=True,
        text=True,
        check=True,
    )
    assert branch.stdout.strip() == "fix/flake"
    [run] = runs(bin_dir, "claude")
    assert run["argv"] == ["--bg", "--model", "haiku", "--", PROMPT]
    assert Path(run["cwd"]).resolve() == worktree.resolve()
    # It starts where the request says, so Claude Code makes no worktree of its own.
    assert run["env"]["CLAUDE_BG_ISOLATION"] == "none"
    assert set(harness_model.IDENTITY_VARIABLES).isdisjoint(run["env"])
    assert str(plugin_bin) not in run["env"]["PATH"].split(os.pathsep)
    assert run["env"]["ANTHROPIC_BASE_URL"] == "https://proxy.example.test"


def test_without_a_branch_the_session_starts_in_the_directory_named(
    tmp_path: Path,
) -> None:
    bin_dir = fakes(tmp_path)
    plain = tmp_path / "plain"
    plain.mkdir()
    code, result = launch(
        bin_dir, {"prompt": PROMPT, "repo": str(plain), "harness": "claude-code"}
    )
    assert code == 0 and result["cwd"] == str(plain.resolve())
    [run] = runs(bin_dir, "claude")
    assert run["argv"] == ["--bg", "--", PROMPT]
    assert Path(run["cwd"]).resolve() == plain.resolve()
    assert run["env"]["CLAUDE_BG_ISOLATION"] == "none"


def test_a_pasted_image_reaches_the_session_as_its_file_in_fleet_s_page(
    tmp_path: Path,
) -> None:
    bin_dir, plain = fakes(tmp_path), tmp_path / "plain"
    plain.mkdir()
    (tmp_path / "media").mkdir()
    (tmp_path / "media" / "0123456789abcdef.png").write_bytes(b"png")
    # A link the user typed to a path of their own stays as they wrote it.
    words = "Match this mockup, not [the old logo](/media/logo.png)"
    prompt = f"{words}\n\n![Attached image](/media/0123456789abcdef.png)"
    code, result = launch(
        bin_dir, {"prompt": prompt, "repo": str(plain), "harness": "claude-code"}
    )
    assert code == 0, result
    [run] = runs(bin_dir, "claude")
    image = tmp_path.resolve() / "media" / "0123456789abcdef.png"
    assert run["argv"][-1] == f"{words}\n\n![Attached image]({image})"


def test_worktrunk_makes_the_worktree_where_it_is_installed(tmp_path: Path) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    made = tmp_path / "made-by-wt"
    fake(
        bin_dir,
        "wt",
        f"os.makedirs({str(made)!r}, exist_ok=True)\n"
        f"print(json.dumps({{'path': {str(made)!r}}}))\n",
    )
    subprocess.run(["git", "-C", str(repo), "branch", "existing"], check=True)

    for branch in ("new-work", "existing"):
        code, result = launch(
            bin_dir,
            {
                "prompt": PROMPT,
                "repo": str(repo),
                "harness": "claude-code",
                "branch": branch,
            },
        )
        assert (code, result["cwd"]) == (0, str(made))

    # Worktrunk creates a branch only where none exists.
    assert [run["argv"] for run in runs(bin_dir, "wt")] == [
        [
            "-C",
            str(repo.resolve()),
            "switch",
            "--create",
            "new-work",
            "--no-cd",
            "--format=json",
        ],
        ["-C", str(repo.resolve()), "switch", "existing", "--no-cd", "--format=json"],
    ]
    assert all(
        set(harness_model.IDENTITY_VARIABLES).isdisjoint(run["env"])
        for run in runs(bin_dir, "wt")
    )


def test_non_json_worktree_output_is_not_reported_as_a_bad_request(
    tmp_path: Path,
) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    fake(bin_dir, "wt", "print('not json')\n")
    request = {
        "prompt": PROMPT,
        "repo": str(repo),
        "harness": "claude-code",
        "branch": "fix-flake",
    }
    result = subprocess.run(
        [*BUN, str(SCRIPTS / "launch.ts"), str(tmp_path)],
        input=json.dumps(request),
        env={**os.environ, "PATH": f"{bin_dir}{os.pathsep}/usr/bin:/bin"},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode != 0
    assert result.stdout == ""
    assert "the request is not JSON" not in result.stderr
    assert "SyntaxError" in result.stderr


def test_a_refused_request_says_why_and_starts_nothing(tmp_path: Path) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    plain = tmp_path / "plain"
    plain.mkdir()
    cases = [
        ("{", "the request is not JSON"),
        ({"prompt": " ", "repo": str(repo), "harness": "claude-code"}, "are required"),
        ({"prompt": PROMPT, "repo": str(repo), "harness": "cursor"}, "must be one of"),
        (
            {"prompt": PROMPT, "repo": str(tmp_path / "gone"), "harness": "codex"},
            "is not a directory",
        ),
        (
            {"prompt": PROMPT, "repo": "~no-such-user/repo", "harness": "codex"},
            "is not a path",
        ),
        (
            {"prompt": PROMPT, "repo": str(plain), "harness": "codex", "branch": "b"},
            "is not a git repository",
        ),
        (
            {
                "prompt": PROMPT,
                "repo": str(repo),
                "harness": "claude-code",
                "branch": "-x",
            },
            "not a valid branch name",
        ),
        (
            {
                "prompt": "![Attached image](/media/0123456789abcdef.png)",
                "repo": str(plain),
                "harness": "claude-code",
            },
            "the prompt's image 0123456789abcdef.png is not in",
        ),
    ]
    for request, error in cases:
        code, result = launch(bin_dir, request)
        assert code == 1 and result["ok"] is False and error in result["error"]
    assert runs(bin_dir, "claude") == []


def test_codex_stages_a_chat_and_queues_the_prompt(tmp_path: Path) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    fake(bin_dir, "open", "")
    codex = fake(
        bin_dir,
        "codex",
        """if sys.argv[1] == "app-server":
    for line in sys.stdin:
        message = json.loads(line)
        with open(sys.argv[0] + ".rpc", "a") as rpc:
            rpc.write(line)
        if "id" not in message:
            continue
        result = {"thread": {"id": "thread-1"}} if message["method"] == "thread/start" else {}
        print(json.dumps({"id": message["id"], "result": result}), flush=True)
""",
    )
    code, result = launch(
        bin_dir,
        {"prompt": PROMPT, "repo": str(repo), "harness": "codex", "model": "gpt-5"},
        codex,
        CLAUDE_CODE_SESSION_ID="caller",
    )

    assert code == 0
    assert result == {
        "ok": True,
        "harness": "codex",
        "session_id": "thread-1",
        "cwd": str(repo.resolve()),
    }
    rpc = [
        json.loads(line)
        for line in Path(f"{codex}.rpc").read_text(encoding="utf-8").splitlines()
    ]
    assert [message["method"] for message in rpc] == [
        "initialize",
        "initialized",
        "thread/start",
        "thread/inject_items",
    ]
    assert rpc[2]["params"] == {
        "cwd": str(repo.resolve()),
        "ephemeral": False,
        "model": "gpt-5",
    }
    assert [run["argv"] for run in runs(bin_dir, "open")] == [
        ["-g", "-a", str(bin_dir / "ChatGPT.app"), "codex://threads/thread-1"]
    ]
    assert [run["argv"] for run in runs(bin_dir, "codex")][1:] == [
        ["queue", "--thread", "thread-1", f"--message={PROMPT}"]
    ]
    assert all(
        "CLAUDE_CODE_SESSION_ID" not in run["env"]
        for name in ("codex", "open")
        for run in runs(bin_dir, name)
    )


class Antigravity(BaseHTTPRequestHandler):
    """The Antigravity app's language server, answering the two calls a launch makes."""

    calls: ClassVar[list[dict]] = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.calls.append(
            {
                "method": self.path.rsplit("/", 1)[1],
                "body": body,
                "token": self.headers["x-antigravity-csrf-token"],
            }
        )
        answer = json.dumps({"conversation": {"id": "conversation-1"}}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, format, *args):
        pass


def test_antigravity_creates_a_conversation_told_its_worktree(tmp_path: Path) -> None:
    bin_dir, repo = fakes(tmp_path), repository(tmp_path)
    home = tmp_path / "home"
    daemon = home / ".gemini/antigravity/daemon"
    daemon.mkdir(parents=True)
    projects = home / ".gemini/config/projects"
    projects.mkdir(parents=True)
    (projects / "repo.json").write_text(
        json.dumps(
            {
                "id": "project-1",
                "projectResources": {
                    "resources": [{"gitFolder": {"folderUri": repo.resolve().as_uri()}}]
                },
            }
        ),
        encoding="utf-8",
    )
    Antigravity.calls = []
    with running_http_server(
        ThreadingHTTPServer(("127.0.0.1", 0), Antigravity)
    ) as server:
        (daemon / "hub_1.json").write_text(
            json.dumps({"httpPort": server.server_address[1], "csrfToken": "token"}),
            encoding="utf-8",
        )
        code, result = launch(
            bin_dir,
            {
                "prompt": PROMPT,
                "repo": str(repo),
                "harness": "antigravity",
                "branch": "fix-flake",
            },
            HOME=str(home),
        )

    worktree = (repo.parent / "repo.fix-flake").resolve()
    assert (code, result) == (
        0,
        {
            "ok": True,
            "harness": "antigravity",
            "session_id": "conversation-1",
            "cwd": str(worktree),
        },
    )
    listed, created = Antigravity.calls
    assert (listed["method"], created["method"]) == (
        "ListConversations",
        "CreateConversation",
    )
    assert {listed["token"], created["token"]} == {"token"}
    assert created["body"]["projectId"] == "project-1"
    # The conversation opens in the repository's project, so its prompt names the
    # worktree it works in.
    [prompt] = created["body"]["prompt"]
    assert str(worktree) in prompt["text"] and prompt["text"].endswith(PROMPT)


def end_held(
    bin_dir: Path, holder: dict, codex: Path | None = None, **env: str
) -> tuple[int, dict]:
    """Run `end.ts` for the page `page-1`, which `leaf page list` lists as `holder`
    holds it, from a caller with no session of its own unless `env` names one."""
    fake(
        bin_dir,
        "leaf",
        f"print(json.dumps({{'pages': [{{'page_key': 'page-1', **{holder!r}}}]}}))\n",
    )
    caller = {
        name: value
        for name, value in os.environ.items()
        if name not in harness_model.IDENTITY_VARIABLES
    }
    script = with_codex("end.ts", codex) if codex else [*BUN, str(SCRIPTS / "end.ts")]
    result = subprocess.run(
        [*script, "page-1"],
        env={
            **caller,
            "PATH": f"{bin_dir}{os.pathsep}/usr/bin:/bin",
            "LEAF_BIN": str(bin_dir / "leaf"),
            **env,
        },
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.stderr == "", result.stderr
    return result.returncode, json.loads(result.stdout)


def test_claude_code_removes_a_background_job_and_stops_a_terminal_session(
    tmp_path: Path, spawn
) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    # A session in a terminal, whose terminal reaps its process as it exits.
    terminal = spawn([sys.executable, "-c", "import time; time.sleep(600)"])
    threading.Thread(target=terminal.wait, daemon=True).start()
    agents = [
        {"kind": "background", "id": "1a2b3c4d", "sessionId": "job"},
        {"kind": "interactive", "id": None, "pid": terminal.pid, "sessionId": "tty"},
    ]
    fake(
        bin_dir,
        "claude",
        f"if sys.argv[1] == 'agents':\n    print(json.dumps({agents!r}))\n",
    )
    held = {"harness": "claude-code", "session_alive": True}

    code, job = end_held(bin_dir, {**held, "claim_session": "job"})
    assert code == 0 and job["ended"].startswith("Removed the background job 1a2b3c4d")
    code, tty = end_held(bin_dir, {**held, "claim_session": "tty"})
    assert code == 0 and tty["ended"].startswith("Ended its process")
    assert terminal.wait(timeout=STATED_TIMEOUT) == -signal.SIGTERM
    listed = ["agents", "--json", "--all"]
    assert [run["argv"] for run in runs(bin_dir, "claude")] == [
        listed,
        ["rm", "1a2b3c4d"],
        listed,
    ]

    # Fleet's own agent ending its own session would leave Fleet with none.
    code, own = end_held(
        bin_dir, {**held, "claim_session": "job"}, CLAUDE_CODE_SESSION_ID="job"
    )
    assert code == 1 and "no agent" in own["error"]
    assert len(runs(bin_dir, "claude")) == 3


def test_a_background_job_claude_rm_refuses_is_stopped_and_ended_in_leaf(
    tmp_path: Path,
) -> None:
    """`claude rm` refuses a job whose worktree holds unpushed work, and `claude stop`
    keeps the record Leaf reads as a live session."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    agents = [{"kind": "background", "id": "1a2b3c4d", "sessionId": "job"}]
    fake(
        bin_dir,
        "claude",
        f"if sys.argv[1] == 'agents':\n    print(json.dumps({agents!r}))\n"
        "if sys.argv[1] == 'rm':\n    sys.exit('kept: --discard-unpushed')\n",
    )
    holder = {
        "harness": "claude-code",
        "session_alive": True,
        "claim_session": "job",
    }

    code, result = end_held(bin_dir, holder)

    assert code == 0 and "Its worktree stays" in result["ended"]
    assert "--discard-unpushed" not in result["ended"]
    assert [run["argv"] for run in runs(bin_dir, "claude")][1:] == [
        ["rm", "1a2b3c4d"],
        ["stop", "1a2b3c4d"],
    ]
    assert [run["argv"] for run in runs(bin_dir, "leaf")] == [
        ["page", "list"],
        ["session", "end", "job"],
    ]


def test_codex_archives_a_chat_or_asks_an_open_one_to_archive_itself(
    tmp_path: Path,
) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    codex = fake(
        bin_dir,
        "codex",
        """if sys.argv[1] == "app-server":
    for line in sys.stdin:
        message = json.loads(line)
        with open(sys.argv[0] + ".rpc", "a") as rpc:
            rpc.write(line)
        if "id" not in message:
            continue
        if message["params"].get("threadId") == "open-chat":
            answer = {"error": {"code": -32600,
                                "message": "thread open-chat already has an active writer"}}
        elif message["params"].get("threadId") == "gone":
            answer = {"error": {"code": -32600, "message": "no rollout found"}}
        else:
            answer = {"result": {}}
        print(json.dumps({"id": message["id"], **answer}), flush=True)
""",
    )
    held = {"harness": "codex", "session_alive": True}

    code, result = end_held(bin_dir, {**held, "claim_session": "chat-1"}, codex)
    assert (code, result["ended"]) == (
        0,
        "Archived the chat; `codex unarchive chat-1` brings it back.",
    )
    assert [run["argv"][0] for run in runs(bin_dir, "codex")] == ["app-server"]
    # Codex lets one process write a chat, such as the Codex app once it loaded it.
    code, result = end_held(bin_dir, {**held, "claim_session": "open-chat"}, codex)
    assert code == 0 and "asked to archive itself" in result["ended"]
    queued = runs(bin_dir, "codex")[-1]["argv"]
    assert queued[:3] == ["queue", "--thread", "open-chat"]
    assert "set_thread_archived" in queued[3]
    rpc = [
        json.loads(line)
        for line in Path(f"{codex}.rpc").read_text(encoding="utf-8").splitlines()
    ]
    assert [message["method"] for message in rpc] == [
        "initialize",
        "initialized",
        "thread/archive",
    ] * 2

    code, result = end_held(bin_dir, {**held, "claim_session": "gone"}, codex)
    assert code == 1 and "no rollout found" in result["error"]


def test_antigravity_archives_the_conversation_in_the_app(tmp_path: Path) -> None:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    home = tmp_path / "home"
    daemon = home / ".gemini/antigravity/daemon"
    daemon.mkdir(parents=True)
    Antigravity.calls = []
    with running_http_server(
        ThreadingHTTPServer(("127.0.0.1", 0), Antigravity)
    ) as server:
        (daemon / "hub_1.json").write_text(
            json.dumps({"httpPort": server.server_address[1], "csrfToken": "token"}),
            encoding="utf-8",
        )
        code, result = end_held(
            bin_dir,
            {
                "harness": "antigravity",
                "claim_session": "conversation-1",
                "session_alive": True,
            },
            HOME=str(home),
        )

    assert code == 0 and result["ok"] is True
    _, updated = Antigravity.calls
    assert (updated["method"], updated["token"]) == ("UpdateConversation", "token")
    assert updated["body"] == {
        "conversationId": "conversation-1",
        "annotations": {"archived": True},
    }


LIVE_HOLDER = {"claim_session": "fleet-agent", "session_alive": True}


def _fake_leaf(tmp_path: Path, held: dict | None = LIVE_HOLDER) -> tuple[Path, Path]:
    """A `leaf` that records its calls, and lists `held` as the session holding every
    page it serves, or fails to list pages where `held` is None."""
    log = tmp_path / "calls.jsonl"
    bin_path = tmp_path / "fake-leaf"
    bin_path.write_text(
        f"""#!{sys.executable}
import json, sys
from pathlib import Path
Path({str(log)!r}).open("a").write(json.dumps(sys.argv[1:]) + "\\n")
if sys.argv[1:3] == ["page", "init"]:
    Path(sys.argv[-1]).mkdir(parents=True, exist_ok=True)
    print(json.dumps({{"packages": ["ui", "fleet"]}}))
elif sys.argv[1:3] == ["server", "start"]:
    print(json.dumps({{"url": "http://127.0.0.1:7777/?t=abc"}}))
elif sys.argv[1:3] == ["page", "list"] and {held!r} is None:
    sys.exit("no state home")
elif sys.argv[1:3] == ["page", "list"]:
    pages = [json.loads(line)[2] for line in Path({str(log)!r}).open() if json.loads(line)[:2] == ["server", "start"]]
    print(json.dumps({{"pages": [{{"page": page, **{held!r}}} for page in pages]}}))
""",
        encoding="utf-8",
    )
    bin_path.chmod(bin_path.stat().st_mode | stat.S_IEXEC)
    return bin_path, log


def start(bin_dir: Path, fake_leaf: Path, *args: str, cwd: Path | None = None):
    return subprocess.run(
        [*BUN, str(SCRIPTS / "start.ts"), *args],
        cwd=cwd,
        env={
            **os.environ,
            "PATH": f"{bin_dir}{os.pathsep}/usr/bin:/bin",
            "LEAF_BIN": str(fake_leaf),
        },
        capture_output=True,
        text=True,
        check=False,
    )


def test_start_initializes_stub_and_forwards_port_and_host(tmp_path: Path) -> None:
    bin_dir = fakes(tmp_path)
    fake_leaf, log = _fake_leaf(tmp_path)
    page_dir = tmp_path / "fleet"
    result = start(
        bin_dir,
        fake_leaf,
        "--page",
        str(page_dir),
        "--port",
        "7777",
        "--host",
        "leaf.example.test",
    )
    assert result.returncode == 0, result.stderr
    # A live session already holds the page, so no agent starts.
    assert json.loads(result.stdout) == {
        "url": "http://127.0.0.1:7777/?t=abc",
        "agent": {"held_by": "fleet-agent"},
    }
    assert runs(bin_dir, "claude") == []
    stub_html = (page_dir / "index.html").read_text(encoding="utf-8")
    assert "<lf-fleet" in stub_html
    assert "<lf-leaf-icon" in stub_html

    calls = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
    assert calls == [
        ["page", "init", "--package", "ui", "--package", "fleet", str(page_dir)],
        [
            "server",
            "start",
            str(page_dir),
            "--lifetime",
            "persistent",
            "--port",
            "7777",
            "--host",
            "leaf.example.test",
        ],
        ["page", "list"],
    ]


def test_start_preserves_existing_fleet_index_and_refuses_foreign_page(
    tmp_path: Path,
) -> None:
    bin_dir = fakes(tmp_path)
    fake_leaf, log = _fake_leaf(tmp_path)

    custom_dir = tmp_path / "custom"
    custom_dir.mkdir()
    custom_html = "<main><lf-fleet id='fleet'></lf-fleet></main>\n"
    (custom_dir / "index.html").write_text(custom_html, encoding="utf-8")
    (custom_dir / "layer.json").write_text(
        '{"packages":["ui","fleet","diff"]}', encoding="utf-8"
    )
    ok = start(bin_dir, fake_leaf, "--page", str(custom_dir))
    assert ok.returncode == 0, ok.stderr
    assert (custom_dir / "index.html").read_text(encoding="utf-8") == custom_html
    reuse_calls = [
        json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()
    ]
    assert reuse_calls[0] == ["page", "init", str(custom_dir)]

    foreign_dir = tmp_path / "foreign"
    foreign_dir.mkdir()
    (foreign_dir / "index.html").write_text("<h1>Other page</h1>", encoding="utf-8")
    before = log.read_text(encoding="utf-8")
    refused = start(bin_dir, fake_leaf, "--page", str(foreign_dir))
    assert refused.returncode == 1
    assert "does not contain `<lf-fleet>`" in refused.stderr
    assert log.read_text(encoding="utf-8") == before


def test_start_starts_an_agent_to_hold_a_page_no_live_session_holds(
    tmp_path: Path,
) -> None:
    bin_dir = fakes(tmp_path)
    fake_leaf, _ = _fake_leaf(
        tmp_path, {"claim_session": "ended", "session_alive": False}
    )
    page_dir = tmp_path / "fleet"
    here = tmp_path / "here"
    here.mkdir()

    result = start(bin_dir, fake_leaf, "--page", str(page_dir), cwd=here)

    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["agent"] == {
        "ok": True,
        "harness": "claude-code",
        "session_id": "1a2b3c4d",
        "cwd": str(here),
    }
    [run] = runs(bin_dir, "claude")
    assert run["argv"][:2] == ["--bg", "--"]
    # It is told the page it holds and where Fleet's instructions are.
    prompt = run["argv"][2]
    assert str(page_dir.resolve()) in prompt
    assert str(SCRIPTS.parent / "instructions" / "author.md") in prompt
    assert Path(run["cwd"]) == here
    # It edits no files, so it takes no worktree, and it runs as a session of its own.
    assert run["env"]["CLAUDE_BG_ISOLATION"] == "none"
    assert set(harness_model.IDENTITY_VARIABLES).isdisjoint(run["env"])


def test_start_starts_no_agent_where_it_cant_tell_who_holds_the_page(
    tmp_path: Path,
) -> None:
    bin_dir = fakes(tmp_path)
    fake_leaf, _ = _fake_leaf(tmp_path, None)

    result = start(bin_dir, fake_leaf, "--page", str(tmp_path / "fleet"))

    assert result.returncode == 1
    assert json.loads(result.stdout)["agent"]["ok"] is False
    assert runs(bin_dir, "claude") == []


class AntigravityLists(BaseHTTPRequestHandler):
    """The Antigravity app's language server, answering each method from `answers`,
    and a conversation it doesn't have with a 404."""

    answers: ClassVar[dict[str, dict]] = {}
    calls: ClassVar[list[dict]] = []

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        method = self.path.rsplit("/", 1)[1]
        self.calls.append({"method": method, "body": body})
        found = method in self.answers and body.get("conversationId") != "gone"
        answer = json.dumps(self.answers.get(method, {}) if found else {}).encode()
        self.send_response(200 if found else 404)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, format, *args):
        pass


@pytest.fixture
def bin_dir(tmp_path: Path, monkeypatch) -> Path:
    """The PATH of fakes `sessions.ts` runs with, whose harnesses are the test's alone: no
    Claude Code registry, Codex app or Antigravity app until a test puts one there."""
    for name in harness_model.IDENTITY_VARIABLES:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("ANTIGRAVITY_LS_ADDRESS", raising=False)
    monkeypatch.delenv("ANTIGRAVITY_CSRF_TOKEN", raising=False)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    monkeypatch.setenv("PATH", f"{bin_dir}{os.pathsep}/usr/bin:/bin")
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude"))
    monkeypatch.setenv("LEAF_BIN", str(bin_dir / "leaf"))
    (tmp_path / "claude" / "sessions").mkdir(parents=True)
    return bin_dir


def sessions(bin_dir: Path, *arguments: str, stdin: str = "") -> tuple[int, dict]:
    """Run `sessions.ts`, whose Codex app is `codex` in `bin_dir`, if there is one."""
    result = subprocess.run(
        [*with_codex("sessions.ts", bin_dir / "codex"), *arguments],
        input=stdin,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.stderr == "", result.stderr
    return result.returncode, json.loads(result.stdout)


@pytest.mark.parametrize("asked", [["watch", "--help"], ["send", "--help", "ID"]])
def test_asking_a_sessions_command_for_help_only_prints_the_usage(
    bin_dir: Path, asked: list[str]
) -> None:
    result = subprocess.run(
        [*BUN, str(SCRIPTS / "sessions.ts"), *asked],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        stdin=subprocess.DEVNULL,
    )
    assert (result.returncode, result.stderr) == (0, "")
    assert result.stdout.startswith("usage: leaf package run fleet sessions.ts")


def antigravity_app(home: Path, port: int, token: str = "token") -> None:
    """The Antigravity app's daemon file naming its language server on `port`."""
    daemon = home / ".gemini/antigravity/daemon"
    daemon.mkdir(parents=True, exist_ok=True)
    (daemon / "hub_1.json").write_text(
        json.dumps({"httpPort": port, "csrfToken": token}), encoding="utf-8"
    )


def test_the_list_holds_each_harness_s_running_sessions_but_the_one_running_it(
    tmp_path: Path, monkeypatch, bin_dir
) -> None:
    agents = [
        {
            "sessionId": "cc-1",
            "name": "Fix the bench",
            "cwd": "/w/bench",
            "pid": 7,
            "status": "idle",
        },
        {"sessionId": "cc-2", "name": "Work", "cwd": "/w/w", "status": "busy"},
        {"sessionId": "fleet-agent", "name": "Fleet", "cwd": "/w/leaf"},
    ]
    fake(bin_dir, "claude", f"print(json.dumps({agents!r}))\n")
    (tmp_path / "claude" / "sessions" / "7.json").write_text(
        '{"statusUpdatedAt": 1200}', encoding="utf-8"
    )
    chats = [
        {
            "id": "chat-1",
            "name": None,
            "preview": "Survey the logs\nthen",
            "cwd": "/w/l",
            "updatedAt": 1100,
        },
        {
            "id": "chat-2",
            "name": "Named chat",
            "preview": "Hello",
            "cwd": "/w/n",
            "updatedAt": 1000,
        },
    ]
    fake(
        bin_dir,
        "codex",
        f"""chats = {chats!r}
for line in sys.stdin:
    message = json.loads(line)
    if "id" not in message:
        continue
    params = message["params"]
    # Two pages of chats, as the App Server pages a long list.
    result = (
        {{"data": chats[1:], "nextCursor": None}}
        if params.get("cursor")
        else {{"data": chats[:1], "nextCursor": "next"}}
        if message["method"] == "thread/list"
        else {{}}
    )
    print(json.dumps({{"id": message["id"], "result": result}}), flush=True)
""",
    )
    home = tmp_path / "home"
    projects = home / ".gemini/config/projects"
    projects.mkdir(parents=True)
    (projects / "aviary.json").write_text(
        json.dumps(
            {
                "id": "project-1",
                "projectResources": {
                    "resources": [{"gitFolder": {"folderUri": "file:///w/aviary"}}]
                },
                "environments": {
                    "environments": [
                        {
                            "id": "environment-1",
                            "resources": {
                                "resources": [{"folderUri": "file:///w/aviary.poles"}]
                            },
                        }
                    ]
                },
            }
        ),
        encoding="utf-8",
    )
    conversations = [
        {
            "id": "conversation-1",
            "metadata": {"projectId": "project-1", "environmentId": "environment-1"},
            "annotations": {"title": "Poles"},
            "state": {"updateTime": "2026-12-03T23:24:45Z"},
        },
        {"id": "conversation-2", "metadata": {"projectId": "project-1"}},
    ]
    AntigravityLists.answers = {"ListConversations": {"conversations": conversations}}
    AntigravityLists.calls = []
    with running_http_server(
        ThreadingHTTPServer(("127.0.0.1", 0), AntigravityLists)
    ) as server:
        antigravity_app(home, server.server_address[1])
        # Run by Fleet's agent, whose page is Fleet's own.
        monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "fleet-agent")
        code, printed = sessions(bin_dir, "list")
    assert code == 0
    listed = printed["sessions"]

    def session(harness, session, name, cwd, acted):
        return {
            "harness": harness,
            "session": session,
            "name": name,
            "cwd": cwd,
            "acted": acted,
        }

    # Each harness's sessions, in its own order by name, with no Leaf asked, and the
    # session running the script left out.
    assert listed == [
        session("antigravity", "conversation-2", "", "/w/aviary", None),
        session(
            *("antigravity", "conversation-1", "Poles", "/w/aviary.poles"),
            "2026-12-03T23:24:45Z",
        ),
        session("claude-code", "cc-1", "Fix the bench", "/w/bench", 1200),
        session("claude-code", "cc-2", "Work", "/w/w", "busy"),
        session("codex", "chat-2", "Named chat", "/w/n", 1000),
        session("codex", "chat-1", "Survey the logs", "/w/l", 1100),
    ]
    assert [run["argv"] for run in runs(bin_dir, "claude")] == [["agents", "--json"]]


# A `leaf` that prints the lists in `named.json` beside it for `session list`, and keeps
# each value `data set` reads.
LEAF = """
from pathlib import Path
beside = Path(__file__).parent
if sys.argv[1] == "session":
    print((beside / "named.json").read_text())
else:
    with open(beside / "stored.jsonl", "a") as log:
        value = json.load(sys.stdin)
        log.write(json.dumps({"argv": sys.argv[1:], "value": value}) + "\\n")
"""


def stored(bin_dir: Path) -> list[dict]:
    return runs(bin_dir, "stored")


class Watch:
    """`sessions.ts watch PAGE`, held after each pass until `step`."""

    def __init__(self, listed: Listed, page: Path):
        # It prints a line after each pass, and goes on at a line of its input.
        pause = "async () => { console.log('pass'); await input.next(); }"
        self.process = listed.spawn(
            [
                *with_codex(
                    "sessions.ts",
                    listed.bin / "codex",
                    f"watch(process.argv[1], {pause})",
                ),
                str(page),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )

    def passed(self) -> None:
        """Wait for the pass under way to end."""
        assert self.process.stdout is not None
        assert self.process.stdout.readline() == "pass\n"

    def step(self) -> None:
        """Start the next pass."""
        assert self.process.stdin is not None
        self.process.stdin.write("\n")
        self.process.stdin.flush()

    def last_words(self) -> str:
        """What it prints as it finds a later watch keeping the page's list, and exits."""
        said, _ = self.process.communicate("\n", timeout=STATED_TIMEOUT)
        assert self.process.returncode == 0
        return said


@pytest.fixture
def listed(tmp_path: Path, bin_dir, spawn) -> Listed:
    return Listed(tmp_path, bin_dir, spawn)


class Listed:
    """The sessions the fake `claude agents` lists, from `sessions`, and the lists the
    fake `leaf session list` gives, from `named`."""

    def __init__(self, tmp_path: Path, bin_dir: Path, spawn):
        self.bin = bin_dir
        self.spawn = spawn
        self.registry = tmp_path / "claude" / "sessions"
        self.sessions: list[dict] = []
        self.named: list[dict] = []
        fake(bin_dir, "leaf", LEAF)
        fake(
            bin_dir,
            "claude",
            f"print(open({str(bin_dir / 'agents.json')!r}).read())\n",
        )

    def session(self, name: str, cwd: Path | None, acted: object) -> dict:
        return {"sessionId": name, "name": name, "cwd": str(cwd or ""), "acted": acted}

    def write(self) -> None:
        """Put `sessions` and `named` where the fakes read them."""
        agents = []
        for pid, session in enumerate(self.sessions, start=1):
            acted = session["acted"]
            agents.append({**session, "pid": pid, "status": acted})
            (self.registry / f"{pid}.json").write_text(
                json.dumps({"statusUpdatedAt": acted}), encoding="utf-8"
            )
        (self.bin / "agents.json").write_text(json.dumps(agents), encoding="utf-8")
        (self.bin / "named.json").write_text(json.dumps({"sessions": self.named}))


def test_watch_writes_the_list_as_it_changes_until_a_later_watch_takes_over(
    tmp_path: Path, monkeypatch, listed
) -> None:
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "s1")
    page = tmp_path / "fleet"
    listed.sessions = [listed.session("s1", None, 1)]
    listed.write()
    first = Watch(listed, page)
    first.passed()
    for now in ([listed.session("s1", None, 2)], []):
        listed.sessions = now
        listed.write()
        first.step()
        first.passed()
    written = [(run["argv"], run["value"]) for run in stored(listed.bin)]
    later = Watch(listed, page)
    later.passed()
    assert "A later `sessions.ts watch` keeps" in first.last_words()
    later.step()
    later.passed()

    # The page's own `<lf-fleet sessions="fleet-sessions">` binds the source, so a
    # page without it refuses the write and the watcher says so.
    data_set = ["data", "set", str(page), "fleet-sessions", "--file", "-"]
    session = {"harness": "claude-code", "session": "s1", "name": "s1", "cwd": ""}
    assert written == [
        (data_set, {"agent": "s1", "sessions": [{**session, "changes": []}]}),
        (data_set, {"agent": None, "sessions": []}),
    ]


def test_watch_exits_with_the_error_where_a_harness_or_leaf_fails(
    tmp_path: Path, listed
) -> None:
    listed.sessions = [listed.session("s1", None, 1)]
    listed.write()

    def fails() -> str:
        script = with_codex("sessions.ts", listed.bin / "codex")
        result = subprocess.run(
            [*script, "watch", str(tmp_path / "fleet")],
            capture_output=True,
            text=True,
            check=False,
        )
        assert (result.returncode, result.stdout) == (1, "")
        return result.stderr

    fake(listed.bin, "leaf", "sys.exit('no such page')\n")
    assert fails() == "leaf session list failed: no such page\n"
    fake(listed.bin, "claude", "sys.exit('signed out')\n")
    assert fails() == "claude agents failed: signed out\n"


class Work:
    """A clone at `proj` of a repository whose `origin` holds one file of 20 lines, the
    worktrees made beside it, and a watcher whose passes read `listed`."""

    def __init__(self, tmp_path: Path, listed: Listed):
        self.root, self.bin, self.listed = tmp_path / "work", listed.bin, listed
        self.root.mkdir()
        # The git the watcher runs counts its calls; the test's own is the real one.
        self.real = shutil.which("git") or "/usr/bin/git"
        fake(self.bin, "git", f"os.execv({self.real!r}, ['git', *sys.argv[1:]])\n")
        self.git(self.root, "init", "-q", "--bare", "-b", "main", "origin.git")
        self.git(self.root, "clone", "-q", "origin.git", "proj")
        self.proj = self.root / "proj"
        self.commit(self.proj, "a.txt", "".join(f"{n}\n" for n in range(20)))
        self.git(self.proj, "push", "-q", "origin", "HEAD:main")
        self.git(self.proj, "remote", "set-head", "origin", "main")

    def git(self, cwd: Path, *args: str) -> None:
        name = ["-c", "user.name=Test", "-c", "user.email=test@example.test"]
        subprocess.run(
            [self.real, *name, "-c", "commit.gpgsign=false", *args],
            cwd=cwd,
            check=True,
            capture_output=True,
        )

    def commit(self, where: Path, name: str, text: str) -> None:
        (where / name).write_text(text, encoding="utf-8")
        self.git(where, "add", name)
        self.git(where, "commit", "-qm", f"Write {name}")

    def worktree(self, branch: str) -> Path:
        at = self.root / f"proj.{branch}"
        self.git(self.proj, "worktree", "add", "-q", "-b", branch, str(at))
        return at

    def squash(self, branch: str) -> None:
        """Squash-merge `branch` on `origin` and fetch, as a pull request lands."""
        other = self.root / f"landing-{branch}"
        self.git(self.root, "clone", "-q", "origin.git", other.name)
        self.git(self.proj, "push", "-q", str(other), f"{branch}:refs/heads/{branch}")
        self.git(other, "merge", "-q", "--squash", branch)
        self.git(other, "commit", "-qm", "Land")
        self.git(other, "push", "-q", "origin", "main")
        self.git(self.proj, "fetch", "-q")

    def watch(self, *steps) -> list[tuple[dict, list[str]]]:
        """Run one pass, then one after each of `steps`, and give each pass's changes by
        session and the Git subcommands it ran."""
        passes = []
        self.listed.write()
        watching = Watch(self.listed, self.root / "fleet")
        for step in (*steps, None):
            watching.passed()
            value = stored(self.bin)[-1]["value"]
            calls = [r["argv"][5] for r in runs(self.bin, "git")]
            passes.append(
                ({s["session"]: s["changes"] for s in value["sessions"]}, calls)
            )
            (self.bin / "git.jsonl").unlink(missing_ok=True)
            if step:
                step()
                self.listed.write()
                watching.step()
        return passes


@pytest.fixture
def work(tmp_path: Path, listed) -> Work:
    return Work(tmp_path, listed)


def test_a_worktree_reads_as_landed_once_its_squash_merge_is_fetched(
    work: Work,
) -> None:
    fix = work.worktree("fix")
    behind = work.worktree("behind")
    work.listed.sessions = [
        work.listed.session("s1", fix, 1),
        work.listed.session("s2", behind, 1),
    ]

    def act(change) -> None:
        change()
        work.listed.sessions[0]["acted"] += 1

    def edit() -> None:
        (fix / "a.txt").write_text("".join(f"{n}\n" for n in range(1, 21)))
        (fix / "new.txt").write_text("one\ntwo", encoding="utf-8")

    def commit() -> None:
        work.git(fix, "add", ".")
        work.git(fix, "commit", "-qm", "Fix")

    def later(name: str, text: str) -> None:
        landing = work.root / "landing-fix"
        work.commit(landing, name, text)
        work.git(landing, "push", "-q", "origin", "main")
        work.git(work.proj, "fetch", "-q")

    read = [
        (changes["s1"], changes["s2"])
        for changes, _ in work.watch(
            lambda: act(edit),
            lambda: act(commit),
            # Both sessions are idle as the merge lands.
            lambda: work.squash("fix"),
            # Later work changes the lines that landed, so merging `fix` again would
            # conflict.
            lambda: later("a.txt", "rewritten\n"),
            lambda: act(lambda: (fix / "later.txt").write_text("more\n")),
        )
    ]

    def at(path: Path, branch: str, added: int, removed: int, landed: bool):
        return [
            {
                "path": str(path),
                "repository": "proj",
                "branch": branch,
                "added": added,
                "removed": removed,
                "landed": landed,
            }
        ]

    # `behind` has no commits of its own, so nothing of it has landed.
    still = at(behind, "behind", 0, 0, False)
    assert read == [
        (at(fix, "fix", 0, 0, False), still),
        (at(fix, "fix", 3, 1, False), still),
        (at(fix, "fix", 3, 1, False), still),
        (at(fix, "fix", 3, 1, True), still),
        (at(fix, "fix", 3, 1, True), still),
        (at(fix, "fix", 4, 1, False), still),
    ]


def test_an_idle_session_s_worktree_is_read_again_only_as_origin_moves(
    work: Work,
) -> None:
    fix = work.worktree("fix")
    work.commit(fix, "b.txt", "b\n")
    (fix / "src").mkdir()
    linked = work.root / "linked"
    linked.symlink_to(fix)
    # Three sessions share the worktree, one from inside it and one through a link.
    work.listed.sessions = [
        work.listed.session("s1", fix, "busy"),
        work.listed.session("s2", fix / "src", 1),
        work.listed.session("s3", linked, 1),
    ]

    def stop() -> None:
        work.listed.sessions[0]["acted"] = 5

    first, stopped, idle, moved = [
        calls for _, calls in work.watch(stop, lambda: None, lambda: work.squash("fix"))
    ]
    assert first == stopped
    assert first.count("status") == 1
    # One look at the repository's refs, and none at the worktree.
    assert idle == ["for-each-ref"]
    assert "diff" in moved and moved.count("for-each-ref") == 1
    asked = [run for run in runs(work.bin, "leaf") if run["argv"][0] == "session"]
    assert len(asked) == 2


def test_an_agent_s_list_replaces_the_worktree_the_session_works_in(
    work: Work,
) -> None:
    fix, gone = work.worktree("fix"), work.worktree("gone")
    work.listed.sessions = [
        work.listed.session("s1", work.proj, 1),
        work.listed.session("s2", work.proj, 1),
        work.listed.session("s3", work.root, 1),
    ]
    branch = {"repository": str(work.proj / ".git"), "branch": "cloud"}
    work.listed.named = [
        {
            "session": "s1",
            "worktrees": [str(gone), str(fix)],
            "branches": [branch, {**branch, "branch": "never"}],
        },
        {"session": "s2", "worktrees": [], "branches": []},
    ]

    def push() -> None:
        """A cloud machine's push, which something here fetches, and no worktree."""
        cloud = work.root / "cloud"
        work.git(work.root, "clone", "-q", "origin.git", "cloud")
        work.commit(cloud, "c.txt", "c\n")
        work.git(cloud, "push", "-q", "origin", "HEAD:cloud")
        work.git(work.proj, "fetch", "-q")

    def delete() -> None:
        shutil.rmtree(gone)
        work.git(work.proj, "update-ref", "-d", "refs/remotes/origin/cloud")

    def shown(changes: list[dict]) -> list[tuple]:
        return [(c["path"], c["branch"], c["added"], c["landed"]) for c in changes]

    passes = [
        {session: shown(changes) for session, changes in found.items()}
        for found, _ in work.watch(push, delete)
    ]
    here = (str(fix), "fix", 0, False)
    there = (str(gone), "gone", 0, False)
    # `s3` works outside Git.
    assert passes == [
        {"s1": [there, here], "s2": [], "s3": []},
        {"s1": [there, here, (None, "cloud", 1, False)], "s2": [], "s3": []},
        {"s1": [here], "s2": [], "s3": []},
    ]


def test_send_reaches_each_harness_as_it_takes_a_message(
    tmp_path: Path, bin_dir, socket_dir
) -> None:
    def send(harness: str, session: str, text: str = "Please open a page"):
        return sessions(bin_dir, "send", harness, session, stdin=text)

    agents = [
        {"sessionId": "tty", "pid": 4242, "kind": "interactive"},
        {"sessionId": "job", "pid": None, "kind": "background", "id": "1a2b3c4d"},
    ]
    fake(
        bin_dir,
        "claude",
        f"if sys.argv[1] == 'agents':\n    print(json.dumps({agents!r}))\n",
    )
    # A live Claude Code session's record names its messaging socket, which takes an
    # auth line and a user frame.
    config = tmp_path / "claude"
    address = str(socket_dir / "peer.sock")
    (config / "sessions" / "4242.json").write_text(
        json.dumps({"sessionId": "tty", "messagingSocketPath": address}),
        encoding="utf-8",
    )
    (config / "sessions" / "4242.abc.key").write_text(
        json.dumps({"peerToken": "secret"}), encoding="utf-8"
    )
    received: list[bytes] = []
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as listener:
        listener.bind(address)
        listener.listen(1)

        def take() -> None:
            peer, _ = listener.accept()
            with peer:
                while chunk := peer.recv(4096):
                    received.append(chunk)

        taker = threading.Thread(target=take, daemon=True)
        taker.start()
        code, said = send("claude-code", "tty")
        taker.join(timeout=STATED_TIMEOUT)
    assert code == 0 and "messaging socket" in said.pop("sent")
    assert said == {"ok": True, "harness": "claude-code", "session_id": "tty"}
    assert [json.loads(line) for line in b"".join(received).splitlines()] == [
        {"type": "auth", "token": "secret"},
        {
            "type": "user",
            "session_id": "tty",
            "message": {"role": "user", "content": "Please open a page"},
        },
    ]
    # A background job whose worker retired has no socket, and resuming it wakes it.
    assert "retired" in send("claude-code", "job")[1]["sent"]
    assert runs(bin_dir, "claude")[-1]["argv"] == [
        *("--bg", "--resume", "job", "--", "Please open a page")
    ]

    fake(bin_dir, "codex", "")
    assert send("codex", "chat-1")[0] == 0
    assert runs(bin_dir, "codex")[-1]["argv"] == [
        *("queue", "--thread", "chat-1", "--message=Please open a page")
    ]

    fake(bin_dir, "agy", "")
    AntigravityLists.answers = {
        "ListConversations": {"conversations": []},
        "GetConversation": {"conversation": {}},
    }
    AntigravityLists.calls = []
    with running_http_server(
        ThreadingHTTPServer(("127.0.0.1", 0), AntigravityLists)
    ) as server:
        antigravity_app(tmp_path / "home", server.server_address[1])
        assert send("antigravity", "conversation-1")[0] == 0
        # `send-message` takes a conversation the app doesn't have without a word.
        code, refused = send("antigravity", "gone")
        assert code == 1 and "no conversation gone" in refused["error"]
    [sent] = runs(bin_dir, "agy")
    assert sent["argv"] == [
        *("agentapi", "send-message", "--title=Fleet", "--", "conversation-1"),
        "Please open a page",
    ]
    assert sent["env"]["ANTIGRAVITY_LS_ADDRESS"].endswith(
        f":{server.server_address[1]}"
    )
    assert sent["env"]["ANTIGRAVITY_CSRF_TOKEN"] == "token"

    for harness, session, text, error in (
        ("codex", "chat-1", " ", "is empty"),
        ("cursor", "c", "hi", "can't message a session of cursor"),
        ("claude-code", "gone", "hi", "lists no running session gone"),
    ):
        code, refused = send(harness, session, text)
        assert code == 1 and error in refused["error"]


def test_antigravity_s_token_reaches_no_error(tmp_path: Path, bin_dir) -> None:
    """The app's answers and `agy` may repeat the token they were given."""
    secret = "csrf-5e1f"
    fake(
        bin_dir, "agy", "sys.exit('refused ' + os.environ['ANTIGRAVITY_CSRF_TOKEN'])\n"
    )

    class Repeats(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            answer = json.dumps(dict(self.headers)).encode()
            self.send_response(403 if body.get("conversationId") == "closed" else 200)
            self.end_headers()
            self.wfile.write(answer)

        def log_message(self, format, *args):
            pass

    with running_http_server(ThreadingHTTPServer(("127.0.0.1", 0), Repeats)) as server:
        antigravity_app(tmp_path / "home", server.server_address[1], secret)
        said = [
            sessions(bin_dir, "send", "antigravity", session, stdin="hi")
            for session in ("closed", "open")
        ]
        request = {"prompt": PROMPT, "repo": str(tmp_path), "harness": "antigravity"}
        said.append(launch(bin_dir, request))
    assert [code for code, _ in said] == [1, 1, 1]
    errors = [result["error"] for _, result in said]
    assert all("[token]" in error and secret not in error for error in errors), errors
