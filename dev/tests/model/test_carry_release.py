"""The files of the release an upload replaces travel with it."""

import json

import click
import pytest

from leaf_dev.commands.site import carry


def asset_tree(root, release):
    (root / "_leaf").mkdir(parents=True)
    (root / "_leaf" / "site.json").write_text(json.dumps({"release": release}))
    (root / "index.html").write_text(release)
    return root


@pytest.fixture
def trees(tmp_path):
    return asset_tree(tmp_path / "assets", "new"), asset_tree(tmp_path / "live", "old")


def test_an_upload_holds_the_live_release_beside_its_own(trees):
    assets, live = trees
    assert carry.carry_release(assets, live) == "old"
    manifest = json.loads((assets / "_leaf" / "site.json").read_text())
    assert manifest["release"] == "new"
    carried = assets / manifest["carried"].lstrip("/")
    assert (carried / "index.html").read_text() == "old"
    assert (assets / "index.html").read_text() == "new"


def test_an_upload_too_large_with_the_live_release_goes_out_alone(trees, monkeypatch):
    assets, live = trees
    monkeypatch.setattr(carry, "MAX_FILES", 3)
    with pytest.raises(click.ClickException):
        carry.carry_release(assets, live)
    assert json.loads((assets / "_leaf" / "site.json").read_text()) == {
        "release": "new"
    }
    assert carry.file_count(assets) == 2


def publish_run(**differs):
    return {
        "id": 1,
        "path": ".github/workflows/publish-site.yaml",
        "event": "push",
        "head_branch": "main",
        "head_repository": {"id": 7},
        "repository": {"id": 7},
    } | differs


@pytest.mark.parametrize(
    "other",
    [
        {"head_repository": {"id": 8}},
        {"path": ".github/workflows/ci.yaml"},
        {"event": "pull_request"},
        {"head_branch": "a-branch"},
    ],
    ids=lambda other: next(iter(other)),
)
def test_only_a_run_that_deploys_the_site_supplies_its_files(other):
    """A pull request's run can save an artifact under the live release's name."""
    artifacts = {
        1: [
            {"id": 10, "name": "a-startup-profile"},
            {"id": 11, "name": "site-assets-old"},
        ],
        2: [{"id": 20, "name": "site-assets-old"}],
    }
    named_alike = publish_run(id=2, **other)
    runs = [named_alike, publish_run()]
    assert carry.saved_tree("old", runs, artifacts.__getitem__) == 11
    assert carry.saved_tree("old", [named_alike], artifacts.__getitem__) is None
