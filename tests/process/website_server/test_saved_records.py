"""How a container's saved website record restores a fresh release: stored chunks,
publication dates, comments, choices, private revisions and installed layers; and how
the website's server publishes each page as it changes."""

import asyncio
import hashlib
import io
import itertools
import json
import os
import queue
import re
import shutil
import tarfile
import threading
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from interact_support import (
    PAGE,
    STATED_TIMEOUT,
    append_command,
    fresh_imports,
    running_http_server,
    stamp_version,
)

from leaf.base.event_reader import read_events
from leaf.base.files import revision_name
from leaf.pages.hosting import LeafHTTPServer
from leaf.records import revisioning
from leaf.serving import drafts as drafts_model
from leaf.source.file_bindings import bind_file
from leaf.source.revision_artifact import revision_path
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import page_layer
from leaf_website import server as website_server
from leaf_website import storage
from process.website_server import (
    FakeCodexHarness,
    get,
    post,
    write_manifest,
)


@contextmanager
def durable_page_store():
    """A real HTTP store boundary; Leaf still performs every admission and fold."""
    stored: dict = {
        "publications": [],
        "records": {},
        "drafts": {},
        "staged": {},
        "blobs": {},
        "uploads": [],
        "restores": 0,
        "truncate": False,
        "corrupt_restores": 0,
        "inventories": 0,
        "fail": False,
        # Whether the next drafts save loses its answer after the store has had it.
        "lose": False,
        # The release the store serves, the one `write_manifest` names.
        "release": "0" * 64,
        # Notified after each publication the store takes.
        "published": threading.Condition(),
    }

    class Store(BaseHTTPRequestHandler):
        def refused(self):
            # As the session object does (`pageStore`), refuse a container on another
            # release before reading or writing anything.
            if self.headers["Leaf-Release"] == stored["release"]:
                return False
            self.send_response(409)
            self.end_headers()
            self.wfile.write(
                f"the page store serves release {stored['release']}".encode()
            )
            return True

        def do_GET(self):
            assert self.path == "/records"
            if self.refused():
                return
            stored["restores"] += 1
            self.send_response(200)
            self.send_header("Content-Type", "application/x-tar")
            self.end_headers()
            with tarfile.open(fileobj=self.wfile, mode="w|") as archive:

                def add(name, data):
                    member = tarfile.TarInfo(name)
                    member.size = len(data)
                    archive.addfile(member, io.BytesIO(data))

                add(
                    "records.json",
                    json.dumps(
                        {"records": stored["records"], "drafts": stored["drafts"]}
                    ).encode(),
                )
                names = dict.fromkeys(
                    digest
                    for record in stored["records"].values()
                    for file in record.values()
                    for digest in file["chunks"]
                )
                corrupt = stored["corrupt_restores"] > 0
                if corrupt:
                    stored["corrupt_restores"] -= 1
                for index, digest in enumerate(names):
                    blob = stored["blobs"][digest]
                    if corrupt and index == 0:
                        # Same byte length, reordered bytes (models container relay corruption).
                        blob = blob[::-1] if blob != blob[::-1] else b"X" + blob[1:]
                    add(digest, blob)
                    if stored["truncate"]:
                        break

        def do_PUT(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            if self.refused():
                return
            if self.path.startswith("/blobs/"):
                assert len(body) <= 1024 * 1024
                digest = self.path.removeprefix("/blobs/")
                assert hashlib.sha256(body).hexdigest() == digest
                stored["blobs"][digest] = body
                stored["uploads"].append(digest)
            elif self.path == "/drafts":
                # As the Durable Object does (`saveDrafts`), take the store only over
                # the one it replaces, and answer with the store held.
                save = json.loads(body)
                held = stored["drafts"].get(save["root"])
                if save["replaces"] == (
                    held and {"store": held["store"], "version": held["version"]}
                ):
                    held = stored["drafts"][save["root"]] = save["drafts"]
                if stored["lose"]:
                    stored["lose"] = False
                    self.send_response(503)
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps({"drafts": held}).encode())
                return
            elif self.path == "/prepare":
                stored["inventories"] += 1
                publication = json.loads(body)
                # This HTTP double supplies an opaque identity; real Worker tests
                # cover canonical hashing and replacement of staged content.
                identity = hashlib.sha256(body).hexdigest()
                stored["staged"][publication["root"]] = (identity, publication)
                digests = {
                    digest
                    for entry in (
                        *publication["record"].values(),
                        *publication["responses"].values(),
                    )
                    for digest in entry["chunks"]
                }
                self.send_response(200)
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {
                            "identity": identity,
                            "missing": [
                                digest
                                for digest in digests
                                if digest not in stored["blobs"]
                            ],
                        }
                    ).encode()
                )
                return
            else:
                assert self.path == "/publication"
                commit = json.loads(body)
                assert set(commit) == {"root", "identity"}
                identity, publication = stored["staged"][commit["root"]]
                assert commit["identity"] == identity
                if stored["fail"]:
                    self.send_response(503)
                    self.end_headers()
                    self.wfile.write(b"page store unavailable")
                    return
                with stored["published"]:
                    stored["publications"].append(publication)
                    stored["records"][publication["root"]] = publication["record"]
                    stored["published"].notify_all()
            self.send_response(204)
            self.end_headers()

        def log_message(self, format, *_args):
            pass

    with running_http_server(ThreadingHTTPServer(("127.0.0.1", 0), Store)) as server:
        yield f"http://127.0.0.1:{server.server_address[1]}", stored


