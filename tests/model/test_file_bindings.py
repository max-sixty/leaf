"""Explicit local-file grants, lossless saves, and the authenticated HTTP door."""

import json
import os
import shutil
import stat
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event

import pytest
from click.testing import CliRunner
from interact_support import (
    PAGE,
    STATED_TIMEOUT,
    TOKEN,
    check_findings,
    declare_data_input,
    fetch,
    lock_contention,
    read_page_data,
    refused_on,
    running_http_server,
    stamp_version,
)

from leaf.base.files import latest_revision
from leaf.base.locations import PATH_LOCKS, path_lock_key
from leaf.base.state import page_key, state_home
from leaf.commands.cli import cli
from leaf.log.construction import input_readings
from leaf.records.page_data import cmd_data_clear, cmd_data_set
from leaf.records.revisioning import activate_source
from leaf.source.data import read_source, write_data
from leaf.source.data_contracts import DataError
from leaf.source.file_bindings import (
    BINDINGS,
    MAX_FILE_BYTES,
    FileBindingError,
    StaleFileError,
    bind_file,
    bound_files,
    bound_paths,
    granted_files,
    labels,
    read_file,
    save_file,
)
from leaf.source.page_inputs import page_reading
from leaf.source.vocabulary import read_page_registry


def test_explicit_cli_binding_and_lossless_save(page_dir, tmp_path):
    target = tmp_path / "notes.md"
    target.write_bytes("# café\r\n\r\nhello\r\n".encode())
    target.chmod(0o640)
    result = CliRunner().invoke(
        cli, ["file", "bind", str(page_dir), "notes", str(target)]
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output) == {
        "binding": "notes",
        "path": str(target.resolve()),
        "label": "notes.md",
        "bytes": target.stat().st_size,
    }
    kept = state_home() / "file-bindings" / f"{page_key(page_dir)}.json"
    for record in (page_dir / "files.json", kept):
        assert BINDINGS.read(record) == {"bindings": {"notes": str(target.resolve())}}
    original = read_file(page_dir, "notes")
    assert original is not None
    assert original["text"] == "# café\n\nhello\n"
    saved = save_file(
        page_dir,
        "notes",
        {"revision": original["revision"], "text": "# café\nchanged\n"},
    )
    assert target.read_bytes() == "# café\r\nchanged\r\n".encode()
    assert stat.S_IMODE(target.stat().st_mode) == 0o640
    assert saved == read_file(page_dir, "notes")
    assert saved["revision"] != original["revision"]
    target.write_text("external\n")
    with pytest.raises(StaleFileError) as stale:
        save_file(page_dir, "notes", {"revision": saved["revision"], "text": "mine\n"})
    assert stale.value.current["text"] == "external\n"
    assert target.read_text() == "external\n"


def test_each_bound_file_is_named_by_its_path_among_the_pages_files(page_dir, tmp_path):
    """One file reads as its name; several read as one tree below the deepest folder
    holding them all, which a navigator lists, and never as a host path."""
    for folder in ("deploy", "docs"):
        (tmp_path / folder).mkdir()
    values = tmp_path / "deploy" / "values.yaml"
    values.write_text("replicas: 3\n")
    runbook = tmp_path / "docs" / "runbook.md"
    runbook.write_text("# Runbook\n")
    assert bind_file(page_dir, "values", values)["label"] == "values.yaml"
    assert bind_file(page_dir, "runbook", runbook)["label"] == "docs/runbook.md"
    assert {
        binding: file["label"] for binding, file in bound_files(page_dir).items()
    } == {
        "values": "deploy/values.yaml",
        "runbook": "docs/runbook.md",
    }
    snapshot = read_file(page_dir, "values")
    assert snapshot is not None
    assert snapshot["label"] == "deploy/values.yaml"
    assert labels(
        {
            "a": Path("/home/ana/proj/README.md"),
            "b": Path("/srv/site/README.md"),
            "c": Path("/srv/site/notes.md"),
            "d": Path("/srv/site/notes.md"),
        }
    ) == {
        "a": "proj/README.md",
        "b": "site/README.md",
        "c": "notes.md",
        "d": "notes.md",
    }


