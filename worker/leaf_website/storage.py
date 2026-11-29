"""Commit website page records and frozen HTTP delivery outside the container.

Python remains the sole owner of activation, event admission and projection. The
website's server publishes each page's canonical record and asleep responses
together to the container's Durable Object whenever the page changes
(`Publications`), and answers a request only once the Durable Object holds the page
as the request left it. The record is the page's whole directory as the session left
it (`_record_files`): every revision it reads, each file it binds from inside the
directory, and each file the hosted agent writes there, since the agent works in that
directory. The record replaces the image's copy of the page on startup. So a later
release at the same page protocol serves the visitor's page as they left it, as a
local Leaf serves a page an earlier Leaf wrote, rather than reading their log against
the revisions it publishes itself. Captured responses are disposable delivery output
and never an input to a fold. Responses retain their exact bytes: the separately
bundled public assets are a different module graph.

The user's drafts change with every keystroke and move no page reading
(`page_inputs.UNWATCHED`), so they take a path of their own. Each write of a page's
drafts store replaces the Durable Object's copy of the store before the container
replaces its file or answers the write (`Publications.hold_drafts`), so a
replacement container
restores every write a tab was answered for. The object's copy is the store of
record: it takes a save only over the store the container's file held, so a save that
reaches it late finds a newer store and changes nothing. While the container sleeps,
the object serves that copy as `api/drafts` and as `api/news`'s `drafts`, in place of
what the page's last commit captured. A page's record leaves `drafts.json` out, so no
commit, however late it lands, puts an older store back.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import shutil
import ssl
import tarfile
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Generator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from functools import partial
from http.client import HTTPResponse
from pathlib import Path
from tempfile import TemporaryFile
from types import SimpleNamespace
from typing import BinaryIO
from urllib.parse import urlsplit

import anyio
from starlette.datastructures import Headers
from starlette.requests import Request

from leaf.base.files import STAGED, latest_revision, revision_path
from leaf.base.page_memory import PageMemory, memory_of
from leaf.base.schema import (
    DATA_DIR,
    DRAFTS_FILE,
    FILE_BINDINGS_FILE,
    MEDIA_DIR,
    PAGE_PROCESS_FILES,
)
from leaf.base.state import record_name
from leaf.log.file_changes import page_changes
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction
from leaf.serving.drafts import DRAFTS, read_drafts
from leaf.serving.http import assets_path
from leaf.source.data import PUBLICATION
from leaf.source.file_bindings import BINDINGS
from leaf.source.page_inputs import record_reading, source_readings
from leaf.source.revision_artifact import read_revision
from leaf.source.runtime_selection import executing, execution_identity
from leaf_website import SITE_MANIFEST
from leaf_website.server import (
    WebsitePageEndpoint,
    elapsed_ms,
    fault_fields,
    log_agent,
    page_routes,
)

CHUNK_BYTES = 1024 * 1024
# Chunk uploads in flight at once.
UPLOADS = 8


class PageStoreRefused(OSError):
    """A call the page store answered with an error, naming its HTTP status and the
    store's reason (`worker/src/index.ts`, the `leaf-state.internal` handler), which a
    page fault records as its detail. An `OSError`, as urllib's own errors are, so
    callers handle it as they handle the store being unreachable."""

    def __init__(self, path: str, status: int, reason: str) -> None:
        super().__init__(f"{path} answered {status}: {reason}")


@contextmanager
def _request(
    path: str, release: str, payload: dict | bytes | None = None
) -> Generator[HTTPResponse]:
    url = os.environ["LEAF_PAGE_STORE_URL"].rstrip("/") + path
    binary = path.startswith("/blobs/")
    request = urllib.request.Request(
        url,
        data=(
            payload
            if isinstance(payload, bytes)
            else json.dumps(payload, separators=(",", ":")).encode()
        )
        if payload is not None
        else None,
        method="PUT" if payload is not None else "GET",
        headers={
            "Content-Type": "application/octet-stream"
            if binary
            else "application/json",
            "Leaf-Release": release,
        },
    )
    certificate = os.environ.get("CODEX_CA_CERTIFICATE")
    context = ssl.create_default_context(cafile=certificate) if certificate else None
    try:
        response = urllib.request.urlopen(request, context=context, timeout=60)
    except urllib.error.HTTPError as error:
        reason = error.read().decode(errors="replace").strip()
        raise PageStoreRefused(path, error.code, reason) from error
    with response:
        yield response


@dataclass
class _BlobSet:
    """One transfer's unique chunk bytes, spooled without retaining media history."""

    buffer: BinaryIO
    offsets: dict[str, tuple[int, int]] = field(default_factory=dict)
    # The uploads read their bodies from several threads, and a read is a seek then
    # a read of the one shared buffer.
    reading: threading.Lock = field(default_factory=threading.Lock)

    def add(self, digest: str, chunk: bytes) -> None:
        self.buffer.seek(0, os.SEEK_END)
        self.offsets[digest] = (self.buffer.tell(), len(chunk))
        self.buffer.write(chunk)

    def chunks(self, data: bytes) -> dict:
        result = []
        for offset in range(0, len(data), CHUNK_BYTES):
            chunk = data[offset : offset + CHUNK_BYTES]
            digest = hashlib.sha256(chunk).hexdigest()
            if digest not in self.offsets:
                self.add(digest, chunk)
            result.append(digest)
        return {"chunks": result}

    def body(self, digest: str) -> bytes:
        offset, length = self.offsets[digest]
        with self.reading:
            self.buffer.seek(offset)
            return self.buffer.read(length)


