"""User-view context remains separate for each document and each check's basis."""

from copy import deepcopy
from datetime import UTC, datetime, timedelta

import pytest

from leaf.base.files import read_json
from leaf.base.state import write_json
from leaf.serving import user_views

# A Chrome's user agent, as `runtime/state/page-identity.js` reports it.
CHROME = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
    " (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36"
)
IDENTITY = {
    "delivery": {"runtime": "captured-runtime"},
    "browser": {"user_agent": CHROME, "webdriver": False},
}


def report(tab="a" * 32, sequence=1, revision=1):
    viewport = {"width": 900, "height": 700}
    return {
        "identity": deepcopy(IDENTITY),
        "tab": tab,
        "sequence": sequence,
        "visible": True,
        "revision": revision,
        "through_seq": 3,
        "viewport": viewport,
        "visual_viewport": {
            **viewport,
            "offset_left": 0,
            "offset_top": 0,
            "scale": 1,
        },
        "shown_window": {"x": 0, "y": 0, **viewport},
        "color_scheme": "light",
        "reduced_motion": False,
        "pointer": "fine",
        "scroll": {"x": 0, "y": 250},
        "visible_regions": ["heading", "comparison"],
        "checks": {
            "identity": deepcopy(IDENTITY),
            "sequence": sequence,
            "revision": revision,
            "through_seq": 3,
            "viewport": deepcopy(viewport),
            "visual_viewport": {
                **viewport,
                "offset_left": 0,
                "offset_top": 0,
                "scale": 1,
            },
            "shown_window": {"x": 0, "y": 0, **viewport},
            "color_scheme": "light",
            "reading": {"checks": {"horizontal_overflow_px": 12}},
        },
    }


def test_each_document_retains_its_view_and_hidden_reports_cannot_be_reordered(
    tmp_path, monkeypatch
):
    instant = datetime(2026, 10, 2, tzinfo=UTC)
    monkeypatch.setattr(user_views, "_now", lambda: instant)
    first = report()
    second = report(tab="b" * 32, revision=2)
    second["viewport"] = {"width": 420, "height": 800}
    assert user_views.observe_user_view(tmp_path, first)
    assert user_views.observe_user_view(tmp_path, second)
    visible = user_views.read_user_views(tmp_path, 2)["tabs"]
    assert len(visible) == 2
    assert [value["matches_active_revision"] for value in visible] == [True, False]
    assert [value["viewport"]["width"] for value in visible] == [420, 900]

    instant += timedelta(seconds=10)
    hidden = {**first, "sequence": 2, "visible": False}
    assert user_views.observe_user_view(tmp_path, hidden)
    assert not user_views.observe_user_view(tmp_path, first)
    current = user_views.read_user_views(tmp_path, 2)["tabs"][0]
    assert current["visible"] is False
    assert current["received_at"] == instant.isoformat()

    instant += timedelta(seconds=46)
    assert {
        value["freshness"] for value in user_views.read_user_views(tmp_path, 2)["tabs"]
    } == {"stale"}


def test_check_receipt_and_basis_do_not_follow_fresh_context(tmp_path, monkeypatch):
    instant = datetime(2026, 10, 2, tzinfo=UTC)
    monkeypatch.setattr(user_views, "_now", lambda: instant)
    original = report()
    user_views.observe_user_view(tmp_path, original)
    checked_at = instant.isoformat()
    instant += timedelta(seconds=20)
    resized: dict = {
        **original,
        "sequence": 2,
        "viewport": {"width": 420, "height": 800},
    }
    resized["identity"] = {**IDENTITY, "delivery": {"runtime": "new-runtime"}}
    user_views.observe_user_view(tmp_path, resized)
    value = user_views.read_user_views(tmp_path, 1)["tabs"][0]
    assert value["received_at"] != checked_at
    assert value["checks"]["checked_at"] == checked_at
    assert value["checks"]["viewport"] == original["viewport"]
    assert value["identity"] == resized["identity"]
    assert value["checks"]["identity"] == original["checks"]["identity"]

    user_views.observe_user_view(tmp_path, {**resized, "sequence": 3, "checks": None})
    assert (
        user_views.read_user_views(tmp_path, 1)["tabs"][0]["checks"] == value["checks"]
    )
    updated: dict = deepcopy(resized)
    updated["sequence"] = 4
    updated["checks"]["sequence"] = 4
    updated["checks"]["viewport"] = resized["viewport"]
    user_views.observe_user_view(tmp_path, updated)
    value = user_views.read_user_views(tmp_path, 1)["tabs"][0]
    assert value["checks"]["checked_at"] == instant.isoformat()
    assert value["checks"]["viewport"] == resized["viewport"]


def test_ingress_refuses_invalid_context_and_check_provenance(tmp_path):
    alterations = [
        {"tab": "not-a-document-id"},
        {"visible": "true"},
        {"revision": 0},
        {"sequence": -1},
        {"pointer": "mouse"},
        {"viewport": {"width": 0, "height": 700}},
        {"visible_regions": ["heading", "heading"]},
        {"received_at": "2026-10-02T00:00:00Z"},
    ]
    for alteration in alterations:
        with pytest.raises(ValueError, match="invalid user view"):
            user_views.observe_user_view(tmp_path, {**report(), **alteration})
    future = report()
    future["checks"]["sequence"] = 2
    with pytest.raises(ValueError, match="checks sequence exceeds"):
        user_views.observe_user_view(tmp_path, future)
    assert user_views.read_user_views(tmp_path, 1)["tabs"] == []


