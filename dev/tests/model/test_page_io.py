"""Parity checks for `leaf_dev.page_io` constants and log copying helpers."""

import re

from interact_support import append_event

from leaf.log.observation_log import append_observations, read_observations
from leaf_dev import ROOT
from leaf_dev.page_fixtures import copy_page_logs
from leaf_dev.page_io import IDENTITY_VARIABLES


def test_identity_variables_match_server_env():
    """Keep `page_io.IDENTITY_VARIABLES` aligned with `server/platform/env.ts`."""
    source = (ROOT / "server" / "platform" / "env.ts").read_text(encoding="utf-8")
    match = re.search(
        r"export const HARNESS_IDENTITY_ENV_VARS\s*=\s*\[(.*?)\]\s*as const;",
        source,
        re.DOTALL,
    )
    assert match is not None
    body = re.sub(r"//.*", "", match.group(1))
    server_vars = tuple(re.findall(r"""['"]([^'"]+)['"]""", body))
    assert IDENTITY_VARIABLES == server_vars


def test_copy_page_logs_keeps_rotated_diagnostics(tmp_path, monkeypatch):
    """A journey or eval copies rotated `observations/` alongside live logs."""
    page = tmp_path / "page"
    page.mkdir()
    monkeypatch.setattr("leaf.log.observation_log.MAX_OBSERVATIONS_BYTES", 200)
    for n in range(3):
        append_observations(
            page,
            [
                {
                    "source": "cli",
                    "type": "leaf_command",
                    "command": f"c{n}",
                    "pad": "x" * 180,
                }
            ],
        )
    append_event(
        page,
        {
            "kind": "comment",
            "id": "c0",
            "ts": "2026-10-14T12:00:00+00:00",
            "author": "user",
            "text": "Hi",
        },
    )
    evidence = tmp_path / "evidence"
    evidence.mkdir()

    copy_page_logs(page, evidence)

    commands = [row.get("command") for row in read_observations(evidence)]
    assert sorted(c for c in commands if c) == ["c0", "c1", "c2"]
    assert read_observations(evidence) == read_observations(page)
