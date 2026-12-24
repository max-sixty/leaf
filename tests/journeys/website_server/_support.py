"""Shared HTTP and fake Durable Object page-store helpers for website journey tests."""

import hashlib
import io
import json
import tarfile
import threading
import urllib.request
from contextlib import contextmanager
from email.message import Message
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from interact_support import route_answer_error, running_http_server

from leaf_dev.website import SITE_MANIFEST


def get(url: str) -> tuple[bytes, Message]:
    with urllib.request.urlopen(url) as response:
        return response.read(), response.headers


def post(url: str, body: dict, headers: dict | None = None) -> tuple[dict, Message]:
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    with urllib.request.urlopen(request) as response:
        raw = response.read()
    if error := route_answer_error(url, raw):
        raise AssertionError(f"{url} answered outside its schema: {error}")
    return json.loads(raw), response.headers


def write_manifest(site: Path, pages: dict[str, tuple[str, str]]) -> None:
    """Give a focused server fixture the same generated routing authority as a build."""
    manifest = {
        "release": "0" * 64,
        "pages": {
            route: {
                "directory": directory,
                "assets": f"/_leaf-release/{'0' * 64}/{route.strip('/').replace('/', '--') or 'root'}",
                "states": {},
                "revisions": [],
                "kind": kind,
                "title": f"The {route} page",
                "description": f"What a user does at {route}.",
                "image": "/media/card.png",
            }
            for route, (directory, kind) in pages.items()
        },
    }
    target = site / SITE_MANIFEST
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(manifest), encoding="utf-8")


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
        "lose": False,
        "release": "0" * 64,
        "published": threading.Condition(),
    }

    class Store(BaseHTTPRequestHandler):
        def refused(self):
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
