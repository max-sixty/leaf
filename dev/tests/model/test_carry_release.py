"""The files of the release an upload replaces travel with it."""

import json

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
    assert carry.carry_release(assets, live) is None
    assert json.loads((assets / "_leaf" / "site.json").read_text()) == {
        "release": "new"
    }
    assert carry.files(assets) == 2