def serving(
    publications: storage.Publications | None, monkeypatch
) -> storage.Publications:
    """`publications` as `server.main` serves with them, which also keep each page's
    drafts store of record (`drafts.host`)."""
    assert publications is not None
    monkeypatch.setattr(drafts_model, "host", publications.hold_drafts)
    return publications


# The root `write_manifest` serves each test's page at, which a container that restored
# it publishes once whatever it holds (`storage.Publications`).
RESTORED = frozenset({"/example"})


def settle(publications: storage.Publications, page_dir) -> None:
    """Publish `page_dir` as the server does, from a thread of its own, since
    Playwright's session fixture may already own this thread's event loop, and the
    capture of saved responses runs one."""
    with ThreadPoolExecutor(max_workers=1) as executor:
        executor.submit(publications.settle, page_dir).result()


def test_public_and_private_snapshots_keep_a_stored_revisions_publication_date(
    page_dir, monkeypatch
):
    from leaf.pages import page_snapshot

    activation = revisioning.activate_source(page_dir)
    assert activation.error is None
    revision = activation.revision
    assert not any(event["kind"] == "version" for event in read_events(page_dir))
    assert revision is not None
    # A restored container writes the page's files again.
    os.utime(revision_path(page_dir, revision), (1_700_000_000, 1_700_000_000))
    captured_at = "2030-01-01T00:00:00+00:00"
    monkeypatch.setattr(page_snapshot, "now_iso", lambda: captured_at)
    live = website_server.PageStateService(page_dir).page_state()
    public = website_server.initial_state(page_dir, "release")
    expected = live["active"]["activated_at"]
    [activated] = read_events(page_dir)
    assert expected == activated["ts"]
    assert public["active"]["activated_at"] == expected
    candidate = page_snapshot.capture_page_snapshot(
        page_dir,
        SourceDocument(PAGE.replace("Plan", "A fresh candidate")),
        revision + 1,
        url="/",
    )
    assert candidate.context.active is not None
    assert candidate.context.active["activated_at"] == captured_at


