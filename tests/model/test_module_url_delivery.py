"""Portable regressions for captured module URL and resource identities."""

import json
from dataclasses import replace
from types import MappingProxyType

import pytest

from leaf.source.runtime_selection import ServingRuntime


def running(artifact, runtime: dict[str, str], layer=None, vocabulary=None):
    """`artifact` as it runs under a runtime and a layer of these files
    (`runtime_selection.executing`), with the vocabulary the delivering Leaf
    composes from the revision's layer selection and its own declarations."""
    from leaf.source.revision_artifact import Resource, resource_type

    served = ServingRuntime(
        MappingProxyType(
            {
                path: Resource(data.encode(), resource_type(path))
                for path, data in runtime.items()
            }
        ),
        None,
        frozenset(),
        MappingProxyType({}),
        (),
    )
    layer = {
        path: Resource(data.encode(), "application/javascript")
        for path, data in (layer or {}).items()
    }
    vocabulary = {"$modules": {}, **(vocabulary or {})}
    layer["/registry.json"] = Resource(
        json.dumps(vocabulary).encode(), "application/json"
    )
    executed = replace(artifact, resources=served.resources(layer, artifact.resources))
    vars(executed)["registry"] = vocabulary
    return executed


@pytest.mark.parametrize(
    ("reference", "importer", "expected"),
    [
        (
            " ./page/État%20v1.svg?theme=dark#shape ",
            "/index.html",
            ("/page/État v1.svg", "?theme=dark#shape"),
        ),
        ("./child%2Fimage.svg", "/page/main.css", ("/page/child/image.svg", "")),
        ("./im\tage.svg", "/page/main.css", ("/page/image.svg", "")),
        ("./im\nage.svg", "/page/main.css", ("/page/image.svg", "")),
        (r"./sub\image.svg", "/page/main.css", ("/page/sub/image.svg", "")),
        ("HTTPS :image.svg", "/page/main.css", ("/page/HTTPS :image.svg", "")),
        ("./next.svg", "/page/?#%dir/main.css", ("/page/?#%dir/next.svg", "")),
        (
            "/page/%252e%252e/value.svg",
            "/index.html",
            ("/page/%2e%2e/value.svg", ""),
        ),
    ],
)
def test_capture_and_delivery_resolve_the_same_browser_url(
    reference, importer, expected
):
    from leaf.serving.revision_delivery import page_path
    from leaf.source.resource_urls import resolve_dependency

    assert resolve_dependency(reference, importer) == expected[0]
    assert page_path(reference, importer) == expected


@pytest.mark.parametrize(
    "reference",
    [
        "https://leaf.invalid/page/image.svg",
        "https://relative.invalid/page/image.svg",
        "http://leaf.invalid/page/image.svg",
        "http://relative.invalid/page/image.svg",
        "https:///page/image.svg",
        "//leaf.invalid/page/image.svg",
        "//relative.invalid/page/image.svg",
        r"\\leaf.invalid\page\image.svg",
        r"\\other-host\page\image.svg",
        "data:image/png,abc",
        " \t#paint \n",
        " # ",
    ],
)
def test_nonlocal_and_fragment_resources_stay_as_written(reference):
    from leaf.serving.revision_delivery import page_path
    from leaf.source.resource_urls import dependency_reference

    assert dependency_reference(reference, "/page/image.svg") is None
    assert page_path(reference, "/page/image.svg") is None


@pytest.mark.parametrize("scheme", ["http", "https"])
@pytest.mark.parametrize("path", ["/page/image.svg", "page/image.svg"])
def test_scheme_dependent_html_resources_are_refused(tmp_path, scheme, path):
    from leaf.serving.revision_delivery import page_path
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    reference = f"{scheme}:{path}"
    (tmp_path / "leaf.js").write_text("export {};")
    (tmp_path / "page").mkdir()
    (tmp_path / "page/image.svg").write_text("<svg/>")
    document = SourceDocument(f'<img src="{reference}">')
    for read in (
        lambda: capture_artifact(tmp_path, document, {}),
        lambda: page_path(reference, "/index.html"),
    ):
        with pytest.raises(ArtifactError, match="depends on the page's URL scheme"):
            read()


