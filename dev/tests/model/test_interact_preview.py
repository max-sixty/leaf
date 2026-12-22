"""Preview input readings and the user handoff's harness connection.

`leaf-dev preview` resolves three things from wherever its source sits: the
package layer, the companion media and pinned assets, and the paths a watcher
subscribes to. Input tests exercise those readings and shared page preparation. The user
handoff crosses the real claim, server and delivery adapter boundaries, without
opening a browser.
"""

import itertools
import json
import os
import shutil
import socket
import sys
from functools import partial
from pathlib import Path
from types import SimpleNamespace

import psutil
import pytest
from click.testing import CliRunner
from interact_support import (
    ROOT,
    fetch,
    record_claim,
    vendored_at_another_protocol,
    wait_for,
)
from model_folds import leaf_page

from leaf.base import server, service
from leaf.commands import cli as cli_model
from leaf.log.observation_log import read_observations
from leaf.serving.media import media_name
from leaf.source.layer import selected_layer
from leaf.source.package import read_package
from leaf.source.registry.storage import layer_packages, layer_record
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import load_registry
from leaf_dev import arms, docs, leaf_assets, page_fixtures, serving
from leaf_dev.commands import preview
from leaf_dev.example_data import named_source
from leaf_dev.page_fixtures import leaf_in_process, prepare_page, read_fixture


def test_automated_page_producers_record_the_run_before_input(tmp_path, serve, request):
    """A served test and an isolated developer arm declare their actual provenance."""
    source = tmp_path / "reading.html"
    source.write_text(
        "<!doctype html><html><head><title>Reading</title></head>"
        "<body><main><h1>Reading</h1></main></body></html>"
    )
    (tmp_path / "layer.json").write_text("[]")
    serve(source)
    [context] = [
        row
        for row in read_observations(serve.page_dir)
        if row.get("type") == "run_context"
    ]
    assert context | {"ts": "clock"} == {
        "source": "developer",
        "type": "run_context",
        "ts": "clock",
        "purpose": "test",
        "run": str(tmp_path),
        "authored_source": str(source),
        "test": request.node.nodeid,
    }

    state = tmp_path / "isolated-state"
    page = tmp_path / "arm-page"
    serving.build_source(ROOT, state, source, page)
    [context] = read_observations(page, types=("run_context",))
    assert context | {"ts": "clock"} == {
        "source": "developer",
        "type": "run_context",
        "ts": "clock",
        "purpose": "automated",
        "run": str(state),
        "authored_source": str(source),
    }


def test_a_preview_source_uses_its_checkout_layer_and_media(tmp_path):
    """A comparison fixture carries the package and asset context of its checkout."""

    examples = tmp_path / "baseline" / "examples"
    source = examples / "developer" / "comparison.html"
    source.parent.mkdir(parents=True)
    launcher = examples.parent / "bin" / "leaf"
    launcher.parent.mkdir()
    launcher.touch()
    source.write_text("<!doctype html>", encoding="utf-8")
    (examples / "layer.json").write_text('["diagram"]\n', encoding="utf-8")
    media = examples / "media"
    media.mkdir()

    assert preview.source_packages(source) == ["diagram"]
    assert preview.media_source(source) == media
    watched = preview.watch_paths(source, ROOT, [])
    assert str(examples / "layer.json") in watched.paths
    assert str(ROOT / "uv.lock") in watched.paths

    # A per-file `<stem>.layer.json` overrides packages without hiding the parent
    # directory's shared `media/` from either loader or watcher discovery.
    sidecar = source.with_suffix(".layer.json")
    sidecar.write_text('["ui"]\n', encoding="utf-8")
    assert preview.source_packages(source) == ["ui"]
    assert preview.media_source(source) == media
    watched_sidecar = preview.watch_paths(source, ROOT, [])
    assert str(sidecar) in watched_sidecar.paths
    assert str(media.resolve()) in watched_sidecar.paths
    assert watched_sidecar.relevant(str((media / "fresh.png").resolve()))


def test_an_arms_copy_of_a_source_composes_from_its_own_pin(tmp_path, monkeypatch):
    """A base arm's copy of a source (`arms.arm_source`) builds as this checkout's own
    sources do: a product document has its parts composed, and a fixture with no layer
    shares the example media, each image from the asset tree the copy's checkout pins."""
    monkeypatch.setattr(leaf_assets, "CACHE", tmp_path / "cache")
    pinned = tmp_path / "cache" / "base-revision"
    (pinned / "examples" / "media").mkdir(parents=True)
    catalog_preview = pinned / "examples" / "example-comparison.jpg"
    catalog_preview.write_bytes(b"the base's preview")
    checkout = tmp_path / "base"
    (checkout / leaf_assets.LOCK).parent.mkdir(parents=True)
    (checkout / leaf_assets.LOCK).write_text(
        json.dumps({"repository": "max-sixty/leaf-assets", "revision": "base-revision"})
    )
    fixture = checkout / "tests" / "fixtures" / "pages" / "fixture.html"
    fixture.parent.mkdir(parents=True)
    fixture.touch()
    document = checkout / "docs" / "using.html"
    document.parent.mkdir()
    document.write_text(
        '<nav class="sitenav"></nav>'
        '<a href="/examples/comparison/"><img alt="Comparison"></a>'
        '<table id="all-verbs"><tbody></tbody></table>'
    )

    assert page_fixtures.media_source(fixture) == pinned / "examples" / "media"
    composed = SourceDocument(page_fixtures.authored_markup(document)).tree
    assert composed.select("nav.sitenav a[aria-current=page]")
    assert composed.select("table#all-verbs tr")
    [image] = composed.select("img")
    assert image.attrs["src"] == docs.media_url(catalog_preview)
    assert page_fixtures.composition_inputs(document) == (docs.registries(), [])


