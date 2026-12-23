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
bundled public assets are a different module graph. A page that owes an answer saves no
`api/news`, so a tab left open on it wakes the next container, which takes the answer up
(`server.take_up`).

The user's drafts change with every keystroke and move no page reading
(`page_inputs.UNWATCHED`), so they take a path of their own. Each write of a page's
drafts store replaces the Durable Object's copy of the store before the container
replaces its file or answers the write (`Publications.hold_drafts`), so a
replacement container
restores every write a tab was answered for. The object's copy is the store of
record: it takes a save only over the store the container's file held, so a save that
reaches it late finds a newer store and changes nothing. While the container sleeps,
the object serves that copy as `api/drafts` and as the `drafts` of `api/news`'s
event, in place of
what the page's last commit captured. A page's record leaves `drafts.json` out, so no
commit, however late it lands, puts an older store back.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import ssl
import stat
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

from leaf.base.files import (
    STAGED,
    file_stamp,
    latest_revision,
    revision_name,
    version_name,
    version_revisions,
)
from leaf.base.page_memory import PageMemory, memory_of
from leaf.base.schema import (
    DATA_DIR,
    DRAFTS_FILE,
    FILE_BINDINGS_FILE,
    MEDIA_DIR,
    OBSERVATIONS_ARCHIVE_DIR,
    OBSERVATIONS_FILE,
    SESSION_FILES,
)
from leaf.base.state import record_name
from leaf.log.event_log import read_events
from leaf.log.file_changes import FileChanges
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.records.revision_activation import Activation
from leaf.records.revisioning import activated_page, held_activation
from leaf.records.transaction import PageTransaction
from leaf.serving.drafts import DRAFTS, read_drafts
from leaf.serving.http_assets import assets_path
from leaf.source.data import PUBLICATION
from leaf.source.file_bindings import BINDINGS
from leaf.source.page_inputs import source_readings
from leaf.source.revision_artifact import read_revision
from leaf.source.runtime_selection import executing
from leaf_website import SITE_MANIFEST
from leaf_website.server import (
    WebsitePageEndpoint,
    elapsed_ms,
    fault_fields,
    log_agent,
    page_routes,
    published_revision_root,
)

CHUNK_BYTES = 1024 * 1024
# Chunk uploads in flight at once.
UPLOADS = 8
# The longest a followed page waits before it tries again to publish a change the store
# refused, in seconds; each retry waits twice as long as the one before, from one.
RETRY_CAP = 60.0
# What a page directory holds for the process serving it, which no record carries:
# process declarations, leases, browser observations and diagnostics, and the drafts
# store, which is saved on its own (`Publications.hold_drafts`).
UNRECORDED = frozenset(
    {*SESSION_FILES, OBSERVATIONS_FILE, OBSERVATIONS_ARCHIVE_DIR, DRAFTS_FILE}
)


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


def _download_snapshot(buffer: BinaryIO, release: str) -> tuple[dict, _BlobSet]:
    """Download one TAR snapshot from the page store, verifying every chunk digest."""
    buffer.seek(0)
    buffer.truncate(0)
    blobs = _BlobSet(buffer)
    with (
        _request("/records", release) as response,
        tarfile.open(fileobj=response, mode="r|") as archive,
    ):
        first = archive.next()
        if first is None or first.name != "records.json":
            raise ValueError("page restore snapshot has no records")
        record_file = archive.extractfile(first)
        assert record_file is not None
        snapshot = json.load(record_file)
        while member := archive.next():
            blob_file = archive.extractfile(member)
            assert blob_file is not None
            data = blob_file.read()
            if hashlib.sha256(data).hexdigest() != member.name:
                raise ValueError(
                    f"page restore snapshot chunk {member.name} digest mismatch"
                )
            blobs.add(member.name, data)
    records = snapshot["records"]
    if any(
        digest not in blobs.offsets
        for record in records.values()
        for content in record.values()
        for digest in content["chunks"]
    ):
        raise ValueError("page restore snapshot is missing referenced chunks")
    return snapshot, blobs


def restore(site_root: Path) -> Publications | None:
    """Restore before serving, from the snapshot contract in worker/src/storage.ts, and
    return the publications through which the server keeps the store holding the
    site's pages, or None where no page store backs the site. A store serving another
    release refuses this container, as it does one still running a previous image
    after a deploy, and the refusal ends its start."""
    if not os.environ.get("LEAF_PAGE_STORE_URL"):
        return None
    started = time.monotonic()
    files = 0
    manifest = json.loads((site_root / SITE_MANIFEST).read_text())
    # Revisions and neighboring pages share most assets. Download one snapshot
    # containing each canonical digest once, before replacing any local inputs.
    # Retry once if the outbound container relay corrupts the TAR stream.
    with TemporaryFile() as buffer:
        for attempt in range(2):
            try:
                snapshot, blobs = _download_snapshot(buffer, manifest["release"])
                break
            except (ValueError, tarfile.TarError) as error:
                if attempt == 1:
                    raise
                log_agent("page_restore_retried", **fault_fields(error))
        records = snapshot["records"]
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
    return Publications(site_root, frozenset(records))


