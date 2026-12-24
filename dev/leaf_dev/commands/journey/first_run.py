"""A new user's first run of this checkout, on a machine with nothing of Leaf's on it:
from installing the plugin to a comment answered.

    uv run leaf-dev journey first-run

The machine is a Debian 12 container with git, curl and an ordinary user. That user
installs Claude Code, then the plugin as `README.md` says to, with git reading
`max-sixty/leaf` from this checkout's HEAD commit. They have no uv, so Leaf's first
command refuses, and they get uv by running the command the refusal prints. The agent
then starts a page and ends its turn, the user comments on the page, the comment wakes
the session, Leaf's prompt hook hands it over, and the agent's reply reaches the page.

Each step prints its name and its seconds. When one fails, the command it ran and all
that printed come before the error.

Leaf and its installation are real. This module plays the rest: it runs the agent's
commands, runs Leaf's hooks as Claude Code would, and is the user's browser over HTTP.
So a pass doesn't show that Claude Code runs those hooks, that a model does what the
delivery asks, or that a browser draws the page; `journey run claude-code --browser`
does.

It needs Docker on Linux, since the container shares the host's network for the user
to reach the loopback address Leaf serves on, and the internet, since everything a new
user downloads is downloaded.
"""

import json
import re
import subprocess
import time
from collections.abc import Generator
from contextlib import contextmanager

import click

from leaf_dev import ROOT
from leaf_dev.serving import PageClient

PAGE = b"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>First page</title></head>
<body><main><h1>First page</h1><section id="plan"><h2>The plan</h2>
<p>Move the bakery to the corner shop in May.</p></section></main></body></html>
"""
COMMENT = "Why May?"
ANSWER = "The corner shop's lease starts then."


class Machine:
    """The new user's machine, and the Claude Code session whose commands run on it."""

    def __init__(self, container: str) -> None:
        self.container = container
        self.last = ""  # The last step's command and all it printed.
        # As Claude Code's own process has it from its start to its end: what is
        # installed meanwhile doesn't join its PATH.
        self.environment = {"PATH": "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"}

    def start(self, command: str, user: str = "new") -> subprocess.Popen[bytes]:
        self.last = f"$ {command}\n"
        environment = [f"--env={name}={is_}" for name, is_ in self.environment.items()]
        shell = ["bash", "-o", "pipefail", "-c", f"cd ~{user}; {command}"]
        return subprocess.Popen(
            ["docker", "exec", "--interactive", f"--user={user}", *environment]
            + [self.container, *shell],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
        )

    def end(self, process: subprocess.Popen[bytes], given: bytes, exits: int) -> str:
        """All `process` printed once it was given its input and exited."""
        printed = process.communicate(given)[0].decode()
        self.last += f"{printed}[exit {process.returncode}]"
        assert process.returncode == exits, f"exit {process.returncode}, not {exits}"
        return printed

    def run(self, step: str, command: str, given: bytes = b"", exits: int = 0) -> str:
        with timed(step):
            return self.end(self.start(command), given, exits)


@contextmanager
def timed(step: str) -> Generator[None]:
    click.echo(step)
    began = time.monotonic()
    yield
    click.echo(f"  {time.monotonic() - began:.1f} s")


@contextmanager
def bare_machine() -> Generator[Machine]:
    """A Debian 12 container with git, curl and an ordinary user, `new`."""
    with timed("A bare machine"):
        container = subprocess.check_output(
            ["docker", "run", "--detach", "--rm", "--init", "--network=host"]
            + ["debian:12", "sleep", "infinity"],
            text=True,
        ).strip()
    machine = Machine(container)
    try:
        with timed("Debian's git, curl and unzip"):
            install = machine.start(
                "useradd --create-home new && apt-get update -qq && apt-get install -y"
                " -qq --no-install-recommends ca-certificates curl git unzip",
                user="root",
            )
            machine.end(install, b"", 0)
        yield machine
    except Exception:
        click.echo(machine.last)
        raise
    finally:
        subprocess.run(
            ["docker", "rm", "--force", container], stdout=subprocess.PIPE, check=False
        )


