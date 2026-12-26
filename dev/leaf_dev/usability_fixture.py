"""Seed usability scenarios through the evaluated arm's own Bun `server/` boundaries.

Fixtures cross real admission, response and ack boundaries (`dev/ts/server-bridge.ts`);
they do not write a synthetic event log.
"""

import json
import sys
from collections.abc import Mapping
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.page_io import run_server_bridge


def admit(
    directory: str,
    event: str,
    *,
    arm: Path = ROOT,
    env: Mapping[str, str] | None = None,
) -> None:
    status, body = run_server_bridge(
        arm, "admit-event", directory, input_data=json.loads(event), env=env
    )
    assert status == 200, body


def answer(
    directory: str,
    event_id: str,
    text: str,
    *,
    arm: Path = ROOT,
    env: Mapping[str, str] | None = None,
) -> None:
    run_server_bridge(
        arm, "answer", directory, event_id, input_data={"text": text}, env=env
    )


def history(
    directory: str,
    fixture: str,
    *,
    arm: Path = ROOT,
    env: Mapping[str, str] | None = None,
) -> None:
    """Admit and acknowledge the conversation under one transaction lease."""
    run_server_bridge(
        arm, "history", directory, input_data=json.loads(fixture), env=env
    )


if __name__ == "__main__":
    action, *args = sys.argv[1:]
    {"admit": admit, "answer": answer, "history": history}[action](*args)