def test_website_restore_streams_shared_chunks_once_across_files_and_pages(
    tmp_path, monkeypatch
):
    from leaf_website.storage import CHUNK_BYTES, restore

    site = tmp_path / "site"
    site.mkdir()
    write_manifest(site, {"/first": ("first", "example"), "/next": ("next", "example")})
    chunks = [b"a" * CHUNK_BYTES, b"b" * CHUNK_BYTES, b"tail"]
    digests = [hashlib.sha256(chunk).hexdigest() for chunk in chunks]
    modified = 1_700_000_000.25
    shared = {"chunks": [*digests[:2], digests[0], digests[2]], "modified": modified}
    with durable_page_store() as (store_url, stored):
        stored["blobs"].update(zip(digests, chunks, strict=True))
        stored["records"] = {
            "/first": {
                "page/shared.js": shared,
                "revisions/r2-private/shared.js": shared,
            },
            "/next": {"page/shared.js": shared},
        }
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        restore(site)
        assert stored["restores"] == 1
        expected = chunks[0] + chunks[1] + chunks[0] + chunks[2]
        for directory, record in stored["records"].items():
            for name in record:
                target = site / directory.strip("/") / name
                assert target.read_bytes() == expected
                assert target.stat().st_mtime == modified
        # A complete TAR can still omit bodies its descriptors reference.
        # Refuse that snapshot before replacing the previous local inputs.
        previous = site / "first/page/shared.js"
        previous.write_bytes(b"previous local input")
        stored["truncate"] = True
        with pytest.raises(ValueError, match="missing referenced chunks"):
            restore(site)
        assert previous.read_bytes() == b"previous local input"
        # A single corrupted chunk across the outbound relay is detected by its
        # SHA-256 member name and retried once before touching disk.
        stored["truncate"] = False
        stored["corrupt_restores"] = 1
        restores_before = stored["restores"]
        restore(site)
        assert stored["restores"] == restores_before + 2
        assert previous.read_bytes() == expected
        # Persistent corruption on both attempts refuses before overwriting disk.
        previous.write_bytes(b"previous local input")
        stored["corrupt_restores"] = 2
        with pytest.raises(ValueError, match="digest mismatch"):
            restore(site)
        assert previous.read_bytes() == b"previous local input"


def test_a_release_that_drops_a_page_restores_the_sessions_others(
    tmp_path, monkeypatch
):
    """A session's record outlives a deploy, so it can hold a page the new release no
    longer publishes. Its other pages restore, and the dropped page's record and drafts
    stay unread."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    site.mkdir()
    write_manifest(site, {"/kept": ("kept", "example")})
    body = b"kept"
    digest = hashlib.sha256(body).hexdigest()
    with durable_page_store() as (store_url, stored):
        stored["blobs"][digest] = body
        stored["records"] = {
            root: {"page/app.js": {"chunks": [digest], "modified": 0}}
            for root in ("/kept", "/dropped")
        }
        stored["drafts"] = {"/dropped": {"store": "s", "version": 1, "drafts": {}}}
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        assert restore(site)
    assert (site / "kept/page/app.js").read_bytes() == body
    assert sorted(path.name for path in site.iterdir()) == ["_leaf", "kept"]


def test_a_container_on_another_release_does_not_start(tmp_path, monkeypatch):
    """After a deploy a session's container can still run the previous image until
    its session's next request stops it, and that code may misread a record the new
    release shaped, and its saved responses would name the previous release's
    document. The store refuses it before it reads anything, and a refusal at restore
    ends a start, so nothing it would write reaches the session's record."""
    from leaf_website.storage import PageStoreRefused, restore

    site = tmp_path / "site"
    site.mkdir()
    write_manifest(site, {"/first": ("first", "example")})
    with durable_page_store() as (store_url, stored):
        stored["release"] = "1" * 64
        stored["records"] = {"/first": {"page/kept.js": {"chunks": [], "modified": 0}}}
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        with pytest.raises(PageStoreRefused, match="409"):
            restore(site)
        assert stored["restores"] == 0
    assert not (site / "first").exists()


def test_publishing_saved_responses_keeps_the_reading_a_tab_holds(
    page_dir, tmp_path, monkeypatch
):
    """Saving a published page's responses reads its state once for each revision.
    None of those readings is one a tab goes on to extend, so they leave the server's
    remembered readings alone, and the tab's next answer is still only what changed
    (`served_state.tail`), even where the server remembers a single reading."""
    from leaf.serving.served_state import tail

    monkeypatch.setattr(tail, "REMEMBERED", 1)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    assert revisioning.activate_source(private).error is None
    service = website_server.PageStateService(private)
    held = tail.answer(service.page_state(), None, private)["browser"]["basis"]["key"]
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(storage.Publications(site, RESTORED), monkeypatch)
        settle(publications, private)
        assert stored["publications"]
    assert "since" in tail.answer(service.page_state(), held, private)


