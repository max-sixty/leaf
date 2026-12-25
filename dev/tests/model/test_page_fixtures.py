"""Authored fixture preparation, composition, and arm-scoped producer checks."""

import json
import shutil
from functools import partial

import pytest
from click.testing import CliRunner
from interact_support import ROOT
from model_folds import leaf_page

from leaf.commands import cli as cli_model
from leaf.log.observation_log import read_observations
from leaf.source.registry.storage import layer_packages
from leaf.source.structure import SourceDocument
from leaf.source.vocabulary import load_registry
from leaf_dev import arms, docs, leaf_assets, page_fixtures, serving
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


def test_a_page_directory_source_builds_with_the_package_copy_it_holds(
    tmp_path, monkeypatch
):
    """A path in a page's layer record names the copy inside that page directory,
    which a build reaches from the checkout's root, where it runs `page init`."""
    monkeypatch.chdir(ROOT)
    page = tmp_path / "page"
    selection = ["--package", "./tests/fixtures/packages/shortlist"]
    result = CliRunner().invoke(cli_model.cli, ["page", "init", *selection, str(page)])
    assert result.exit_code == 0, result.output
    source = page / "index.html"
    source.write_text(leaf_page("Shortlist", "<h1>Shortlist</h1>"))

    built = tmp_path / "built"
    prepare_page(built, read_fixture(source), leaf_in_process)

    assert layer_packages(built) == ["./package-copies/shortlist"]
    assert load_registry(built)["lf-shortlist"] == load_registry(page)["lf-shortlist"]


@pytest.mark.parametrize("beside_runtime", [False, True])
@pytest.mark.parametrize(
    ("script", "body"),
    [
        (
            "patch_manifest.ts",
            "const patch = await Bun.stdin.text();\n"
            "console.log(JSON.stringify({ producer: 'selected arm', patch }));\n",
        ),
        (
            "patch_manifest.py",
            "# /// script\n# dependencies = []\n# ///\n"
            "import json, sys\n"
            "patch = sys.stdin.read()\n"
            "print(json.dumps({'producer': 'selected arm', 'patch': patch}))\n",
        ),
    ],
    ids=["ts", "py"],
)
def test_fixture_captures_use_the_selected_runtime_producer(
    tmp_path, monkeypatch, beside_runtime, script, body
):
    """A producer belongs to the consuming arm, wherever the authored source lives and
    whichever language that arm ships it in."""
    runtime = tmp_path / "runtime"
    arms.extract_payload(runtime)
    scripts = runtime / "packages/diff/scripts"
    (scripts / "patch_manifest.ts").unlink()
    (scripts / script).write_text(body)
    host_state = tmp_path / "host-state"
    foreign = tmp_path / "host-diff"
    shutil.copytree(runtime / "packages/diff", foreign)
    (foreign / "scripts" / script).write_text(body.replace("selected arm", "host"))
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
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n@@ -1 +1 @@\n-old\n+new\n"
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


def test_per_example_layer_manifest_overrides_directory_manifest_without_hiding_media():
    """A `<stem>.layer.json` sidecar selects that example's packages (such as `ui`)
    while developer galleries still resolve shared catalog media from `examples/layer.json`."""
    from leaf_dev.page_fixtures import media_source, source_packages

    trace = ROOT / "examples" / "developer" / "playwright-trace-gallery.html"
    packages = source_packages(trace)
    assert "ui" in packages and "reading" not in packages
    assert media_source(trace).parent.name == "examples"