def test_page_state_names_each_bound_file_for_the_agent(page_dir, tmp_path):
    """A later session finds the files a page's editors edit in `leaf page state`,
    by binding, under the name the page shows and the path to write."""
    (tmp_path / "deploy").mkdir()
    values = tmp_path / "deploy" / "values.yaml"
    values.write_text("replicas: 3\n")
    runbook = tmp_path / "runbook.md"
    runbook.write_text("# Runbook\n")
    bind_file(page_dir, "values", values)
    bind_file(page_dir, "runbook", runbook)
    result = CliRunner().invoke(cli, ["page", "state", str(page_dir)])
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["files"] == {
        "runbook": {"label": "runbook.md", "path": str(runbook.resolve())},
        "values": {"label": "deploy/values.yaml", "path": str(values.resolve())},
    }


def test_a_file_in_the_page_directory_moves_with_the_page(page_dir, tmp_path):
    """A grant inside the page names its file from there, so a copy of the page,
    such as a published example in its visitor's container, edits its own copy, and
    reads it under the revision the original reads its own under, as a comment on the
    published page's file records it."""
    target = page_dir / "files" / "deploy" / "values.yaml"
    target.parent.mkdir(parents=True)
    target.write_text("replicas: 3\n")
    bind_file(page_dir, "values", target)
    assert BINDINGS.read(page_dir / "files.json") == {
        "bindings": {"values": "files/deploy/values.yaml"}
    }
    copy = tmp_path / "copy"
    shutil.copytree(page_dir, copy)
    current = read_file(copy, "values")
    original = read_file(page_dir, "values")
    assert current is not None and original is not None
    assert current["revision"] == original["revision"]
    save_file(
        copy, "values", {"revision": current["revision"], "text": "replicas: 4\n"}
    )
    assert (copy / "files" / "deploy" / "values.yaml").read_text() == "replicas: 4\n"
    assert target.read_text() == "replicas: 3\n"


def test_the_pages_own_record_grants_only_files_in_its_directory(
    server, page_dir, tmp_path
):
    """Whoever writes the page can write its `files.json`, so a path there that leaves
    the page's directory, however it is spelled, names no file to read, save or name
    others by. A file it names inside the directory reaches only that directory."""
    outside = tmp_path / "outside.txt"
    outside.write_text("kept\n")
    (page_dir / "linked.txt").symlink_to(outside)
    (page_dir / "linked").symlink_to(tmp_path)
    (page_dir / "notes.txt").write_text("notes\n")
    (page_dir / "beside.txt").write_text("beside\n")
    written = {
        "absolute": str(outside),
        "climbing": os.path.relpath(outside, page_dir),
        "winding": f"page/../{os.path.relpath(outside, page_dir)}",
        "link": "linked.txt",
        "through": "linked/outside.txt",
        "notes": "notes.txt",
    }
    BINDINGS.write(page_dir / "files.json", {"bindings": written})

    for binding in written.keys() - {"notes"}:
        for path in ("", "/beside?path=outside.txt", f"/beside?path={outside}"):
            _status, raw = fetch(f"{server}/api/files/{binding}{path}")
            assert b"kept" not in raw, (binding, path)
        with pytest.raises(FileBindingError):
            save_file(page_dir, binding, {"revision": "0" * 64, "text": "changed\n"})
    sources = json.loads(fetch(f"{server}/api/state")[1])["data"]["sources"]
    assert "kept" not in json.dumps(sources)
    assert sources["notes"]["value"]["text"] == "notes\n"
    beside = f"{server}/api/files/notes/beside?path="
    assert fetch(f"{beside}beside.txt") == (200, b"beside\n")
    for name in (str(outside), os.path.relpath(outside, page_dir), "linked.txt"):
        assert fetch(beside + urllib.parse.quote(name))[0] == 404
    assert outside.read_text() == "kept\n"