def installed(machine: Machine) -> str:
    """Install Claude Code, and the plugin from this checkout; the plugin's directory."""
    commit = machine.run(
        "This checkout, as max-sixty/leaf",
        "mkdir leaf && cd leaf && tar -x && git init -q -b main && git add -Af"
        " && git -c user.name=new -c user.email=new@localhost commit -qm checkout"
        ' && git config --global "url.file://$PWD.insteadOf"'
        " https://github.com/max-sixty/leaf.git && git rev-parse HEAD",
        subprocess.check_output(["git", "-C", str(ROOT), "archive", "HEAD"]),
    )
    machine.run("Claude Code", "curl -fsSL https://claude.ai/install.sh | bash")
    machine.run(
        "The plugin",
        "~/.local/bin/claude plugin install leaf --marketplace max-sixty/leaf",
    )
    listed = json.loads(
        machine.run("The plugin's directory", "~/.local/bin/claude plugin list --json")
    )
    [plugin] = [plugin for plugin in listed if plugin["id"] == "leaf@leaf"]
    assert commit.startswith(plugin["version"]), "the plugin isn't this checkout's"
    return plugin["installPath"]


@click.command("first-run")
def first_run() -> None:
    """Install this checkout's HEAD commit on a bare Debian 12 container as a new user
    does, and follow one comment to its answer. Needs Docker, on Linux."""
    with bare_machine() as machine:
        plugin = installed(machine)
        session = "sleep infinity >/dev/null 2>&1 & echo $!"
        process = machine.run("A session's process", session).strip()
        machine.environment |= {
            "PATH": f"{machine.environment['PATH']}:{plugin}/bin",
            "CLAUDE_PLUGIN_ROOT": plugin,
            "CLAUDE_CODE_SESSION_ID": "first-run",
            "CLAUDE_PID": process,
            # As Leaf's hooks module says that it delivers here (`hooks/claude-code.ts`).
            "LEAF_DELIVERS": process,
        }

        refusal = machine.run("Leaf without uv and bun", "leaf page list", exits=127)
        remedy = re.search(r"curl .+", refusal)
        assert remedy, "Leaf names no command that installs uv and bun"
        machine.run("The command it names", remedy[0])

        machine.run("Leaf's first command", "leaf page init first-page")
        machine.run("The page's source", "cat >first-page/index.html", PAGE)
        served = machine.run("The page's server", "leaf server start first-page")
        user = PageClient(json.loads(served)["url"])

        def payload(event: str) -> bytes:
            hooked = {"hook_event_name": event, "session_id": "first-run"}
            return json.dumps(hooked).encode()

        hook = "leaf hook --harness claude-code --if-claimed"
        machine.run("The agent's turn ends", hook, payload("Stop"))
        registered = machine.run("The wake's hook", f"cat {plugin}/hooks/hooks.json")
        [stop] = json.loads(registered)["hooks"]["Stop"][0]["hooks"]
        with timed("The user's comment, and the wake"):
            watch = machine.start(stop["command"])
            comment = {
                "kind": "comment",
                "text": COMMENT,
                "anchor": {"element": "plan"},
            }
            user.post({**comment, "attempt": "first-run-comment"})
            wake = machine.end(watch, payload("Stop"), exits=2)
            assert COMMENT in wake, "the wake doesn't quote the comment"

        handed = machine.run(
            "The comment's delivery", hook, payload("UserPromptSubmit")
        )
        context = json.loads(handed)["hookSpecificOutput"]["additionalContext"]
        [_, delivery, _] = re.split(r"^```(?:json)?$", context, flags=re.MULTILINE)
        [event] = json.loads(delivery)["batches"][0]["events"]
        assert event["text"] == COMMENT, "the delivery isn't the comment"
        machine.run(
            "The agent's answer",
            f"leaf thread reply {event['answer']['ref']} --done",
            ANSWER.encode(),
        )
        with timed("The answer on the user's page"):
            assert ANSWER in json.dumps(user.state()), "the page doesn't show it"
