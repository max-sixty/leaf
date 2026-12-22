# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Initialize (when absent) and persistently serve a Fleet page on this machine, with
an agent session holding it.

Run through `leaf package run fleet start.py [--port PORT] [--host NAME] [--page DIR]
[--harness HARNESS]`. Prints `leaf server start`'s JSON output (including the keyed
URL) with an `agent` field added, and exits nonzero where the server or the agent
didn't start.

Fleet always has an agent behind it, which answers what the user does there, such as a
launch from its New session dialog, so a Fleet no live session holds is a fault the
page shows. Once the page serves, a live session holding it is left as it is, and
where none does, `launch.py` starts a session of `--harness` to claim it: Claude Code
by default, the one harness that starts a session in the background without taking
over an app's window. It starts in this command's working directory, one the user
already works in, since Claude Code refuses to start a background session in a
directory the user hasn't trusted. `agent` names the session already holding the page
(`held_by`), or is `launch.py`'s result for the one started.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

AGENT_PROMPT = """\
You are the agent behind Fleet, the Leaf page at `{page}`, which lists this machine's \
live Leaf pages. Using the leaf skill, take the page over as its "Resuming a \
persistent or foreign page" says, read Fleet's own instructions in `{instructions}`, \
and answer what the user does on the page as both say. Leaf wakes you with each input, \
so end your turn once the page is yours.
"""
INSTRUCTIONS = Path(__file__).resolve().parent.parent / "instructions" / "author.md"

STUB_HTML = """\
<!doctype html>
<html lang="en" class="fleet-page">
  <head>
    <meta charset="utf-8" />
    <title>Fleet</title>
    <meta name="description" content="Live Leaf pages on this machine." />
    <style>
      main.layout-workspace {
        --lf-full-height: 1;
        display: flex;
        flex-direction: column;
        block-size: var(--lf-view-height);
        padding: 0;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <main class="layout-workspace">
      <lf-fleet id="fleet" source="fleet-order" answers="fleet-answers" sessions="fleet-sessions">
        <lf-leaf-icon id="fleet-leaf-icon"></lf-leaf-icon>
      </lf-fleet>
    </main>
  </body>
</html>
"""


def default_page_dir() -> Path:
    root = os.environ.get("XDG_STATE_HOME") or str(Path.home() / ".local" / "state")
    return Path(root) / "leaf" / "pages" / "fleet"


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet start.py",
        description="Initialize (when absent) and persistently serve a Fleet page.",
    )
    parser.add_argument(
        "--page",
        type=Path,
        default=default_page_dir(),
        metavar="DIR",
        help="page directory (default: $XDG_STATE_HOME/leaf/pages/fleet)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        metavar="PORT",
        help="TCP port to bind (forwarded to `leaf server start`)",
    )
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        metavar="NAME",
        help="public hostname for links (forwarded to `leaf server start`)",
    )
    parser.add_argument(
        "--harness",
        default="claude-code",
        metavar="HARNESS",
        help="claude-code, codex or antigravity: the harness of the agent started to "
        "hold the page when none does (default: claude-code)",
    )
    return parser.parse_args(argv)


def agent(leaf: str, harness: str, page_dir: Path) -> dict:
    """The live session holding `page_dir`, or the result of starting one of
    `harness` to hold it."""
    listed = subprocess.run([leaf, "page", "list"], capture_output=True, text=True)
    if listed.returncode != 0:
        return {
            "ok": False,
            "error": f"`leaf page list` failed: {listed.stderr.strip()}",
        }
    for page in json.loads(listed.stdout)["pages"]:
        if Path(page["page"]).resolve() == page_dir and page["session_alive"]:
            return {"held_by": page["claim_session"]}
    request = {
        "prompt": AGENT_PROMPT.format(page=page_dir, instructions=INSTRUCTIONS),
        "repo": os.getcwd(),
        "harness": harness,
    }
    launched = subprocess.run(
        [sys.executable, str(Path(__file__).with_name("launch.py")), str(page_dir)],
        input=json.dumps(request),
        stdout=subprocess.PIPE,
        text=True,
    )
    return json.loads(launched.stdout)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    leaf = os.environ["LEAF_BIN"]
    page_dir = args.page.expanduser()
    index = page_dir / "index.html"

    if index.is_file() and "<lf-fleet" not in index.read_text(encoding="utf-8"):
        print(
            f"Refusing to overwrite {index}: existing page does not contain `<lf-fleet>`. "
            "Pass --page DIR to use a different directory.",
            file=sys.stderr,
        )
        return 1

    # Preserve extra packages the user added when reusing an already-initialized page.
    init_cmd = [leaf, "page", "init"]
    if not (page_dir / "layer.json").is_file():
        init_cmd.extend(["--package", "ui", "--package", "fleet"])
    init_cmd.append(str(page_dir))
    init = subprocess.run(init_cmd, capture_output=True, text=True)
    if init.returncode != 0:
        if init.stdout:
            sys.stdout.write(init.stdout)
        if init.stderr:
            sys.stderr.write(init.stderr)
        return init.returncode

    if not index.exists():
        index.write_text(STUB_HTML, encoding="utf-8")

    cmd = [leaf, "server", "start", str(page_dir), "--lifetime", "persistent"]
    if args.port is not None:
        cmd.extend(["--port", str(args.port)])
    if args.host is not None:
        cmd.extend(["--host", args.host])
    served = subprocess.run(cmd, stdout=subprocess.PIPE, text=True)
    if served.returncode != 0:
        sys.stdout.write(served.stdout)
        return served.returncode
    holding = agent(leaf, args.harness, page_dir.resolve())
    print(json.dumps({**json.loads(served.stdout), "agent": holding}))
    return 0 if holding.get("ok", True) else 1


if __name__ == "__main__":
    raise SystemExit(main())
