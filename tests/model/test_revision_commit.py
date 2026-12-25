"""A save becomes the page's next revision whole or not at all, and nothing the user
sends waits while Leaf checks it."""

import errno
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from interact_support import (
    PAGE,
    STATED_TIMEOUT,
    append_command,
    comment,
    fresh_process,
    leaf,
    moved_threads,
    stamp_version,
    state_json,
)

from leaf.agents import thread as thread_model
from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision, list_revisions
from leaf.log.events import build_threads
from leaf.records import revision_activation as revision_activation_model
from leaf.records import revisioning as revisioning_model
from leaf.records.revisioning import activate_source
from leaf.records.stamping import cmd_stamp
from leaf.serving.media import media_name
from leaf.serving.samples import Samples
from leaf.serving.served_state.service import LivePage, PageStateService
from leaf.source import revision_artifact as artifact_model
from leaf.source.revision_artifact import read_artifact, read_revision

ORIGINAL = PAGE.replace(
    "<h2>Plan</h2>", '<h2>Plan</h2><p id="alpha">Alpha</p><p id="gamma">Gamma</p>'
)
REVISED = ORIGINAL.replace(
    '<p id="alpha">Alpha</p><p id="gamma">Gamma</p>', '<p id="alpha">Beta</p>'
)


class Stopped(BaseException):
    """The process ending where it stands, past every `except Exception`."""


def _commented(page_dir) -> list[str]:
    """A page live as `ORIGINAL`, with a thread on each of its two paragraphs."""
    (page_dir / "index.html").write_text(ORIGINAL)
    stamp_version(page_dir)
    return [
        json.loads(comment(page_dir, "--quote", quote, "--text", "Keep this").output)[
            "id"
        ]
        for quote in ("Alpha", "Gamma")
    ]


def _read(page_dir, threads):
    activate_source(page_dir)


def _stamp(page_dir, threads):
    cmd_stamp(page_dir, "Revised")


def _reply(page_dir, threads):
    replied = leaf(
        *("thread", "reply", page_dir, threads[0], "--quote", "Beta"),
        *("--text", "Reworded.", "--resolve"),
    )
    assert replied.exit_code == 0, replied.output


@pytest.mark.parametrize(
    ("bring", "kinds"),
    [
        (_read, ["activation"]),
        (_stamp, ["version"]),
        (_reply, ["reply", "resolve"]),
    ],
)
def test_a_revision_goes_live_whole_wherever_it_is_stopped(
    page_dir, monkeypatch, bring, kinds
):
    """Stopped at its first write to disk, then its second, and so on: until the event
    lands the page is the revision before, its log unchanged and its threads on their
    words, and once it does the revision is live with every thread it moved and
    whatever came with it."""
    threads = _commented(page_dir)
    before = read_events(page_dir)
    stored = set((page_dir / "revisions").iterdir())
    (page_dir / "index.html").write_text(REVISED)
    fsync = os.fsync
    stops = 0
    while latest_revision(page_dir) == 1:
        stops += 1
        remaining = stops

        def stopping(descriptor):
            nonlocal remaining
            fsync(descriptor)
            remaining -= 1
            if not remaining:
                raise Stopped

        with (
            fresh_process(),
            monkeypatch.context() as fault,
            pytest.raises(Stopped),
        ):
            fault.setattr(os, "fsync", stopping)
            bring(page_dir, threads)
        with fresh_process():
            if latest_revision(page_dir) == 1:
                assert read_events(page_dir) == before
                assert read_artifact(page_dir, 1).html == ORIGINAL.encode()
                # The next stop meets every write again.
                for left in set((page_dir / "revisions").iterdir()) - stored:
                    left.unlink()

    assert stops > 1, "the revision's files were not on disk before its event"
    with fresh_process():
        events = read_events(page_dir)
        assert [event["kind"] for event in events[len(before) :]] == kinds
        assert read_artifact(page_dir, 2).html == REVISED.encode()
        assert not activate_source(page_dir).created
        moved = {move["thread"]: move["anchor"] for move in moved_threads(events)}
    placed = {
        name: thread["anchor"] for name, thread in build_threads(events, {}).items()
    }
    assert moved[threads[1]] is None and placed[threads[1]] is None
    if bring is _reply:
        assert threads[0] not in moved and placed[threads[0]]["quote"] == "Beta"
    else:
        assert moved[threads[0]] == placed[threads[0]] == {"element": "alpha"}


