"""The runtime a Leaf serves, and package admission, preserve the public kernel
boundary."""

import json
import shutil
import tempfile

import pytest

from leaf.base.refusals import Refused
from leaf.base.schema import KERNEL_FILES
from leaf.source import joined_runtime, runtime_selection
from leaf.source import layer as layer_model
from leaf.source.package import read_package
from leaf.source.resource_urls import PUBLIC_MODULES
from leaf.source.revision_artifact import Resource
from leaf_dev.commands.site._distribution import bundle_runtime


def test_a_leaf_serves_the_kernel_only_while_it_matches_the_tree(tmp_path, monkeypatch):
    """A Leaf runs pages under a prepared installation's kernel, built from that
    tree's own modules, and joins the source modules itself once any of them changes,
    until the kernel is rebuilt. The layer a page selects holds none of it."""
    assets, kernel = tmp_path / "assets", tmp_path / "kernel"
    shutil.copytree(layer_model.ASSETS, assets)
    bundle_runtime(assets, kernel)
    monkeypatch.setattr(layer_model, "ASSETS", assets)
    for module in (layer_model, runtime_selection):
        monkeypatch.setattr(module, "KERNEL", kernel)

    composition = layer_model.compose_layer(layer_model.layer_inputs())
    assert "/leaf.js" not in composition.files

    runtime = runtime_selection.read_runtime()
    files = runtime.resources({}, {})
    assert files["/leaf.js"].data == (kernel / "leaf.js").read_bytes()
    assert "/runtime/state/context.js" not in files
    assert any(path.startswith("/runtime/bundle-") for path in files)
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

    # A JSON file the kernel never read leaves it current; the kernel registry it
    # compiled in does not, so an edit to it reaches the browser through the source
    # modules, which read it, as it reaches Python.
    unread = assets / "vendor/unread.json"
    unread.write_text("{}\n")
    assert runtime_selection.read_runtime().kernel is not None
    registry = assets / "runtime/kernel-registry.json"
    shipped = registry.read_bytes()
    registry.write_bytes(shipped + b"\n")
    stale = runtime_selection.read_runtime()
    assert stale.kernel is not None
    assert stale.kernel["/leaf.js"].data != (kernel / "leaf.js").read_bytes()
    registry.write_bytes(shipped)

    module = assets / "runtime/state/context.js"
    module.write_text(module.read_text() + "globalThis.lfEdited = 1;\n")
    stale = runtime_selection.read_runtime()
    files = stale.resources({}, {})
    assert any(b"globalThis.lfEdited = 1" in file.data for file in files.values())
    assert not any(path.startswith("/runtime/bundle-") for path in files)
    assert stale.identity != runtime.identity

    # The runtime's sheets are read from their sources, so an edit to a file one
    # imports needs no build to be served.
    imported = assets / "styles/floating-panel.css"
    imported.write_text(imported.read_text() + ".lf-edited { color: red; }\n")
    chrome = runtime_selection.read_runtime().resources({}, {})["/runtime/chrome.css"]
    assert b".lf-edited" in chrome.data
    assert b"@import" not in chrome.data


def test_a_leaf_joins_its_runtime_and_serves_the_modules_it_cannot_join(
    tmp_path, monkeypatch
):
    """A Leaf joins its runtime into fewer files, each public module at its own address
    and each source module named by a source map. The same modules make the same files
    wherever Leaf is installed and whatever stands in the shared temporary directory,
    so an open tab stays on the runtime it started with. A
    module being edited, or a machine that can't run the joiner, leaves the modules as
    they are, so the browser names what is wrong in them."""
    shipped = runtime_selection.read_runtime()
    assert shipped.kernel is not None
    files = shipped.resources({}, {})
    public = {path for path in PUBLIC_MODULES if path.startswith("/runtime/")}
    assert public <= files.keys()
    assert sum(path.endswith(".js") for path in shipped.kernel) < len(shipped.replaces)
    mapped = {
        source.partition("/browser")[2]
        for path, file in shipped.kernel.items()
        if path.endswith(".map")
        for source in json.loads(file.data)["sources"]
    }
    assert "/runtime/document-root.js" in mapped
    assert mapped <= shipped.replaces

    assets = tmp_path / "deeper/assets"
    shutil.copytree(layer_model.ASSETS, assets)
    monkeypatch.setattr(layer_model, "ASSETS", assets)
    (tmp_path / "package.json").write_text('{"sideEffects": false}')
    (tmp_path / "tsconfig.json").write_text("not json")
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    assert runtime_selection.read_runtime().kernel == shipped.kernel

    module = assets / "runtime/state/context.js"
    whole = module.read_text()
    module.write_text(whole + "export const half = {\n")
    edited = runtime_selection.read_runtime()
    assert edited.kernel is None
    files = edited.resources({}, {})
    assert files["/runtime/state/context.js"].data == module.read_bytes()

    module.write_text(whole)
    monkeypatch.setattr(joined_runtime, "ESBUILD", tmp_path / "absent")
    assert runtime_selection.read_runtime().kernel is None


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
def test_runtime_identity_names_every_composed_core_stylesheet(tmp_path, sheet):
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

    def identity():
        kernel = read_package(assets, KERNEL_FILES, ("widgets",))
        return runtime_selection.ServingRuntime(
            {}, None, frozenset(), {}, (kernel,)
        ).identity

    before = identity()
    (assets / sheet).write_text(".after { color: red; }\n")
    assert identity() != before


def test_runtime_identity_follows_package_browser_contributions(tmp_path):
    """Running a package's Python tool or editing a render probe cannot make
    an unchanged page reload, while an imported stylesheet or widget change still
    selects a new runtime."""
    import py_compile

    package = tmp_path / "packages" / "sample"
    for directory in (
        "styles",
        "widgets",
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
    helper = package / "widgets/helper.js"
    helper.write_text("export const value = 1;\n")
    asset = package / "vendor/data.json"
    asset.write_text("{}\n")

    def identity(probes=None):
        return runtime_selection.ServingRuntime(
            {}, None, frozenset(), probes or {}, (read_package(package),)
        ).identity

    before = identity()
    assert identity({"/probes/layout.js": b"edited"}) == before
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


@pytest.mark.parametrize("directory", ["widgets", "vendor"])
@pytest.mark.parametrize("suffix", [".js", ".mjs"])
def test_package_private_imports_are_refused(directory, suffix, tmp_path):
    """Every package browser directory shares the public kernel boundary."""
    from leaf.source.layer import compose_layer, package_layer

    custom = tmp_path / "custom"
    (custom / directory).mkdir(parents=True)
    (custom / directory / f"helper{suffix}").write_text(
        'export { runtime } from "/runtime/state/context.js";\n'
    )
    with pytest.raises(Refused, match="imports private kernel module"):
        compose_layer(package_layer(read_package(custom)))