def test_a_saved_published_revision_loads_its_layer_from_the_release(
    page_dir, tmp_path, monkeypatch
):
    """A comment on a published revision—or a private revision that edits only
    its document—saves its document, which carries the visitor's comment in its state
    answer, not the revision's runtime/layer resources: the release publishes that execution at the edge, so the saved document names
    it there and reloads load those scripts from the edge without waking the
    container or duplicating them in durable storage."""
    from leaf_website.storage import restore

    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    manifest_path = site / website_server.SITE_MANIFEST
    manifest = json.loads(manifest_path.read_text())
    page = manifest["pages"]["/example"]
    page["revisions"] = [revision_name(private, 1)]
    page["layer"] = page_layer(private, 1)["identity"]
    manifest_path.write_text(json.dumps(manifest))
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        publications.open(private)
        append_command(
            private,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Saved beside the published revision",
                "attempt": "saved-comment-0001",
            },
        )
        settle(publications, private)
        publication = stored["publications"][-1]
        # Editing index.html creates private revision 2 under the same execution:
        # its revision HTML is captured for dormant loads, while its runtime and
        # layer scripts stay at revision 1's release edge address.
        (private / "index.html").write_text(
            PAGE.replace("<h2>Plan</h2>", "<h2>Revised plan</h2>")
        )
        settle(publications, private)
        revised_publication = stored["publications"][-1]
    response = publication["responses"][""]
    document = b"".join(stored["blobs"][digest] for digest in response["chunks"])
    published = f"{page['assets']}/revisions/{revision_name(private, 1)}"
    assert f'data-lf-entry="{published}/leaf.js"'.encode() in document
    names = [f"revisions/{revision_name(private, number)}.html" for number in (1, 2)]

    def saved_revisions(publication):
        return [path for path in publication["responses"] if "revisions/" in path]

    assert saved_revisions(publication) == names[:1]
    saved = b"".join(
        stored["blobs"][digest]
        for digest in publication["responses"][names[0]]["chunks"]
    )
    assert b"Saved beside the published revision" in saved
    assert "Leaf-Body-SHA256" not in response["headers"]

    revised_document = b"".join(
        stored["blobs"][digest]
        for digest in revised_publication["responses"][""]["chunks"]
    )
    assert f'data-lf-entry="{published}/leaf.js"'.encode() in revised_document
    assert saved_revisions(revised_publication) == names


@pytest.mark.parametrize("layers", ["AB", "ABC", "ABA"])
def test_a_saved_page_loads_the_layer_its_document_names(
    page_dir, tmp_path, monkeypatch, layers
):
    """Each release changes a package that its pages copy into themselves, so the same
    revision names another layer in each. A page keeps the layer of the release it was
    saved under, through every release after it. Its document must load that layer's
    registry, from the container or from the release's files at the edge: a tab whose
    registry names another layer than its document reloads, on every load."""
    from leaf_website.storage import restore

    stamp_version(page_dir)

    def released(number, layer):
        """The release's site, and a server answering what the edge publishes of it."""
        release = str(number) * 64
        for name in ("image", "edge"):
            site = tmp_path / f"{name}-{number}"
            page = site / "page"
            shutil.copytree(page_dir, page)
            [copy] = (page / "package-copies").glob("*/registry.json")
            declared = json.loads(copy.read_text())
            declared["lf-released"] = {"description": f"In layer {layer}."}
            copy.write_text(json.dumps(declared))
            write_manifest(site, {"/example": ("page", "example")})
            path = site / website_server.SITE_MANIFEST
            manifest = json.loads(path.read_text())
            manifest["release"] = release
            manifest["pages"]["/example"].update(
                assets=f"/_leaf-release/{release}/example",
                revisions=[revision_name(page, 1)],
                layer=page_layer(page, 1)["identity"],
            )
            path.write_text(json.dumps(manifest))
        return tmp_path / f"image-{number}", tmp_path / f"edge-{number}", release

    def serve_site(site):
        return LeafHTTPServer(
            ("127.0.0.1", 0), website_server.site_endpoint(site, FakeCodexHarness())
        )

    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        for number, layer in enumerate(layers):
            container, edge, stored["release"] = released(number, layer)
            publications = serving(restore(container), monkeypatch)
            publications.open(container / "page")
            if number == 0:
                append_command(
                    container / "page",
                    {
                        "kind": "comment",
                        "author": "user",
                        "revision": 1,
                        "text": "Saved under the first release",
                        "attempt": "saved-comment-0001",
                    },
                )
            settle(publications, container / "page")
    own, published = serve_site(container), serve_site(edge)
    with running_http_server(own), running_http_server(published):
        document, headers = get(f"http://127.0.0.1:{own.server_address[1]}/example/")
        [root] = re.findall(r'data-lf-entry="([^"]+)/leaf\.js"', document.decode())
        host = published if root.startswith("/_leaf-release/") else own
        registry, _ = get(
            f"http://127.0.0.1:{host.server_address[1]}{root}/registry.json"
        )
        current, _ = get(f"http://127.0.0.1:{published.server_address[1]}/example/")
    named = re.compile(r'data-lf-layer="(\w+)"')
    [layer] = named.findall(document.decode())
    assert json.loads(registry)["$layer"]["identity"] == layer == headers["Leaf-Layer"]
    assert (named.findall(current.decode()) == [layer]) == (layers[-1] == "A")


