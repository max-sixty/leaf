# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Start an agent session for a launch request from Fleet's New session dialog.

Run as `leaf package run fleet launch.py PAGE`, where PAGE is the Fleet page's
directory, with one JSON request on stdin:

    {"prompt": "Fix the flaky bench test", "repo": "~/workspace/worktrunk",
     "harness": "claude-code", "branch": "fix-bench-flake", "model": null}

`prompt`, `repo` and `harness` (`claude-code`, `codex` or `antigravity`) are required;
`branch` and `model` may be null or absent. It prints one JSON result on stdout: once
the harness holds the session, `{"ok": true, "harness", "session_id", "cwd"}`, where
`session_id` is the harness's handle for it (Claude Code's background job id, Codex's
chat id, Antigravity's conversation id) and `cwd` the directory it starts in; otherwise
`{"ok": false, "harness", "error"}`, exiting 1. No field reaches a shell: each goes to
its program as one argument or as JSON.

An image the user pasted into the dialog reaches the prompt as a Markdown image of the
Fleet page's media, `![…](/media/<name>)`. The session starts in another directory, where
that path names no file, so the launcher replaces it with the file's path under PAGE
(`page_media`). A launch naming an image that PAGE's `media/` lacks is refused.

Without `branch`, the session starts in `repo`, a directory. With one, `repo` is a git
repository and the session starts in that branch's own worktree: `wt switch` makes it
where Worktrunk is on `PATH`, running the repository's own worktree hooks, and
`git worktree add` makes it beside the repository otherwise. An existing branch gets
its worktree; a new one branches from the default branch (`wt`) or the repository's
checkout (`git`). Every harness starts where the request says, so Claude Code makes
no worktree of its own (`CLAUDE_BG_ISOLATION`).

