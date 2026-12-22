"How a container's saved website record restores a fresh release: stored chunks,\npublication dates, comments, choices and private revisions."

import base64
import json
import os
import shutil
import urllib.request

import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    append_command,
    page_packages,
    revision_root,
    running_http_server,
    stamp_version,
)
from process.website_server import (  # noqa: F401 (fixture)
    FakeCodexHarness,
    _no_publications_outlive_their_test_fixture,
    write_manifest,
)
from process.website_server.test_saved_records import (
    RESTORED,
    a_hosted_file_editor,
    durable_page_store,
    serving,
    settle,
)

from leaf.agents.delivery import receive_batch
from leaf.base.event_reader import read_events
from leaf.base.files import latest_revision, revision_name
from leaf.pages.hosting import LeafHTTPServer
from leaf.records import revisioning
from leaf.records.transaction import PageTransaction, acknowledged, unacknowledged
from leaf.serving import media as media_model
from leaf.serving.drafts import read_drafts, write_draft
from leaf.source.file_bindings import unbind_file
from leaf.source.revision_artifact import revision_path
from leaf.source.runtime_selection import serving_runtime
from leaf.source.vocabulary import page_layer
from leaf_dev.page_fixtures import example_media
from leaf_website import server as website_server


def test_saved_website_record_restores_comments_choices_and_private_revision(
    page_dir, tmp_path, monkeypatch
):
    """A container's replacement recovers the record, not a second state model."""
    from leaf_website.storage import PageStoreRefused, Publications, restore

    (page_dir / "page").mkdir(exist_ok=True)
    (page_dir / "page" / "obsolete.txt").write_text("Remove this input")
    (page_dir / "index.html").write_text(
        PAGE.replace(PAGE_GROUP, '<lf-options id="choice">')
    )
    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    manifest_path = site / website_server.SITE_MANIFEST
    manifest = json.loads(manifest_path.read_text())
    manifest["pages"]["/example"]["states"] = {"1": "unused"}
    manifest_path.write_text(json.dumps(manifest))
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        # A container restored from its store publishes its pages there
        # (`server.main`), from the page as a request first opens it.
        publications = serving(restore(site), monkeypatch)
        publications.open(private)
        chosen = append_command(
            private,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": "choice",
                "verb": "choose",
                "detail": {"value": ["backfill-first"]},
                "answered": True,
            },
        )
        comment = append_command(
            private,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Retain this comment",
                "attempt": "saved-comment-0001",
            },
        )
        reply = append_command(
            private,
            {
                "kind": "reply",
                "author": "agent",
                "revision": 1,
                "parent": comment["id"],
                "responds": comment["id"],
                "text": "Retain this reply",
            },
        )
        append_command(
            private,
            {
                "kind": "task_status",
                "author": "agent",
                "item": chosen["id"],
                "state": "done",
            },
        )
        with (
            PageTransaction(private) as page,
            receive_batch(page, {"events": [chosen, comment, reply]}, session_id=None),
        ):
            pass
        # A draft the visitor is writing is saved as it is written, apart from commits.
        draft = {"attempt": "saved-draft-0001", "text": "Keep these words"}
        write_draft(private, {"context": "general", "expect": [], "record": draft})
        # One private revision drops a page input and revises the document. Each
        # publication activates the source under the page's lease, and the page's
        # follower wakes on the first edit, so the two edits land under that lease to
        # reach the same publication.
        with PageTransaction(private):
            (private / "page" / "obsolete.txt").unlink()
            (private / "index.html").write_text(
                (private / "index.html")
                .read_text()
                .replace("<h2>Plan</h2>", "<h2>Revised plan</h2>")
            )
        settle(publications, private)
        httpd = LeafHTTPServer(
            ("127.0.0.1", 0),
            website_server.site_endpoint(site, FakeCodexHarness(), publications),
        )
        with running_http_server(httpd):
            media = base64.b64decode(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="
            )
            request = urllib.request.Request(
                f"http://127.0.0.1:{httpd.server_address[1]}/example/api/media",
                data=media,
                headers={
                    "Content-Type": "image/png",
                    "Leaf-Layer": page_layer(private, latest_revision(private))[
                        "identity"
                    ],
                },
            )
            with urllib.request.urlopen(request) as response:
                media_answer = json.load(response)
                assert "path" in media_answer, media_answer
                media_path = media_answer["path"]
        # A fresh container, which restored the page and holds no reading of its
        # last publication, publishes it once, negotiating against the store's
        # inventory. Only newly captured responses may need new chunks.
        uploads = len(stored["uploads"])
        previous = set(stored["blobs"])
        inventories = stored["inventories"]
        settle(Publications(site, RESTORED), private)
        assert not previous.intersection(stored["uploads"][uploads:])
        assert stored["inventories"] == inventories + 1
        publication = stored["publications"][-1]

        def body(path):
            response = publication["responses"][path]
            return b"".join(stored["blobs"][digest] for digest in response["chunks"])

        state = json.loads(body("api/state"))
        assert {chosen["id"], comment["id"], reply["id"]} <= {
            event["id"] for event in state["events"]
        } | {
            message["id"]
            for view in state["browser"]["views"].values()
            for thread in view["thread"]["threads"]
            for message in thread["msgs"]
        }
        assert state["cursor"] == reply["seq"]
        assert state["user_unacknowledged"] == 0
        assert state["active"]["revision"] == 2
        assert state["session_alive"] is None and state["listening"] is False
        assert state["activity"].get("next_transition_at") is None
        # The commit captures the drafts answers the Durable Object serves while the
        # container sleeps, with the store it holds in their place.
        drafts = json.loads(body("api/drafts"))
        assert drafts["drafts"] == {"general": {**draft, "version": 1}}
        # A capture's news never moves, so its stream says it once and ends.
        news = {
            "reading": state["reading"],
            "drafts": {"store": drafts["store"], "version": drafts["version"]},
        }
        assert body("api/news").decode() == (
            f"event: news\ndata: {json.dumps(news, separators=(',', ':'))}\n\n"
        )
        assert b"Revised plan" in body("")
        # A release's document carries no drafts (`http_assets.document_delivery`), so the one saved here
        # never shows words the drafts store has replaced since.
        assert b'id="lf-drafts"' not in body("")
        private_entry = revision_root(private, 2).lstrip("/") + "/leaf.js"
        assert private_entry in publication["responses"]
        assert (
            body(private_entry) == serving_runtime().resources({}, {})["/leaf.js"].data
        )
        # Start a fresh filesystem from the same release image.
        replacement = tmp_path / "replacement"
        shutil.copytree(site, replacement, ignore=shutil.ignore_patterns("page"))
        shutil.copytree(page_dir, replacement / "page")
        restore(replacement)
        recovered = replacement / "page"
        assert read_events(recovered) == read_events(private)
        assert acknowledged(read_events(recovered)) == reply["seq"]
        assert (recovered / "index.html").read_bytes() == (
            private / "index.html"
        ).read_bytes()
        assert revision_path(recovered, 2).is_file()
        assert read_drafts(recovered) == drafts
        assert (recovered / media_path.lstrip("/")).read_bytes() == media
        assert not (recovered / "page" / "obsolete.txt").exists()
        recovered_state = website_server.initial_state(recovered, manifest["release"])
        assert {
            key: view["document"]
            for key, view in recovered_state["browser"]["views"].items()
        } == {key: view["document"] for key, view in state["browser"]["views"].items()}
        # A page left as published publishes nothing again.
        count = len(stored["publications"])
        settle(publications, private)
        assert len(stored["publications"]) == count
        # A publication the store refuses fails, naming the store's reason, and the
        # next settle publishes the page.
        stored["fail"] = True
        append_command(
            private,
            {
                "kind": "comment",
                "author": "user",
                "revision": 2,
                "text": "Retry this publication",
                "attempt": "saved-comment-0002",
            },
        )
        with pytest.raises(
            PageStoreRefused, match="/publication answered 503: page store unavailable"
        ):
            settle(publications, private)
        stored["fail"] = False
        settle(publications, private)
        assert len(stored["publications"]) == count + 1
        (private / "index.html").write_text(
            "<html><body>No valid document</body></html>"
        )
        settle(publications, private)
        publication = stored["publications"][-1]
        invalid_state = json.loads(body("api/state"))
        assert invalid_state["source_error"]
        assert invalid_state["active"]["revision"] == 2
        next_comment = append_command(
            recovered,
            {
                "kind": "comment",
                "author": "user",
                "revision": 2,
                "text": "Only this needs delivery",
                "attempt": "saved-comment-0003",
            },
        )
        assert [
            event["id"]
            for event in unacknowledged(
                read_events(recovered), acknowledged(read_events(recovered))
            )
        ] == [next_comment["id"]]


