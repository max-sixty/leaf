"""Start a simulated iPhone that an agent can look at and touch.

\b
    uv run leaf-dev phone [27.2]
    ssh -F .tmp/phone/ssh iphone 'agent-device open https://leaf.page/'

\b
Playwright's phone viewport has no on-screen keyboard, no touch scrolling and none of
Safari's own bars, so use this for a fault that needs one of them. The phone runs on one
of a few Macs that GitHub rents out (`.github/workflows/phone.yaml`), so start one when
you have something to try, and end it when you are done. It takes some 25 minutes to
start, and ends by itself five minutes after your last command, or after an hour.

\b
From iOS 27.3, which this starts, Safari shortens the page's window for its keyboard.
Before that it draws the keyboard over the page. So try a change that the keyboard
bears on in 27.2 too.

\b
Every command runs on that Mac over the SSH file this writes:

\b
- **The phone**: `agent-device open URL`, then `wait text "…"`, `find "…"`, which taps
  the part whose label holds those words, `type "…"` and `screenshot x.png`.
  `snapshot -i` lists what is on screen. Scroll with a finger, as in `gesture pan 200
  300 0 -180 300`. To paste a picture, hold one on a page (`press X Y --hold-ms 1200`),
  `find Copy`, then `press X Y --double-tap` a word in the text box and `find Paste
  --first`. `agent-device help workflow` says the rest. Each command takes some seconds,
  so join several with `;` in one SSH command.
- **Leaf**: a clone of `main` in `leaf/`, so start with `cd leaf`. For a pushed branch,
  `git fetch origin BRANCH && git checkout FETCH_HEAD`. `(trap "" HUP; exec uv run
  leaf-dev preview EXAMPLE) > ~/preview 2>&1 < /dev/null &` serves an example, or an
  `.html` file with `--source`, past the end of the SSH command. Open the address it
  prints on the phone.
- **Files**: `scp -F .tmp/phone/ssh iphone:x.png .`

\b
The Mac is a stranger's machine. Put only examples and pages made for the trial on it,
never a page of the user's, a transcript or an address that lets someone into one.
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
  ServerAliveInterval 15
  ProxyCommand cloudflared access tcp --hostname %h
"""


@click.command(help=__doc__)
@click.argument("ios", type=click.Choice(["27.2", "27.3"]), default="27.3")
def phone(ios: str):
    if not shutil.which("cloudflared"):
        raise click.ClickException("needs cloudflared: brew install cloudflared")
    shutil.rmtree(DOOR, ignore_errors=True)
    DOOR.mkdir(parents=True)
    subprocess.run(
        ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "", "-f", DOOR / "key"],
        check=True,
    )
    key = (DOOR / "key.pub").read_text().strip()
    dispatch = [
        "gh",
        "api",
        f"repos/{REPO}/actions/workflows/phone.yaml/dispatches",
        "--raw-field=ref=main",
        f"--raw-field=inputs[key]={key}",
        f"--raw-field=inputs[ios]={ios}",
        "--field=return_run_details=true",
    ]
    run = json.loads(subprocess.check_output(dispatch))
    number = str(run["workflow_run_id"])
    click.echo(
        f"starting: {run['html_url']}\nto end it: gh run cancel {number} -R {REPO}"
    )
    ssh = ["ssh", "-F", DOOR / "ssh", "iphone"]
    download = ["gh", "run", "download", number, "-R", REPO, "-n", "door", "-D", DOOR]
    watch = ["gh", "run", "view", number, "-R", REPO, "--json=status", "--jq=.status"]
    # A Mac can be an hour coming, and every session here shares one hourly allowance of
    # GitHub requests. So ask once a minute, and go on waiting where GitHub gives no answer.
    while subprocess.run([*ssh, "true"], stderr=subprocess.DEVNULL).returncode:
        time.sleep(60)
        if subprocess.run(watch, capture_output=True).stdout.strip() == b"completed":
            raise click.ClickException(f"the run ended first: {run['html_url']}")
        if not subprocess.run(download, stderr=subprocess.DEVNULL).returncode:
            host = (DOOR / "known_hosts").read_text().split()[0]
            (DOOR / "ssh").write_text(SSH.format(host=host, door=DOOR))
    click.echo(f"ready: ssh -F {DOOR / 'ssh'} iphone 'agent-device help workflow'")