@pytest.mark.parametrize("name", ["how-it-works", "index", "examples"])
def test_product_previews_prepare_the_authored_layer_and_media(
    tmp_path, monkeypatch, name
):
    """A product preview includes its site furniture, composed parts, and images."""
    source = named_source(name)
    page = tmp_path / "preview"
    monkeypatch.chdir(ROOT)
    prepare_page(page, read_fixture(source), leaf_in_process)
    served = SourceDocument((page / "index.html").read_text())
    assert served.tree.select("nav.sitenav a[aria-current=page]")
    assert all(
        (page / reference.removeprefix("/")).is_file()
        for reference in served.authoring.media_refs
    )
    package = ROOT / "docs" / "package"
    layer_2 = layer_record(page)
    assert layer_2 is not None
    assert (
        read_package(package).sheet("overrides.css").text.rstrip()
        in selected_layer(layer_2, page).files["/theme.css"].decode()
    )
    watched = preview.watch_paths(source, ROOT, [])
    assert str(ROOT / "docs" / "layer.json") in watched.paths
    # A composed part's owner is an input: a caption follows its example's edit.
    if name == "examples":
        assert str(named_source("review-a-plan")) in watched.paths


@pytest.mark.parametrize("kind", ["image", "css", "inline", "stylesheet", "sample"])
def test_fixture_media_follows_versions_draft_assets_and_live_edits(
    tmp_path, monkeypatch, kind
):
    """Markup selects media for preparation and refresh, including earlier versions."""
    source = tmp_path / "source" / "index.html"
    source.parent.mkdir()
    (source.parent / "layer.json").write_text("[]")
    (source.parent / "media").mkdir()
    (source.parent / ".config").mkdir()
    (source.parent / ".config" / "leaf-assets.json").write_text("{}")
    assets = tmp_path / "draft-assets"
    assets.mkdir()
    previous, current, revised, unused = [
        assets / f"{name}.png" for name in ("previous", "current", "revised", "unused")
    ]
    for path in (previous, current, revised, unused):
        path.write_bytes(path.stem.encode())

    def markup(path, kind=kind):
        address = f"/media/{media_name(path.read_bytes(), path.suffix)}"
        head = ""
        body = f'<img src="{address}" alt="Example">'
        if kind == "css":
            head = f"<style>.picture {{background-image:url({address})}}</style>"
            body = '<div class="picture">Picture</div>'
        elif kind == "inline":
            body = f'<div style="background-image:url({address})">Picture</div>'
        elif kind == "stylesheet":
            companion = source.with_suffix(".page")
            companion.mkdir(exist_ok=True)
            (companion / f"{path.stem}.css").write_text(
                f".picture {{background-image:url({address})}}"
            )
            head = f'<link rel="stylesheet" href="/page/{path.stem}.css">'
            body = '<div class="picture">Picture</div>'
        elif kind == "sample":
            body = (
                '<lf-sample id="sample" label="Picture">'
                f'<template data-sample id="sample-content">{body}</template></lf-sample>'
            )
        return (
            f"<!doctype html><html><head><title>Media fixture</title>{head}</head>"
            f"<body><main><h1>Media fixture</h1>{body}"
            "</main></body></html>"
        )

    versions = source.parent / "versions"
    versions.mkdir()
    (versions / "index.v1.html").write_text(markup(previous))
    source.write_text(markup(current))
    page = tmp_path / "page"
    prepare_page(page, read_fixture(source), leaf_in_process, assets=assets)
    expected = {
        media_name(path.read_bytes(), path.suffix) for path in (previous, current)
    }
    assert {path.name for path in (page / "media").iterdir()} == expected
    source.write_text(markup(revised, kind="inline"))
    monkeypatch.setattr(page_fixtures, "pinned_assets", lambda root: assets)
    preview.refresh_media(source, page, leaf_in_process)
    expected.add(media_name(revised.read_bytes(), revised.suffix))
    assert {path.name for path in (page / "media").iterdir()} == expected


def test_a_preview_subscribes_to_a_root_over_every_input_it_follows():
    """A path outside the subscribed roots is never reported, so it can never refresh.

    The subscription watches each root and names the path that changed; the
    watcher decides from that name alone. Any watched path the roots do not cover is
    therefore an input the preview silently stops following. The page directory is the
    other half: its own writes are a user's feedback, and watching them would make
    every gesture a reload.
    """
    from leaf.source.layer import layer_roots

    source = named_source("heat-loss")
    packages = json.loads((ROOT / "examples" / "layer.json").read_text())
    watched = preview.watch_paths(
        source,
        ROOT,
        layer_roots(tuple(packages)),
    )

    assert [
        path
        for path in sorted(watched.paths)
        if not any(
            Path(path) == root or root in Path(path).parents for root in watched.roots
        )
    ] == []
    assert [root for root in watched.roots if ".tmp" in root.parts] == []
    # The example images are a pinned copy, so their pin stands in.
    assert str(ROOT / ".config" / "leaf-assets.json") in watched.paths
    assert ROOT not in watched.roots  # A single assets pin does not watch its checkout.