def test_a_grant_outside_the_page_stays_with_the_page_it_was_given_to(
    page_dir, tmp_path
):
    """A copy of the page holds none of its grants of files outside it, and the agent
    hears how to give it one. Neither does a new page made where a deleted one stood, or
    a page moved there. A binding names one file: moving it into the page's directory
    and out again leaves no grant behind."""
    outside = tmp_path / "outside.txt"
    outside.write_text("outside\n")
    inside = page_dir / "inside.txt"
    inside.write_text("inside\n")
    bind_file(page_dir, "notes", outside)
    copy = tmp_path / "copy"
    shutil.copytree(page_dir, copy)
    assert bound_paths(copy) == {}
    named = granted_files(copy)["notes"]
    assert named["path"] == str(outside.resolve())
    assert f"leaf file bind {copy} notes {outside.resolve()}" in named["error"]

    bind_file(page_dir, "notes", inside)
    assert bound_paths(page_dir) == {"notes": inside.resolve()}
    bind_file(page_dir, "notes", outside)
    assert bound_paths(page_dir) == {"notes": outside.resolve()}

    (copy / "own.txt").write_text("own\n")
    bind_file(copy, "notes", copy / "own.txt")
    page_dir.rename(tmp_path / "aside")
    copy.rename(page_dir)
    assert bound_paths(page_dir) == {"notes": page_dir.resolve() / "own.txt"}

    shutil.rmtree(page_dir)
    result = CliRunner().invoke(cli, ["page", "init", str(page_dir)])
    assert result.exit_code == 0, result.output
    assert bound_paths(page_dir) == {}


def test_file_saves_preserve_special_permission_bits(page_dir, tmp_path):
    target = tmp_path / "executable"
    target.write_text("original\n")
    bind_file(page_dir, "executable", target)
    snapshot = read_file(page_dir, "executable")
    for mode in (0o2755, 0o6755, 0o1755):
        target.chmod(mode)
        assert stat.S_IMODE(target.stat().st_mode) == mode
        text = f"saved {mode:o}\n"
        assert snapshot is not None
        snapshot = save_file(
            page_dir, "executable", {"revision": snapshot["revision"], "text": text}
        )
        assert target.read_text() == text
        assert stat.S_IMODE(target.stat().st_mode) == mode


def test_cli_unbinding_revokes_open_editor_access_only_for_its_grant(
    server, page_dir, tmp_path
):
    target = tmp_path / "notes.txt"
    target.write_text("saved work\n")
    bind_file(page_dir, "notes", target)
    original = read_file(page_dir, "notes")
    bind_file(page_dir, "other", target)
    state_url = f"{server}/api/state"
    assert set(json.loads(fetch(state_url)[1])["files"]) == {"notes", "other"}
    before = page_reading(page_dir)

    for _ in range(2):
        result = CliRunner().invoke(cli, ["file", "unbind", str(page_dir), "notes"])
        assert result.exit_code == 0, result.output
        assert json.loads(result.output) == {"binding": "notes", "bound": False}
    assert page_reading(page_dir) != before
    assert set(json.loads(fetch(state_url)[1])["files"]) == {"other"}
    url = f"{server}/api/files/notes"
    assert fetch(url) == (200, b"null")
    assert original is not None
    posted = json.dumps(
        {"revision": original["revision"], "text": "old draft\n"}
    ).encode()
    status, raw = fetch(url, data=posted)
    assert status == 400
    assert json.loads(raw)["error"] == (
        "No file is bound as 'notes'. Run `leaf file bind` to choose one."
    )
    assert target.read_text() == "saved work\n"
    assert read_file(page_dir, "other") == original