@pytest.mark.parametrize(
    "reference", ["https:", "http:", "https:#paint", "http:#paint", "https://["]
)
def test_invalid_or_scheme_dependent_resource_urls_reach_admission(tmp_path, reference):
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    (tmp_path / "leaf.js").write_text("export {};")
    with pytest.raises(ArtifactError):
        capture_artifact(tmp_path, SourceDocument(f'<img src="{reference}">'), {})


def test_an_explicit_self_resource_keeps_its_fragment():
    from leaf.serving.revision_delivery import page_path

    assert page_path("./image.svg#paint", "/page/image.svg") == (
        "/page/image.svg",
        "#paint",
    )


def test_stylesheet_import_uses_the_same_browser_url_reading():
    from leaf.serving.revision_delivery import DeliveryAddress, deliver_resource
    from leaf.source.revision_artifact import Resource

    resource = Resource(b'@import " ./palette.css ";', "text/css")
    delivered = deliver_resource(
        resource, "/page/main.css", DeliveryAddress("", "/revision")
    )
    assert delivered.data == b'@import "/revision/page/palette.css";'


@pytest.mark.parametrize("scheme", ["http", "https"])
@pytest.mark.parametrize("path", ["/page/external.mjs", "page/external.mjs"])
def test_javascript_absolute_imports_resolve_without_the_documents_base(
    tmp_path, scheme, path
):
    from leaf.serving.revision_delivery import DeliveryAddress, rebase_module
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    source = f'import "{scheme}:{path}";'.encode()
    (tmp_path / "leaf.js").write_text("export {};")
    (tmp_path / "page").mkdir()
    (tmp_path / "page/app.mjs").write_bytes(source)
    document = SourceDocument('<script type="module" src="page/app.mjs"></script>')
    artifact = capture_artifact(tmp_path, document, {})
    assert "/page/app.mjs" in artifact.resources
    assert "/page/external.mjs" not in artifact.resources
    assert (
        rebase_module(source, "/page/app.mjs", DeliveryAddress("", "/revision"))
        == source
    )


SPELLED_MODULES = [
    ("État+v1.mjs", "État+v1.mjs"),
    ("💧state.mjs", "💧state.mjs"),
    ('"state.mjs', "%22state.mjs"),
    ("my 100%20state.mjs", "my%20100%2520state.mjs"),
    ("#state.mjs", "%23state.mjs"),
    ("?state.mjs", "%3Fstate.mjs"),
]
STATIC_IMPORT = 'import { once } from "HELPER";'