class _ScriptedChanges:
    """A controlled input stream with the subscription's root-plan boundary."""

    def __init__(self, iterator, watched):
        self.iterator = iterator
        self.roots = preview.watch_roots(watched)

    def __next__(self):
        return next(self.iterator)

    def close(self):
        self.iterator.close()

    def matches(self, roots):
        return self.roots == roots


def test_a_preview_reads_its_watched_inputs_from_the_files_that_exist_now(tmp_path):
    """New modules and authored companions arrive under the existing subscription.

    Initialization owns whether an edit changes the layer; the watcher must report
    every input that could change that reading, including a newly added module.
    """

    source = tmp_path / "examples" / "page.html"
    source.parent.mkdir()
    source.write_text("first", encoding="utf-8")
    runtime = tmp_path / "runtime"
    scripts = runtime / "src" / "nested"
    scripts.mkdir(parents=True)
    existing_script = scripts / "existing.py"
    existing_script.write_text("first", encoding="utf-8")
    layer_root = tmp_path / "layer"
    widgets = layer_root / "widgets"
    widgets.mkdir(parents=True)

    def watched():
        return preview.watch_paths(source, runtime, [layer_root])

    initial = watched()
    subscription = initial.roots
    assert str(existing_script) in watched().paths
    assert str(source) in watched().paths

    # History remains a seed; data companions also declare live capture inputs.
    history = source.with_suffix(".jsonl")
    history.write_text("{}")
    assert not initial.relevant(str(history))
    assert str(history) not in watched().paths
    data = source.with_suffix(".data.json")
    data.write_text("{}")
    assert initial.relevant(str(data))
    assert str(data) in watched().paths

    ignored = scripts / "README.md"
    ignored.write_text("ignored", encoding="utf-8")
    assert str(ignored) not in watched().paths

    added_script = scripts / "added.py"
    assert initial.relevant(str(added_script))
    added_script.write_text("new", encoding="utf-8")
    assert str(added_script) in watched().paths

    added_script.unlink()
    assert str(added_script) not in watched().paths

    # Python loads schema data at import time too; changing it needs both the
    # server's refresh and a fresh watcher, just like changing a Python module.
    schema = scripts / "state.schema.json"
    schema.write_text("{}")
    assert str(schema) in watched().paths
    assert schema in preview.worker_inputs(runtime)

    versions = source.parent / "versions"
    versions.mkdir()
    version = versions / "page.v1.html"
    assert not initial.relevant(str(version))
    version.write_text("version", encoding="utf-8")
    assert str(version) not in watched().paths

    widget = widgets / "lf-new.js"
    assert initial.relevant(str(widget))
    widget.write_text("export {};", encoding="utf-8")
    assert str(widget.resolve()) in watched().paths

    companions = source.with_suffix(".page")
    custom = companions / "widgets" / "lf-custom.js"
    assert initial.relevant(str(custom))
    custom.parent.mkdir(parents=True)
    custom.write_text("export {};")
    assert str(custom) in watched().paths
    custom.unlink()
    assert str(custom) not in watched().paths

    # None of those arrivals moved the subscription: each landed inside a directory
    # already watched recursively, so the open watcher kept collecting through them.
    assert watched().roots == subscription