def restore(site_root: Path) -> bool:
    """Restore before serving, from the snapshot contract in worker/src/storage.ts, and
    say whether a page store backs the site, as the server then publishes its pages
    there (`Publications`). A store serving another release refuses this container, as
    it does one still running a previous image after a deploy, and the refusal ends its
    start."""
    if not os.environ.get("LEAF_PAGE_STORE_URL"):
        return False
    started = time.monotonic()
    files = 0
    manifest = json.loads((site_root / SITE_MANIFEST).read_text())
    # Revisions and neighboring pages share most assets. Download one snapshot
    # containing each canonical digest once, before replacing any local inputs.
    with TemporaryFile() as buffer:
        blobs = _BlobSet(buffer)
        with (
            _request("/records", manifest["release"]) as response,
            tarfile.open(fileobj=response, mode="r|") as archive,
        ):
            first = archive.next()
            if first is None or first.name != "records.json":
                raise ValueError("page restore snapshot has no records")
            record_file = archive.extractfile(first)
            assert record_file is not None
            snapshot = json.load(record_file)
            records = snapshot["records"]
            while member := archive.next():
                blob_file = archive.extractfile(member)
                assert blob_file is not None
                blobs.add(member.name, blob_file.read())
        if any(
            digest not in blobs.offsets
            for record in records.values()
            for content in record.values()
            for digest in content["chunks"]
        ):
            raise ValueError("page restore snapshot is missing referenced chunks")
        # A page an earlier release published and this one doesn't keeps its record
        # in the store, unread, rather than ending the start for every other page.
        records = {
            root: record
            for root, record in records.items()
            if root in manifest["pages"]
        }
        for root, record in records.items():
            directory = _page_directory(site_root, manifest, root)
            targets = []
            for name, content in record.items():
                target = (directory / name).resolve()
                if not target.is_relative_to(directory) or target == directory:
                    raise ValueError("invalid stored page record path")
                targets.append((content, target))
            # The record is the whole directory, so it replaces the release's copy
            # rather than patching it: a file the session deleted stays deleted, and
            # no write lands in a file the site build hard-linked to another page's.
            # A release may not have the page's directory yet.
            if directory.exists():
                shutil.rmtree(directory)
            for content, target in targets:
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("wb") as output:
                    for digest in content["chunks"]:
                        output.write(blobs.body(digest))
                os.utime(target, (content["modified"], content["modified"]))
                files += 1
        # The store sends only the drafts stores written at this release's drafts
        # shape (the manifest's `drafts_format`, `worker/src/storage.ts`).
        for root, drafts in snapshot["drafts"].items():
            if root not in manifest["pages"]:
                continue
            DRAFTS.write(
                _page_directory(site_root, manifest, root) / DRAFTS_FILE, drafts
            )
        log_agent(
            "page_restore_completed",
            durationMs=elapsed_ms(started),
            files=files,
            chunks=len(blobs.offsets),
            bytes=sum(length for _, length in blobs.offsets.values()),
        )
    return True