# A filename's spelling and the form that imports it are read apart, so each spelling
# goes through one form and each form through one spelling, in each kind of directory.
@pytest.mark.parametrize(
    ("directory", "name", "specifier", "module"),
    [
        *(
            (directory, name, specifier, STATIC_IMPORT)
            for directory in ("runtime/helpers", "vendor", "page")
            for name, specifier in SPELLED_MODULES
        ),
        ("page", "my state.mjs", "my state.mjs", STATIC_IMPORT),
        *(
            (directory, *SPELLED_MODULES[3], module)
            for directory in ("vendor", "page")
            for module in (
                'export { once } from "HELPER";',
                'const loaded = import("HELPER");',
            )
        ),
    ],
)
def test_native_package_import_urls_survive_delivery_and_export(
    tmp_path, directory, name, specifier, module
):
    """Module URL spelling preserves logical filenames across delivery and export."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.serving.revision_delivery import (
        DeliveryAddress,
        deliver_resource,
        rebase_module,
    )
    from leaf.source.revision_artifact import Resource, capture_artifact
    from leaf.source.structure import SourceDocument

    alias = "/widgets/lf-risk-note.js"
    widget = "/page" + alias if directory == "page" else alias
    helper = f"/{directory}/{name}"
    public = "/runtime/widget-api.js"
    address = DeliveryAddress("", "/revisions/r1-package")
    module = module.replace("HELPER", f"/{directory}/{specifier}")
    delivered = deliver_resource(
        Resource(module.encode(), "application/javascript"), widget, address
    )
    # Layer modules keep captured bytes; the import map addresses their graph.
    if directory == "page":
        rebased = rebase_module(module.encode(), widget, address)
        assert delivered.data == rebased
        assert address(f"/{directory}/{specifier}") in rebased.decode()
    else:
        assert delivered.data == module.encode()
    # A page's own modules are captured; a package's arrive with the layer.
    files = {widget: module, helper: f'export {{ once }} from "{public}";'}
    if directory == "page":
        for logical, source in files.items():
            path = tmp_path / logical.lstrip("/")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(source)
    document = SourceDocument("<main><lf-risk-note></lf-risk-note></main>")
    vocabulary = {
        "lf-risk-note": {},
        "$modules": {"lf-risk-note": widget.lstrip("/")},
    }
    artifact = capture_artifact(tmp_path, document, vocabulary)
    assert (helper in artifact.resources) == (directory == "page")
    artifact = running(
        artifact,
        {"/leaf.js": "export {};", public: "export const once = () => true;"},
        {} if directory == "page" else files,
        vocabulary,
    )
    assert artifact.resources[helper].mime == "application/javascript"
    inliner = AssetInliner(artifact.resources.__getitem__)
    embedded = _module_urls(artifact, document, inliner)
    assert set(embedded) == {"/leaf.js", alias, widget, helper, public}
    assert embedded[alias] == embedded[widget]
    source = inliner.embedded[embedded[widget]].data.decode()
    assert json.dumps(f"leaf:{helper}") in source


def test_delivery_css_urls_preserve_query_and_fragment_suffixes():
    """CSS addresses URLs with suffixes while module targets are logical paths."""
    from leaf.serving.revision_delivery import DeliveryAddress, deliver_resource
    from leaf.source.revision_artifact import Resource

    address = DeliveryAddress("", "/revisions/r1-package")
    source = 'main { background: url("/runtime/État.svg?theme=dark#shape"); mask: url("/vendor/État.svg?theme=dark#shape"); cursor: url("/page/leaf%23shape.svg?theme=dark#shape"), auto; }'
    delivered = deliver_resource(
        Resource(source.encode(), "text/css"), "/theme.css", address
    ).data.decode()
    assert (
        'url("/revisions/r1-package/runtime/%C3%89tat.svg?theme=dark#shape")'
        in delivered
    )
    assert (
        'url("/revisions/r1-package/vendor/%C3%89tat.svg?theme=dark#shape")'
        in delivered
    )
    assert (
        'url("/revisions/r1-package/page/leaf%23shape.svg?theme=dark#shape")'
        in delivered
    )


@pytest.mark.parametrize(
    "name",
    [
        "app.mjs",
        "État+v1.mjs",
        "💧state.mjs",
        '"state.mjs',
        "#state.mjs",
        "?state.mjs",
        "my 100%20state.mjs",
    ],
)
def test_authored_module_entry_exports_through_its_one_import_map_url(tmp_path, name):
    """Entry URLs resolve to logical captured modules, including native URL syntax."""
    from urllib.parse import quote

    from model_folds import served_reading

    from leaf.pages.exporting import AssetInliner, _module_urls, export_document
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    files = {
        f"page/{name}": 'import "./helper.mjs"; export const entry = true;',
        "page/helper.mjs": "export const helper = true;",
    }
    for filename, source in files.items():
        target = tmp_path / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(source)
    document = SourceDocument(
        f'<html><head><script type="module" src="./page/{quote(name, safe="")}"></script></head><body><main><h1>Authored entry</h1></main></body></html>'
    )
    vocabulary = {"$layer": {"packages": [], "identity": "exported"}}
    artifact = running(
        capture_artifact(tmp_path, document, vocabulary),
        {
            path: "export {};" if path.endswith(".js") else ""
            for path in [
                "/leaf.js",
                "/runtime/widget-api.js",
                "/runtime/base/offline-delivery.js",
                "/runtime/prepaint.js",
                "/runtime/annotations/annotation-overlay/annotation-theme.css",
                "/runtime/annotations/annotation-overlay/annotation-chrome.css",
                "/runtime/chrome.css",
                "/runtime/marks.css",
                "/theme.css",
                "/shadow.css",
                "/chrome.css",
                "/widget-theme.css",
            ]
        },
        vocabulary=vocabulary,
    )
    inliner = AssetInliner(artifact.resources.__getitem__)
    modules = _module_urls(artifact, document, inliner)
    logical = "/page/" + name
    assert logical in modules
    exported = export_document(
        artifact,
        document,
        served_reading(document.html),
        1,
        1,
        {},
    )
    select_one_result = SourceDocument(exported).tree.select_one(
        "script[data-lf-export]"
    )
    assert select_one_result is not None
    bundle = json.loads(select_one_result.text)
    composed = SourceDocument(bundle["document"])
    select_one_result_2 = composed.tree.select_one('script[type="importmap"]')
    assert select_one_result_2 is not None
    import_map = json.loads(select_one_result_2.text)["imports"]
    source_template = composed.tree.select_one("template#lf-source")
    assert source_template is not None
    template_doc = SourceDocument(source_template.inner_html)
    entry = next(
        script
        for script in template_doc.authoring.external_scripts
        if "data-lf-runtime" not in script["attrs"]
    )
    assert entry["attrs"]["src"] == import_map[f"leaf:{logical}"]
    assert import_map[f"leaf:{logical}"] in bundle["resources"]


def test_export_uses_the_current_layer_widgets(tmp_path):
    """An optional widget module can arrive or go between stamp and export.
    Either way the same authored revision exports with the package as it stands."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    document = SourceDocument("<main><lf-local>Note</lf-local></main>")
    path = "/widgets/lf-local.js"
    plain = {"lf-local": {}, "$modules": {}}
    enhanced = {"lf-local": {}, "$modules": {"lf-local": path.lstrip("/")}}
    first = capture_artifact(tmp_path, document, plain)
    second = capture_artifact(tmp_path, document, enhanced)
    assert first.digest == second.digest

    runtime = {"/leaf.js": "export {};"}
    added = running(first, runtime, {path: "export {};"}, enhanced)
    removed = running(second, runtime, {}, plain)
    for artifact in (added, removed):
        modules = _module_urls(
            artifact, document, AssetInliner(artifact.resources.__getitem__)
        )
        assert (path in modules) == (artifact is added)