def test_a_later_release_restores_a_visitors_page_as_they_left_it(
    page_dir, tmp_path, monkeypatch, initialized_page
):
    """A deploy at the same page protocol restores the visitor's page whole, though the
    new release publishes its own first revision: their comment stands on the revision
    they read, which the container then serves itself, since the new release's assets
    hold only the revisions it published."""
    from leaf_website.storage import restore

    def release_site(name, page, release):
        site = tmp_path / name
        shutil.copytree(page, site / "page")
        write_manifest(site, {"/example": ("page", "example")})
        manifest_path = site / website_server.SITE_MANIFEST
        manifest = json.loads(manifest_path.read_text())
        manifest["release"] = release
        entry = manifest["pages"]["/example"]
        entry["assets"] = f"/_leaf-release/{release}/example"
        entry["revisions"] = [revision_name(page, 1)]
        entry["layer"] = page_layer(page, 1)["identity"]
        manifest_path.write_text(json.dumps(manifest))
        return site, entry

    stamp_version(page_dir)
    earlier, _ = release_site("earlier", page_dir, "0" * 64)
    visited = revision_name(earlier / "page", 1)
    republished = initialized_page(
        tmp_path / "republished",
        page_packages(),
        (
            "PAGE-republished",
            lambda template: (template / "index.html").write_text(
                PAGE.replace("<h2>Plan</h2>", "<h2>Plan, republished</h2>")
            ),
        ),
    )
    stamp_version(republished)
    later, entry = release_site("later", republished, "1" * 64)
    assert revision_name(later / "page", 1) != visited
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(earlier), monkeypatch)
        publications.open(earlier / "page")
        append_command(
            earlier / "page",
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "Kept across the deploy",
                "attempt": "kept-comment-0001",
            },
        )
        settle(publications, earlier / "page")

        stored["release"] = "1" * 64
        # The later release's container restored the page, so it publishes it once,
        # saving its responses for this release.
        publications = serving(restore(later), monkeypatch)
        restored = later / "page"
        assert revision_name(restored, 1) == visited
        assert b"Plan, republished" not in revision_path(restored, 1).read_bytes()
        assert any(
            event.get("text") == "Kept across the deploy"
            for event in read_events(restored)
        )
        settle(publications, restored)
        publication = stored["publications"][-1]
    document = b"".join(
        stored["blobs"][digest] for digest in publication["responses"][""]["chunks"]
    )
    assert f"{entry['assets']}/revisions/".encode() not in document
    assert any(
        path.startswith(f"revisions/{visited}") for path in publication["responses"]
    )


