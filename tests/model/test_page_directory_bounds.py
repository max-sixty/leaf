"""A page's directory holds Leaf's own files beside the author's, and whatever it holds,
Leaf reads its revisions from it and writes the page's state in it, and nowhere else."""

import json
import os
import shutil

import pytest
from interact_support import PAGE, fresh_process, leaf
from leaf_support import run_leaf

from leaf.base import files as files_model
from leaf.base.refusals import PageUnreadable, Refused
from leaf.pages import vendoring as vendoring_model
from leaf.records import revisioning as revisioning_model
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


@pytest.mark.parametrize("by", ["manifest", "link"])
def test_a_revision_brings_no_file_from_outside_its_page(page_dir, tmp_path, by):
    """Files edited by hand can't bring one from elsewhere onto the page, whether a
    manifest names it or a link stands in for a file a revision captured."""
    outside = tmp_path / "outside.txt"
    outside.write_text("Not the page's\n", encoding="utf-8")
    authored = page_dir / "page"
    authored.mkdir(exist_ok=True)
    (authored / "notes.txt").write_text("The page's own\n", encoding="utf-8")
    assert revisioning_model.activate_source(page_dir).revision == 1
    held = page_dir / "revisions"
    stored = artifact_model.manifest_path(
        page_dir, files_model.revision_name(page_dir, 1)
    )
    manifest = json.loads(stored.read_bytes())
    if by == "link":
        digest = manifest["resources"]["/page/notes.txt"].removeprefix("sha256:")
        captured = held / f"{digest}.txt"
        captured.unlink()
        captured.symlink_to(outside)
    else:
        manifest["resources"]["/page/notes.txt"] = os.path.relpath(
            outside.with_suffix(""), held
        )
        stored.write_text(json.dumps(manifest), encoding="utf-8")

    with pytest.raises(PageUnreadable, match="leads out of its `revisions/`"):
        artifact_model.read_artifact(page_dir, 1)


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
            pytest.raises(PageUnreadable, match="outside the page"),
        ):
            artifact_model.read_artifact(page_dir, 1)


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

    refused = run_leaf("page", "picture", page_dir, photo.with_suffix(""), check=False)
    assert refused.returncode != 0 and "has no message" in refused.stdout
    assert photo.read_bytes() == b"a photo"