The session must not take itself for the session that ran this script. A harness puts
its session's identity and runtime in the environment of every command it runs, and a
harness started with them reads itself as that session or its child, and so would Leaf
in it (`IDENTITY_VARIABLES` in Leaf's `harness.py`). So every program this script runs
gets the caller's environment less those variables and less the caller's plugin
directories on `PATH`, since a harness adds a session's own plugin directory only where
`PATH` lacks it, and the caller's copy, perhaps an older one, would run in its place
(`launch_environment`). Configuration and credentials pass through.

Each harness is started where it keeps sessions the user can open later:

- **Claude Code**: `claude --bg`, a background job, which `claude agents` lists.
- **Codex**: a chat in the Codex app on macOS. The app's own `codex app-server` stages
  the chat in the starting directory and lets it go; `open -g` has the app resume it,
  which shows it in the app's window, and `codex queue` hands it the prompt.
- **Antigravity**: a conversation in the Antigravity app, which the app's language
  server creates (`ConversationService/CreateConversation`). It opens in the
  repository's Antigravity project, so a session in a worktree is told its directory
  in the prompt.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import IO, cast

HARNESSES = ("claude-code", "codex", "antigravity")

# What a harness sets for its session's commands. Prefixes name families whose members
# change between releases.
CALLER_PREFIXES = (
    "CLAUDE_CODE_SESSION_",
    "CLAUDE_CODE_MESSAGING_",
    "CLAUDE_CODE_CHILD_",
    "CLAUDE_BG_",
    "CODEX_APP_",
    "CODEX_COMPANION_",
    "CODEX_INTERNAL_",
    "CODEX_SESSION_",
    "CODEX_THREAD_",
    "CODEX_TASK_",
    "ANTIGRAVITY_",
    # The caller's terminal, which a worktree hook would otherwise act on: the
    # session starts in none.
    "ZELLIJ",
    "TMUX",
)
CALLER_NAMES = frozenset(
    {
        "AI_AGENT",
        "CLAUDECODE",
        "CLAUDE_CODE_AGENT",
        "CLAUDE_CODE_ENTRYPOINT",
        "CLAUDE_CODE_EXECPATH",
        "CLAUDE_CODE_HOST_SESSION_ID",
        "CLAUDE_EFFORT",
        "CLAUDE_JOB_DIR",
        "CLAUDE_PID",
        "CLAUDE_PLUGIN_DATA",
        "CLAUDE_PLUGIN_ROOT",
        "CODEX_PERMISSION_PROFILE",
        "LEAF_AGENT",
        "LEAF_PI_PID",
        "LEAF_SESSION_ID",
        "PI_SESSION_ID",
        "TRACEPARENT",
        "TRACESTATE",
    }
)
# Claude Code's plugin cache and Antigravity's plugin directory.
CALLER_PLUGIN_BIN = re.compile(
    r"/plugins/cache/[^/]+/[^/]+/[^/]+/bin/?$|/\.gemini/config/plugins/[^/]+/bin/?$"
)

CODEX_APP = Path("/Applications/ChatGPT.app")
CODEX_BINARY = (
    CODEX_APP / "Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"
)
ANTIGRAVITY_DAEMON = Path.home() / ".gemini" / "antigravity" / "daemon"
ANTIGRAVITY_PROJECTS = Path.home() / ".gemini" / "config" / "projects"
# Antigravity starts a conversation that names no model on its fastest one.
ANTIGRAVITY_MODEL = "pro"
LOOPBACK_TIMEOUT = 30
# An image pasted into the prompt, as Leaf's text box writes it: a Markdown image of
# page media, which Leaf names by the digest of its bytes.
PASTED_IMAGE = re.compile(r"\]\(/media/([0-9a-f]{16}\.[a-z0-9]+)\)")


class HarnessError(Exception):
    """A step a harness didn't take, in words for the user."""


# Where each harness names the session a command runs in.
OWN_SESSION = (
    "LEAF_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID",
    "CODEX_THREAD_ID",
    "ANTIGRAVITY_CONVERSATION_ID",
)


def own_sessions() -> set[str]:
    """The session running this script, by each name its harness gives it."""
    return {os.environ[name] for name in OWN_SESSION if os.environ.get(name)}


def launch_environment(environ: dict[str, str]) -> dict[str, str]:
    """`environ` less the caller session's identity, runtime and plugin directories."""
    env = {
        name: value
        for name, value in environ.items()
        if name not in CALLER_NAMES and not name.startswith(CALLER_PREFIXES)
    }
    if "PATH" in env:
        env["PATH"] = os.pathsep.join(
            entry
            for entry in env["PATH"].split(os.pathsep)
            if entry and not CALLER_PLUGIN_BIN.search(entry)
        )
    return env


def run(argv: list[str], env: dict[str, str], cwd: Path | None = None):
    try:
        return subprocess.run(
            argv,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
        )
    except FileNotFoundError as error:
        raise HarnessError(f"`{argv[0]}` is not installed on this machine") from error
    except ValueError as error:
        raise HarnessError(f"`{argv[0]}` can't take these words: {error}") from error


def failure(step: str, result: subprocess.CompletedProcess) -> HarnessError:
    detail = (result.stderr or result.stdout).strip() or f"exit {result.returncode}"
    return HarnessError(f"{step} failed: {detail}")


def git(repo: Path, *args: str, env: dict[str, str]):
    return run(["git", "-C", str(repo), *args], env)


def worktree(repo: Path, branch: str, env: dict[str, str]) -> Path:
    """The worktree `branch` has in `repo`'s repository, made if it has none."""
    listed = git(repo, "worktree", "list", "--porcelain", env=env)
    if listed.returncode:
        raise HarnessError(f"{repo} is not a git repository")
    if run(["git", "check-ref-format", "--branch", branch], env).returncode:
        raise HarnessError(f"{branch!r} is not a valid branch name")
    exists = not git(
        repo, "show-ref", "--verify", "--quiet", f"refs/heads/{branch}", env=env
    ).returncode
    if wt := shutil.which("wt", path=env.get("PATH")):
        switch = [
            wt,
            "-C",
            str(repo),
            "switch",
            *([] if exists else ["--create"]),
            branch,
        ]
        result = run([*switch, "--no-cd", "--format=json"], env)
        if result.returncode:
            raise failure("wt switch", result)
        return Path(json.loads(result.stdout)["path"])
    # Each worktree's block, the repository's main checkout first.
    blocks = [block.splitlines() for block in listed.stdout.strip().split("\n\n")]
    for lines in blocks:
        if f"branch refs/heads/{branch}" in lines:
            return Path(lines[0].removeprefix("worktree "))
    main = Path(blocks[0][0].removeprefix("worktree "))
    path = main.parent / f"{main.name}.{branch.replace('/', '-')}"
    added = git(
        main,
        "worktree",
        "add",
        *([str(path), branch] if exists else ["-b", branch, str(path)]),
        env=env,
    )
    if added.returncode:
        raise failure("git worktree add", added)
    return path


def start_claude_code(
    cwd: Path, prompt: str, model: str | None, env: dict[str, str]
) -> str | None:
    argv = ["claude", "--bg", *(["--model", model] if model else []), "--", prompt]
    # A background job would otherwise move into a worktree of its own wherever its
    # directory isn't one Claude Code made.
    result = run(argv, {**env, "CLAUDE_BG_ISOLATION": "none"}, cwd)
    if result.returncode:
        raise failure("claude --bg", result)
    # It prints the commands that reach the job, each naming the job's id.
    found = re.search(r"\bclaude attach (\S+)", result.stdout)
    return found[1] if found else None


def leaf_pages() -> list[dict]:
    """The pages `leaf page list` lists, as the Leaf running this script reads them."""
    listed = run([os.environ["LEAF_BIN"], "page", "list"], dict(os.environ))
    if listed.returncode:
        raise failure("leaf page list", listed)
    return json.loads(listed.stdout)["pages"]


def claude_agents(env: dict[str, str], *flags: str) -> list[dict]:
    """The sessions `claude agents --json` lists: each running interactive or background
    session, and with `--all` each background one that completed too."""
    listed = run(["claude", "agents", "--json", *flags], env)
    if listed.returncode:
        raise failure("claude agents", listed)
    return json.loads(listed.stdout)


class CodexAppServer:
    """The Codex app's own App Server, run for a few requests: staging a chat without
    starting a turn, or archiving one (`end.py`)."""

    def __init__(self, cwd: Path, env: dict[str, str]):
        if not CODEX_BINARY.is_file():
            raise HarnessError(f"Codex sessions need the Codex app at {CODEX_APP}")
        self.process = subprocess.Popen(
            [str(CODEX_BINARY), "app-server"],
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        # Both are pipes, as asked.
        self.input = cast(IO[str], self.process.stdin)
        self.output = cast(IO[str], self.process.stdout)
        self.sequence = 0

    def send(self, message: dict) -> None:
        self.input.write(json.dumps(message) + "\n")
        self.input.flush()

    def initialize(self) -> None:
        """The handshake each connection to an App Server opens with."""
        self.request(
            "initialize",
            {
                "clientInfo": {"name": "leaf_fleet", "version": "1"},
                "capabilities": {"experimentalApi": True},
            },
        )
        self.send({"method": "initialized"})

    def request(self, method: str, params: dict) -> dict:
        self.sequence += 1
        self.send({"id": self.sequence, "method": method, "params": params})
        for line in self.output:
            message = json.loads(line)
            if message.get("id") == self.sequence:
                if "error" in message:
                    error = message["error"]["message"]
                    raise HarnessError(f"Codex {method} failed: {error}")
                return message["result"]
        raise HarnessError(f"Codex's app server exited during {method}")

    def close(self) -> int:
        self.input.close()
        status = self.process.wait()
        self.output.close()
        return status


def start_codex(cwd: Path, prompt: str, model: str | None, env: dict[str, str]) -> str:
    server = CodexAppServer(cwd, env)
    try:
        server.initialize()
        # The app starts the chat's first turn on the model the chat saved.
        params = {
            "cwd": str(cwd),
            "ephemeral": False,
            **({"model": model} if model else {}),
        }
        thread = server.request("thread/start", params)["thread"]
        # A started thread keeps no history the app can resume until it holds an item.
        server.request(
            "thread/inject_items",
            {
                "threadId": thread["id"],
                "items": [
                    {
                        "type": "message",
                        "role": "developer",
                        "content": [
                            {
                                "type": "input_text",
                                "text": "This chat was started from Leaf's Fleet. "
                                "The first user message carries its request.",
                            }
                        ],
                    }
                ],
            },
        )
    finally:
        # An error the staging raised says more than the exit it led to.
        status = server.close()
    if status:
        raise HarnessError(f"Codex's app server exited with status {status}")
    url = f"codex://threads/{thread['id']}"
    for step, argv in (
        (
            "Opening the chat in the Codex app",
            ["open", "-g", "-a", str(CODEX_APP), url],
        ),
        (
            "codex queue",
            [
                str(CODEX_BINARY),
                "queue",
                "--thread",
                thread["id"],
                f"--message={prompt}",
            ],
        ),
    ):
        result = run(argv, env, cwd)
        if result.returncode:
            raise HarnessError(f"{failure(step, result)}; the chat is {url}")
    return thread["id"]


def antigravity_endpoint() -> tuple[str, str]:
    """The address and token of a live Antigravity language server: the calling
    conversation's own, then each the app lists in its daemon directory."""
    candidates = []
    if (address := os.environ.get("ANTIGRAVITY_LS_ADDRESS")) and (
        token := os.environ.get("ANTIGRAVITY_CSRF_TOKEN")
    ):
        candidates.append((address, token))
    for hub in sorted(ANTIGRAVITY_DAEMON.glob("hub_*.json")):
        try:
            data = json.loads(hub.read_text(encoding="utf-8"))
            candidates.append(
                (f"127.0.0.1:{int(data['httpPort'])}", str(data["csrfToken"]))
            )
        except (OSError, ValueError, KeyError, TypeError):
            continue
    for endpoint in candidates:
        try:
            antigravity_call(endpoint, "ListConversations", {"pageSize": 1})
        except (urllib.error.URLError, OSError, ValueError):
            continue
        return endpoint
    raise HarnessError("Antigravity sessions need the Antigravity app running")


def antigravity_call(endpoint: tuple[str, str], method: str, payload: dict) -> dict:
    address, token = endpoint
    request = urllib.request.Request(
        f"http://{address}/product.v1.ConversationService/{method}",
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": token,
        },
    )
    # Loopback traffic never goes through a proxy.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=LOOPBACK_TIMEOUT) as response:
        return json.loads(response.read())


def antigravity_folders() -> dict[str, list[Path]]:
    """The folders the Antigravity app's conversations open in, by the id of what they
    open in: each project's folders, git folders or plain ones, and each of its
    environments' worktree. Project and environment ids are UUIDs alike."""
    folders: dict[str, list[Path]] = {}
    for path in sorted(ANTIGRAVITY_PROJECTS.glob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            places = [
                (data["id"], resource.get("gitFolder", resource)["folderUri"])
                for resource in data["projectResources"]["resources"]
            ] + [
                (item["id"], item["resources"]["resources"][0]["folderUri"])
                for item in (data.get("environments") or {}).get("environments", [])
            ]
        except (OSError, ValueError, KeyError, TypeError, IndexError):
            continue
        for place, uri in places:
            parsed = urllib.parse.urlparse(uri)
            if parsed.scheme == "file":
                folder = Path(urllib.parse.unquote(parsed.path)).resolve()
                folders.setdefault(place, []).append(folder)
    return folders


def antigravity_project(main: Path) -> str | None:
    """The Antigravity project one of whose folders is the repository's main worktree."""
    return next(
        (place for place, folders in antigravity_folders().items() if main in folders),
        None,
    )


def start_antigravity(
    cwd: Path, prompt: str, model: str | None, env: dict[str, str]
) -> str:
    endpoint = antigravity_endpoint()
    listed = git(cwd, "worktree", "list", "--porcelain", env=env).stdout
    main = (
        Path(listed.splitlines()[0].removeprefix("worktree ")).resolve()
        if listed
        else cwd.resolve()
    )
    project = antigravity_project(main)
    if not project or cwd.resolve() != main:
        # The conversation opens in its project, not in a directory of its own.
        prompt = (
            f"Work in `{cwd}`: this conversation doesn't open there, so run every "
            f"command and edit every file there (`git -C`).\n\n{prompt}"
        )
    payload = {"prompt": [{"text": prompt}], "model": model or ANTIGRAVITY_MODEL}
    if project:
        payload["projectId"] = project
    try:
        created = antigravity_call(endpoint, "CreateConversation", payload)
    except (urllib.error.URLError, OSError, ValueError) as error:
        raise HarnessError(
            f"Antigravity's CreateConversation failed: {error}"
        ) from error
    conversation = (created.get("conversation") or {}).get("id")
    if not conversation:
        raise HarnessError(
            f"Antigravity created no conversation: {json.dumps(created)}"
        )
    return conversation


def page_media(prompt: str, page: Path) -> str:
    """`prompt` with each image pasted into it linked by its file's path in `page`."""

    def located(image: re.Match[str]) -> str:
        path = page / "media" / image[1]
        if not path.is_file():
            raise HarnessError(f"the prompt's image {image[1]} is not in {path.parent}")
        return f"]({path})"

    return PASTED_IMAGE.sub(located, prompt)


def text_field(request: dict, name: str) -> str | None:
    value = request.get(name)
    if value is None:
        return None
    if not isinstance(value, str):
        raise HarnessError(f"`{name}` must be a string")
    return value.strip() or None


def launch_session(request: object, page: Path) -> dict:
    if not isinstance(request, dict):
        raise HarnessError("the request must be a JSON object")
    harness = text_field(request, "harness")
    if harness not in HARNESSES:
        raise HarnessError(f"`harness` must be one of {', '.join(HARNESSES)}")
    prompt = text_field(request, "prompt")
    repo = text_field(request, "repo")
    if not prompt or not repo:
        raise HarnessError("`prompt` and `repo` are required")
    prompt = page_media(prompt, page)
    branch, model = text_field(request, "branch"), text_field(request, "model")
    env = launch_environment(dict(os.environ))
    try:
        cwd = Path(repo).expanduser().resolve()
    except (RuntimeError, ValueError, OSError) as error:
        raise HarnessError(f"{repo!r} is not a path: {error}") from error
    if not cwd.is_dir():
        raise HarnessError(f"{cwd} is not a directory")
    if branch:
        cwd = worktree(cwd, branch, env)
    start = {"claude-code": start_claude_code, "codex": start_codex}.get(
        harness, start_antigravity
    )
    session = start(cwd, prompt, model, env)
    return {"ok": True, "harness": harness, "session_id": session, "cwd": str(cwd)}


def main() -> int:
    try:
        request = json.loads(sys.stdin.read())
    except ValueError as error:
        request, result = (
            None,
            {"ok": False, "error": f"the request is not JSON: {error}"},
        )
    else:
        try:
            if len(sys.argv) != 2:
                raise HarnessError(
                    "run it as `launch.py PAGE`, PAGE Fleet's page directory"
                )
            result = launch_session(request, Path(sys.argv[1]).expanduser().resolve())
        except HarnessError as error:
            result = {"ok": False, "error": str(error)}
    harness = request.get("harness") if isinstance(request, dict) else None
    print(json.dumps({"ok": result["ok"], "harness": harness, **result}))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