def test_a_draft_write_is_answered_only_once_the_page_store_holds_it(
    page_dir, tmp_path, monkeypatch
):
    """A container answers a draft write once the page store holds it, with no commit
    of the page, so one that dies without stopping loses no words a tab was told were
    saved: the next container restores them, under the store and at the version the
    answer named."""
    from leaf_website.storage import restore

    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    words = "Words typed after the last send"
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        serving(restore(site), monkeypatch)
        answer = drafts_model.write_draft(
            private,
            {
                "context": "general",
                "expect": [],
                "record": {"attempt": "a1", "text": words},
            },
        )
        assert answer["written"]
        assert not stored["publications"]

        # The container dies where it stands: the next starts from the release's image.
        shutil.rmtree(private)
        shutil.copytree(page_dir, private)
        assert restore(site)
    restored = drafts_model.read_drafts(private)
    assert restored["store"] == answer["store"]
    assert restored["version"] == answer["version"]
    assert restored["drafts"]["general"]["text"] == words


@contextmanager
def a_hosted_file_editor(page_dir, tmp_path, monkeypatch):
    """A site serving a page that binds `files/notes.md` from its own directory as
    `notes`, as the file editor's example binds `files/`, over a durable page store.
    Yields the private page directory, the store, the server's publications, a save of
    the reader's words over the revision the file was first read at, answering its
    status and body, and a restart, which restores the page into a fresh copy of the
    release, as a stopped container's successor does, and answers the file's text."""
    from leaf_website.storage import restore

    notes = page_dir / "files" / "notes.md"
    notes.parent.mkdir()
    notes.write_text("Published words.\n")
    bind_file(page_dir, "notes", notes)
    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    restarts = itertools.count()
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        httpd = LeafHTTPServer(
            ("127.0.0.1", 0),
            website_server.site_endpoint(site, FakeCodexHarness(), publications),
        )
        address = f"http://127.0.0.1:{httpd.server_address[1]}"
        url = f"{address}/example/api/files/notes"
        with running_http_server(httpd):
            revision = json.loads(get(url)[0])["revision"]

            def save():
                body = {"revision": revision, "text": "Reader saved words.\n"}
                try:
                    return 200, post(url, body)[0]
                except urllib.error.HTTPError as error:
                    return error.code, error.read()

            def restart():
                replacement = tmp_path / f"replacement-{next(restarts)}"
                shutil.copytree(
                    site, replacement, ignore=shutil.ignore_patterns("page")
                )
                shutil.copytree(page_dir, replacement / "page")
                assert restore(replacement)
                return (replacement / "page" / "files" / "notes.md").read_text()

            yield private, stored, publications, save, restart


def test_a_save_to_a_file_the_page_binds_is_answered_once_the_page_store_holds_it(
    page_dir, tmp_path, monkeypatch
):
    """A file the page binds from its own directory is part of the page. The editor
    is told a save is kept only once the page store holds it, so a container that
    stops after the answer comes back with the reader's words, not the ones the
    release published."""
    with a_hosted_file_editor(page_dir, tmp_path, monkeypatch) as (*_, save, restart):
        status, saved = save()
        assert status == 200
        assert saved["text"] == "Reader saved words.\n"
        assert restart() == "Reader saved words.\n"


