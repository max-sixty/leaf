"""A command that writes two events (a reply and the resolve that goes with it) killed
between their two appends. The log should hold both or neither."""

import os
import signal
import subprocess
import sys
from pathlib import Path

from common import fresh, html

from leaf.records.event_contracts import append_admitted, append_all_admitted
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction

if len(sys.argv) > 2:
    page, comment = Path(sys.argv[1]), sys.argv[2]
    with PageTransaction(page) as opened:
        activate_source(page, transaction=opened)
        sync = os.fsync

        def dying(fd):
            sync(fd)
            os.kill(os.getpid(), signal.SIGKILL)

        os.fsync = dying
        append_all_admitted(
            opened,
            [
                {
                    "kind": "reply",
                    "author": "agent",
                    "agent": "Probe",
                    "parent": comment,
                    "text": "Done.",
                },
                {
                    "kind": "resolve",
                    "author": "agent",
                    "agent": "Probe",
                    "thread": comment,
                },
            ],
        )
    raise SystemExit("survived")

page = fresh("group")
(page / "index.html").write_text(html("<p id='p'>Words.</p>"))
activate_source(page)
with PageTransaction(page) as opened:
    comment, _ = append_admitted(
        opened, {"kind": "comment", "author": "user", "revision": 1, "text": "Why?"}
    )
subprocess.run([sys.executable, __file__, str(page), comment["id"]], env=os.environ)
with PageTransaction(page) as opened:
    print(
        "kinds in the log after the kill:", [event["kind"] for event in opened.events]
    )
