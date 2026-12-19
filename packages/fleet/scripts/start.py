# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Initialize (when absent) and persistently serve a Fleet page on this machine.

Run through `leaf package run fleet start.py [--port PORT] [--host NAME] [--page DIR]`.
Passes through `leaf server start`'s JSON output (including the keyed URL) and exit code.
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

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
        block-size: 100dvh;
        padding: 0;
        overflow: hidden;
      }
    </style>
  </head>
  <body>
    <main class="layout-workspace">
      <lf-fleet id="fleet" source="fleet-order">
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
    return parser.parse_args(argv)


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
    return subprocess.run(cmd).returncode


if __name__ == "__main__":
    raise SystemExit(main())