def test_a_file_save_the_page_store_refused_is_kept_once_its_retry_is_answered(
    page_dir, tmp_path, monkeypatch
):
    """A save whose commit the page store refuses fails, though the container's file
    holds it. The editor's retry meets that file as a newer one, and takes it as its
    own words kept, so that answer too waits until the page store holds them."""
    with a_hosted_file_editor(page_dir, tmp_path, monkeypatch) as (
        _private,
        stored,
        _publications,
        save,
        restart,
    ):
        stored["fail"] = True
        assert save()[0] == 500
        stored["fail"] = False
        status, stale = save()
        assert status == 409
        assert json.loads(stale)["current"]["text"] == "Reader saved words.\n"
        assert restart() == "Reader saved words.\n"


def test_a_drafts_save_answered_too_late_is_the_store_the_next_write_runs_on(
    page_dir, tmp_path, monkeypatch
):
    """The page store holds the drafts store of record. A save it took whose answer
    the container never heard leaves it a version ahead of the container's file. The
    next write finds that store there, takes it as the file and runs once more against
    it, so it is answered as any write is, and the page store keeps both writes."""
    from leaf_website.storage import PageStoreRefused, restore

    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})

    def write(context, attempt, expect=()):
        return drafts_model.write_draft(
            private,
            {
                "context": context,
                "expect": list(expect),
                "record": {"attempt": attempt, "text": f"Words {attempt}"},
            },
        )

    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        serving(restore(site), monkeypatch)
        write("general", "a1")
        stored["lose"] = True
        with pytest.raises(PageStoreRefused):
            write("general", "a2", ["a1"])
        answer = write("reply:other", "b1")
        assert answer["written"]
        assert answer["version"] == 3
        assert (
            drafts_model.DRAFTS.read(private / "drafts.json")
            == stored["drafts"]["/example"]
        )

        shutil.rmtree(private)
        shutil.copytree(page_dir, private)
        assert restore(site)
    restored = drafts_model.read_drafts(private)
    assert restored["version"] == 3
    assert {
        context: draft["attempt"] for context, draft in restored["drafts"].items()
    } == {
        "general": "a2",
        "reply:other": "b1",
    }


def test_a_followed_page_reaches_the_store_as_the_agent_writes_it(
    page_dir, tmp_path, monkeypatch
):
    """The hosted agent works in the page directory as on any machine, in processes
    that load nothing of the website. The server follows each page a request has bound,
    and publishes what such a process writes as it lands, whichever file it writes and
    however deep, as a development server publishes what an editor saves; a settle
    that finds the page as published publishes nothing."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        publications.open(private)
        printed, _imported = fresh_imports(f"""
import json, sys
from pathlib import Path
from leaf.records.transaction import PageTransaction
page = Path({str(private)!r})
(page / "notes" / "research").mkdir(parents=True)
(page / "notes" / "research" / "final.txt").write_text("A first finding")
with PageTransaction(page):
    pass
print(json.dumps(sorted(sys.modules)))
""")
        assert not {
            name for name in json.loads(printed) if name.startswith("leaf_website")
        }

        def published(count, text):
            with stored["published"]:
                assert stored["published"].wait_for(
                    lambda: len(stored["publications"]) == count, timeout=STATED_TIMEOUT
                )
            [digest] = stored["records"]["/example"]["notes/research/final.txt"][
                "chunks"
            ]
            assert stored["blobs"][digest] == text

        published(1, b"A first finding")
        (private / "notes" / "research" / "final.txt").write_text("The final word")
        published(2, b"The final word")
        settle(publications, private)
        assert len(stored["publications"]) == 2


def test_a_write_during_the_last_upload_reaches_the_store_before_the_server_stops(
    page_dir, tmp_path, monkeypatch
):
    """The agent writes while the follower uploads its last change, and the container
    stops before the follower takes the write up. A replacement container restores the
    page from the store alone, so the server's stop returns only once the store holds
    that write too."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    uploading = threading.Event()
    store = storage._store

    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)

        def held_until_the_stop(*arguments):
            monkeypatch.setattr(storage, "_store", store)
            uploading.set()
            # With no deadline, which a follower would take for a failed upload and
            # try again; the sweep's `close` ends the wait if the test's doesn't.
            publications.closing.wait()
            return store(*arguments)

        monkeypatch.setattr(storage, "_store", held_until_the_stop)
        publications.open(private)
        (private / "notes.md").write_text("A first note")
        assert uploading.wait(timeout=STATED_TIMEOUT)
        (private / "notes.md").write_text("The last note")

        # A stop signal reaches `close` inside the server's event loop
        # (`server.close_on_signal`).
        async def stop():
            publications.close()

        with ThreadPoolExecutor(max_workers=1) as executor:
            executor.submit(asyncio.run, stop()).result(timeout=STATED_TIMEOUT)
        [digest] = stored["records"]["/example"]["notes.md"]["chunks"]
        assert stored["blobs"][digest] == b"The last note"


