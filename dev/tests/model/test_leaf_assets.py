"""Asset publication keeps authored consumers on the selected immutable bytes."""

import json
import tarfile
from concurrent.futures import ThreadPoolExecutor

import pytest

from leaf_dev import leaf_assets


def test_checkouts_share_one_complete_download_of_each_pin(tmp_path, monkeypatch):
    """Cold readers in two checkouts wait for one download, which holds the pin's bytes
    even when the remote head moved, and an interrupted download leaves nothing a
    reader takes for the pin's files. A checkout with another pin gets its own tree."""
    remote = tmp_path / "remote"
    remote.mkdir()
    leaf_assets.run("git", "init", "--initial-branch=main", cwd=remote)
    publisher(remote)
    image = remote / "example.png"
    image.write_bytes(b"pinned image\x00\xff")
    (remote / ".gitattributes").write_text("*.png filter=unavailable\n")
    (remote / "caption.json").write_bytes(b'{"caption":"pinned"}\n')
    leaf_assets.run("git", "add", "-A", cwd=remote)
    leaf_assets.run("git", "commit", "-m", "Pinned image", cwd=remote)
    pin = leaf_assets.run("git", "rev-parse", "HEAD", cwd=remote)
    image.write_bytes(b"later image")
    leaf_assets.run("git", "commit", "-am", "Move the head", cwd=remote)
    head = leaf_assets.run("git", "rev-parse", "HEAD", cwd=remote)

    def checkout(name, revision):
        lock = tmp_path / name / leaf_assets.LOCK
        lock.parent.mkdir(parents=True)
        lock.write_text(
            json.dumps({"repository": "fixture/assets", "revision": revision})
        )
        return tmp_path / name

    source, sibling = checkout("source", pin), checkout("sibling", pin)
    cache = tmp_path / "cache"
    monkeypatch.setattr(leaf_assets, "CACHE", cache)
    attributes = tmp_path / "global-attributes"
    attributes.write_text("*.png filter=unavailable\n")
    settings = {
        f"url.{remote.as_uri()}.insteadOf": "https://github.com/fixture/assets.git",
        "core.attributesFile": str(attributes),
        "core.autocrlf": "true",
        "filter.unavailable.required": "true",
        "filter.unavailable.smudge": "missing-asset-filter",
    }
    monkeypatch.setenv("GIT_CONFIG_COUNT", str(len(settings)))
    for index, (key, value) in enumerate(settings.items()):
        monkeypatch.setenv(f"GIT_CONFIG_KEY_{index}", key)
        monkeypatch.setenv(f"GIT_CONFIG_VALUE_{index}", value)

    extract = tarfile.TarFile.extractfile
    extracted = []

    def interrupted(bundle, member):
        if extracted:
            raise KeyboardInterrupt
        extracted.append(member.name)
        return extract(bundle, member)

    with monkeypatch.context() as patched:
        patched.setattr(tarfile.TarFile, "extractfile", interrupted)
        with pytest.raises(KeyboardInterrupt):
            leaf_assets.pinned_assets(source)
    assert not (cache / pin).exists()

    git = leaf_assets.run
    fetches = []

    def counted(*args, cwd):
        if "fetch" in args:
            fetches.append(args[-1])
        return git(*args, cwd=cwd)

    monkeypatch.setattr(leaf_assets, "run", counted)
    with ThreadPoolExecutor(max_workers=2) as readers:
        paths = list(readers.map(leaf_assets.pinned_assets, [source, sibling]))
    assert paths == [cache / pin, cache / pin]
    assert fetches == [pin]
    assert (paths[0] / "example.png").read_bytes() == b"pinned image\x00\xff"
    assert (paths[0] / "caption.json").read_bytes() == b'{"caption":"pinned"}\n'
    assert sorted(path.name for path in paths[0].iterdir()) == [
        ".gitattributes",
        "caption.json",
        "example.png",
    ]
    ahead = leaf_assets.pinned_assets(checkout("ahead", head))
    assert (ahead / "example.png").read_bytes() == b"later image"
    assert (paths[0] / "example.png").read_bytes() == b"pinned image\x00\xff"

    missing = "0" * 40
    with pytest.raises(RuntimeError, match=f"could not fetch .* at {missing}"):
        leaf_assets.pinned_assets(checkout("missing", missing))
    assert not (cache / missing).exists()


def publisher(clone):
    """Give a fixture clone the identity its commits need."""
    for name, value in (
        ("user.name", "Leaf test"),
        ("user.email", "leaf@example.test"),
    ):
        leaf_assets.run("git", "config", name, value, cwd=clone)