def test_saved_website_record_keeps_an_unstamped_revisions_publication_date(
    page_dir, tmp_path, monkeypatch
):
    from leaf_website.storage import Publications, restore

    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    activation = revisioning.activate_source(private)
    assert activation.error is None
    assert activation.revision is not None
    os.utime(
        revision_path(private, activation.revision), (1_700_000_000, 1_700_000_000)
    )
    expected = website_server.PageStateService(private).page_state()["active"][
        "activated_at"
    ]
    with durable_page_store() as (store_url, _stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        assert restore(site)
        settle(serving(Publications(site, RESTORED), monkeypatch), private)
        replacement = tmp_path / "replacement"
        shutil.copytree(site, replacement)
        restore(replacement)
    recovered = website_server.initial_state(replacement / "page", "release")
    assert recovered["active"]["activated_at"] == expected


def test_a_session_that_swaps_an_image_goes_on_saving(page_dir, tmp_path, monkeypatch):
    """Revisions that differ only in the images they show share the address their
    resources answer at, and an image answers at the page root, never there. A
    session that shows a screenshot, swaps it for another and goes on editing saves
    every revision, and both images at the page root."""
    from leaf_website.storage import restore

    stamp_version(page_dir)
    site = tmp_path / "site"
    private = site / "page"
    shutil.copytree(page_dir, private)
    write_manifest(site, {"/example": ("page", "example")})
    manifest_path = site / website_server.SITE_MANIFEST
    manifest = json.loads(manifest_path.read_text())
    manifest["pages"]["/example"].update(
        revisions=[revision_name(private, 1)],
        layer=page_layer(private, 1)["identity"],
    )
    manifest_path.write_text(json.dumps(manifest))
    with durable_page_store() as (store_url, stored):
        monkeypatch.setenv("LEAF_PAGE_STORE_URL", store_url)
        publications = serving(restore(site), monkeypatch)
        publications.open(private)
        shots = media_model.cmd_media(
            private,
            [
                example_media() / "051bee487bfb5d13.png",
                example_media() / "006a318b091c6d1d.png",
            ],
        )
        for heading in [
            f'<h2>Plan</h2><p><img src="{shot["path"]}" alt="A shot"></p>'
            for shot in shots
        ] + ["<h2>Plan, later</h2>"]:
            (private / "index.html").write_text(PAGE.replace("<h2>Plan</h2>", heading))
            settle(publications, private)
        publication = stored["publications"][-1]
    assert latest_revision(private) == 4
    assert b"Plan, later" in b"".join(
        stored["blobs"][digest] for digest in publication["responses"][""]["chunks"]
    )
    assert {shot["path"].lstrip("/") for shot in shots} <= set(publication["responses"])


def test_a_saved_file_outlasts_its_grant_as_it_does_on_this_machine(
    page_dir, tmp_path, monkeypatch
):
    """Withdrawing a grant leaves the file itself as the reader saved it, so the
    agent can bind it again. The page's record is its directory, whatever the page
    grants, so a container that stops after the unbind keeps the file too."""
    with a_hosted_file_editor(page_dir, tmp_path, monkeypatch) as (
        private,
        _stored,
        publications,
        save,
        restart,
    ):
        assert save()[0] == 200
        unbind_file(private, "notes")
        settle(publications, private)
        assert restart() == "Reader saved words.\n"