def test_a_page_a_visitor_only_opened_keeps_no_record(page_dir, tmp_path, monkeypatch):
    """Focusing a text box prewarms the page's container, and a draft is saved apart
    from the page. Neither changes the page, so the server publishes no record of it,
    and a later release's copy of the page replaces the one this release served."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        httpd = LeafHTTPServer(
            ("127.0.0.1", 0),
            website_server.site_endpoint(site, FakeCodexHarness(), publications),
        )
        address = f"http://127.0.0.1:{httpd.server_address[1]}/example"
        with running_http_server(httpd):
            prewarm = urllib.request.Request(
                f"{address}{website_server.AGENT_PREWARM_PATH}", data=b"", method="POST"
            )
            with urllib.request.urlopen(prewarm) as response:
                assert response.status == 204
            draft = {"attempt": "a1", "text": "Words not yet sent"}
            answer, _ = post(
                f"{address}/api/draft",
                {"context": "general", "expect": [], "record": draft},
            )
            assert answer["written"]
        assert stored["publications"] == []
        assert (
            stored["drafts"]["/example"]["drafts"]["general"]["text"] == draft["text"]
        )


def test_a_read_while_the_agents_edit_uploads_answers_at_once(
    page_dir, tmp_path, monkeypatch
):
    """A tab reads the page while its follower uploads the agent's last edit, as when
    it fetches the revision the agent's stream announced. A read changes nothing of
    the visitor's, so it is answered without waiting for that upload."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    uploading, uploaded = threading.Event(), threading.Event()
    store = storage._store

    def held(*arguments):
        uploading.set()
        assert uploaded.wait(timeout=STATED_TIMEOUT)
        return store(*arguments)

    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        httpd = LeafHTTPServer(
            ("127.0.0.1", 0),
            website_server.site_endpoint(site, FakeCodexHarness(), publications),
        )
        state = f"http://127.0.0.1:{httpd.server_address[1]}/example/api/state"
        with running_http_server(httpd):
            get(state)
            monkeypatch.setattr(storage, "_store", held)
            (private / "notes.md").write_text("The agent's notes")
            assert uploading.wait(timeout=STATED_TIMEOUT)
            try:
                with ThreadPoolExecutor(max_workers=1) as executor:
                    executor.submit(get, state).result(timeout=STATED_TIMEOUT)
            finally:
                uploaded.set()
            with stored["published"]:
                assert stored["published"].wait_for(
                    lambda: len(stored["publications"]) == 1, timeout=STATED_TIMEOUT
                )


