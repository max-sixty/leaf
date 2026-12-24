"""`leaf-dev logs usage` counts what people and agents ran on every page this machine
kept."""

import json

from click.testing import CliRunner

from leaf_dev.cli import cli
from leaf_dev.page_io import append_observations, leaf_state_home


def client_records(tab: str, page: str, entries: list[dict]) -> list[dict]:
    return [
        {
            **{k: v for k, v in entry.items() if k != "ts"},
            "source": "client",
            "tab": tab,
            "page": page,
        }
        for entry in entries
    ]


def ran(sequence: int, type: str = "command", **fields) -> dict:
    return {
        "observed_at": "2026-12-20T10:00:00.000Z",
        "monotonic_ms": sequence,
        "sequence": sequence,
        "visibility": "visible",
        "type": type,
        **fields,
    }


def test_usage_counts_people_s_and_agents_commands_across_pages():
    kept, other = (leaf_state_home() / "pages" / name for name in ("kept", "other"))
    for page in (kept, other):
        page.mkdir(parents=True)
        (page / "index.html").write_text("<lf-options></lf-options>")
    person = client_records("person", "/", [ran(1, id="text.leave")])
    probe = client_records(
        "probe",
        "/",
        [ran(1, "tab_start", userAgent="HeadlessChrome"), ran(2, id="text.leave")],
    )
    append_observations(
        kept, [{**row, "ts": "2026-12-20T10:00:00Z"} for row in person + probe]
    )
    append_observations(
        other,
        [
            {
                "ts": "2026-10-20T11:00:00Z",
                "source": "cli",
                "type": "leaf_command",
                "command": "page check",
            },
        ],
    )

    result = CliRunner().invoke(cli, ["logs", "usage", "--json"])
    assert result.exit_code == 0, result.output
    counted = json.loads(result.stdout)
    assert counted["commands"] == [
        {"id": "text.leave", "runs": 1, "tabs": 1, "pages": 1}
    ]
    assert counted["commands_from"] == "2026-12-20T10:00:00Z"
    assert counted["leaf_commands_from"] == "2026-10-20T11:00:00Z"
    assert {"command": "page check", "runs": 1, "pages": 1} in counted["leaf_commands"]
    assert next(row for row in counted["widgets"] if row["tag"] == "lf-options") == {
        "tag": "lf-options",
        "package": "default",
        "pages": 2,
        "uses": 2,
    }

    printed = CliRunner().invoke(cli, ["logs", "usage"])
    assert printed.exit_code == 0, printed.output
    assert "Commands people ran, the first at 2026-12-20T10:00:00Z" in printed.output
