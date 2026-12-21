# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Record which thread answers what the user asked of Fleet's agent, and how it stands.

Run as `leaf package run fleet answer.py PAGE ACTION THREAD LINE [--failed]`: PAGE is
the Fleet page's directory, ACTION the id of the user's `launch` or `end` action, THREAD
the id of the thread that answers it, and LINE the few words its row in Fleet's sidebar
shows. Running it again for the same action replaces its answer, as when a launch that
failed has since started. It writes the page's `fleet-answers` data, which
`<lf-fleet answers="fleet-answers">` draws.

It refuses an ACTION or a THREAD the page's log doesn't hold, since the row would
otherwise go on reading as asked with nothing to say why.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from order import fetch, fleet_listing, leaf

SOURCE = "fleet-answers"


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet answer.py",
        description="Record how a launch or end request stands, for its row in Fleet.",
    )
    parser.add_argument("page", type=Path, help="the Fleet page's directory")
    parser.add_argument("action", help="the id of the user's launch or end action")
    parser.add_argument("thread", help="the id of the thread that answers it")
    parser.add_argument("line", help="how the request stands, in a few words")
    parser.add_argument(
        "--failed", action="store_true", help="the request couldn't be carried out"
    )
    args = parser.parse_args()
    page = args.page.expanduser()

    log = [json.loads(line) for line in leaf("page", "events", str(page)).splitlines()]
    request = next(
        (
            event["detail"]["request"]
            for event in log
            if event["id"] == args.action and event.get("verb") in ("launch", "end")
        ),
        None,
    )
    if request is None:
        sys.exit(f"{page} holds no launch or end action {args.action}")
    if not any(
        event["id"] == args.thread and event["kind"] == "comment" for event in log
    ):
        sys.exit(f"{page} holds no thread {args.thread}")

    url = fleet_listing(page)[0]["url"]
    source = fetch(url, "/api/state")["data"]["sources"].get(SOURCE, {})
    answers = source.get("value", {}).get("answers", {})
    answers[request] = {
        "thread": args.thread,
        "line": args.line,
        "failed": args.failed,
    }
    leaf("data", "set", str(page), SOURCE, stdin=json.dumps({"answers": answers}))


if __name__ == "__main__":
    main()
