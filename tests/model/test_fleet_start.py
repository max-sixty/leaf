"""`packages/fleet/scripts/start.py` initializes and serves a persistent Fleet page."""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
from pathlib import Path

from leaf.base.state import PLUGIN_ROOT

SCRIPT = PLUGIN_ROOT / "packages" / "fleet" / "scripts" / "start.py"


def _fake_leaf(tmp_path: Path) -> tuple[Path, Path]:
    log = tmp_path / "calls.jsonl"
    bin_path = tmp_path / "fake-leaf"
    bin_path.write_text(
        f"""#!{sys.executable}
import json, sys
from pathlib import Path
Path({str(log)!r}).open("a").write(json.dumps(sys.argv[1:]) + "\\n")
if sys.argv[1:3] == ["page", "init"]:
    Path(sys.argv[-1]).mkdir(parents=True, exist_ok=True)
    print(json.dumps({{"packages": ["ui", "fleet"]}}))
elif sys.argv[1:3] == ["server", "start"]:
    print(json.dumps({{"url": "http://127.0.0.1:7777/?t=abc"}}))
""",
        encoding="utf-8",
    )
    bin_path.chmod(bin_path.stat().st_mode | stat.S_IEXEC)
    return bin_path, log


def test_start_initializes_stub_and_forwards_port_and_host(tmp_path: Path) -> None:
    fake_leaf, log = _fake_leaf(tmp_path)
    page_dir = tmp_path / "fleet"
    result = subprocess.run(
        [
            sys.executable,
            str(SCRIPT),
            "--page",
            str(page_dir),
            "--port",
            "7777",
            "--host",
            "leaf.example.test",
        ],
        env={**os.environ, "LEAF_BIN": str(fake_leaf)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout)["url"] == "http://127.0.0.1:7777/?t=abc"
    stub_html = (page_dir / "index.html").read_text(encoding="utf-8")
    assert "<lf-fleet" in stub_html
    assert "<lf-panel-trigger" in stub_html

    calls = [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()]
    assert calls == [
        ["page", "init", "--package", "ui", "--package", "fleet", str(page_dir)],
        [
            "server",
            "start",
            str(page_dir),
            "--lifetime",
            "persistent",
            "--port",
            "7777",
            "--host",
            "leaf.example.test",
        ],
    ]


def test_start_preserves_existing_fleet_index_and_refuses_foreign_page(
    tmp_path: Path,
) -> None:
    fake_leaf, log = _fake_leaf(tmp_path)

    custom_dir = tmp_path / "custom"
    custom_dir.mkdir()
    custom_html = "<main><lf-fleet id='fleet'></lf-fleet></main>\n"
    (custom_dir / "index.html").write_text(custom_html, encoding="utf-8")
    (custom_dir / "layer.json").write_text(
        '{"packages":["ui","fleet","diff"]}', encoding="utf-8"
    )
    ok = subprocess.run(
        [sys.executable, str(SCRIPT), "--page", str(custom_dir)],
        env={**os.environ, "LEAF_BIN": str(fake_leaf)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert ok.returncode == 0, ok.stderr
    assert (custom_dir / "index.html").read_text(encoding="utf-8") == custom_html
    reuse_calls = [
        json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()
    ]
    assert reuse_calls[0] == ["page", "init", str(custom_dir)]

    foreign_dir = tmp_path / "foreign"
    foreign_dir.mkdir()
    (foreign_dir / "index.html").write_text("<h1>Other page</h1>", encoding="utf-8")
    before = log.read_text(encoding="utf-8")
    refused = subprocess.run(
        [sys.executable, str(SCRIPT), "--page", str(foreign_dir)],
        env={**os.environ, "LEAF_BIN": str(fake_leaf)},
        capture_output=True,
        text=True,
        check=False,
    )
    assert refused.returncode == 1
    assert "does not contain `<lf-fleet>`" in refused.stderr
    assert log.read_text(encoding="utf-8") == before
