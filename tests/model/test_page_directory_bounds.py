"""A page's directory holds Leaf's own files beside the author's, and whatever it holds,
Leaf reads its revisions from it and writes the page's state in it, and nowhere else."""

import hashlib
import json
import os
import shutil

import pytest
from interact_support import PAGE, leaf

from leaf.base import files as files_model
from leaf.base.refusals import Refused
from leaf.pages import vendoring as vendoring_model
from leaf.records import revisioning as revisioning_model
from leaf.source import capture_refusals as capture_refusals_model
from leaf.source import revision_artifact as artifact_model
from leaf.source.file_bindings import BINDINGS, bind_file


def snapshot(directory) -> dict:
    return {
        str(path.relative_to(directory)): path.read_bytes() if path.is_file() else None
        for path in sorted(directory.rglob("*"))
    }


def write_line(page_dir, event: dict) -> None:
    """Put `event` in the page's log as an editor would, past Leaf's own checks."""
    with (page_dir / "events.jsonl").open("a", encoding="utf-8") as log:
        log.write(json.dumps(event) + "\n")


@pytest.mark.parametrize("name", ["events.jsonl", "files.json", "revisions"])
def test_a_page_with_a_link_in_place_of_leaf_s_own_file_is_refused(
    page_dir, tmp_path, name
):
    """Every command names the link, `page init` and a renewal's rewrite included, and
    nothing it leads to changes. A record's file carries its shape in its name
    (`Record.file`)."""
    bind_file(page_dir, "notes", page_dir / "index.html")
    (page_dir / "revisions").mkdir(exist_ok=True)
    outside = tmp_path / "outside"
    outside.mkdir()
    link = page_dir / name
    if name == "files.json":
        link = BINDINGS.file(link)
    shutil.move(link, outside / link.name)
    link.symlink_to(outside / link.name)
    before = snapshot(outside)

    for command in ("state", "init"):
        refused = leaf("page", command, page_dir)
        assert refused.exit_code != 0
        assert f"{link} is a symbolic link" in refused.output
    log = (page_dir / "events.jsonl").read_bytes()
    with pytest.raises(Refused, match="is a symbolic link"):
        vendoring_model._reinit(page_dir, None, None)
    assert (page_dir / "events.jsonl").read_bytes() == log
    assert snapshot(outside) == before


@pytest.mark.parametrize("linked", ["pages", "page"])
def test_a_page_reached_through_a_link_works(tmp_path, linked):
    """A user may keep their pages, or one page, on another disk or with their
    dotfiles, and link to it."""
    kept = tmp_path / "kept"
    kept.mkdir()
    if linked == "pages":
        (tmp_path / "pages").symlink_to(kept, target_is_directory=True)
        page = tmp_path / "pages" / "plan"
    else:
        page = tmp_path / "plan"
        page.symlink_to(kept, target_is_directory=True)
    notes = tmp_path / "notes.txt"
    notes.write_text("Outside the page\n", encoding="utf-8")

    for command in (
        ("page", "init", page),
        ("file", "bind", page, "notes", notes),
    ):
        done = leaf(*command)
        assert done.exit_code == 0, done.output
    (page / "index.html").write_text(PAGE, encoding="utf-8")
    state = leaf("page", "state", page)
    assert state.exit_code == 0, state.output
    read = json.loads(state.stdout)
    assert read["source"]["live"] and read["active"]["revision"] == 1
    assert read["files"]["notes"]["path"] == str(notes.resolve())
    assert artifact_model.read_artifact(page, 1).html == PAGE.encode()


@pytest.mark.parametrize("linked", [False, True], ids=["named", "linked"])
def test_artifact_read_refuses_a_file_outside_its_bundle(page_dir, tmp_path, linked):
    """A bundle edited by hand can't bring a file from outside it onto the page,
    whether its manifest names one or a link stands in for a file it captured."""
    outside = tmp_path / "outside.txt"
    outside.write_text("Not the page's\n", encoding="utf-8")
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "notes.txt").write_text("The page's own\n", encoding="utf-8")
    assert revisioning_model.activate_source(page_dir).revision == 1
    marker = files_model.revision_path(page_dir, 1)
    bundle = marker.with_suffix("")
    if linked:
        captured = bundle / "resources/page/notes.txt"
        captured.unlink()
        captured.symlink_to(outside)
    else:
        manifest = json.loads((bundle / "manifest.json").read_bytes())
        resources = bundle / "resources"
        named = "/" + os.path.relpath(outside, resources)
        manifest["resources"][named] = manifest["resources"]["/page/notes.txt"]
        data = json.dumps(manifest).encode()
        name = "r2-" + hashlib.sha256(data).hexdigest()[:16]
        shutil.copytree(bundle, bundle.with_name(name))
        (bundle.with_name(name) / "manifest.json").write_bytes(data)
        shutil.copy(marker, marker.with_name(f"{name}.html"))

    with pytest.raises(capture_refusals_model.ArtifactError) as refused:
        artifact_model.read_artifact(page_dir, 1 if linked else 2)
    assert [finding.code for finding in refused.value.findings] == [
        "dependency-escapes"
    ]


def test_an_activation_in_the_log_finishes_only_a_revision_of_the_page(
    page_dir, tmp_path
):
    """A command that opens the page finishes an activation cut short, which writes the
    revision's marker, and passes by one that names anything else."""
    assert revisioning_model.activate_source(page_dir).revision == 1
    bundle = files_model.revision_path(page_dir, 1).with_suffix("")
    site = tmp_path / "site"
    shutil.copytree(bundle, site)
    (tmp_path / "site.html").write_text("Another project's page", encoding="utf-8")
    write_line(
        page_dir,
        {
            "kind": "activation",
            "author": "agent",
            "id": "outside",
            "ts": "2026-12-01T00:00:00Z",
            "revision": 2,
            "activation": os.path.relpath(site, page_dir / "revisions"),
        },
    )

    assert leaf("page", "state", page_dir).exit_code == 0
    assert (tmp_path / "site.html").read_text() == "Another project's page"


def test_a_message_whose_id_is_a_path_has_no_picture(page_dir, tmp_path):
    photo = tmp_path / "photo.png"
    photo.write_bytes(b"a photo")
    write_line(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "id": str(photo.with_suffix("")),
            "ts": "2026-12-01T00:00:00Z",
            "revision": 1,
            "drawing": {"viewport": [900, 700], "scheme": "light"},
        },
    )

    refused = leaf("page", "picture", page_dir, photo.with_suffix(""))
    assert refused.exit_code != 0 and "has no message" in refused.output
    assert photo.read_bytes() == b"a photo"
