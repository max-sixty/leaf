"""The runtime a Leaf serves, and package admission, preserve the public kernel
boundary."""

import shutil

import pytest

from leaf.base.refusals import Refused
from leaf.source import layer as layer_model
from leaf.source import runtime_selection
from leaf.source.revision_artifact import Resource
from leaf_dev.commands.site._distribution import bundle_runtime


def test_a_leaf_serves_the_kernel_only_while_it_matches_the_tree(tmp_path, monkeypatch):
    """A Leaf runs pages under a prepared installation's kernel, built from that
    tree's own modules, and the source modules once any of them changes, until the
    kernel is rebuilt. The layer a page selects holds none of it."""
    assets, kernel = tmp_path / "assets", tmp_path / "kernel"
    shutil.copytree(layer_model.ASSETS, assets)
    bundle_runtime(assets, kernel)
    monkeypatch.setattr(runtime_selection, "ASSETS", assets)
    monkeypatch.setattr(runtime_selection, "KERNEL", kernel)

    composition = layer_model.compose_layer(
        layer_model.checked_layer_inputs(layer_model.layer_inputs())
    )
    assert "leaf.js" not in composition.top_files
    assert composition.directory_files["runtime"] == {}
    assert "signals-core.js" not in composition.directory_files["vendor"]

    runtime = runtime_selection.read_runtime()
    files = runtime.resources({}, {})
    assert files["/leaf.js"].data == (kernel / "leaf.js").read_bytes()
    assert "/runtime/state/context.js" not in files
    assert any(path.startswith("/runtime/bundle-") for path in files)
    assert "/vendor/signals-core.js" not in files
    assert "/vendor/effect-ui.js" in files
    # The kernel holds the kernel registry's facts as values, so it serves no copy.
    assert "/runtime/kernel-registry.json" not in files

    # A package adds runtime modules beside the runtime's own and may replace a vendor
    # module, but not a runtime module, whatever the layer holds.
    own = Resource(b"export const own = 1;\n", "application/javascript")
    files = runtime.resources(
        {
            "/vendor/effect-ui.js": own,
            "/runtime/helper.js": own,
            "/runtime/records/media.js": own,
        },
        {},
    )
    assert files["/vendor/effect-ui.js"] is own
    assert files["/runtime/helper.js"] is own
    assert files["/runtime/records/media.js"] is not own
    assert files["/leaf.js"].data == (kernel / "leaf.js").read_bytes()
    # One that replaces a vendor module the kernel compiled in runs the source
    # modules, so its replacement is the one they load.
    files = runtime.resources({"/vendor/signals-core.js": own}, {})
    assert files["/leaf.js"].data == (assets / "leaf.js").read_bytes()
    assert files["/vendor/signals-core.js"] is own

    # A JSON file the kernel never read leaves it current; the kernel registry it
    # compiled in does not, so an edit to it reaches the browser through the source
    # modules, which read it, as it reaches Python.
    unread = assets / "vendor/unread.json"
    unread.write_text("{}\n")
    assert runtime_selection.read_runtime().kernel is not None
    registry = assets / "runtime/kernel-registry.json"
    shipped = registry.read_bytes()
    registry.write_bytes(shipped + b"\n")
    files = runtime_selection.read_runtime().resources({}, {})
    assert files["/leaf.js"].data == (assets / "leaf.js").read_bytes()
    assert files["/runtime/kernel-registry.json"].data == registry.read_bytes()
    registry.write_bytes(shipped)

    module = assets / "runtime/state/context.js"
    module.write_text(module.read_text() + "\n")
    stale = runtime_selection.read_runtime()
    files = stale.resources({}, {})
    assert files["/leaf.js"].data == (assets / "leaf.js").read_bytes()
    assert files["/runtime/state/context.js"].data == module.read_bytes()
    assert not any(path.startswith("/runtime/bundle-") for path in files)
    assert "/vendor/signals-core.js" in files
    assert stale.identity != runtime.identity

    # The runtime's sheets are read from their sources, so an edit to a file one
    # imports needs no build to be served.
    imported = assets / "styles/floating-panel.css"
    imported.write_text(imported.read_text() + ".lf-edited { color: red; }\n")
    chrome = runtime_selection.read_runtime().resources({}, {})["/runtime/chrome.css"]
    assert b".lf-edited" in chrome.data
    assert b"@import" not in chrome.data