def test_only_bound_supported_files_can_be_read_or_saved(page_dir, tmp_path):
    target = tmp_path / "file.txt"
    for content in (
        b"\xff",
        b"binary\0",
        b"mixed\r\nnew\n",
        b"old\r",
        b"x" * (MAX_FILE_BYTES + 1),
    ):
        target.write_bytes(content)
        with pytest.raises(FileBindingError):
            bind_file(page_dir, "notes", target)
    target.write_bytes(b"original\n")
    with pytest.raises(FileBindingError):
        read_file(page_dir, str(target))
    with pytest.raises(FileBindingError):
        bind_file(page_dir, "../notes", target)
    bind_file(page_dir, "notes", target)
    snapshot = read_file(page_dir, "notes")
    assert snapshot is not None
    for body in (
        {},
        {"revision": snapshot["revision"], "text": 5},
        {"revision": "old", "text": ""},
        {"revision": snapshot["revision"], "text": "x", "path": str(target)},
        {"revision": snapshot["revision"], "text": "binary\0"},
        {"revision": snapshot["revision"], "text": "x" * (MAX_FILE_BYTES + 1)},
    ):
        with pytest.raises(FileBindingError):
            save_file(page_dir, "notes", body)
    assert target.read_bytes() == b"original\n"
    with pytest.raises(FileBindingError):
        bind_file(page_dir, "grants", BINDINGS.file(page_dir / "files.json"))
    substitute = tmp_path / "other.txt"
    substitute.write_bytes(b"private\n")
    target.unlink()
    target.symlink_to(substitute)
    with pytest.raises(FileBindingError):
        read_file(page_dir, "notes")
    with pytest.raises(FileBindingError):
        assert snapshot is not None
        save_file(
            page_dir, "notes", {"revision": snapshot["revision"], "text": "overwrite\n"}
        )
    assert substitute.read_bytes() == b"private\n"
    assert read_file(page_dir, "other") is None


def test_rebinding_cannot_apply_an_old_buffer_to_an_identical_other_file(
    page_dir, tmp_path
):
    first, second = tmp_path / "first.txt", tmp_path / "second.txt"
    first.write_text("same\n")
    second.write_text("same\n")
    bind_file(page_dir, "notes", first)
    original = read_file(page_dir, "notes")
    bind_file(page_dir, "notes", second)
    rebound = read_file(page_dir, "notes")
    assert rebound is not None
    assert original is not None
    assert rebound["revision"] != original["revision"]
    with pytest.raises(StaleFileError):
        assert original is not None
        save_file(
            page_dir,
            "notes",
            {"revision": original["revision"], "text": "old buffer\n"},
        )
    assert second.read_text() == "same\n"


def test_two_pages_share_one_target_write_lock(tmp_path, monkeypatch):
    from leaf.source import file_bindings

    target = tmp_path / "shared.txt"
    target.write_text("original\n")
    pages = [tmp_path / "one", tmp_path / "two"]
    for page in pages:
        page.mkdir()
        bind_file(page, "notes", target)
    read_file_result = read_file(pages[0], "notes")
    assert read_file_result is not None
    revision = read_file_result["revision"]
    waiting = lock_contention(monkeypatch, PATH_LOCKS / f"{path_lock_key(target)}.lock")
    replacing = Event()
    replace = file_bindings.replace_bytes

    def held_replace(writes):
        replacing.set()
        assert waiting.wait(STATED_TIMEOUT), (
            "second page did not wait on the target lock"
        )
        replace(writes)

    monkeypatch.setattr(file_bindings, "replace_bytes", held_replace)
    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(
            save_file, pages[0], "notes", {"revision": revision, "text": "first\n"}
        )
        assert replacing.wait(STATED_TIMEOUT)
        second = executor.submit(
            save_file, pages[1], "notes", {"revision": revision, "text": "second\n"}
        )
        assert first.result(timeout=STATED_TIMEOUT)["text"] == "first\n"
        with pytest.raises(StaleFileError):
            second.result(timeout=STATED_TIMEOUT)
    assert target.read_text() == "first\n"