def test_a_read_shows_a_visitors_comment_only_once_the_page_store_holds_it(
    page_dir, tmp_path, monkeypatch
):
    """A tab stops sending a comment once a read shows it, so a read that finds one waits
    for the upload that saves it. Otherwise a container that stopped during that upload
    would leave the tab showing a comment that the next container never had."""
    from leaf_website.storage import restore

    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    uploading, uploaded = threading.Event(), threading.Event()
    store = storage._store
    # What the read does first: wait for the upload, or answer during it.
    first: queue.Queue = queue.Queue()

    class PageLock:
        """The page's own lock, which says when a request waits for the upload that
        holds it."""

        def __init__(self, lock):
            self.lock, self.release = lock, lock.release

        def acquire(self, blocking=True):
            if self.lock.acquire(blocking=False):
                return True
            follows = threading.current_thread() in publications.followers
            if blocking and uploading.is_set() and not follows:
                first.put("waited")
            return blocking and self.lock.acquire()

    def held(*arguments):
        uploading.set()
        assert uploaded.wait(timeout=STATED_TIMEOUT)
        return store(*arguments)

    words = "Is this right?"
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        httpd = LeafHTTPServer(
            ("127.0.0.1", 0),
            website_server.site_endpoint(site, FakeCodexHarness(), publications),
        )
        root = f"http://127.0.0.1:{httpd.server_address[1]}/example"

        def read():
            answer, _ = get(f"{root}/api/state")
            first.put("answered")
            return answer

        with running_http_server(httpd), ThreadPoolExecutor(max_workers=2) as tab:
            get(f"{root}/api/state")
            page = publications._page(private.resolve())
            monkeypatch.setattr(page, "lock", PageLock(page.lock))
            monkeypatch.setattr(storage, "_store", held)
            comment = {"kind": "comment", "revision": 1, "text": words}
            try:
                sending = tab.submit(post, f"{root}/api/event", comment)
                assert uploading.wait(timeout=STATED_TIMEOUT)
                reading = tab.submit(read)
                assert first.get(timeout=STATED_TIMEOUT) == "waited"
                assert stored["publications"] == []
            finally:
                uploaded.set()
            assert sending.result(timeout=STATED_TIMEOUT)[0]["event"]["text"] == words
            assert words.encode() in reading.result(timeout=STATED_TIMEOUT)
            assert stored["publications"]


def test_a_settle_after_one_whose_source_moved_as_it_was_checked_publishes(
    page_dir, tmp_path, monkeypatch
):
    """The agent undoes an edit while a publication checks the edit in the page's
    transaction, as it does where the page moved during each check ahead of it. That
    publication holds what it checked, so the next settle publishes the page again,
    though the page is back as the publication before left it, and though a tab's read
    activates the page again while the publication uploads (`storage.Publications`)."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    source, aside = private / "index.html", tmp_path / "index.html"
    checked = revisioning.check_source

    def undone_while_checked(*arguments):
        result = checked(*arguments)
        monkeypatch.setattr(revisioning, "check_source", checked)
        os.replace(aside, source)
        return result

    uploaded = storage._store

    def read_while_uploaded(*arguments):
        monkeypatch.setattr(storage, "_store", uploaded)
        revisioning.activate_source(private)
        return uploaded(*arguments)

    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        assert restore(site)
        publications = serving(storage.Publications(site, RESTORED), monkeypatch)
        settle(publications, private)
        os.replace(source, aside)
        source.write_text(PAGE.replace("</h2>", "</h2><lf-no-such-widget>", 1))
        monkeypatch.setattr(revisioning, "check_ahead", lambda page: None)
        monkeypatch.setattr(revisioning, "check_source", undone_while_checked)
        monkeypatch.setattr(storage, "_store", read_while_uploaded)
        settle(publications, private)
        assert len(stored["publications"]) == 2
        settle(publications, private)
        assert len(stored["publications"]) == 3


@pytest.mark.skipif(os.geteuid() == 0, reason="root reads every directory")
# A directory whose names can't be listed, and one whose names can be listed but whose
# files can't be looked at.
@pytest.mark.parametrize("mode", [0, 0o400])
def test_a_page_whose_directory_cant_be_read_whole_is_not_published(
    page_dir, tmp_path, monkeypatch, mode
):
    """A record replaces the page whole when it is restored, so a page holding a
    directory the server can't read fails to publish, and the store keeps the page as
    it was rather than a record without that directory's files."""
    from leaf_website.storage import restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    notes = private / "notes"
    notes.mkdir()
    (notes / "kept.txt").write_text("Kept by the agent")
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        assert restore(site)
        publications = serving(storage.Publications(site, RESTORED), monkeypatch)
        notes.chmod(mode)
        try:
            with pytest.raises(PermissionError):
                settle(publications, private)
        finally:
            notes.chmod(0o755)
        assert stored["publications"] == []
        settle(publications, private)
        assert "notes/kept.txt" in stored["publications"][-1]["record"]