@pytest.mark.parametrize(
    "sheet",
    [
        "styles/shadow-leading.css",
        "styles/control-face.css",
        "styles/shared.css",
        "layouts.css",
        "state.css",
    ],
)
def test_runtime_identity_names_every_composed_core_stylesheet(
    tmp_path, monkeypatch, sheet
):
    """A CSS-only restart cannot reuse the identity of the old rendered page."""
    assets = tmp_path / "browser"
    (assets / "styles").mkdir(parents=True)
    (assets / "base.css").write_text(":root { color: black; }\n")
    (assets / "shadow.css").write_text('@import "./styles/shared.css";\n')
    for name in (
        "styles/shadow-leading.css",
        "styles/control-face.css",
        "styles/shared.css",
        "layouts.css",
        "state.css",
    ):
        (assets / name).write_text(".before { color: black; }\n")
    monkeypatch.setattr(runtime_selection, "ASSETS", assets)
    monkeypatch.setattr(runtime_selection, "PLUGIN_ROOT", tmp_path)

    def identity():
        return runtime_selection.ServingRuntime({}, None, frozenset(), {}).identity

    before = identity()
    (assets / sheet).write_text(".after { color: red; }\n")
    assert identity() != before


def test_runtime_identity_follows_package_browser_contributions(tmp_path, monkeypatch):
    """Running a package's Python tool cannot make an unchanged page reload, while
    an imported stylesheet or widget change still selects a new runtime."""
    import py_compile

    assets = tmp_path / "browser"
    assets.mkdir()
    (assets / "base.css").write_text(":root { color: black; }\n")
    package = tmp_path / "packages" / "sample"
    for directory in (
        "styles",
        "widgets",
        "runtime",
        "vendor",
        "scripts",
        "instructions",
    ):
        (package / directory).mkdir(parents=True)
    (package / "defaults.css").write_text('@import "./styles/widget.css";\n')
    sheet = package / "styles/widget.css"
    sheet.write_text("lf-sample { color: black; }\n")
    widget = package / "widgets/lf-sample.js"
    widget.write_text("export const value = 1;\n")
    registry = package / "registry.json"
    registry.write_text("{}\n")
    helper = package / "runtime/helper.js"
    helper.write_text("export const value = 1;\n")
    asset = package / "vendor/data.json"
    asset.write_text("{}\n")
    monkeypatch.setattr(runtime_selection, "ASSETS", assets)
    monkeypatch.setattr(runtime_selection, "PLUGIN_ROOT", tmp_path)

    def identity():
        return runtime_selection.ServingRuntime({}, None, frozenset(), {}).identity

    before = identity()
    script = package / "scripts/tool.py"
    script.write_text("value = 1\n")
    py_compile.compile(str(script), doraise=True)
    (package / "README.md").write_text("Package development notes.\n")
    (package / "instructions/author.md").write_text("Authoring guidance.\n")
    assert identity() == before

    sheet.write_text("lf-sample { color: red; }\n")
    restyled = identity()
    assert restyled != before
    for contribution in (widget, registry, helper, asset):
        contribution.write_bytes(contribution.read_bytes() + b"\n")
        changed = identity()
        assert changed != restyled, contribution
        restyled = changed


@pytest.mark.parametrize("directory", ["runtime", "widgets", "vendor"])
@pytest.mark.parametrize("suffix", [".js", ".mjs"])
def test_package_private_imports_are_refused(directory, suffix, tmp_path):
    """Every package browser directory shares the public kernel boundary."""
    from leaf.source.layer import compose_layer, layer_inputs

    custom = tmp_path / "custom"
    (custom / directory).mkdir(parents=True)
    (custom / directory / f"helper{suffix}").write_text(
        'export { runtime } from "/runtime/state/context.js";\n'
    )
    with pytest.raises(Refused, match="imports private kernel module"):
        compose_layer([*layer_inputs(), custom])
