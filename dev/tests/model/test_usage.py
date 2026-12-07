"""`leaf-dev logs usage` discovers claimed pages outside `pages/` and handles missing `pages/`."""

import json
from pathlib import Path

from click.testing import CliRunner

from leaf.base.claims import CLAIM
from leaf.base.schema import PREVIEW_FILE
from leaf.base.service import PREVIEW
from leaf.base.state import state_home
from leaf_dev.cli import cli


def test_logs_usage_counts_claimed_pages_without_pages_dir(tmp_path: Path):
    claims_dir = state_home() / "claims"
    claims_dir.mkdir(parents=True, exist_ok=True)

    def make_page(path: Path, body: str) -> None:
        path.mkdir(parents=True)
        (path / "index.html").write_text(
            f"<!doctype html><html><body>{body}</body></html>", encoding="utf-8"
        )
        (path / "events.jsonl").write_text("", encoding="utf-8")

    # Two distinct claimed pages sharing the basename `page`, outside state/leaf/pages/.
    first = tmp_path / "a" / "page"
    second = tmp_path / "b" / "page"
    preview = tmp_path / "preview" / "page"
    make_page(first, '<lf-options id="o"><lf-option id="x">X</lf-option></lf-options>')
    make_page(second, '<lf-options id="o"><lf-option id="y">Y</lf-option></lf-options>')
    make_page(
        preview, '<lf-options id="o"><lf-option id="z">Z</lf-option></lf-options>'
    )
    PREVIEW.write(
        preview / PREVIEW_FILE,
        {
            "example": "demo",
            "checkout": "base",
            "interaction": "user",
            "started": "2026-12-01T10:00:00Z",
            "input": {"source": "a" * 64, "authored": "b" * 64},
        },
    )

    for key, target in (("p1", first), ("p2", second), ("p3", preview)):
        CLAIM.write(
            claims_dir / f"{key}.json",
            {
                "page": str(target.resolve()),
                "ts": "2026-12-01T10:00:00+00:00",
                "id": "sess-1",
                "generation": "gen-1",
                "acquisition": "acq-1",
                "harness": "claude-code",
                "agent": "Claude",
                "cwd": str(tmp_path),
            },
        )

    result = CliRunner().invoke(cli, ["logs", "usage", "--json"])
    assert result.exit_code == 0, result.output
    data = json.loads(result.output)
    assert data["pages"] == 2
    by_tag = {row["tag"]: row for row in data["widgets"]}
    assert by_tag["lf-options"]["pages"] == 2
    assert by_tag["lf-options"]["uses"] == 2