def _page_directory(site_root: Path, manifest: dict, root: str) -> Path:
    directory = (site_root / manifest["pages"][root]["directory"]).resolve()
    if not directory.is_relative_to(site_root.resolve()):
        raise ValueError("stored page directory escapes site root")
    return directory


def _upload(blobs: _BlobSet, release: str, digest: str) -> None:
    with _request(f"/blobs/{digest}", release, blobs.body(digest)):
        pass


def _recorded(page_dir: Path, path: Path) -> bool:
    """Whether a page's record may carry what `path` names, by its name: anything in
    the page directory but what `UNRECORDED` names, and a staged file, a write still
    under way (`files.STAGED`)."""
    return (
        path != page_dir
        and path.is_relative_to(page_dir)
        and not STAGED.fullmatch(path.name)
        and record_name(path.relative_to(page_dir).parts[0]) not in UNRECORDED
    )


def _unwalked(error: OSError) -> None:
    # A directory removed while it is walked is gone from the page. One that can't be
    # read would leave its files out of a record that replaces the page whole.
    if not isinstance(error, FileNotFoundError):
        raise error


def _record_files(page_dir: Path) -> list[Path]:
    """Every regular file in the page directory the record carries (`_recorded`),
    whoever wrote it, in order. So the record holds Leaf's files, the author's and the
    agent's, and each file the page binds from inside its directory, where a reader's
    saves land."""
    # A record of another shape is no part of this release's page (`state.Record`).
    stale = {
        *BINDINGS.others(page_dir / FILE_BINDINGS_FILE),
        *PUBLICATION.others(page_dir / DATA_DIR / "*.json"),
    }
    files = []
    for directory, _subdirectories, names in os.walk(page_dir, onerror=_unwalked):
        for name in names:
            path = Path(directory, name)
            if not _recorded(page_dir, path) or path in stale:
                continue
            # `is_file` would take a file the server can't look at for none, and
            # leave it out of a record that replaces the page whole.
            try:
                if stat.S_ISREG(path.lstat().st_mode):
                    files.append(path)
            except FileNotFoundError:
                continue
    return sorted(files)


def _current(page_dir: Path) -> str:
    """The page's reading as its directory stands: the stamp of each file its record
    carries (`files.file_stamp`), by its name in the record. The stamp leaves out the
    change time: a page's revision links its files into the next one, and the site
    build links one file into every page that holds it, so an edit to one page would
    move the change time of another's. A rewrite that puts a file's size and
    modification time back goes unpublished until the page next changes."""
    stamps = sorted(
        (path.relative_to(page_dir).as_posix(), file_stamp(path))
        for path in _record_files(page_dir)
    )
    return hashlib.sha256(repr(stamps).encode()).hexdigest()


def _last_seq(events: list[dict]) -> int:
    return events[-1]["seq"] if events else 0


def _record(page_dir: Path, blobs: _BlobSet) -> dict:
    """The record of the page's files (`_record_files`), into `blobs`."""
    record = {}
    for path in _record_files(page_dir):
        # The agent works in the page directory, and may remove a file of its own
        # while the record is taken.
        try:
            with path.open("rb") as file:
                data = file.read()
                modified = os.fstat(file.fileno()).st_mtime
        except (FileNotFoundError, IsADirectoryError):
            continue
        name = path.relative_to(page_dir).as_posix()
        record[name] = {**blobs.chunks(data), "modified": modified}
    return record