def _page_directory(site_root: Path, manifest: dict, root: str) -> Path:
    directory = (site_root / manifest["pages"][root]["directory"]).resolve()
    if not directory.is_relative_to(site_root.resolve()):
        raise ValueError("stored page directory escapes site root")
    return directory


def _upload(blobs: _BlobSet, release: str, digest: str) -> None:
    with _request(f"/blobs/{digest}", release, blobs.body(digest)):
        pass


def _record_files(page_dir: Path) -> list[Path]:
    """Every regular file in the page directory, whoever wrote it, but those that
    belong to the serving process and the drafts store, which is published on its
    own (`save_drafts`). So the record holds Leaf's files, the author's and the
    agent's, and each file the page binds from inside its directory, where a reader's
    saves land."""
    # A record of another shape is no part of this release's page (`state.Record`),
    # and a staged file is a write still under way (`files.STAGED`).
    stale = {
        *BINDINGS.others(page_dir / FILE_BINDINGS_FILE),
        *PUBLICATION.others(page_dir / DATA_DIR / "*.json"),
    }
    files = []
    for directory, _subdirectories, names in os.walk(page_dir):
        for name in names:
            path = Path(directory, name)
            if (
                not STAGED.fullmatch(name)
                and path not in stale
                and path.is_file()
                and not path.is_symlink()
                and record_name(path.relative_to(page_dir).parts[0])
                not in (*PAGE_PROCESS_FILES, DRAFTS_FILE)
            ):
                files.append(path)
    return sorted(files)


def _record(page_dir: Path, files: list[Path], blobs: _BlobSet) -> dict:
    record = {}
    for path in files:
        # The agent works in the page directory, and may remove or replace a file of
        # its own while the record is taken.
        try:
            with path.open("rb") as file:
                data, modified = file.read(), os.fstat(file.fileno()).st_mtime
        except (FileNotFoundError, IsADirectoryError):
            continue
        record[path.relative_to(page_dir).as_posix()] = {
            **blobs.chunks(data),
            "modified": modified,
        }
    return record