def test_obsolete_records_are_absent_and_inactive_documents_are_pruned_on_write(
    tmp_path, monkeypatch
):
    instant = datetime(2026, 10, 2, tzinfo=UTC)
    monkeypatch.setattr(user_views, "_now", lambda: instant)
    path = tmp_path / user_views.USER_VIEWS_FILE
    # A record a Leaf of another shape wrote, which this Leaf reads none of and
    # leaves as it was.
    obsolete = path.with_name(f"{path.stem}@999{path.suffix}")
    write_json(obsolete, {"format": "leaf-user-views/999", "tabs": {"obsolete": {}}})
    held = obsolete.read_bytes()
    assert user_views.read_user_views(tmp_path, 1)["tabs"] == []
    user_views.observe_user_view(tmp_path, report())
    instant += timedelta(days=1, seconds=1)
    assert user_views.read_user_views(tmp_path, 1)["tabs"] == []
    user_views.observe_user_view(tmp_path, report(tab="b" * 32))
    assert list(read_json(user_views.USER_VIEWS.file(path))["tabs"]) == ["b" * 32]
    assert obsolete.read_bytes() == held


def test_viewed_records_the_last_visible_report_and_outlives_pruning(
    tmp_path, monkeypatch
):
    """`viewed` moves only with a report that the page was showing, so a tab opened
    hidden never stamps it, and it survives the day after which its report goes."""
    instant = datetime(2026, 10, 2, tzinfo=UTC)
    monkeypatch.setattr(user_views, "_now", lambda: instant)
    assert user_views.viewed_at(tmp_path) is None
    user_views.observe_user_view(tmp_path, {**report(), "visible": False})
    assert user_views.viewed_at(tmp_path) is None

    user_views.observe_user_view(tmp_path, report(sequence=2))
    shown = instant.timestamp()
    assert user_views.viewed_at(tmp_path) == shown
    instant += timedelta(seconds=10)
    user_views.observe_user_view(tmp_path, {**report(sequence=3), "visible": False})
    assert user_views.viewed_at(tmp_path) == shown

    instant += timedelta(days=1, seconds=1)
    later = {**report(tab="b" * 32), "visible": False}
    user_views.observe_user_view(tmp_path, later)
    tabs = user_views.read_user_views(tmp_path, 1)["tabs"]
    assert [view["tab"] for view in tabs] == ["b" * 32]
    assert user_views.viewed_at(tmp_path) == shown


def test_compact_user_views_filters_stale_tabs_and_trims_checks(tmp_path, monkeypatch):
    instant = datetime(2026, 10, 2, tzinfo=UTC)
    monkeypatch.setattr(user_views, "_now", lambda: instant)
    empty = user_views.read_user_views(tmp_path, 1)
    assert user_views.compact_user_views(empty) == (empty, 0)

    def add(entry, step):
        nonlocal instant
        instant += timedelta(seconds=step)
        user_views.observe_user_view(tmp_path, entry)

    add(report(tab="1" * 32), 0)
    add(report(tab="2" * 32), 5)

    resized = report(tab="3" * 32)
    resized["viewport"] = {"width": 600, "height": 700}
    resized["checks"]["reading"] = {
        "layout": {"arrangement": [{"at": "<div>", "place": {"id": "g"}}], "panes": []},
        "node": {"at": "<p>", "place": {"id": "p"}},
        "items": [{"at": "<div>", "place": {"id": "d"}}],
        "nested": {"n": 10, "drawings": [{"at": "<svg>", "place": {"id": "s"}}]},
    }
    mismatched = report(tab="4" * 32)
    mismatched["identity"] = {**IDENTITY, "url": "http://127.0.0.1/#after"}
    mismatched["checks"]["reading"] = {
        "layout": {
            "arrangement": [{"at": "<g>"}],
            "panes": [{"at": "<p>", "place": {"id": "p"}, "panes": 2}],
        },
    }
    null_layout = report(tab="5" * 32)
    null_layout["checks"]["reading"] = {"layout": None}
    add(resized, 60)
    add(mismatched, 1)
    add(null_layout, 1)
    add({**report(tab="6" * 32), "checks": None}, 1)

    raw = user_views.read_user_views(tmp_path, 1)
    snapshot = deepcopy(raw)
    compacted, stale = user_views.compact_user_views(raw)
    assert raw == snapshot
    assert stale == 2
    assert [t["tab"] for t in compacted["tabs"]] == [c * 32 for c in "6543"]

    by_tab = {t["tab"]: t["checks"] for t in compacted["tabs"]}
    assert by_tab["6" * 32] is None
    assert "identity" not in by_tab["5" * 32] and by_tab["5" * 32]["matches_view"]
    assert by_tab["5" * 32]["reading"] == {"layout": None}
    assert "identity" not in by_tab["3" * 32] and not by_tab["3" * 32]["matches_view"]
    assert by_tab["3" * 32]["reading"] == {
        "layout": {"panes": []},
        "node": {"at": "<p>"},
        "items": [{"at": "<div>"}],
        "nested": {"n": 10, "drawings": [{"at": "<svg>"}]},
    }
    assert by_tab["4" * 32]["identity"] == mismatched["checks"]["identity"]
    assert by_tab["4" * 32]["reading"] == {
        "layout": {"panes": [{"at": "<p>", "panes": 2}]}
    }

    instant += timedelta(seconds=60)
    all_stale, stale_count = user_views.compact_user_views(
        user_views.read_user_views(tmp_path, 1)
    )
    assert [t["tab"] for t in all_stale["tabs"]] == ["6" * 32]
    assert stale_count == 5