async def _responses(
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
        url=f"/revisions/{revision_name(page.page_dir, revision)}.html",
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
    paths = {"", "api/state", "api/drafts", "registry.json"}
    if not snapshot.context.work.answers:
        paths.add("api/news")
    paths.update(f"api/state?revision={item}" for item in snapshot.revision_names)
    page_entry = manifest["pages"][root]
    published = set(page_entry["revisions"])
    for item, name in snapshot.revision_names.items():
        released = published_revision_root(page.page_dir, snapshot, page_entry, item)
        if released is not None and name.removesuffix(".html") in published:
            continue
        paths.add(f"revisions/{name}")
        if released is not None:
            continue
        # Where the container serves the revision's resources, which the revisions
        # that differ only in their document share. Media answers at the page root
        # (below), never there.
        artifact = executing(snapshot.artifact(item))
        served = assets_path(artifact.identity).lstrip("/")
        for logical in artifact.resources.keys() | artifact.widget_aliases.keys():
            if not logical.startswith(f"/{MEDIA_DIR}/"):
                paths.add(f"{served}{logical}")
    paths.update(
        f"versions/{version_name(version)}"
        for version in version_revisions(snapshot.events())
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
        request = Request(
            {
                "type": "http",
                # ASGI 2.4 reports disconnect through send. A saved GET needs no
                # body reader and has no waiting client to poll.
                "asgi": {"spec_version": "2.4"},
                "method": "GET",
                "scheme": "https",
                "server": ("leaf.page", 443),
                "path": address.path,
                "query_string": address.query.encode(),
                "headers": [],
            }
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

        await endpoint(request.scope, request.receive, capture)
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


def _capture(
    page: PageTransaction,
    activation: Activation,
    site_root: Path,
    manifest: dict,
    root: str,
    blobs: _BlobSet,
) -> tuple[dict, str]:
    """Capture the page's record and responses as the site's `root` into `blobs`, under
    the caller's append lease, with the page's reading (`_current`) as its `activation`
    left it, so a write that lands while the files are read moves the page past the
    reading, to publish again."""
    reading = _current(page.page_dir)
    record = _record(page.page_dir, blobs)
    # Serve the frozen GETs on one private loop, reusing its worker threads.
    responses = anyio.run(
        _responses, page, site_root, manifest, root, activation.error, blobs
    )
    return {"root": root, "record": record, "responses": responses}, reading


def _store(release: str, publication: dict, blobs: _BlobSet) -> None:
    """Stage `publication` in the page store, upload the chunks the store lacks, and
    commit it."""
    with _request("/prepare", release, publication) as response:
        prepared = json.load(response)
    # Each upload is a round trip to the Durable Object, and a session's first
    # write uploads its whole record, so they overlap rather than queue.
    with ThreadPoolExecutor(max_workers=UPLOADS) as uploads:
        for _ in uploads.map(partial(_upload, blobs, release), prepared["missing"]):
            pass
    commit = {"root": publication["root"], "identity": prepared["identity"]}
    with _request("/publication", release, commit):
        pass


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
    """What the server keeps of one page it publishes: the lock that runs its
    publications one at a time, the reading the store holds it at (`_current`, None
    where that is unknown), the last event it holds of the page's log, whether a thread
    follows it, and the page's memory, which keeps its activation answer
    (`revisioning.held_activation`)."""

    published: str | None
    saved_seq: int
    memory: PageMemory
    lock: threading.Lock = field(default_factory=threading.Lock)
    followed: bool = False


class Publications:
    """Keep the page store holding each page of a site as its directory stands in this
    container. `restore` makes the server's, which it holds for its life
    (`server.main`), and no other process publishes: the hosted agent, its hooks and
    its commands write the page directory as they would on any machine.

    The server opens each page a request binds before the request reads or writes it
    (`open`), and settles it before answering (`settle`), so a write is answered only
    once the store holds it, and failing to publish fails the request. A read is
    answered during a publication, since the page's follower publishes what the read
    shows, except where the log holds an event of the visitor's that the store doesn't:
    a tab stops sending an event once a read shows it (`browser/runtime/host/delivery.ts`,
    `deliver`), so a container that stopped then would lose it. An opened page
    is followed: a thread waits on changes to the files its record carries, and
    settles the page after each, so what the agent writes between requests reaches
    the store as it lands, as a development server publishes what an editor saves. A
    change the store refuses is tried again, at growing intervals, until the store
    takes it.

    A page is published only where it moved from what the store holds. The store holds
    a page it restored at its last publication, so the server publishes a restored
    page once, which saves its responses for this release (`worker/src/storage.ts`),
    and any other page as the release's image holds it, which the edge serves. So a
    page a visitor only opened, as focusing a text box opens one to prewarm it, keeps
    no record, and a later release's copy replaces it.

    A publication captures the page under its append lease and uploads it after, so
    the agent's next transaction waits only for the capture. It records the reading it
    captured only where the activation it captured with covers the page's source as
    the capture left it (`revisioning.held_activation`), so a write that lands while
    the source is checked leaves the page to publish again."""

    def __init__(self, site_root: Path, restored: frozenset[str] = frozenset()):
        self.site_root = site_root.resolve()
        self.manifest = json.loads((self.site_root / SITE_MANIFEST).read_text())
        self.roots = {
            _page_directory(self.site_root, self.manifest, root): root
            for root in self.manifest["pages"]
        }
        self.restored = restored
        self.lock = threading.Lock()
        self.pages: dict[Path, _Page] = {}
        # Each follower's thread and its watch, and whether the server has stopped
        # them (`close`).
        self.followers: list[threading.Thread] = []
        self.watches: dict[Path, FileChanges] = {}
        self.closing = threading.Event()

    def open(self, page_dir: Path) -> bool:
        """Take `page_dir` as the store holds it, where the server hasn't yet, and
        follow it from now on, in a thread of its own. Return whether this is the first
        opening of a page the server restored. A page the site doesn't serve is left
        alone."""
        page_dir = page_dir.resolve()
        if page_dir not in self.roots:
            return False
        page = self._page(page_dir)
        with self.lock:
            if page.followed or self.closing.is_set():
                return False
            page.followed = True
            follower = threading.Thread(
                target=self._follow,
                args=(page_dir,),
                name=f"publish {self.roots[page_dir]}",
                daemon=True,
            )
            self.followers.append(follower)
        follower.start()
        return self.roots[page_dir] in self.restored

    def close(self) -> None:
        """Stop following the site's pages, as the server does when it stops, and
        return once each follower has published its page as the directory stands
        (`_follow`)."""
        with self.lock:
            self.closing.set()
            watches = list(self.watches.values())
            followers = list(self.followers)
        for changes in watches:
            changes.close()
        for follower in followers:
            follower.join()

    def settle(self, page_dir: Path, *, wait: bool = True) -> None:
        """Publish `page_dir` where it moved from what the store holds, and return
        once the store holds it. Without `wait`, return at once where a publication of
        the page is under way, whose follower publishes what moved since, unless the
        visitor has an event the store lacks. A page the site doesn't serve is left
        alone."""
        page_dir = page_dir.resolve()
        if (root := self.roots.get(page_dir)) is None:
            return
        page = self._page(page_dir)
        if not page.lock.acquire(blocking=wait):
            if not any(
                event["author"] == "user" and event["seq"] > page.saved_seq
                for event in read_events(page_dir)
            ):
                return
            page.lock.acquire()
        try:
            self._publish(page_dir, root, page)
        finally:
            page.lock.release()

    def _publish(self, page_dir: Path, root: str, page: _Page) -> None:
        if page.published == _current(page_dir):
            return
        page.published = None
        with TemporaryFile() as buffer:
            blobs = _BlobSet(buffer)
            with activated_page(page_dir) as (transaction, activation):
                publication, reading = _capture(
                    transaction, activation, self.site_root, self.manifest, root, blobs
                )
                # Asked under the lease, where no other read of the page can activate
                # it again and replace the answer the capture used.
                covered = held_activation(page_dir, source_readings(page_dir)[0])
                captured_seq = _last_seq(transaction.events)
            _store(self.manifest["release"], publication, blobs)
        page.saved_seq = captured_seq
        if covered is not None:
            page.published = reading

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
            if (page := self.pages.get(page_dir)) is None:
                restored = self.roots[page_dir] in self.restored
                page = self.pages[page_dir] = _Page(
                    published=None if restored else _current(page_dir),
                    saved_seq=_last_seq(read_events(page_dir)),
                    memory=memory_of(page_dir),
                )
            return page

    def _follow(self, page_dir: Path) -> None:
        roots = {page_dir: True}
        changes: FileChanges | None = None
        retry = None
        while not self.closing.is_set():
            try:
                # A new watch where the page's directory was replaced at its path, taken
                # before the old one closes, so a change between the two is heard.
                if changes is None or not changes.matches(roots):
                    replaced, changes = (
                        changes,
                        FileChanges(roots, partial(_recorded, page_dir)),
                    )
                    with self.lock:
                        self.watches[page_dir] = changes
                    if replaced is not None:
                        replaced.close()
                    if self.closing.is_set():
                        break
                # Taken before `settle` reads the page, so a write during a
                # publication wakes the next wait.
                generation = changes.mark()
                self.settle(page_dir)
            except Exception as error:
                self._failed(page_dir, error)
                # The container may stop before another change or request comes, so
                # try again, with a watch taken afresh in case the failure was its.
                retry = min(2 * retry, RETRY_CAP) if retry else 1.0
                if changes is not None:
                    changes.close()
                    changes = None
                self.closing.wait(retry)
                continue
            retry = None
            changes.wait(generation, None)
        if changes is not None:
            changes.close()
        # A stop ends the loop once the publication under way ends, so what landed
        # during it is published now: a replacement container restores the page from
        # the store alone. It runs here rather than in `close`, which a stop signal
        # calls inside the server's event loop, where a capture can't run its own.
        try:
            self.settle(page_dir)
        except Exception as error:
            self._failed(page_dir, error)

    def _failed(self, page_dir: Path, error: Exception) -> None:
        log_agent(
            "page_publication_failed", route=self.roots[page_dir], **fault_fields(error)
        )