def test_the_file_door_requires_the_key(server, page_dir, tmp_path):
    """A save of a bound file needs the page's key. Bound files stand outside
    revisions, so a tab yet to take in the newest revision saves as any other tab
    does."""
    target = tmp_path / "notes.txt"
    target.write_text("hello\n")
    bind_file(page_dir, "notes", target)
    original = read_file(page_dir, "notes")
    assert original is not None
    url = f"{server}/api/files/notes"
    assert fetch(url, token=None)[0] == 401
    assert json.loads(fetch(url)[1]) == original
    assert fetch(f"{server}/files.json")[0] == 404
    # A binding the page lacks reads as no file, and only a save against it refuses.
    assert fetch(f"{server}/api/files/unbound") == (200, b"null")
    posted = json.dumps({"revision": original["revision"], "text": "edited\n"}).encode()
    assert fetch(f"{server}/api/files/unbound", data=posted)[0] == 400
    assert fetch(url, data=b"[]")[0] == 400
    shown = latest_revision(page_dir)
    (page_dir / "index.html").write_text(
        PAGE.replace("</main>", "<p>Later.</p></main>")
    )
    activation = activate_source(page_dir)
    assert activation.error is None and activation.revision != shown, activation
    status, raw = fetch(url, data=posted, headers={"Leaf-View-Revision": str(shown)})
    assert status == 200, raw
    assert json.loads(raw)["text"] == "edited\n"
    assert target.read_text() == "edited\n"
    status, raw = fetch(url, data=posted)
    assert status == 409
    assert json.loads(raw)["current"]["text"] == "edited\n"

    target.unlink()
    for operation in ({}, {"data": posted}):
        status, raw = fetch(url, **operation)
        assert status == 400
        assert json.loads(raw)["error"].startswith("Could not access the bound file:")
        assert str(target.parent).encode() not in raw

    from leaf.pages.hosting import LeafHTTPServer
    from leaf.pages.page_snapshot import capture_page_snapshot
    from leaf.serving.http import page_endpoint
    from leaf.source.revision_artifact import read_artifact, read_revision

    revision = latest_revision(page_dir)
    assert revision is not None
    artifact = read_revision(page_dir, revision)
    assert "/files.json" not in read_artifact(page_dir, revision).resources
    snapshot = capture_page_snapshot(page_dir, artifact.document, revision, url="/")
    preview = LeafHTTPServer(
        ("127.0.0.1", 0), page_endpoint(page_dir, TOKEN, page_snapshot=snapshot)
    )
    with running_http_server(preview):
        address = f"http://127.0.0.1:{preview.server_address[1]}"
        assert fetch(f"{address}/files.json")[0] == 404
        assert fetch(f"{address}/api/files/notes") == (200, b"null")
        assert fetch(f"{address}/api/files/notes", data=posted)[0] == 403


def test_a_live_page_answers_the_files_a_bound_file_names_sandboxed(
    server, page_dir, tmp_path
):
    """A file a bound file names by a path from its folder, as a README names its
    pictures, answers beside the binding, above the file's folder too, through the
    page's key, and sandboxed, so an SVG opened on its own runs no script as the page.
    Leaf's own state stays unread."""
    (tmp_path / "docs").mkdir()
    readme = tmp_path / "docs" / "README.md"
    readme.write_text("![logo](../logo.svg)\n")
    logo = tmp_path / "logo.svg"
    logo.write_text('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>')
    bind_file(page_dir, "readme", readme)
    address = f"{server}/api/files/readme/beside?path=../logo.svg"
    with urllib.request.urlopen(f"{address}&t={TOKEN}") as answer:
        assert answer.read() == logo.read_bytes()
        assert answer.headers["Content-Type"].startswith("image/svg+xml")
        assert answer.headers["Content-Security-Policy"] == "sandbox"
    assert fetch(address, token=None)[0] == 401
    assert fetch(f"{server}/api/files/readme/beside?path=missing.png")[0] == 404
    kept = state_home() / "kept.txt"
    kept.parent.mkdir(parents=True, exist_ok=True)
    kept.write_text("private\n")
    beside = f"{server}/api/files/readme/beside?path="
    assert fetch(beside + urllib.parse.quote(str(kept)))[0] == 404
    shared = tmp_path / "shared.txt"
    shared.write_text("shared\n")
    assert fetch(beside + urllib.parse.quote(str(shared))) == (200, b"shared\n")