def test_preview_file_subscription_follows_atomic_replacements(tmp_path):
    """An assets pin is an exact native watch, including repeated editor renames."""
    source = tmp_path / "pages/reading.html"
    source.parent.mkdir()
    source.write_text("reading")
    (source.parent / "media").mkdir()
    pin = tmp_path / ".config" / "leaf-assets.json"
    pin.parent.mkdir()
    pin.write_text("{}")
    # A checkout holds every file its Python processes load. The preview follows a
    # missing input from the nearest directory that exists, here the checkout.
    for tree in ("src", "dev/leaf_dev"):
        (tmp_path / tree).mkdir(parents=True)
    for path in preview.worker_inputs(tmp_path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("")
    watched = preview.watch_paths(source, tmp_path, [])
    assert pin in watched.roots
    assert tmp_path not in watched.roots
    changes = preview.watch_changes(watched)
    try:
        for value in ("first", "second"):
            staging = tmp_path / "pin-next.json"
            staging.write_text(value)
            staging.replace(pin)
            wait_for(
                lambda: next(changes),
                lambda paths: str(pin) in paths,
                failure="the preview's native file subscription lost its assets pin",
            )
    finally:
        changes.close()


def test_corpus_preview_follows_authored_sources(tmp_path, monkeypatch, capsys):
    """Native source events regenerate the corpus before its live page is refreshed."""
    from leaf.source.data import read_data
    from leaf.source.vocabulary import load_registry
    from leaf_dev.example_data import data_file, page_files

    examples = tmp_path / "examples"
    examples.mkdir()
    (examples / "layer.json").write_text('["default"]')
    docs = tmp_path / "docs"
    docs.mkdir()
    (docs / "examples.html").write_text("")
    (tmp_path / "tests/fixtures/pages").mkdir(parents=True)
    source = examples / "reading.html"
    source.write_text(
        "<html><head><title>Reading</title></head><body><main><h1>Before</h1>"
        '<lf-text-document id="reading" source="text"></lf-text-document>'
        "</main></body></html>"
    )
    captured = tmp_path / "code.txt"
    captured.write_text("First capture")
    data_file(source).write_text(
        json.dumps({"$captures": {"text": {"file": "../code.txt"}}})
    )
    files = page_files(source)
    files.mkdir()
    module = files / "reading.js"
    module.write_text("// before")
    output = named_source("corpus", root=tmp_path)
    page = tmp_path / "preview"
    native_watch = preview.watch_changes

    def editing_watch(watched):
        native = native_watch(watched)

        def changed(path):
            return wait_for(
                lambda: next(native),
                lambda paths: str(path) in paths,
                failure=f"native corpus subscription missed {path}",
            )

        def edits():
            try:
                source.write_text(source.read_text().replace("Before", "After"))
                module.write_text("// after")
                yield changed(source)
                assert "After" in (page / "index.html").read_text()
                assert (page / "page/reading.js").read_text() == "// after"

                captured.write_text("Edited capture")
                yield changed(captured)
                assert (
                    read_data(page, load_registry(page))["sources"]["text"]["value"]
                    == "Edited capture"
                )

                # A companion can change how a capture is read without new markup.
                data_file(source).write_text(
                    json.dumps(
                        {"$captures": {"text": {"file": "../code.txt", "lines": "1:1"}}}
                    )
                )
                yield changed(data_file(source))
                assert (
                    json.loads(data_file(output).read_text())["$captures"]["text"][
                        "lines"
                    ]
                    == "1:1"
                )

                added = examples / "added.html"
                added.write_text(
                    "<html><head><title>Added</title></head><body><main><p>New example</p></main></body></html>"
                )
                yield changed(added)
                assert "New example" in (page / "index.html").read_text()

                added.unlink()
                module.unlink()
                yield changed(added)
                assert "New example" not in (page / "index.html").read_text()
                assert not (page / "page/reading.js").exists()

                source.write_text(
                    source.read_text().replace("<h1>", '<h1 id="reading">')
                )
                yield changed(source)
                assert "Preview update refused" in capsys.readouterr().err
                source.write_text(
                    source.read_text().replace('<h1 id="reading">After', "<h1>Repaired")
                )
                yield changed(source)
                assert "Repaired" in (page / "index.html").read_text()
            finally:
                native.close()

        return _ScriptedChanges(edits(), watched)

    monkeypatch.setattr(preview, "watch_changes", editing_watch)
    with pytest.raises(StopIteration):
        preview.serve_preview(output, page, ROOT / "bin/leaf", ROOT, False)


def test_preview_rearms_a_replaced_native_input_tree(tmp_path):
    """The selected file paths can stay equal while their native root expires."""
    tree = tmp_path / "inputs"
    tree.mkdir()
    module = tree / "state.py"
    module.write_text("initial")
    watched = preview.Watched((tree,), frozenset({str(module)}), frozenset({tree}))
    changes = preview.watch_changes(watched)
    try:
        assert changes.matches(preview.watch_roots(watched))
        shutil.rmtree(tree)
        tree.mkdir()
        module.write_text("replacement")
        assert not changes.matches(preview.watch_roots(watched))
        changes.close()
        changes = preview.watch_changes(watched)
        module.write_text("later authored edit")
        wait_for(
            lambda: next(changes),
            lambda paths: str(module) in paths,
            failure="the replacement preview input tree lost later authored edits",
        )
    finally:
        changes.close()


def test_a_preview_follows_a_linked_package_wherever_its_files_resolve(tmp_path):
    """A package reached through a link is followed under the paths it resolves to.

    The layer reading answers in resolved paths, following a link at the package root
    and one inside it alike, while a watcher reports a change only under a directory it
    subscribed to, and can name it under the root string it was given. So each watched
    path has to be resolved, and has to sit under a subscribed root; a path that does
    not is an input the preview has silently stopped following.
    """

    source = tmp_path / "pages" / "page.html"
    source.parent.mkdir()
    source.write_text("page", encoding="utf-8")
    package = tmp_path / "elsewhere" / "package"
    (package / "widgets").mkdir(parents=True)
    (package / "registry.json").write_text("{}", encoding="utf-8")
    module = package / "widgets" / "lf-linked.js"
    module.write_text("export {};", encoding="utf-8")
    linked = tmp_path / "links" / "package"
    linked.parent.mkdir()
    linked.symlink_to(package)
    dotted = source.parent / ".." / "elsewhere" / "package"
    # A package whose widgets directory is itself a link to a tree outside it.
    outside = tmp_path / "outside" / "widgets"
    outside.mkdir(parents=True)
    outside_module = outside / "lf-outside.js"
    outside_module.write_text("export {};", encoding="utf-8")
    nested = tmp_path / "nested" / "package"
    nested.mkdir(parents=True)
    (nested / "registry.json").write_text("{}", encoding="utf-8")
    (nested / "widgets").symlink_to(outside)

    for root, followed in (
        (linked, module),
        (dotted, module),
        (nested, outside_module),
    ):
        watched = preview.watch_paths(source, ROOT, [root])
        assert str(followed.resolve()) in watched.paths, root
        assert all(path == path.resolve() for path in watched.roots), watched.roots
        assert [
            path
            for path in sorted(watched.paths)
            if Path(path) != Path(path).resolve()
            or not any(
                Path(path) == subscribed or subscribed in Path(path).parents
                for subscribed in watched.roots
            )
        ] == [], (root, watched.roots)


def test_a_preview_follows_a_nearer_media_directory_when_one_appears(tmp_path):
    """The images move to the nearer directory while the subscription stands still.

    A subscription is fixed for its lifetime, and rebuilding one drops the changes
    its watcher has collected. The first file a page's `media/` ever holds arrives
    inside a directory already watched recursively, so the set does not move; when it
    did, the edit made while that refresh ran was lost.
    """

    checkout = tmp_path / "checkout"
    source = checkout / "examples" / "developer" / "page.html"
    source.parent.mkdir(parents=True)
    source.write_text("page", encoding="utf-8")
    launcher = checkout / "bin" / "leaf"
    launcher.parent.mkdir()
    launcher.touch()
    manifest = checkout / "examples" / "layer.json"
    manifest.write_text("[]", encoding="utf-8")
    inherited_media = checkout / "examples" / "media"
    inherited_media.mkdir()
    inherited = inherited_media / "inherited.png"
    inherited.write_bytes(b"inherited")

    nearer_media = source.parent / "media"
    before = preview.watch_paths(source, checkout, [])
    assert str(inherited) in before.paths
    # The directory that does not exist yet is watched, so its arrival is a change.
    assert str(nearer_media) in before.paths
    assert before.relevant(str(nearer_media / "nearer.png"))

    nearer_media.mkdir()
    nearer = nearer_media / "nearer.png"
    nearer.write_bytes(b"nearer")
    after = preview.watch_paths(source, checkout, [])
    assert str(nearer) in after.paths
    assert str(inherited) not in after.paths
    assert after.roots == before.roots


def test_a_page_directory_source_takes_its_layer_records_packages(tmp_path):
    page = tmp_path / "page"
    result = CliRunner().invoke(
        cli_model.cli, ["page", "init", "--package", "diagram", str(page)]
    )
    assert result.exit_code == 0, result.output

    assert preview.source_packages(page / "index.html") == ["diagram"]


@pytest.fixture(name="held_copy_source")
def held_copy_source_fixture(tmp_path, monkeypatch):
    """The `index.html` of a page directory that selects a package by path, so its
    layer record names the copy the page directory holds, `./package-copies/shortlist`."""
    monkeypatch.chdir(ROOT)
    page = tmp_path / "page"
    selection = ["--package", "./tests/fixtures/packages/shortlist"]
    result = CliRunner().invoke(cli_model.cli, ["page", "init", *selection, str(page)])
    assert result.exit_code == 0, result.output
    source = page / "index.html"
    source.write_text(leaf_page("Shortlist", "<h1>Shortlist</h1>"))
    return source


def test_a_page_directory_source_builds_with_the_package_copy_it_holds(
    tmp_path, held_copy_source
):
    """A path in a page's layer record names the copy inside that page directory,
    which a build reaches from the checkout's root, where it runs `page init`."""
    source, page = held_copy_source, held_copy_source.parent
    built = tmp_path / "built"
    prepare_page(built, read_fixture(source), leaf_in_process)

    assert layer_packages(built) == ["./package-copies/shortlist"]
    assert load_registry(built)["lf-shortlist"] == load_registry(page)["lf-shortlist"]


def test_a_preview_reaches_a_held_package_copy_from_its_runtime(
    tmp_path, monkeypatch, capsys, held_copy_source
):
    """A preview runs `page init` in the runtime it was given (`preview.leaf`), so it
    states the page's package copy from there: it watches the copy and builds with it.
    """
    # A directory deeper than this checkout, for the launcher to run in. From one no
    # deeper, a path stated from the checkout's root still reaches the page, since its
    # `..` segments stop at the filesystem root.
    runtime = tmp_path.joinpath(*ROOT.parts[1:])
    runtime.mkdir(parents=True)
    monkeypatch.setattr(preview, "TMP", tmp_path)
    source = held_copy_source

    held = source.parent / "package-copies" / "shortlist"
    assert preview.source_roots(source, runtime)[-1].resolve() == held
    preview.export_preview(runtime, ROOT / "bin/leaf", source, None)
    assert Path(capsys.readouterr().out.splitlines()[-1]).is_file()


def test_an_unrelated_ancestor_layer_does_not_change_an_external_source(tmp_path):
    source = tmp_path / "project" / "docs" / "page.html"
    source.parent.mkdir(parents=True)
    source.touch()
    (source.parents[1] / "layer.json").write_text(
        '{"unrelated": true}\n', encoding="utf-8"
    )
    (source.parents[1] / "media").mkdir()

    assert preview.source_packages(source) == json.loads(
        (ROOT / "examples" / "layer.json").read_text()
    )
    assert preview.media_source(source) == source.parent / "media"


def test_a_preview_captures_acquisition_before_an_accepted_commit_is_interrupted(
    page_dir, monkeypatch
):
    from leaf.base import detached
    from leaf.base.service import page_claim
    from leaf.pages.hosting import cmd_stop

    owner = preview.PreviewService(page_dir, True, ROOT / "bin/leaf", ROOT)
    sent = detached.socket.socket.sendall

    def accept_then_interrupt(speaker, data):
        if data == b"\n":
            assert owner.claim is not None
            sent(speaker, data)
            wait_for(
                lambda: page_claim(page_dir),
                lambda claim: claim is not None,
                failure="accepted start did not publish its claim",
            )
            raise KeyboardInterrupt
        return sent(speaker, data)

    monkeypatch.setattr(detached.socket.socket, "sendall", accept_then_interrupt)
    try:
        with pytest.raises(KeyboardInterrupt), owner.starting():
            pass
        assert owner.claim is not None
        claim_record = page_claim(page_dir)
        assert claim_record is not None
        assert claim_record["acquisition"] == owner.claim["acquisition"]
        owner.stop()
        assert not server.running_server(page_dir)
    finally:
        cmd_stop(page_dir)


def test_a_user_preview_stop_leaves_the_server_of_a_session_that_took_the_page(
    page_dir,
):
    """A `--user` preview's stop, made after another session claimed the page from
    it, leaves that session's claim and the server it is served by."""
    from leaf.base.harnesses.claude_code import ClaudeCodeHarness
    from leaf.pages.hosting import claim_for_harness, cmd_stop

    owner = preview.PreviewService(page_dir, True, ROOT / "bin/leaf", ROOT)
    try:
        with owner.starting():
            pass
        claim_for_harness(page_dir, ClaudeCodeHarness("successor", "Claude"))
        owner.stop()
        held = service.page_claim(page_dir)
        assert held is not None and held["id"] == "successor"
        assert server.running_server(page_dir), "the preview stopped the page it lost"
    finally:
        cmd_stop(page_dir)


def test_discarding_a_slot_retires_the_claim_its_gone_page_left(tmp_path):
    """A slot whose page is gone can still carry the claim a `--user` preview left
    on it; the next preview built there must not start out held by that session."""
    page = tmp_path / "slot"
    assert record_claim(page, id="former") is not None
    preview.discard_preview(page)
    assert service.page_claim(page) is None


def test_a_user_preview_claims_for_the_starting_session(page_dir, capsys):
    """A `--user` preview claims the page for the session whose environment started
    it, printing its URL and clean reading."""
    from leaf.base.findings import hold, release
    from leaf.pages.hosting import cmd_stop

    owner = preview.PreviewService(page_dir, True, ROOT / "bin/leaf", ROOT)
    hold()
    try:
        with owner.starting() as url:
            pass
        reading = json.loads(owner.reading(url))
        assert release() == []
        assert owner.claim is not None
        assert owner.claim["id"] == os.environ["CLAUDE_CODE_SESSION_ID"]
        assert service.same_claim(service.page_claim(page_dir), owner.claim)
        assert server.running_server(page_dir)
        assert reading["url"] == url
        assert reading.get("findings") is None
        assert capsys.readouterr().err == ""
    finally:
        release()
        cmd_stop(page_dir)


@pytest.mark.parametrize("beside_runtime", [False, True])
def test_fixture_captures_use_the_selected_runtime_producer(
    tmp_path, monkeypatch, beside_runtime
):
    """A producer belongs to the consuming arm, wherever the authored source lives."""
    runtime = tmp_path / "runtime"
    arms.extract_payload(runtime)
    producer = runtime / "packages/diff/scripts/patch_manifest.py"
    producer.write_text(
        "# /// script\n# dependencies = []\n# ///\n"
        "import json, sys\n"
        f"assert sys.prefix != {sys.prefix!r}, 'producer used authoring environment'\n"
        "json.dump({'producer': 'selected arm', 'patch': sys.stdin.read()}, sys.stdout)\n"
    )
    host_state = tmp_path / "host-state"
    foreign = tmp_path / "host-diff"
    shutil.copytree(runtime / "packages/diff", foreign)
    (foreign / "scripts/patch_manifest.py").write_text(
        "raise RuntimeError('host producer')"
    )
    override = host_state / "leaf/packages/names/diff"
    override.parent.mkdir(parents=True)
    override.symlink_to(foreign, target_is_directory=True)
    monkeypatch.setenv("XDG_STATE_HOME", str(host_state))
    consumer_env = arms.environment(XDG_STATE_HOME=str(tmp_path / "arm-state"))
    sources = runtime / "examples" if beside_runtime else tmp_path / "shared-inputs"
    sources.mkdir(parents=True)
    source = sources / "comparison.html"
    source.write_text("<!doctype html><title>Comparison</title>")
    (sources / "layer.json").write_text('["diff"]')
    patch = (
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1 +1 @@\n-old\n+new\n"
    )
    (sources / "change.patch").write_text(patch)
    (sources / "notes.txt").write_text("first\nsecond\n")
    source.with_suffix(".data.json").write_text(
        json.dumps(
            {
                "$captures": {
                    "patch": {"file": "change.patch", "format": "unified-diff"},
                    "notes": {"file": "notes.txt", "lines": "2:2"},
                },
                "written": "Authored value",
            }
        )
    )
    fixture = read_fixture(source, runtime=runtime, env=consumer_env)
    assert fixture.data == (
        {
            "kind": "capture",
            "source": "patch",
            "value": {"producer": "selected arm", "patch": patch},
        },
        {"kind": "capture", "source": "notes", "value": "second\n"},
        {"kind": "seed", "source": "written", "value": "Authored value"},
    )


def test_a_fixture_acknowledges_its_seed_with_the_runtime_it_was_read_for(tmp_path):
    """An arm at another protocol acknowledges a seeded page it vendored, so a paired
    comparison across a protocol bump builds both arms (`leaf-dev stills`)."""
    runtime = tmp_path / "runtime"
    arms.extract_payload(runtime)
    registry = runtime / "browser/runtime/kernel-registry.json"
    layer = json.loads(registry.read_text())
    layer["$events"]["protocol"] += 1
    registry.write_text(json.dumps(layer, ensure_ascii=False))
    state = tmp_path / "state"
    page = tmp_path / "page"
    prepare_page(
        page,
        read_fixture(
            named_source("log-retention"),
            runtime=runtime,
            env=arms.environment(XDG_STATE_HOME=str(state)),
        ),
        partial(arms.run_leaf, runtime, state, check=True),
    )
    events = [
        json.loads(line) for line in (page / "events.jsonl").read_text().splitlines()
    ]
    assert events[-1]["kind"] == "ack"
    assert events[-1]["through"] == len(events) - 1


def test_resumed_preview_follows_capture_bindings_and_files_without_replaying_seeds(
    tmp_path,
):
    """A retained page adopts new capture names and later edits to their files.

    The source and value publication use the same real refresh as a resumed or
    live preview; a literal seed edited on the page remains that page's data.
    """
    from leaf.records.stamping import authored_digest
    from leaf.source.data import read_data
    from leaf.source.vocabulary import read_page_registry

    source = tmp_path / "reading.html"
    source.write_text(
        "<!doctype html><html><head><title>Reading</title></head><body><main>"
        '<h1>Reading</h1><lf-text-document id="capture" source="before"></lf-text-document>'
        '<lf-text-document id="notes" source="notes"></lf-text-document></main></body></html>'
    )
    (tmp_path / "layer.json").write_text('["default"]')
    declared = source.with_suffix(".page") / "registry.json"
    declared.parent.mkdir()
    declared.write_text(
        json.dumps(
            {
                "$data": {
                    "contracts": {
                        "count": {
                            "description": "A count, as a number or its text.",
                            "schema": {"type": ["number", "string"]},
                        }
                    }
                },
                "lf-count": {
                    "description": "A count read from page data.",
                    "attributes": {"required": ["id", "source"]},
                    "inputs": {"count": {"contract": "count", "source": "source"}},
                },
            }
        )
    )
    captured = tmp_path / "code.txt"
    captured.write_text("First capture")
    companion = source.with_suffix(".data.json")
    companion.write_text(
        json.dumps(
            {"$captures": {"before": {"file": "code.txt"}}, "notes": "Initial seed"}
        )
    )
    run_leaf = partial(preview.leaf, ROOT / "bin/leaf", ROOT)
    page = tmp_path / "page"

    def sources():
        return read_data(page, read_page_registry(page).registry)["sources"]

    prepare_page(page, read_fixture(source, runtime=ROOT), run_leaf)
    state = {"authored": authored_digest(preview.incoming_files(source))}
    run_leaf("data", "set", str(page), "notes", input_text=json.dumps("Page edit"))
    retained_log = (page / "events.jsonl").read_bytes()

    # This is the existing-slot path: its old data remains while the new fixture
    # binds a different source. Seeds must not overwrite the page's current data.
    source.write_text(source.read_text().replace('source="before"', 'source="after"'))
    companion.write_text(
        json.dumps(
            {"$captures": {"after": {"file": "code.txt"}}, "notes": "Replacement seed"}
        )
    )
    service = preview.PreviewService(page, False, ROOT / "bin/leaf", ROOT)
    try:
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        values = sources()
        assert values["after"]["value"] == "First capture"
        assert values["before"]["value"] == "First capture"
        assert values["notes"]["value"] == "Page edit"
        run = values["after"]["run"]
        watched = preview.watch_paths(source, ROOT, [])
        assert watched.relevant(str(companion))
        assert watched.relevant(str(captured))

        captured.write_text("Edited capture")
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        values = sources()
        assert values["after"]["value"] == "Edited capture"
        assert values["after"]["run"] != run
        assert values["notes"]["value"] == "Page edit"
        run = values["after"]["run"]
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        assert sources()["after"]["run"] == run
        assert (page / "events.jsonl").read_bytes().startswith(retained_log)
        # Refused captures must not publish a source that would draw empty.
        published = (page / "index.html").read_bytes()
        source.write_text(
            source.read_text().replace('source="after"', 'source="invalid"')
        )
        for spec in ({"file": "missing.txt"}, {"file": "code.txt", "format": "json"}):
            captured.write_text("42")
            companion.write_text(json.dumps({"$captures": {"invalid": spec}}))
            assert not preview.refresh_preview(
                source, page, ROOT / "bin/leaf", ROOT, state, service
            )
            assert (page / "index.html").read_bytes() == published
            assert sources()["after"]["run"] == run
        # A current binding supersedes the stored contract even for equal values.
        source.write_bytes(published)
        captured.write_text("1")
        companion.write_text(json.dumps({"$captures": {"after": {"file": "code.txt"}}}))
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        source.write_text(
            source.read_text().replace(
                '<lf-text-document id="capture" source="after"></lf-text-document>',
                '<lf-count id="capture" source="after">1</lf-count>',
            )
        )
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        assert sources()["after"]["contract"] == "count"
        companion.write_text(
            json.dumps({"$captures": {"after": {"file": "code.txt", "format": "json"}}})
        )
        assert preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        captured.write_text(
            "true"
        )  # Python compares True == 1; JSON distinguishes them.
        assert not preview.refresh_preview(
            source, page, ROOT / "bin/leaf", ROOT, state, service
        )
        assert type(sources()["after"]["value"]) is int
    finally:
        service.stop()


def test_preview_keeps_watching_after_unreadable_inputs(tmp_path, monkeypatch, capsys):
    """Unreadable runtime inputs or incomplete captures leave the last page serving."""
    from leaf.source.data import read_data
    from leaf.source.vocabulary import load_registry

    source = tmp_path / "reading.html"
    source.write_text(
        "<!doctype html><html><head><title>Reading</title></head><body><main><h1>Reading</h1>"
        '<lf-text-document id="reading" source="text"></lf-text-document></main></body></html>'
    )
    (tmp_path / "layer.json").write_text('["default"]')
    captured = tmp_path / "code.txt"
    captured.write_text("First capture")
    companion = source.with_suffix(".data.json")
    declaration = json.dumps({"$captures": {"text": {"file": "code.txt"}}})
    companion.write_text(declaration)
    page = tmp_path / "page"

    def edits():
        output = capsys.readouterr().out
        url = next(line for line in output.splitlines() if line.startswith("http://"))

        def unavailable(_runtime):
            raise OSError("runtime input temporarily unavailable")

        with monkeypatch.context() as unreadable:
            unreadable.setattr(preview, "worker_identity", unavailable)
            yield {str(captured)}
            assert "runtime input temporarily unavailable" in capsys.readouterr().err
            assert fetch(url)[0] == 200
        companion.write_text("{")
        yield {str(companion)}
        assert (
            read_data(page, load_registry(page))["sources"]["text"]["value"]
            == "First capture"
        )
        assert "Preview update refused" in capsys.readouterr().err
        for incomplete in (
            {"$captures": {"text": {}}},
            {"$captures": {"text": {"file": None}}},
            {"$captures": []},
            [],
        ):
            companion.write_text(json.dumps(incomplete))
            yield {str(companion)}
            assert "Preview update refused" in capsys.readouterr().err
        captured.write_text("Repaired capture")
        companion.write_text(declaration)
        yield {str(companion)}
        assert (
            read_data(page, load_registry(page))["sources"]["text"]["value"]
            == "Repaired capture"
        )

    batches = edits()
    monkeypatch.setattr(
        preview, "watch_changes", lambda watched: _ScriptedChanges(batches, watched)
    )
    with pytest.raises(StopIteration):
        preview.serve_preview(source, page, ROOT / "bin/leaf", ROOT, False)


def user_preview(tmp_path, monkeypatch, edits):
    """Serve a small `--user` preview through the input batches `edits(page, source)`
    yields, and stop it."""
    source = tmp_path / "reading.html"
    source.write_text(
        "<!doctype html><html><head><title>Reading</title></head><body><main>"
        "<h1>Reading</h1></main></body></html>"
    )
    (tmp_path / "layer.json").write_text('["default"]')
    page = tmp_path / "page"
    batches = edits(page, source)
    monkeypatch.setattr(
        preview, "watch_changes", lambda watched: _ScriptedChanges(batches, watched)
    )
    with pytest.raises(StopIteration):
        preview.serve_preview(source, page, ROOT / "bin/leaf", ROOT, True)


def kill_server(page):
    for child in psutil.Process().children(recursive=True):
        if "_serve" in child.cmdline() and str(page) in child.cmdline():
            child.kill()
            child.wait()
    assert server.running_server(page) is None


def test_a_user_preview_takes_a_page_left_at_an_older_protocol_to_its_own(
    tmp_path, monkeypatch
):
    """An edit to the checkout can move its page protocol while a preview runs. A
    server that then dies comes back on the page taken to that protocol, rather than
    being refused for as long as the preview runs."""

    def edits(page, _source):
        before = server.running_server(page)
        assert before is not None
        vendored_at_another_protocol(page)
        kill_server(page)
        yield set()
        after = server.running_server(page)
        assert after is not None
        assert after["port"] == before["port"]

    user_preview(tmp_path, monkeypatch, edits)


def test_a_refused_user_preview_tries_again_only_after_an_edit(
    tmp_path, monkeypatch, capsys
):
    """A start that was refused is refused again while nothing it reads has changed,
    so the preview says why once and starts nothing more until an input changes."""
    from leaf.pages import hosting

    tries = []
    start = hosting.start_server

    def counted(*args, **kwargs):
        tries.append(args)
        return start(*args, **kwargs)

    monkeypatch.setattr(hosting, "start_server", counted)
    # Any amount of time may pass between one look and the next.
    clock = itertools.count(step=3600)
    monkeypatch.setattr(preview, "time", SimpleNamespace(monotonic=lambda: next(clock)))

    def edits(page, source):
        running = server.running_server(page)
        assert running is not None
        kill_server(page)
        with socket.socket() as holder:
            holder.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            holder.bind(("127.0.0.1", running["port"]))
            holder.listen()
            capsys.readouterr()
            for _ in range(4):
                yield set()
            assert len(tries) == 1
            assert capsys.readouterr().err.count("already in use") == 1
        source.write_text(source.read_text().replace("</main>", "<p>More</p></main>"))
        yield {str(source)}
        assert server.running_server(page) is not None

    user_preview(tmp_path, monkeypatch, edits)


def test_per_example_layer_manifest_overrides_directory_manifest_without_hiding_media():
    """A `<stem>.layer.json` sidecar selects that example's packages (such as `ui`)
    while developer galleries still resolve shared catalog media from `examples/layer.json`."""
    from leaf_dev.page_fixtures import media_source, source_packages

    trace = ROOT / "examples" / "developer" / "playwright-trace-gallery.html"
    packages = source_packages(trace)
    assert "ui" in packages and "reading" not in packages
    assert media_source(trace).parent.name == "examples"