@pytest.mark.parametrize("fails", ["store_artifact", "append"])
def test_a_save_with_no_room_leaves_the_last_revision_live(
    page_dir, monkeypatch, fails
):
    """Reading the page says why the save isn't live, the user can still comment, and
    the save goes live once there is room, with nothing saved again."""
    (page_dir / "index.html").write_text(ORIGINAL)
    assert activate_source(page_dir).created
    (page_dir / "index.html").write_text(REVISED)

    def full(*args, **kwargs):
        raise OSError(errno.ENOSPC, os.strerror(errno.ENOSPC))

    pwrite = os.pwrite
    log = (page_dir / "events.jsonl").read_bytes()

    def part_of_it(descriptor, data, at):
        if at > len(log):
            full()
        return pwrite(descriptor, data[: len(data) // 2], at)

    with monkeypatch.context() as fault:
        if fails == "append":
            fault.setattr(os, "pwrite", part_of_it)
        else:
            fault.setattr(revision_activation_model, "store_artifact", full)
        with LivePage(page_dir).state_read() as (context, _reading, _error):
            assert context.active["revision"] == 1
        error = activate_source(page_dir).error
        assert error is not None and "No space left on device" in error
    assert (page_dir / "events.jsonl").read_bytes() == log
    append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Still here?",
            "anchor": {"element": "alpha", "quote": "Alpha"},
        },
    )
    assert activate_source(page_dir).created
    assert read_artifact(page_dir, 2).html == REVISED.encode()


def test_two_leaves_that_type_a_file_differently_share_its_revision(
    page_dir, monkeypatch
):
    """A server keeps the Leaf it started with while the agent's commands run a newer
    one, so what a Leaf works out from the source is no part of what it saved."""
    (page_dir / "page").mkdir()
    (page_dir / "page" / "rows.yaml").write_text("a: 1\n")
    (page_dir / "index.html").write_text(ORIGINAL)
    assert activate_source(page_dir).created
    typed = artifact_model.resource_type
    monkeypatch.setattr(
        artifact_model,
        "resource_type",
        lambda path: "text/other" if path.endswith(".yaml") else typed(path),
    )
    with fresh_process():
        assert not activate_source(page_dir).created
        assert list_revisions(page_dir) == [1]


def test_a_revision_keeps_an_image_the_page_no_longer_holds(page_dir):
    image = b'<svg xmlns="http://www.w3.org/2000/svg"/>'
    name = media_name(image, ".svg")
    (page_dir / "media").mkdir(exist_ok=True)
    (page_dir / "media" / name).write_bytes(image)
    (page_dir / "index.html").write_text(
        ORIGINAL.replace("</main>", f'<img alt="A mark" src="/media/{name}"></main>')
    )
    assert activate_source(page_dir).created
    (page_dir / "index.html").write_text(ORIGINAL)
    (page_dir / "media" / name).unlink()
    assert activate_source(page_dir).created
    with fresh_process():
        assert read_artifact(page_dir, 1).resources[f"/media/{name}"].data == image


def test_a_moved_thread_can_be_taken_back_and_left_out_of_an_export(page_dir, tmp_path):
    """The log keeps where each revision moved a thread, and a reading applies a move
    only to a thread it shows."""
    first, second = _commented(page_dir)
    root = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Why Alpha?",
            "anchor": {"element": "alpha", "quote": "Alpha"},
        },
    )
    (page_dir / "index.html").write_text(REVISED)
    assert activate_source(page_dir).created
    out = tmp_path / "page.html"
    exported = leaf("page", "export", page_dir, "--draft", "--runtime", "--out", out)
    assert exported.exit_code == 0, exported.output
    assert "Why Alpha?" not in out.read_text() and root["id"] not in out.read_text()
    append_command(page_dir, {"kind": "undo", "author": "user", "undoes": root["id"]})
    placed = {t["id"]: t["anchor"] for t in state_json(page_dir)["threads"]}
    assert placed == {first: {"element": "alpha"}, second: None}


def _tab(page_dir, _question):
    PageStateService(page_dir).page_state()


def _answer(page_dir, question):
    thread_model.post_reply(page_dir, {"parent": question}, "Reworded.")


@pytest.mark.parametrize("bring", [_tab, _answer])
def test_the_user_comments_while_a_save_is_checked(page_dir, monkeypatch, bring):
    """A tab's read or the agent's reply brings a save live, and a check of a large page
    takes a second. What the user sends meanwhile lands without waiting."""
    (page_dir / "index.html").write_text(ORIGINAL)
    assert activate_source(page_dir).created
    said = {"kind": "comment", "author": "user", "revision": 1}
    question = append_command(page_dir, {**said, "text": "Why?"})["id"]
    (page_dir / "index.html").write_text(REVISED)
    checking, release = threading.Event(), threading.Event()
    original = revisioning_model.check_source

    def held(*args):
        checking.set()
        assert release.wait(STATED_TIMEOUT), "the check was never released"
        return original(*args)

    monkeypatch.setattr(revisioning_model, "check_source", held)
    with ThreadPoolExecutor(max_workers=2) as threads:
        brought = threads.submit(bring, page_dir, question)
        try:
            assert checking.wait(STATED_TIMEOUT), "nothing checked the save"
            sent = threads.submit(append_command, page_dir, {**said, "text": "Hello"})
            assert sent.result(timeout=STATED_TIMEOUT)["seq"] == 3
        finally:
            release.set()
        brought.result(timeout=STATED_TIMEOUT)
    assert read_revision(page_dir, 2).document.data == REVISED.encode()


