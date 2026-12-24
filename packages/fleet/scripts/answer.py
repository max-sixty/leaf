# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Answer what the user asked of Fleet's agent, and say how it stands on its row.

Run as `leaf package run fleet answer.py PAGE ACTION LINE [--failed]`: PAGE is the Fleet
page's directory, ACTION the id of the user's `launch`, `end` or `ask` action, and LINE
the few words its row in Fleet's sidebar shows. The first answer to an action also takes
`--title` and `--text`, and `--question` where the user has to do something, and opens
the thread that holds it, as `leaf thread create` does. Later ones change the row's
words alone, as when a launch that failed has since started, and what the agent says of
it goes in that thread like any reply.

It writes the page's `fleet-answers` data, which `<lf-fleet answers="fleet-answers">`
draws, and prints the thread's id.
"""

from __future__ import annotations

import argparse
import fcntl
import json
import sys
from pathlib import Path

from launch import HarnessError, leaf
from order import fetch, fleet_listing, state_file

SOURCE = "fleet-answers"
VERBS = ("launch", "end", "ask")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="leaf package run fleet answer.py",
        description="Answer what the user asked, and say how it stands on its row.",
    )
    parser.add_argument("page", type=Path, help="the Fleet page's directory")
    parser.add_argument("action", help="the id of the user's launch, end or ask action")
    parser.add_argument("line", help="how the request stands, in a few words")
    parser.add_argument(
        "--failed", action="store_true", help="the request couldn't be carried out"
    )
    parser.add_argument("--title", help="the new thread's title")
    parser.add_argument("--text", help="the new thread's message")
    parser.add_argument(
        "--question", action="store_true", help="put the message in Questions"
    )
    args = parser.parse_args(argv)
    page = str(args.page.expanduser())

    log = map(json.loads, leaf("page", "events", page).splitlines())
    request = next(
        (
            event["detail"]["request"]
            for event in log
            if event["id"] == args.action and event.get("verb") in VERBS
        ),
        None,
    )
    if request is None:
        parser.error(f"the page holds no launch, end or ask action {args.action}")
    url = fleet_listing(Path(page))[0]["url"]
    # Every request's answer is one value, so answers given at once take turns to read
    # it, add their own and write it back.
    turn = state_file(Path(page)).with_suffix(".answers-lock")
    turn.parent.mkdir(parents=True, exist_ok=True)
    with turn.open("w") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        source = fetch(url, "/api/state")["data"]["sources"].get(SOURCE, {})
        answers = source.get("value", {}).get("answers", {})

        if request in answers:
            thread = answers[request]["thread"]
            if args.title or args.text or args.question:
                parser.error(
                    f"thread {thread} holds this request's answer: reply there"
                )
        elif args.title and args.text:
            words = ["--title", args.title, "--text", args.text]
            question = ["--question"] if args.question else []
            thread = json.loads(leaf("thread", "create", page, *words, *question))["id"]
        else:
            parser.error("a request's first answer needs --title and --text")
        answers[request] = {"thread": thread, "line": args.line, "failed": args.failed}
        leaf("data", "set", page, SOURCE, stdin=json.dumps({"answers": answers}))
    print(thread)


if __name__ == "__main__":
    try:
        main()
    except HarnessError as error:
        sys.exit(str(error))
