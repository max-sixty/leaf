"""A page's directory holds Leaf's own files beside the author's, and whatever it holds,
Leaf reads its revisions from it and writes the page's state in it, and nowhere else."""

import json
import os
import shutil
from pathlib import PurePosixPath

import pytest
from interact_support import PAGE, fresh_process, leaf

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


@pytest.mark.parametrize("held", ["/page/notes.txt", "index.html"])
@pytest.mark.parametrize("linked", [False, True], ids=["named", "linked"])
def test_a_revision_edited_by_hand_reads_no_file_outside_the_page(
    page_dir, tmp_path, linked, held
):
    """Neither a manifest that names a file elsewhere nor a link standing in for one a
    revision holds brings that file onto the page."""
    outside = tmp_path / f"outside{PurePosixPath(held).suffix}"
    outside.write_text("Not the page's\n", encoding="utf-8")
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "notes.txt").write_text("The page's own\n", encoding="utf-8")
    assert revisioning_model.activate_source(page_dir).revision == 1
    revisions = page_dir / "revisions"
    stored = artifact_model.manifest_path(
        page_dir, files_model.revision_name(page_dir, 1)
    )
    manifest = json.loads(stored.read_bytes())
    digest = manifest["html"] if held == "index.html" else manifest["resources"][held]
    if linked:
        captured = revisions / (digest.removeprefix("sha256:") + outside.suffix)
        captured.unlink()
        captured.symlink_to(outside)
    else:
        named = "sha256:" + os.path.relpath(outside.with_suffix(""), revisions)
        if held == "index.html":
            manifest["html"] = named
        else:
            manifest["resources"][held] = named
        stored.write_text(json.dumps(manifest))

    with fresh_process():
        with pytest.raises(capture_refusals_model.ArtifactError) as refused:
            artifact_model.read_artifact(page_dir, 1)
        assert [finding.code for finding in refused.value.findings] == [
            "dependency-escapes"
        ]
        if held == "index.html":
            with pytest.raises(capture_refusals_model.ArtifactError):
                _ = artifact_model.read_revision(page_dir, 1).document


def test_a_revision_edited_by_hand_names_no_path_outside_a_copy_of_the_page(page_dir):
    """A sample and a published site write each file at the path its manifest gives."""
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "notes.txt").write_text("The page's own\n", encoding="utf-8")
    assert revisioning_model.activate_source(page_dir).revision == 1
    stored = artifact_model.manifest_path(
        page_dir, files_model.revision_name(page_dir, 1)
    )
    manifest = json.loads(stored.read_bytes())
    digest = manifest["resources"]["/page/notes.txt"]
    for named in ("/../../notes.txt", "/page/../../../notes.txt", "/notes.txt"):
        stored.write_text(json.dumps({**manifest, "resources": {named: digest}}))
        with (
            fresh_process(),
            pytest.raises(capture_refusals_model.ArtifactError) as refused,
        ):
            artifact_model.read_artifact(page_dir, 1)
        assert [finding.code for finding in refused.value.findings] == [
            "dependency-escapes"
        ]


@pytest.mark.parametrize("name", ["r2-../../site", "../../site-{digest}"])
def test_an_activation_in_the_log_names_only_a_revision_of_the_page(page_dir, name):
    """A command passes by an event edited to name anything but a revision, since the
    name becomes a path: the page stays on the revision before."""
    assert revisioning_model.activate_source(page_dir).revision == 1
    live = files_model.revision_name(page_dir, 1)
    write_line(
        page_dir,
        {
            "kind": "activation",
            "author": "page",
            "id": "outside",
            "ts": "2026-12-01T00:00:00Z",
            "revision": 2,
            "activation": name.format(digest=live.partition("-")[2]),
        },
    )

    state = leaf("page", "state", page_dir)
    assert state.exit_code == 0, state.output
    assert files_model.revision_names(page_dir) == {1: f"{live}.html"}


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