def _responses(
    page: PageTransaction,
    site_root: Path,
    manifest: dict,
    root: str,
    source_error: str | None,
    blobs: _BlobSet,
) -> dict:
    revision = latest_revision(page.page_dir)
    assert revision is not None
    source = read_revision(page.page_dir, revision)
    snapshot = capture_page_snapshot(
        page.page_dir,
        source.document,
        revision,
        url=f"/revisions/{revision_path(page.page_dir, revision).name}",
        transaction=page,
        process=False,
    )
    # Reading the drafts settles the generations this publication's sends carried,
    # and starts a store for a page that has none, publishing either (`hold_drafts`).
    # The Durable Object serves its own copy of the store in place of the one
    # captured here.
    snapshot = replace(
        snapshot, source_error=source_error, frozen_drafts=read_drafts(page.page_dir)
    )
    paths = {"", "api/state", "api/news", "api/drafts", "registry.json"}
    paths.update(f"api/state?revision={item}" for item in snapshot.artifacts)
    published = set(manifest["pages"][root]["revisions"])
    for item, artifact in snapshot.artifacts.items():
        if snapshot.revision_names[item].removesuffix(".html") in published:
            continue
        paths.add(f"revisions/{snapshot.revision_names[item]}")
        # Where the container serves the revision's resources, which the revisions
        # that differ only in their document share. Media answers at the page root
        # (below), never there.
        served = assets_path(execution_identity(artifact)).lstrip("/")
        for logical in set(executing(artifact).resources) | set(
            artifact.widget_aliases
        ):
            if not logical.startswith(f"/{MEDIA_DIR}/"):
                paths.add(f"{served}{logical}")
    paths.update(
        f"versions/v{version['version']}.html" for version in snapshot.context.versions
    )
    paths.update(
        f"media/{path.name}"
        for path in (page.page_dir / "media").glob("*")
        if path.is_file()
    )
    routes = page_routes(site_root, manifest["pages"])
    result = {}
    for path in sorted(paths):
        address = urlsplit(f"{root.rstrip('/')}/{path}")
        request_sent = False

        async def receive():
            nonlocal request_sent
            if not request_sent:
                request_sent = True
                return {"type": "http.request", "body": b"", "more_body": False}
            # This capture has no client to disconnect while a file streams.
            await asyncio.Event().wait()

        request = Request(
            {
                "type": "http",
                "method": "GET",
                "scheme": "https",
                "server": ("leaf.page", 443),
                "path": address.path,
                "query_string": address.query.encode(),
                "headers": [],
            },
            receive,
        )
        endpoint = WebsitePageEndpoint(
            request,
            SimpleNamespace(server_id=f"website-{manifest['release']}"),
            routes=routes,
            pages=manifest["pages"],
            release=manifest["release"],
            agent_harness=None,
        )
        endpoint.page_snapshot = snapshot
        endpoint.housekeeping = True
        messages = []

        async def capture(message, messages=messages):
            messages.append(message)

        anyio.run(endpoint, request.scope, request.receive, capture)
        response, *body = messages
        if response["status"] != 200:
            raise RuntimeError(
                f"cannot publish saved page response {path}: {response['status']}"
            )
        result[path] = {
            "headers": dict(Headers(raw=response["headers"])),
            **blobs.chunks(b"".join(chunk["body"] for chunk in body)),
        }
    return result


def publish_record(
    page: PageTransaction, site_root: Path, manifest: dict, root: str
) -> str:
    """Activate the page's source and publish its record and responses as the site's
    `root`, under the caller's append lease, and return the reading they were taken at
    (`record_reading`)."""
    activation = activate_source(page.page_dir, transaction=page)
    fingerprint = record_reading(page.page_dir)
    files = _record_files(page.page_dir)
    with TemporaryFile() as buffer:
        blobs = _BlobSet(buffer)
        record = _record(page.page_dir, files, blobs)
        responses = _responses(page, site_root, manifest, root, activation.error, blobs)
        release = manifest["release"]
        publication = {"root": root, "record": record, "responses": responses}
        with _request("/prepare", release, publication) as response:
            prepared = json.load(response)
        # Each upload is a round trip to the Durable Object, and a session's first
        # write uploads its whole record, so they overlap rather than queue.
        with ThreadPoolExecutor(max_workers=UPLOADS) as uploads:
            for _ in uploads.map(partial(_upload, blobs, release), prepared["missing"]):
                pass
        commit = {"root": root, "identity": prepared["identity"]}
        with _request("/publication", release, commit):
            pass
    return fingerprint


def save_drafts(
    release: str, root: str, drafts: dict, replaces: dict | None
) -> dict | None:
    """Replace the Durable Object's copy of the drafts store of the site's `root` where
    it still holds `replaces`, and return the store it holds once it answers
    (`Publications.hold_drafts`). The store travels whole in one request, since it
    holds only what the user is writing."""
    body = {"root": root, "replaces": replaces, "drafts": drafts}
    with _request("/drafts", release, body) as response:
        return json.load(response)["drafts"]


@dataclass
class _Page:
    """What the server keeps of one page it publishes: the lock its publications
    take, the reading the last one recorded, and the page's memory while it is
    followed, which keeps the page's change subscription (`page_memory`)."""

    lock: threading.Lock = field(default_factory=threading.Lock)
    published: str | None = None
    followed: PageMemory | None = None