def test_a_bound_file_write_moves_the_page_reading_and_its_source_s_run(
    server, page_dir, tmp_path
):
    """An editor reads its file only when the state answer's source for the binding
    names another write, so a write outside Leaf moves the reading a visible tab polls
    and that source's run, and so do rewriting the same bytes, a same-size rewrite that
    puts the old modification time back, and a file going missing, which the
    source then reports, and a symlink put in its path, which a read refuses, and
    taken out again."""
    folder = tmp_path / "notes"
    folder.mkdir()
    target = folder / "notes.txt"
    target.write_text("hello\n")
    bind_file(page_dir, "notes", target)

    def source():
        return json.loads(fetch(f"{server}/api/state")[1])["data"]["sources"]["notes"]

    def moves(change):
        """The source after `change`, which moved the page's reading and the run."""
        ran, reading = source()["run"], page_reading(page_dir)
        change()
        after = source()
        assert page_reading(page_dir) != reading
        assert after["run"] != ran
        return after

    # The first state read activates the page, which moves its reading once.
    ran = source()["run"]
    reading = page_reading(page_dir)
    assert (source()["run"], page_reading(page_dir)) == (ran, reading)

    assert moves(lambda: target.write_text("ALPHA\n"))["value"]["text"] == "ALPHA\n"
    assert moves(lambda: target.write_text("ALPHA\n"))["value"]["text"] == "ALPHA\n"

    def same_size_at_the_old_time():
        written = target.stat()
        target.write_text("BRAVO\n")
        os.utime(target, ns=(written.st_atime_ns, written.st_mtime_ns))

    assert moves(same_size_at_the_old_time)["value"]["text"] == "BRAVO\n"
    aside = tmp_path / "aside"
    missing = moves(lambda: target.rename(aside))
    assert (
        missing["error"]
        == "Could not access the bound file: No such file or directory."
    )
    assert moves(lambda: aside.rename(target))["value"]["text"] == "BRAVO\n"

    moved = tmp_path / "moved"

    def indirect():
        folder.rename(moved)
        folder.symlink_to(moved)

    def direct():
        folder.unlink()
        moved.rename(folder)

    assert "symlink" in moves(indirect)["error"]
    assert moves(direct)["value"]["text"] == "BRAVO\n"