def test_exported_widgets_share_the_runtime_vendor_module(tmp_path):
    """A widget's import and the runtime's reach the page's one shared vendor module."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    runtime = {
        "/leaf.js": 'import { Html } from "/vendor/effect-ui.js";',
        "/vendor/effect-ui.js": 'export const Html = "module implementation";',
    }
    layer = {"/widgets/lf-later.js": 'import { Html } from "/vendor/effect-ui.js";'}
    document = SourceDocument("<main><lf-later></lf-later></main>")
    vocabulary = {"lf-later": {}, "$modules": {"lf-later": "widgets/lf-later.js"}}
    artifact = running(
        capture_artifact(tmp_path, document, vocabulary), runtime, layer, vocabulary
    )
    inliner = AssetInliner(artifact.resources.__getitem__)
    modules = _module_urls(artifact, document, inliner)
    implementation = inliner.embedded[modules["/vendor/effect-ui.js"]].data.decode()
    assert implementation == runtime["/vendor/effect-ui.js"]
    widget = inliner.embedded[modules["/widgets/lf-later.js"]].data.decode()
    assert '"leaf:/vendor/effect-ui.js"' in widget


# A name the page serves under media/ (`schema.MEDIA_DIGEST`), so either prefix
# captures it; the last reference spells its first letter as an escape.
IMAGE = "abcdef0123456789.svg"


@pytest.mark.parametrize("prefix", ["page", "media"])
@pytest.mark.parametrize(
    "reference",
    [
        " {prefix}/abcdef0123456789.svg ",
        r"{prefix}\abcdef0123456789.svg",
        "{prefix}/%61bcdef0123456789.svg",
    ],
)
def test_document_resources_capture_the_paths_delivery_rewrites(
    tmp_path, prefix, reference
):
    from leaf.serving.revision_delivery import DeliveryAddress, rebase_document
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    (tmp_path / "leaf.js").write_text("export {};")
    (tmp_path / prefix).mkdir()
    (tmp_path / prefix / IMAGE).write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    source = f'<img src="{reference.format(prefix=prefix)}">'
    document = SourceDocument(source)
    artifact = capture_artifact(tmp_path, document, {})
    assert f"/{prefix}/{IMAGE}" in artifact.resources
    if prefix == "media":
        assert document.authoring.media_refs == {f"/media/{IMAGE}"}
    delivered = rebase_document(source, DeliveryAddress("/root", "/revision"))
    expected = (
        f"/root/media/{IMAGE}" if prefix == "media" else f"/revision/page/{IMAGE}"
    )
    assert expected in delivered


def test_media_attributes_share_normalized_resource_identity():
    from leaf.source.structure import SourceDocument

    document = SourceDocument(
        '<a href=" /media/im%61ge.svg?download=1 ">Image</a><lf-compare before="media/image.svg">'
    )
    assert document.authoring.media_refs == {"/media/image.svg"}


@pytest.mark.parametrize(
    "reference", ["/page/%00.svg", "/page/../secret.svg", "/page/%2e%2e/secret.svg"]
)
def test_actual_resource_attributes_reach_capture_admission(tmp_path, reference):
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    (tmp_path / "leaf.js").write_text("export {};")
    document = SourceDocument(f'<img src="{reference}">')
    with pytest.raises(ArtifactError):
        capture_artifact(tmp_path, document, {})


@pytest.mark.parametrize(
    "reference",
    [
        "https://leaf.invalid/page/image.svg",
        r"\\leaf.invalid\page\image.svg",
        "/icon.svg",
    ],
)
def test_document_resource_collection_preserves_external_and_layer_resources(
    tmp_path, reference
):
    """A document may name an external resource or one its layer serves, such as the
    layer's icon; the revision captures neither, and the layer's arrives with it."""
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.runtime_selection import executing
    from leaf.source.structure import SourceDocument

    vocabulary = {"$layer": {"packages": []}}
    artifact = capture_artifact(
        tmp_path, SourceDocument(f'<img src="{reference}">'), vocabulary
    )
    assert not artifact.resources
    assert "/icon.svg" in executing(artifact).resources


@pytest.mark.parametrize(
    "markup",
    [
        '<p title="https:">Hi</p>',
        '<p title="https:/">Hi</p>',
        '<p title="https:#x">Hi</p>',
        '<p title="mailto:hello@example.com">Hi</p>',
        '<div data="page/notes.txt">Hi</div>',
        '<a href="mailto:hello@example.com">Hi</a>',
        '<a href="#page/notes.txt">Hi</a>',
        '<a href="/versions/v1.html">Hi</a>',
        '<a href="https://example.com/page/notes.txt">Hi</a>',
        '<iframe src="about:blank"></iframe>',
    ],
)
def test_resource_collection_leaves_what_names_no_page_file(markup):
    from leaf.source.structure import SourceDocument

    document = SourceDocument(markup)
    assert not document.authoring.media_refs
    assert not document.authoring.resource_refs


def test_modules_read_on_concurrent_requests_all_resolve():
    """A server reads a page's modules on as many threads as the browser has requests
    in flight, and a page that starts several modules at once asks for them together.
    Each read must resolve: one that fails answers that module with a 500, and the page
    never starts."""
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from leaf.source.resource_urls import javascript_imports

    readers = 6
    together = Barrier(readers)
    # Distinct bytes per reader, since a module already read is not read again, and
    # long enough that the reads overlap.
    body = "export const x = [" + "{a: 1, b: [2, 3]}, " * 10_000 + "];\n"

    def read(index):
        together.wait()
        return [
            javascript_imports(
                f"import './dep{index}.js';\n// {turn}\n{body}".encode(),
                f"/page/m{index}.js",
            )[0][2]
            for turn in range(4)
        ]

    with ThreadPoolExecutor(readers) as pool:
        results = list(pool.map(read, range(readers)))
    assert results == [[f"./dep{index}.js"] * 4 for index in range(readers)]


def test_page_widget_can_import_declared_layer_widget_across_delivery_and_export(
    tmp_path,
):
    """A page-local widget may import a declared layer widget (e.g. for an Effect UI
    share key) while keeping one shared module identity through delivery and export."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.serving.revision_delivery import DeliveryAddress, deliver_resource
    from leaf.source.revision_artifact import Resource, capture_artifact
    from leaf.source.structure import SourceDocument

    container_url = "/widgets/lf-container.js"
    page_widget = "/page/widgets/lf-child.js"
    page_source = f'import {{ Share }} from "{container_url}";\nexport default Share;'
    layer_source = "export const Share = { key: 1 };"

    widget_file = tmp_path / page_widget.lstrip("/")
    widget_file.parent.mkdir(parents=True, exist_ok=True)
    widget_file.write_text(page_source)

    vocabulary = {
        "lf-container": {},
        "lf-child": {},
        "$modules": {
            "lf-container": "widgets/lf-container.js",
            "lf-child": "page/widgets/lf-child.js",
        },
    }
    document = SourceDocument(
        "<main><lf-container><lf-child></lf-child></lf-container></main>"
    )
    artifact = capture_artifact(tmp_path, document, vocabulary)
    assert page_widget in artifact.resources
    assert container_url not in artifact.resources

    address = DeliveryAddress("", "/revisions/r1-layer")
    delivered = deliver_resource(
        Resource(page_source.encode(), "application/javascript"),
        page_widget,
        address,
    )
    assert f'"{address(container_url)}"' in delivered.data.decode()

    executed = running(
        artifact,
        {"/leaf.js": "export {};"},
        {container_url: layer_source},
        vocabulary,
    )
    inliner = AssetInliner(executed.resources.__getitem__)
    embedded = _module_urls(executed, document, inliner)
    assert {page_widget, container_url}.issubset(embedded)
    exported_child = inliner.embedded[embedded[page_widget]].data.decode()
    assert json.dumps(f"leaf:{container_url}") in exported_child