class Publications:
    """Keep the page store holding each page of a site as its directory stands in this
    container. The website's server holds one for its life (`server.main`), and no
    other process publishes: the hosted agent, its hooks and its commands write the
    page directory as they would on any machine.

    `settle` publishes a page whose reading (`record_reading`) moved since its last
    publication, and returns once the store holds it. The server settles the page a
    request bound before answering it (`WebsitePageEndpoint._answer`), so a write is
    answered only once the store holds it, and failing to publish fails the request.
    The server then follows the page (`follow`): a thread waits on the page's changes
    and settles it after each, so what the agent writes between requests reaches the
    store as it lands, as a development server publishes what an editor saves.

    A publication records the reading it was taken at once the source is activated,
    since an activation that makes a revision moves the page's history. A write that
    lands while the source is checked would move that reading past what the check saw,
    so the reading is recorded only while the source half of the reading
    (`source_readings`) taken before the check still holds; otherwise the next settle
    publishes again, and the write's own change wakes a followed page's."""

    def __init__(self, site_root: Path):
        self.site_root = site_root.resolve()
        self.manifest = json.loads((self.site_root / SITE_MANIFEST).read_text())
        self.roots = {
            _page_directory(self.site_root, self.manifest, root): root
            for root in self.manifest["pages"]
        }
        self.lock = threading.Lock()
        self.pages: dict[Path, _Page] = {}

    def settle(self, page_dir: Path) -> None:
        """Publish `page_dir` where its reading moved since its last publication, and
        return once the store holds it. A page the site doesn't serve is left alone."""
        page_dir = page_dir.resolve()
        if (root := self.roots.get(page_dir)) is None:
            return
        page = self._page(page_dir)
        with page.lock:
            if page.published == record_reading(page_dir):
                return
            source, _history = source_readings(page_dir)
            page.published = None
            with PageTransaction(page_dir) as transaction:
                fingerprint = publish_record(
                    transaction, self.site_root, self.manifest, root
                )
            if source_readings(page_dir)[0] == source:
                page.published = fingerprint

    def follow(self, page_dir: Path) -> None:
        """Settle `page_dir` after each change to it from now on, in a thread of its
        own; a page already followed, or one the site doesn't serve, is left as it
        is."""
        page_dir = page_dir.resolve()
        if page_dir not in self.roots:
            return
        page = self._page(page_dir)
        with self.lock:
            if page.followed is not None:
                return
            page.followed = memory_of(page_dir)
        threading.Thread(
            target=self._follow,
            args=(page_dir,),
            name=f"publish {self.roots[page_dir]}",
            daemon=True,
        ).start()

    def hold_drafts(
        self, page_dir: Path, drafts: dict, replaces: dict | None
    ) -> dict | None:
        """Save a page's drafts store in the page store over `replaces`, and answer
        with the store the page store holds (`drafts.host`). A page the site doesn't
        serve keeps its store in its file."""
        if (root := self.roots.get(page_dir.resolve())) is None:
            return drafts
        return save_drafts(self.manifest["release"], root, drafts, replaces)

    def _page(self, page_dir: Path) -> _Page:
        with self.lock:
            return self.pages.setdefault(page_dir, _Page())

    def _follow(self, page_dir: Path) -> None:
        try:
            while True:
                # Taken before `settle` reads the page, so a write during a
                # publication wakes the next wait.
                changes, generation = page_changes(page_dir)
                try:
                    self.settle(page_dir)
                except Exception as error:
                    # The next change, or the next request, publishes again.
                    self._failed(page_dir, error)
                changes.wait(generation, None)
        except Exception as error:
            # The page's inputs couldn't be read to watch, as where a record was
            # half written. The next request the page binds follows it again.
            self._failed(page_dir, error)
            with self.lock:
                self.pages[page_dir].followed = None

    def _failed(self, page_dir: Path, error: Exception) -> None:
        log_agent(
            "page_publication_failed", route=self.roots[page_dir], **fault_fields(error)
        )
