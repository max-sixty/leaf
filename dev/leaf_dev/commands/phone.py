"""Start a simulated iPhone that an agent can look at and touch.

\b
    uv run leaf-dev phone
    ssh -F .tmp/phone/ssh iphone 'agent-device open http://127.0.0.1:8500/'

\b
Playwright's phone viewport has no on-screen keyboard, no touch scrolling and none of
Safari's own bars, so use this for a fault that needs one of them. The phone runs on one
of a few Macs that GitHub rents out (`.github/workflows/phone.yaml`), so start one when
you have something to try, and end it when you are done. It takes some ten minutes to
start, and ends by itself five minutes after your last connection, or after an hour.

\b
Every command runs on that Mac over the SSH file this writes:

\b
- **The phone**: `agent-device open URL`, then `wait text "…"`, `find "…"`, which taps
  the part whose label holds those words, `type "…"` and `screenshot x.png`.
  `snapshot -i` lists what is on screen. With the keyboard up, scroll with
  `gesture pan X Y DX DY MS`. `agent-device help workflow` says the rest.
- **Leaf**: a clone of `main` in `leaf/`, where `git fetch origin BRANCH` brings a
  pushed branch and `uv run leaf-dev preview` serves an example or an `.html` file. The
  phone reaches the Mac at 127.0.0.1. Start a server as `(trap "" HUP; exec COMMAND)
  > log 2>&1 < /dev/null &`, so that it outlives the SSH command.
- **Files**: `scp -F .tmp/phone/ssh iphone:x.png .`

\b
The Mac is a stranger's machine. Put only examples and pages made for the trial on it,
never a page of the user's, a transcript or an address that holds a token.
"""

import json
import shutil
import subprocess
import time

import click

from leaf_dev import ROOT

REPO = "max-sixty/leaf"
DOOR = ROOT / ".tmp" / "phone"
SSH = """\
Host iphone
  HostName {host}
  User runner
  IdentityFile {door}/key
  IdentitiesOnly yes
  IdentityAgent none
  UserKnownHostsFile {door}/known_hosts
  GlobalKnownHostsFile /dev/null
  StrictHostKeyChecking yes
  ProxyCommand cloudflared access tcp --hostname %h
  ControlMaster auto
  ControlPath /tmp/leaf-phone-%C
  ControlPersist 10m
  ServerAliveInterval 15
"""


def gh(*args: str, check: bool = True) -> str:
    return subprocess.run(
        ["gh", *args, "--repo", REPO], check=check, stdout=subprocess.PIPE, text=True
    ).stdout


def run_named(name: str) -> dict:
    """The run a dispatch started, which `gh workflow run` doesn't name."""
    while True:
        listed = gh(
            "run", "list", "--workflow", "phone.yaml", "--limit", "20",
            "--json", "databaseId,displayTitle,url",
        )  # fmt: skip
        for run in json.loads(listed):
            if run["displayTitle"] == name:
                return run
        time.sleep(3)


@click.command(help=__doc__)
def phone():
    if not shutil.which("cloudflared"):
        raise click.ClickException("needs cloudflared: brew install cloudflared")
    shutil.rmtree(DOOR, ignore_errors=True)
    DOOR.mkdir(parents=True)
    subprocess.run(
        ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", DOOR / "key"],
        check=True,
    )
    key = (DOOR / "key.pub").read_text().strip()
    gh("workflow", "run", "phone.yaml", "--field", f"key={key}")
    run = run_named(f"phone {key}")
    number = str(run["databaseId"])
    click.echo(f"starting: {run['url']}\nto end it: gh run cancel {number} -R {REPO}")
    while not (DOOR / "known_hosts").exists():
        time.sleep(15)
        if json.loads(gh("run", "view", number, "--json", "status"))["status"] == (
            "completed"
        ):
            raise click.ClickException(f"the run ended first: {run['url']}")
        subprocess.run(
            ["gh", "run", "download", number, "-R", REPO, "-n", "door", "-D", DOOR],
            stderr=subprocess.DEVNULL,
        )
    host = (DOOR / "known_hosts").read_text().split()[0]
    (DOOR / "ssh").write_text(SSH.format(host=host, door=DOOR))
    click.echo(f"ready: ssh -F {DOOR / 'ssh'} iphone 'agent-device help workflow'")