@pytest.mark.parametrize(
    "specifier",
    [
        "/leaf.js",
        "/runtime/events.js",
        "/widgets/../leaf.js",
    ],
)
def test_page_module_cannot_import_private_runtime_module(tmp_path, specifier):
    """Only page files, `/widgets/` modules, and public runtime modules cross from
    page code into the composed layer."""
    from leaf.source.capture_refusals import ArtifactError
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    widget_file = tmp_path / "page/widgets/lf-child.js"
    widget_file.parent.mkdir(parents=True, exist_ok=True)
    widget_file.write_text(f'import "{specifier}";\nexport default {{}};')

    vocabulary = {
        "lf-container": {},
        "lf-child": {},
        "$modules": {
            "lf-container": "widgets/lf-container.js",
            "lf-child": "page/widgets/lf-child.js",
        },
    }
    document = SourceDocument("<main><lf-child></lf-child></main>")
    with pytest.raises(ArtifactError) as exc_info:
        capture_artifact(tmp_path, document, vocabulary)
    assert any(
        finding.code == "module-outside-page" for finding in exc_info.value.findings
    )


def test_page_module_can_import_page_widget_alias_and_skip_missing_widget_on_export(
    tmp_path,
):
    """Imports under `/widgets/` resolve through widget aliases for page-overridden
    widgets and do not crash export when the target widget module is absent."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    container_source = "export const Share = { key: 1 };"
    child_source = (
        'import { Share } from "/widgets/lf-container.js";\n'
        'import "/widgets/lf-missing.js";\n'
        "export default Share;"
    )
    for rel, text in (
        ("page/widgets/lf-container.js", container_source),
        ("page/widgets/lf-child.js", child_source),
    ):
        target = tmp_path / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)

    vocabulary = {
        "lf-container": {},
        "lf-child": {},
        "$modules": {
            "lf-container": "page/widgets/lf-container.js",
            "lf-child": "page/widgets/lf-child.js",
        },
    }
    document = SourceDocument("<main><lf-child></lf-child></main>")
    artifact = capture_artifact(tmp_path, document, vocabulary)
    executed = running(artifact, {"/leaf.js": "export {};"}, {}, vocabulary)
    inliner = AssetInliner(executed.resources.__getitem__)
    embedded = _module_urls(executed, document, inliner)
    assert (
        embedded["/widgets/lf-container.js"]
        == embedded["/page/widgets/lf-container.js"]
    )
    assert "/widgets/lf-missing.js" not in embedded


def test_offline_export_keeps_distinct_identities_for_byte_identical_js_modules(
    tmp_path,
):
    """Two distinct byte-identical JS modules (each creating a fresh object or key)
    keep distinct offline URLs, while a widget alias still shares one URL with its target."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    same_bytes = "export const key = Symbol('k');\n"
    for name in ("page/a.js", "page/b.js"):
        target = tmp_path / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(same_bytes)
    entry = tmp_path / "page/entry.js"
    entry.write_text('import "./a.js";\nimport "./b.js";\n')

    document = SourceDocument(
        '<script type="module" src="page/entry.js"></script><main><lf-later></lf-later></main>'
    )
    vocabulary = {"lf-later": {}, "$modules": {"lf-later": "widgets/lf-later.js"}}
    artifact = running(
        capture_artifact(tmp_path, document, vocabulary),
        {"/leaf.js": "export {};"},
        {"/widgets/lf-later.js": same_bytes},
        vocabulary,
    )
    inliner = AssetInliner(artifact.resources.__getitem__)
    embedded = _module_urls(artifact, document, inliner)
    assert embedded["/page/a.js"] != embedded["/page/b.js"]
    assert embedded["/page/a.js"] != embedded["/widgets/lf-later.js"]


def test_offline_export_closes_layer_widget_referenced_only_by_script(tmp_path):
    """A document <script> referencing a declared layer widget closes that widget
    and its dependencies into the offline export even when no tag uses it yet."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import capture_artifact
    from leaf.source.structure import SourceDocument

    container_url = "/widgets/lf-container.js"
    helper_url = "/runtime/widget-api.js"
    document = SourceDocument(
        f'<script type="module" src="{container_url}"></script><main><p>Hi</p></main>'
    )
    vocabulary = {
        "lf-container": {},
        "$modules": {"lf-container": "widgets/lf-container.js"},
    }
    artifact = capture_artifact(tmp_path, document, vocabulary)
    executed = running(
        artifact,
        {"/leaf.js": "export {};", helper_url: "export const ok = true;"},
        {container_url: f'import {{ ok }} from "{helper_url}"; export default ok;'},
        vocabulary,
    )
    inliner = AssetInliner(executed.resources.__getitem__)
    embedded = _module_urls(executed, document, inliner)
    assert {container_url, helper_url}.issubset(embedded)
