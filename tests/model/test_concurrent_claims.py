"""Ownership discovery must not mutate a claim that a new page has acquired."""

import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pytest
from interact_support import STATED_TIMEOUT, leaf, record_claim

from leaf.base import claims, state
from leaf.base.claims import claim_path, held_claims
from leaf.base.service import claim_records, page_claim
from leaf.records import render_reading
from leaf.records.transaction import PageTransaction
from leaf.serving import http_connections


def test_session_discovery_reads_only_its_canonical_claim_partition(
    tmp_path, monkeypatch
):
    """One idle adapter must not read the pages every other session acquired.

    The original flat discovery opened all 313 records per pass. Session lookup
    now opens only its own four, including after another session transfers one.
    """
    pages = []
    for n in range(313):
        page = tmp_path / str(n)
        page.mkdir()
        record_claim(page, id="own" if n < 4 else "other")
        if n < 4:
            pages.append(page)
    reads = []
    read = claims.CLAIM.read

    def own_read(path):
        reads.append(path.name)
        return read(path)

    with monkeypatch.context() as measured:
        measured.setattr(claims.CLAIM, "read", own_read)
        assert {Path(record["page"]) for record in claim_records("own")} == set(pages)
    assert set(reads) == {claim_path(page).name for page in pages}
    record_claim(pages[0], id="successor")
    assert {Path(record["page"]) for record in claim_records("own")} == set(pages[1:])
    assert claim_records("successor")[0]["page"] == str(pages[0])


def test_resident_flat_claim_updates_preserve_session_discovery(page_dir):
    """Resident HTTP writers atomically replace the same canonical payload."""
    page = page_dir
    record_claim(page, id="prior")
    canonical = claims.CLAIM.file(claim_path(page))
    prior_locator = claims.session_claims("prior") / canonical.name
    assert canonical.is_file() and not canonical.is_symlink()
    assert prior_locator.is_symlink()
    with PageTransaction(page) as transaction:
        transaction.update_wake(
            lambda _cur: {
                "ending": "idle-turn-ending",
                "state": "nudged",
                "attempts": 0,
                "retry_at": None,
            }
        )
    assert claim_records("prior")[0]["wake"] == {
        "ending": "idle-turn-ending",
        "state": "nudged",
        "attempts": 0,
        "retry_at": None,
    }
    assert prior_locator.is_symlink()
    record_claim(page, id="successor")
    # A delayed old alias is only a locator, never successor ownership in prior.
    prior_locator.parent.mkdir(exist_ok=True)
    prior_locator.symlink_to(Path("..") / canonical.name)
    assert claim_records("prior") == []
    assert [claim["id"] for claim in claim_records()] == ["successor"]
    successor_locator = claims.session_claims("successor") / canonical.name
    successor_locator.unlink()
    # Global observation reads the canonical facts even before locator refresh.
    assert [claim["id"] for claim in claim_records()] == ["successor"]


@pytest.mark.parametrize("session", [None, "prior"])
def test_a_scan_of_a_missing_page_preserves_its_concurrent_successor(
    tmp_path, monkeypatch, session
):
    """A scan retires a claim on a missing page, but never the successor's that
    replaced it while the scan ran, even when the successor is the session whose
    claims the scan reads."""
    page = tmp_path / "recreated"
    record_claim(page, id="prior")

    observed_missing = Event()
    successor_written = Event()
    stands = state.page_stands

    def observe_before_recreation(path):
        exists = stands(path)
        if path == page and not exists:
            observed_missing.set()
            assert successor_written.wait(STATED_TIMEOUT), (
                "successor did not acquire the page"
            )
        return exists

    monkeypatch.setattr(state, "page_stands", observe_before_recreation)
    with ThreadPoolExecutor(max_workers=1) as executor:
        scan = executor.submit(claim_records, session)
        try:
            assert observed_missing.wait(STATED_TIMEOUT), (
                "scan did not observe the missing page"
            )
            page.mkdir()
            successor = record_claim(page, id=session or "successor")
        finally:
            successor_written.set()
        assert scan.result(timeout=STATED_TIMEOUT) == []

    assert claims.CLAIM.file(claim_path(page)).exists()
    assert page_claim(page) == successor
    assert claim_records(successor["id"]) == [successor]


def test_a_claim_on_a_page_that_is_gone_retires_with_its_locator(tmp_path):
    """A session's own scan removes its claim on a deleted page, with its locator,
    so the session holds nothing and its hooks and files can end with it. A page
    the scan can't reach, behind a folder it may not read, still stands."""
    page = tmp_path / "deleted"
    page.mkdir()
    record_claim(page, id="owner")
    payload = claims.CLAIM.file(claim_path(page))
    assert held_claims("owner")
    tmp_path.chmod(0)
    try:
        assert held_claims("owner")
    finally:
        tmp_path.chmod(0o755)
    page.rmdir()
    assert not held_claims("owner")
    assert not payload.exists()
    assert not claims.session_claims("owner").exists()


def test_initializing_a_recreated_page_releases_its_old_claimant(tmp_path):
    """A fresh page at a deleted page's path starts unclaimed, and the session that
    held the deleted page holds nothing."""
    page = tmp_path / "recreated"
    record_claim(page, id="prior")
    page.mkdir()
    assert held_claims("prior")
    result = leaf("page", "init", page)
    assert result.exit_code == 0, result.output
    assert page_claim(page) is None
    assert not held_claims("prior")
    assert not (
        claims.session_claims("prior") / claims.CLAIM.file(claim_path(page)).name
    ).is_symlink()


def test_initializing_a_recreated_page_clears_state_home_files(tmp_path, monkeypatch):
    """Fresh init at a deleted page's path clears prior claims, connection grants, and
    render readings across record shapes; re-initializing keeps connection grants."""
    monkeypatch.setenv("CONN_SECRET", "old-token")
    page = tmp_path / "recreated"
    assert leaf("page", "init", page).exit_code == 0
    http_connections.bind(
        page, "api", "https://example.com", credential_env="CONN_SECRET"
    )
    old_conn = (
        state.state_home() / "http-connections" / f"{state.page_key(page)}@1.json"
    )
    old_conn.write_text("{}")
    render_reading.write_reading(page, "d", None, [], {})

    # Re-initializing an existing page preserves its connection grant.
    assert leaf("page", "init", "--package", "ui", page).exit_code == 0
    assert list((state.state_home() / "http-connections").glob("*.json"))

    shutil.rmtree(page)
    old_claim = claim_path(page).with_name(f"{state.page_key(page)}@1.json")
    old_claim.parent.mkdir(parents=True, exist_ok=True)
    old_claim.write_text("{}")
    assert leaf("page", "init", page).exit_code == 0
    assert not list(
        (state.state_home() / "http-connections").glob(f"{state.page_key(page)}@*.json")
    )
    assert not old_claim.exists()
    assert render_reading.read_reading(page) is None
