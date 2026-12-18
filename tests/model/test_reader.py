"""Reader snapshots replace `reader.json` atomically and validate at ingress."""

import pytest

from leaf.serving import reader

# A Chrome user agent, as `navigator.userAgent` reports it.
CHROME = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    " (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
)


def snapshot(width=900, height=700, color_scheme="light", user_agent=CHROME):
    return {
        "viewport": {"width": width, "height": height},
        "color_scheme": color_scheme,
        "user_agent": user_agent,
    }


def test_reader_snapshot_replaces_atomically_and_updates_viewed(tmp_path, monkeypatch):
    instant = 1_760_000_000.0
    monkeypatch.setattr(reader, "_now", lambda: instant)
    assert reader.read_reader(tmp_path) is None
    assert reader.viewed_at(tmp_path) is None

    reader.observe_reader(tmp_path, snapshot(width=900, height=700))
    first = reader.read_reader(tmp_path)
    assert first == {
        "viewport": {"width": 900, "height": 700},
        "color_scheme": "light",
        "user_agent": CHROME,
        "viewed": instant,
    }
    assert reader.viewed_at(tmp_path) == instant

    instant += 30.0
    reader.observe_reader(
        tmp_path,
        snapshot(width=1440, height=900, color_scheme="dark", user_agent="Firefox/160"),
    )
    second = reader.read_reader(tmp_path)
    assert second == {
        "viewport": {"width": 1440, "height": 900},
        "color_scheme": "dark",
        "user_agent": "Firefox/160",
        "viewed": instant,
    }
    assert reader.viewed_at(tmp_path) == instant


def test_ingress_refuses_invalid_reader_snapshot(tmp_path):
    alterations = [
        {"viewport": {"width": 0, "height": 700}},
        {"viewport": {"width": 900, "height": -1}},
        {"viewport": {"width": 900}},
        {"color_scheme": "sepia"},
        {"user_agent": 42},
        {"viewed": 123.0},
        {"webdriver": False},
    ]
    for alteration in alterations:
        with pytest.raises(ValueError, match="invalid reader snapshot"):
            reader.observe_reader(tmp_path, {**snapshot(), **alteration})
    assert reader.read_reader(tmp_path) is None