@pytest.mark.parametrize("bring", [_read, _reply])
def test_a_check_another_process_overtook_is_made_again(page_dir, monkeypatch, bring):
    """Two processes check one save at once, each ahead of the page's transaction. The
    second to open one finds the save live, so its own check, which says to put it live,
    no longer stands: the save is one revision, and a reply lands on it."""
    threads = _commented(page_dir)
    (page_dir / "index.html").write_text(REVISED)
    ahead = revisioning_model.check_ahead

    def overtaken(page):
        ahead(page)
        monkeypatch.setattr(revisioning_model, "check_ahead", ahead)
        with fresh_process():
            assert activate_source(page_dir).created

    monkeypatch.setattr(revisioning_model, "check_ahead", overtaken)
    bring(page_dir, threads)
    assert list_revisions(page_dir) == [1, 2]
    live = [event for event in read_events(page_dir) if "activation" in event]
    assert [event["kind"] for event in live] == ["version", "activation"]


def test_a_reply_that_brings_a_version_serves_each_move_as_its_threads_place(page_dir):
    """The event says where the version moved other threads. The page is served each
    move as that thread's anchor, and never inside the reply it shows."""
    threads = _commented(page_dir)
    (page_dir / "index.html").write_text(REVISED)
    _reply(page_dir, threads)
    assert threads[1] in read_events(page_dir)[-2]["moved"]
    state = PageStateService(page_dir, source=LivePage(page_dir)).page_state()
    [shown] = state["browser"]["views"].values()
    served = {thread["id"]: thread for thread in shown["thread"]["threads"]}
    assert served[threads[1]]["anchor"] is None
    assert not any("moved" in m for t in served.values() for m in t["msgs"])


def _drawn(page_dir, revision=1, element="alpha") -> str:
    """The user's drawing on `element`, the first paragraph, sent from `revision`."""
    drawing = {
        "strokes": [[[0, 0], [40, 0]]],
        "box": [200, 20],
        "viewport": [1200, 800],
        "scheme": "light",
    }
    return append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": revision,
            "anchor": {"element": element},
            "drawing": drawing,
        },
    )["id"]


def _save(page_dir, source) -> dict:
    (page_dir / "index.html").write_text(source)
    assert activate_source(page_dir).created
    return read_events(page_dir)[-1]


def _drawn_on(page_dir, revision) -> dict | None:
    state = PageStateService(page_dir, source=LivePage(page_dir)).page_state(revision)
    [thread] = state["browser"]["views"][str(revision)]["thread"]["threads"]
    return thread["drawn_on"]


def test_a_drawing_shows_on_each_version_that_writes_its_element_as_it_was(page_dir):
    """A version that changes another element, or moves the drawing's whole, leaves the
    drawing on the page. One that changes its element takes it off, and one that puts
    the element back shows it again. A view that doesn't show it names the version it
    was drawn on."""
    _save(page_dir, REVISED)
    (page_dir / "index.html").write_text(ORIGINAL)
    cmd_stamp(page_dir, "Second")
    _drawn(page_dir, 2)
    alpha = '<p id="alpha">Alpha</p>'
    _save(page_dir, ORIGINAL.replace("Gamma", "Other"))
    _save(
        page_dir, ORIGINAL.replace(alpha, "").replace("Gamma</p>", f"Gamma</p>{alpha}")
    )
    _save(page_dir, REVISED)
    _save(page_dir, ORIGINAL.replace(alpha, ""))
    _save(page_dir, ORIGINAL)
    url = f"/revisions/{read_revision(page_dir, 2).name}.html"
    seen = {"url": url, "version": 1}
    assert [_drawn_on(page_dir, revision) for revision in range(1, 8)] == [
        *(seen, None, None, None),
        *(seen, seen, None),
    ]


def test_a_drawing_sent_after_its_element_changed_shows_only_where_it_was_drawn(
    page_dir,
):
    """The user draws on one version while the agent's next arrives, and sends it from
    the one they drew on."""
    _save(page_dir, ORIGINAL)
    _save(page_dir, REVISED)
    _drawn(page_dir)
    assert [bool(_drawn_on(page_dir, revision)) for revision in (1, 2)] == [False, True]


def test_a_drawing_on_an_element_the_page_does_not_author_stays(page_dir):
    _save(page_dir, ORIGINAL)
    _drawn(page_dir, element="made-by-a-script")
    _save(page_dir, REVISED)
    assert _drawn_on(page_dir, 2) is None


@pytest.mark.parametrize("words", ["Alpha", "Beta"])
def test_a_sample_shows_a_copied_drawing_only_on_the_element_it_was_drawn_on(
    page_dir, words
):
    _save(page_dir, ORIGINAL)
    drawing = _drawn(page_dir)
    sample = f'<template id="try" data-sample data-sample-threads="{drawing}">'
    sample += f'<h1>Try</h1><p id="alpha">{words}</p></template>'
    _save(page_dir, ORIGINAL.replace("</main>", f"{sample}</main>"))
    samples = Samples()
    child = samples.create(
        page_dir,
        read_artifact(page_dir, 2),
        read_revision(page_dir, 2).document,
        read_events(page_dir),
        {"sources": {}},
        *("try", None, None),
    )
    shown = _drawn_on(samples.pages[child].directory, 1)
    assert (shown is None) == (words == "Alpha")