def test_a_bound_file_is_the_page_s_source_under_its_binding(
    server, page_dir, tmp_path
):
    """A widget shows a bound file by binding its id as it would any source, with no
    editor on the page: a `text-document` of the file's label, text and revision, read
    again as the file changes. Its revision digests that value, as every source's
    does, so a copy of it, as a live sample takes, reads as the same revision, and a
    new label is a new revision a held tab is sent. The door refuses a comment on a
    value the widget can't draw, as a file it can't read, while admitting one on a
    value since replaced. The file is what changes the source, so `leaf data set` and
    `leaf data clear` refuse the id and the widget's construction names the file to
    edit."""
    (tmp_path / "sub").mkdir()
    target = tmp_path / "sub" / "README.md"
    target.write_text("# Notes\n")
    bind_file(page_dir, "readme", target)
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</main>",
            '<lf-text-document id="readme-preview" source="readme" '
            'preview="markdown"></lf-text-document>\n</main>',
        )
    )
    stamp_version(page_dir)
    read = read_page_data(page_dir)["sources"]["readme"]
    saved = read_file(page_dir, "readme")
    assert saved is not None
    assert (read["contract"], read["value"]) == (
        "text-document",
        {
            "key": "readme",
            "name": "README.md",
            "text": "# Notes\n",
            "revision": saved["revision"],
        },
    )
    copied = tmp_path / "copy"
    copied.mkdir()
    write_data(
        copied,
        {"readme": {k: read[k] for k in ("contract", "run", "updated", "value")}},
    )
    registry = read_page_registry(page_dir).registry
    copy = read_source(copied, "readme", registry)
    assert copy is not None
    assert copy["revision"] == read["revision"]

    def comment(source_revision, attempt):
        event = {
            "kind": "comment",
            "revision": 1,
            "text": "Say what the notes are for.",
            "anchor": {
                "element": "readme-preview",
                "datum": "source",
                "source": "readme",
                "source_revision": source_revision,
                "quote": "Notes",
            },
            "attempt": attempt,
        }
        return fetch(f"{server}/api/event", data=json.dumps(event).encode())

    status, body = comment(read["revision"], "file_source_comment_1")
    assert status == 200, body

    # Binding a file outside its folder names it by a longer path, which reaches a tab
    # holding the reading before it.
    held = json.loads(fetch(f"{server}/api/state")[1])["browser"]["basis"]["key"]
    (tmp_path / "other.md").write_text("Other.\n")
    bind_file(page_dir, "other", tmp_path / "other.md")
    relabelled = read_page_data(page_dir)["sources"]["readme"]
    assert relabelled["value"]["name"] == "sub/README.md"
    assert relabelled["revision"] != read["revision"]
    tail = json.loads(
        fetch(f"{server}/api/state", headers={"Leaf-Held-Basis": held})[1]
    )
    changes = {tuple(change["at"]): change.get("value") for change in tail["patch"]}
    assert changes[("data", "sources", "readme", "value")]["name"] == "sub/README.md"

    target.write_bytes(b"\x00")
    unreadable = read_page_data(page_dir)["sources"]["readme"]
    assert unreadable["error"] == "File contains binary control characters."
    status, body = comment(unreadable["revision"], "file_source_comment_2")
    assert status == 400
    assert refused_on(body).code == "datum-undrawn-source"
    status, body = comment(read["revision"], "file_source_comment_3")
    assert status == 200, body

    with pytest.raises(DataError, match="'readme' is a bound file"):
        cmd_data_set(page_dir, "readme", "# Notes\n")
    with pytest.raises(DataError, match="'readme' is a bound file"):
        cmd_data_clear(page_dir, "readme")
    readings = input_readings(
        {"id": "readme-preview", "source": "readme"},
        registry["lf-text-document"],
        read_page_data(page_dir),
        page_dir,
        bound_paths(page_dir),
    )
    assert readings["document"]["edit"]["file"] == str(target.resolve())


def test_an_input_of_another_contract_can_t_take_a_bound_file(page_dir, tmp_path):
    """A widget input reading another contract than a file's draws nothing from it, so
    `page check` refuses markup that binds a file's id there, and the widget's
    construction says the input has no value it can draw."""
    declare_data_input(page_dir, "count", {"type": "number"}, activate=False)
    target = tmp_path / "count.txt"
    target.write_text("3\n")
    bind_file(page_dir, "count", target)
    status, findings = check_findings(page_dir)
    assert status != 0
    assert [finding.code for finding in findings if finding.refuses] == [
        "file-contract"
    ]

    registry = read_page_registry(page_dir).registry
    reading = input_readings(
        {"id": "test-data", "source": "count"},
        registry["lf-test-data"],
        read_page_data(page_dir),
        page_dir,
        bound_paths(page_dir),
    )["data"]
    assert (reading["available"], "value" in reading) == (False, False)
