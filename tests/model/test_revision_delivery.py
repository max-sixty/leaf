"""Captured dependency addresses are independent of the document's public URL."""

import json
from urllib.parse import unquote, urljoin, urlsplit

import pytest
import tinycss2
from interact_support import PAGE, package_path, page_packages

from leaf.base.files import revision_path
from leaf.base.schema import ASSETS
from leaf.pages.exporting import AssetInliner, ReadableAssets
from leaf.records import revisioning as revisioning_model
from leaf.serving.revision_delivery import (
    Delivery,
    DeliveryAddress,
    compose_document,
    deliver_resource,
    delivered_resource,
    json_script,
    mark_declared,
    rebase_document,
    wrap_source_template,
)
from leaf.source.capture_refusals import ArtifactError
from leaf.source.revision_artifact import (
    Resource,
    capture_artifact,
    capture_local_resource,
    read_artifact,
    resource_dependencies,
)
from leaf.source.runtime_selection import executing
from leaf.source.structure import SourceDocument
from leaf.source.styles import rewrite_css

PAGE_ROOT = "/p/user"
ROOT = PAGE_ROOT + "/revisions/r1-0123456789abcdef"
ADDRESS = DeliveryAddress(PAGE_ROOT, ROOT)


def test_declared_markdown_body_is_delivered_formatted_with_exact_source_retained():
    source = '<lf-editable id="note"><pre>**Keep** `--dry-run`.\n\n- One\n- Two</pre></lf-editable>'
    marked = mark_declared(
        source,
        {
            "lf-editable": {
                "content": "markdown",
            }
        },
    )
    document = SourceDocument(marked)
    [host] = document.tree.find_all("lf-editable")
    select_one_result = host.select_one("pre")
    assert select_one_result is not None
    assert select_one_result.text == "**Keep** `--dry-run`.\n\n- One\n- Two"
    body = host.select_one(".lf-markdown-body")
    assert body is not None
    select_one_result_2 = body.select_one("strong")
    assert select_one_result_2 is not None
    assert select_one_result_2.text == "Keep"
    select_one_result_3 = body.select_one("code")
    assert select_one_result_3 is not None
    assert select_one_result_3.text == "--dry-run"
    assert len(body.find_all("li")) == 2
    select_one_result_4 = host.select_one("pre")
    assert select_one_result_4 is not None
    assert body.attrs["data-lf-source-words"] == select_one_result_4.text
    assert "data-lf-prepaint" in body.attrs


def test_delivered_markdown_refuses_unsafe_links_and_images_before_runtime_loads():
    source = '<lf-editable id="note"><pre>[unsafe link](javascript:alert(1)) ![unsafe image](data:text/html,boom) [safe link](https://example.com)</pre></lf-editable>'
    delivered = mark_declared(
        source,
        {
            "lf-editable": {
                "content": "markdown",
            }
        },
    )
    body = SourceDocument(delivered).tree.select_one(".lf-markdown-body")
    assert body is not None
    assert [link.attrs["href"] for link in body.find_all("a")] == [
        "https://example.com"
    ]
    assert body is not None
    assert not body.find_all("img")
    assert body.text.strip() == "unsafe link unsafe image safe link"


@pytest.mark.parametrize(
    "inliner_type,depth", [(AssetInliner, 1200), (ReadableAssets, 3)]
)
def test_export_walks_css_imports_without_recursion_and_retains_their_meaning(
    inliner_type, depth
):
    """Object-URL graphs can exceed Python's stack; readable data URLs are nested.

    Both walks retain namespaces and import conditions, suppress only the cyclic
    edge, and read shared resources once. The data-URL case stays shallow because
    each parent base64-encodes its child, expanding the result with every level.
    """
    import base64
    from collections import Counter

    resources = {
        f"/page/{index}.css": Resource(
            (
                f'@import "./{(index + 1) % depth}.css" '
                "layer(order) supports(display: grid) screen;\n"
                '@namespace svg "http://www.w3.org/2000/svg";\n'
                f".sheet-{index} {{ color: red; background-image: url('./badge.svg#mark'); }}"
            ).encode(),
            "text/css",
        )
        for index in range(depth)
    }
    resources["/page/badge.svg"] = Resource(b"<svg/>", "image/svg+xml")
    reads = Counter()

    def read(path):
        reads[path] += 1
        return resources[path]

    inliner = inliner_type(read)
    css = inliner.stylesheet("/page/0.css")
    for index in range(depth):
        assert f".sheet-{index}" in css
        assert "layer(order) supports(display: grid) screen;" in css
        assert '@namespace svg "http://www.w3.org/2000/svg";' in css
        assert "color: red;" in css
        if inliner_type is AssetInliner:
            assert "#mark" in css
        else:
            assert "background-image" not in css
        imported = next(
            rule
            for rule in tinycss2.parse_stylesheet(css)
            if rule.type == "at-rule" and rule.lower_at_keyword == "import"
        )
        address = next(
            token.value for token in imported.prelude if token.type == "string"
        )
        css = (
            inliner.embedded[address].data.decode()
            if inliner_type is AssetInliner
            else base64.b64decode(address.partition(",")[2]).decode()
        )
    assert css == ""
    assert reads == Counter({path: 1 for path in resources})


def test_capture_follows_deep_and_cyclic_dependencies_once(tmp_path):
    """A complete authored graph does not depend on Python's recursion limit."""
    directory = tmp_path / "page"
    directory.mkdir()
    depth = 1200
    for index in range(depth):
        target = index + 1 if index + 1 < depth else 0
        (directory / f"{index}.js").write_text(
            f'import "./{target}.js"; import "./shared.js";', encoding="utf-8"
        )
    (directory / "shared.js").write_text("export const shared = true;")
    (directory / "first.css").write_text('@import "./second.css";')
    (directory / "second.css").write_text('@import "./first.css";')
    source = PAGE.replace(
        "</head>",
        '<script type="module" src="/page/0.js"></script>'
        '<link rel="stylesheet" href="/page/first.css"></head>',
    )
    reads = []

    def read_resource(path):
        reads.append(path)
        return capture_local_resource(tmp_path, path)

    artifact = capture_artifact(
        tmp_path, SourceDocument(source), {}, read_resource=read_resource
    )

    expected = {f"/page/{index}.js" for index in range(depth)} | {
        "/page/shared.js",
        "/page/first.css",
        "/page/second.css",
    }
    assert set(reads) == expected
    assert len(reads) == len(expected)
    assert expected <= artifact.resources.keys()


def test_document_rewrites_only_resource_references_with_exact_source_spans():
    source = """<html><head><title>🍂 route ./page/app.js</title>
<script type="module" src=./page/app.js></script>
<script type="module">
const prose = 'import "./page/unused.js"';
const api = "/api/state";
import "./page/inline.js";
const lazy = () => import('/page/later.js');
</script>
<link rel=stylesheet href="page/style.css">
<style>main { background: url(./page/background.svg#leaf) }</style>
</head><body><main>
<p title="./page/app.js">A literal /page/app.js and &amp; spelling.</p>
<img src="./page/café.svg#leaf" alt='🍂 /page/café.svg'>
<img srcset="./page/café.svg 1x, /page/poster.png 2x" alt="Responsive leaf">
<video poster="/page/poster.png"></video>
<svg><image href="/page/café.svg#leaf"></image><filter><feImage href="/page/poster.png"></feImage></filter></svg>
<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Embedded">
<div style="background: url(&quot;./page/inline.svg&quot;); color: red">Text</div>
</main></body></html>""".replace("\n", "\r\n")

    delivered = rebase_document(source, ADDRESS)
    parsed = SourceDocument(delivered)

    assert parsed.authoring.external_scripts[0]["attrs"]["src"] == ROOT + "/page/app.js"
    assert parsed.authoring.links[0]["attrs"]["href"] == ROOT + "/page/style.css"
    assert f'import "{ROOT}/page/inline.js";' in delivered
    assert f'import("{ROOT}/page/later.js")' in delivered
    find_result = parsed.tree.find("img")
    assert find_result is not None
    assert find_result.attrs["src"] == ROOT + "/page/caf%C3%A9.svg#leaf"
    assert (
        parsed.tree.find_all("img")[1].attrs["srcset"]
        == f"{ROOT}/page/caf%C3%A9.svg 1x, {ROOT}/page/poster.png 2x"
    )
    find_result_2 = parsed.tree.find("video")
    assert find_result_2 is not None
    assert find_result_2.attrs["poster"] == ROOT + "/page/poster.png"
    find_result_3 = parsed.tree.find("image")
    assert find_result_3 is not None
    assert find_result_3.attrs["href"] == ROOT + "/page/caf%C3%A9.svg#leaf"
    find_result_4 = parsed.tree.find("feImage")
    assert find_result_4 is not None
    assert find_result_4.attrs["href"] == ROOT + "/page/poster.png"
    assert f"{ROOT}/page/background.svg#leaf" in parsed.authoring.style_blocks[0]["css"]
    assert ROOT + "/page/inline.svg" in parsed.authoring.inline_styles[0]["style"]
    for unchanged in (
        "<title>🍂 route ./page/app.js</title>",
        "const prose = 'import \"./page/unused.js\"';",
        'const api = "/api/state";',
        '<p title="./page/app.js">A literal /page/app.js and &amp; spelling.</p>',
        "alt='🍂 /page/café.svg'",
        '<img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Embedded">',
    ):
        assert unchanged in delivered


def test_stylesheet_rel_is_case_insensitive_in_delivery_and_export():
    source = (
        '<html><head><link rel="StyleSheet" media="screen" href="/page/style.css"></head>'
        "<body><main></main></body></html>"
    )

    delivered = SourceDocument(rebase_document(source, ADDRESS))
    assert delivered.authoring.links[0]["attrs"]["href"] == ROOT + "/page/style.css"

    embedded = AssetInliner(lambda url: Resource(b"main { color: green; }", "text/css"))
    exported = rebase_document(
        source, embedded.address, inline_stylesheet=embedded.stylesheet
    )
    assert "<link" not in exported
    find_result_5 = SourceDocument(exported).tree.find("style")
    assert find_result_5 is not None
    assert find_result_5.attrs["media"] == "screen"
    assert "main { color: green; }" in exported


def test_stylesheets_rebase_nested_imports_urls_and_preserve_inert_values():
    source = """/* url(../not-an-asset.png) */
@import "./theme.css" layer(palette);
@import url('../shared.css') screen;
@media screen { .leaf {
  background-image: url(../images/leaf.svg#shape);
  mask-image: url("/page/mask.svg#mask");
  cursor: url(../images/a%23b.svg), auto;
  border-image-source: url("../images/\\6c eaf.svg#escaped");
  filter: url(#local);
  content: "url(../not-an-asset.png)";
  --embedded: url("data:image/svg+xml;base64,PHN2Zy8+");
  background-image: image-set(url(../images/1x.png) 1x, "../images/2x.png" 2x);
} }
"""
    delivered = deliver_resource(
        Resource(source.encode(), "text/css"), "/page/styles/main.css", ADDRESS
    ).data.decode()

    assert f'@import "{ROOT}/page/styles/theme.css" layer(palette);' in delivered
    assert f'url("{ROOT}/page/shared.css") screen;' in delivered
    assert f'url("{ROOT}/page/images/leaf.svg#shape")' in delivered
    assert f'url("{ROOT}/page/mask.svg#mask")' in delivered
    assert f'url("{ROOT}/page/images/a%23b.svg")' in delivered
    assert f'url("{ROOT}/page/images/leaf.svg#escaped")' in delivered
    assert "filter: url(#local)" in delivered
    assert 'content: "url(../not-an-asset.png)";' in delivered
    assert 'url("data:image/svg+xml;base64,PHN2Zy8+")' in delivered
    assert (
        f'image-set(url("{ROOT}/page/images/1x.png") 1x, '
        f'"{ROOT}/page/images/2x.png" 2x)'
    ) in delivered
    assert "/* url(../not-an-asset.png) */" in delivered
    assert not any(
        token.type == "error" for token in tinycss2.parse_stylesheet(delivered)
    )


def test_an_unavailable_url_drops_its_declaration_beside_one_the_browser_drops():
    """A sheet the capture accepts may hold a declaration the browser ignores; omitting
    an unavailable URL beside it keeps the rest of the rule instead of failing."""
    rewritten = rewrite_css(
        'main { broken; background: url("x.png"); color: red }', lambda url: None
    )

    assert "color: red" in rewritten
    assert "x.png" not in rewritten


def test_capture_delivery_and_export_read_one_set_of_stylesheet_urls(tmp_path):
    """Capture decides which files a stylesheet needs, delivery re-addresses them, and
    export embeds them, so all three have to find the same URLs in one sheet: a URL
    only capture finds is a file capture refuses to be missing though nothing loads
    it, and one only delivery or export finds is a file nobody checked. An `@import`
    nested in a block is none of them in either spelling, because a browser ignores
    it."""
    sheet = """@import "./base.css";
@supports (display: grid) { @import "./ignored.css"; @import url(./ignored.css); }
main { background: image-set("./a.png" 1x, url(./b.png) 2x); }
@font-face { src: url(/page/f.woff2) format("woff2"); }
"""
    authored = tmp_path / "page"
    authored.mkdir()
    (authored / "style.css").write_text(sheet)
    for name in ("base.css", "ignored.css", "a.png", "b.png", "f.woff2"):
        (authored / name).write_text("")
    source = PAGE.replace(
        "</head>", '<link rel="stylesheet" href="page/style.css"></head>'
    )
    expected = {"/page/base.css", "/page/a.png", "/page/b.png", "/page/f.woff2"}

    artifact = capture_artifact(tmp_path, SourceDocument(source), {})
    captured = artifact.resources["/page/style.css"]
    assert (
        set(resource_dependencies("/page/style.css", captured.data, captured.mime))
        == expected
    )

    delivered = deliver_resource(captured, "/page/style.css", ADDRESS).data.decode()
    assert {path for path in expected if f'"{ROOT}{path}"' in delivered} == expected
    assert '@import "./ignored.css"; @import url(./ignored.css);' in delivered

    read = []

    def reader(url):
        read.append(url)
        return artifact.resources[url]

    AssetInliner(reader).css(sheet, "/page/style.css")
    assert set(read) == expected


def test_a_revision_shares_the_files_it_captured_unchanged(page_dir):
    """A new revision links each resource the one before it captured with the same
    bytes, and writes the ones that changed."""
    sheet = page_dir / "page" / "style.css"
    sheet.parent.mkdir(exist_ok=True)
    (page_dir / "page" / "base.css").write_text("main { margin: 0; }")
    source = PAGE.replace(
        "</head>",
        '<link rel="stylesheet" href="page/base.css">'
        '<link rel="stylesheet" href="page/style.css"></head>',
    )

    def activate(text, css):
        sheet.write_text(css)
        (page_dir / "index.html").write_text(source.replace("Ship dark.", text))
        activated = revisioning_model.activate_source(page_dir)
        assert activated.error is None, activated.error
        assert activated.revision is not None
        bundle = revision_path(page_dir, activated.revision).with_suffix("")
        manifest = json.loads((bundle / "manifest.json").read_bytes())
        return {
            logical: bundle / ("resources" + logical)
            for logical in manifest["resources"]
        }

    first = activate("Ship dark.", "main { color: red; }")
    second = activate("Ship it dark.", "main { color: blue; }")

    changed = {"/page/style.css"}
    assert changed < set(first) and set(first) == set(second)
    shared = {p for p in first if first[p].stat().st_ino == second[p].stat().st_ino}
    assert shared == set(first) - changed
    assert second["/page/style.css"].read_text() == "main { color: blue; }"
    assert first["/page/style.css"].read_text() == "main { color: red; }"


def test_page_widget_alias_uses_its_captured_path_for_import_resolution():
    source = b"""import { local } from "../helper.js";
import { offer } from "/runtime/widget-api.js";
export { value } from "./value.js";
const plain = "../helper.js";
"""
    delivered = deliver_resource(
        Resource(source, "application/javascript"),
        "/page/widgets/lf-local.js",
        ADDRESS,
    ).data
    assert delivered == source.replace(
        b'from "../helper.js"', f'from "{ROOT}/page/helper.js"'.encode()
    ).replace(
        b'from "/runtime/widget-api.js"',
        f'from "{ROOT}/runtime/widget-api.js"'.encode(),
    ).replace(b'from "./value.js"', f'from "{ROOT}/page/widgets/value.js"'.encode())
    # A layer module keeps its captured bytes, since the document's import map
    # addresses its rooted imports; a layer stylesheet's URLs are the revision's.
    for resource, path in (
        (Resource(b"\x00\xff", "image/png"), "/page/image.png"),
        (
            Resource(
                b'import { a } from "/runtime/a.js"; fetch("/api/state")',
                "application/javascript",
            ),
            "/runtime/state.js",
        ),
    ):
        assert deliver_resource(resource, path, ADDRESS) is resource
    assert (
        deliver_resource(
            Resource(b'.mark { mask: url("/icon.svg") }', "text/css"),
            "/runtime/chrome.css",
            ADDRESS,
        ).data
        == f'.mark {{ mask: url("{ROOT}/icon.svg") }}'.encode()
    )


def test_authored_lazy_positioning_import_uses_the_runtimes_public_provider(page_dir):
    """An authored import names the public provider, which the revision does not
    capture: the Leaf delivering it supplies the provider with its runtime."""
    provider = "/vendor/floating-ui.esm.js"
    module = f'export const position = () => import("{provider}");'
    (page_dir / "page").mkdir()
    (page_dir / "page" / "position.js").write_text(module)
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "</head>",
            '<script type="module" src="/page/position.js"></script></head>',
        )
    )
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    assert activated.revision is not None
    artifact = read_artifact(page_dir, activated.revision)
    resource = artifact.resources["/page/position.js"]
    assert provider not in artifact.resources
    assert (
        executing(artifact).resources[provider].data
        == (ASSETS / provider[1:]).read_bytes()
    )
    assert deliver_resource(
        resource, "/page/position.js", ADDRESS
    ).data.decode() == module.replace(provider, ROOT + provider)


def test_a_package_replacement_of_a_public_provider_is_served(page_dir):
    """A package may replace a public vendor module, and the page then runs its own:
    the layer's file wins over the runtime's, and the revision captures neither."""
    from click.testing import CliRunner

    from leaf.commands import cli as cli_model

    provider = "/vendor/floating-ui.esm.js"
    own = b"export const computePosition = () => 'the package\\'s own';"
    package = page_dir.parent / "positioning"
    (package / "vendor").mkdir(parents=True)
    (package / provider[1:]).write_bytes(own)
    selection = (*page_packages(), package_path(package))
    initialized = CliRunner().invoke(
        cli_model.cli,
        ["page", "init", str(page_dir)]
        + [arg for name in selection for arg in ("--package", name)],
    )
    assert initialized.exit_code == 0, initialized.output
    activated = revisioning_model.activate_source(page_dir)
    assert activated.error is None, activated.error
    assert activated.revision is not None
    artifact = read_artifact(page_dir, activated.revision)
    assert provider not in artifact.resources
    assert executing(artifact).resources[provider].data == own


def test_media_has_one_address_wherever_a_page_names_it(tmp_path):
    """Media is the page's and shared across revisions, so every host serves it at the
    page root, and the runtime resolves a message's or a widget's media there too. A
    captured document addresses it there in every form capture reads: a resource
    attribute, any attribute naming it whole, a stylesheet and a declarative shadow
    root. Prose naming it stays as written."""
    media = "/media/0123456789abcdef.png"
    (tmp_path / "media").mkdir()
    (tmp_path / "media" / "0123456789abcdef.png").write_bytes(b"\x89PNG")
    source = PAGE.replace(
        "</head>", f"<style>main {{ background: url({media}) }}</style></head>"
    ).replace(
        "</main>",
        f'<p><a href="{media}">The shot</a> is at {media}.</p>'
        f'<img src="{media}" alt="Shot">'
        f'<div style="background: url({media})"></div>'
        f'<lf-shot before="{media}" after="{media}"></lf-shot>'
        f'<div><template shadowrootmode="open"><img src="{media}" alt="Shot">'
        "</template></div></main>",
    )

    assert media in capture_artifact(tmp_path, SourceDocument(source), {}).entries
    delivered = rebase_document(source, ADDRESS)
    assert delivered.replace(PAGE_ROOT + media, "").count(media) == 1  # the prose
    assert delivered.count(PAGE_ROOT + media) == 7


def test_captured_document_entries_resolve_at_every_public_address(tmp_path):
    authored = tmp_path / "page"
    authored.mkdir()
    (authored / "app.js").write_text('import "./helper.js";')
    (authored / "helper.js").write_text('document.body.dataset.helper = "ready";')
    (authored / "style.css").write_text(
        'main { background-image: url("./image.svg"); }'
    )
    (authored / "image.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    (authored / "image-2.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    source = PAGE.replace(
        "</head>",
        '<script type="module" src="./page/app.js"></script>'
        '<link rel="stylesheet" href="page/style.css"></head>',
    ).replace(
        "</main>",
        '<svg><image href="./page/image.svg"></image></svg>'
        '<img srcset="./page/image.svg 1x, ./page/image-2.svg 2x" '
        'alt="Leaf"></main>',
    )
    artifact = capture_artifact(tmp_path, SourceDocument(source), {})
    delivered = SourceDocument(rebase_document(source, ADDRESS))
    find_result_6 = delivered.tree.find("image")
    assert find_result_6 is not None
    image = delivered.tree.find("img")
    assert image is not None
    srcset = image.attrs["srcset"]
    assert isinstance(srcset, str)
    entries = [
        delivered.authoring.external_scripts[0]["attrs"]["src"],
        delivered.authoring.links[0]["attrs"]["href"],
        find_result_6.attrs["href"],
        *(candidate.split()[0] for candidate in srcset.split(",")),
    ]
    for address in ("/p/user/", "/p/user/versions/v1.html", ROOT + ".html"):
        for entry in entries:
            assert isinstance(entry, str)
            request = urlsplit(urljoin("https://leaf.example" + address, entry)).path
            assert request.startswith(ROOT + "/")
            logical = request.removeprefix(ROOT)
            assert logical in artifact.resources
            assert deliver_resource(artifact.resources[logical], logical, ADDRESS)


def test_capture_refuses_a_missing_svg_resource(tmp_path):
    source = PAGE.replace(
        "</main>",
        '<svg><image href="/page/missing.svg"></image></svg></main>',
    )

    with pytest.raises(ArtifactError) as refused:
        capture_artifact(tmp_path, SourceDocument(source), {})
    [finding] = refused.value.findings
    assert (finding.code, finding.values["file"]) == (
        "dependency-unreadable",
        "/page/missing.svg",
    )


def test_executable_identity_follows_head_and_body_patch_boundaries(tmp_path):
    script = "<script>window.executions = (window.executions || 0) + 1;</script>"

    def capture(markup):
        return capture_artifact(tmp_path, SourceDocument(markup), {})

    base = "<html><head></head><body><header></header><main></main></body></html>"
    main = capture(base.replace("</main>", script + "</main>"))
    header = capture(base.replace("</header>", script + "</header>"))
    body = capture(base.replace("</body>", script + "</body>"))
    head = capture(base.replace("</head>", script + "</head>"))

    assert main.digest != header.digest
    assert main.executable == header.executable == body.executable
    assert head.executable != body.executable


def test_two_leaf_versions_capture_one_source_as_the_same_revision(tmp_path):
    """A server keeps the Leaf it started with while the agent's commands run a newer
    one, and each composes its own vocabulary over the page's selection. The capture
    names only what the page owns, so the source is one revision under either and
    an open tab keeps its document; the page's own declarations still replace it."""
    layer = {"generation": "g1", "packages": []}

    def capture(description):
        registry = {"$layer": layer, "lf-note": {"description": description}}
        return capture_artifact(tmp_path, SourceDocument(PAGE), registry)

    serving, newer = capture("A note."), capture("A note, reworded.")
    assert newer.digest == serving.digest

    (tmp_path / "page").mkdir()
    (tmp_path / "page" / "registry.json").write_text('{"lf-note": {}}')
    assert capture("A note.").executable != serving.executable


def test_inert_json_cannot_end_or_reshape_its_script_element():
    """A user's own words travel inside a script element, and two sequences escape it.

    `</script` closes the element; `<!--` opens a comment the parser reads the rest of
    the document inside, and an exported page carrying one in a comment lost everything
    after it. No `<` survives serialization, and the text parses back exactly."""
    hostile = "</script><!--<script>alert(1)</script>"

    serialized = json_script({"said": hostile})

    assert "<" not in serialized
    assert json.loads(serialized)["said"] == hostile


@pytest.mark.parametrize(
    "script, deferred",
    [
        ('<script src="/page/a.js"></script>', True),
        ('<script async src="/page/a.js"></script>', True),
        ('<script defer src="/page/a.js"></script>', True),
        ('<script type="module" async src="/page/a.js"></script>', False),
        ('<script type="module" src="/page/a.js"></script>', False),
    ],
)
def test_delivery_holds_every_script_until_the_runtime_has_read_the_page(
    script, deferred
):
    """The runtime's module runs once the document has parsed, and every deferred
    script after it, so delivery defers a classic script and drops `async`: none can
    change the page before the runtime reads it, or throw before it listens. A module
    is deferred already."""
    source = f"<html><head></head><body><main>{script}</main></body></html>"
    delivered = SourceDocument(rebase_document(source, ADDRESS))
    [attrs] = [s["attrs"] for s in delivered.authoring.external_scripts]
    assert "async" not in attrs
    assert ("defer" in attrs) is deferred


def test_an_inline_classic_script_runs_deferred_from_its_own_text():
    """An inline classic script moves to a deferred `data:` file holding its text,
    padded to its line and named index.html, so its errors name where it stands."""
    source = (
        "<html><head></head><body><main>\n<p>a</p>\n"
        "<script>var x = 1 % 2; // & </script></main></body></html>"
    )
    delivered = SourceDocument(rebase_document(source, ADDRESS))
    [script] = delivered.authoring.external_scripts
    assert "defer" in script["attrs"]
    prefix, text = script["attrs"]["src"].split(",", 1)
    assert prefix == "data:text/javascript;charset=utf-8"
    assert unquote(text) == "\n\nvar x = 1 % 2; // & \n//# sourceURL=index.html"


@pytest.mark.parametrize("explicit_html", [True, False])
def test_a_host_marks_the_delivered_document_where_it_asks(explicit_html):
    """A host's marks land on the document's own wrapper tags, whether or not the
    source spells `<html>`, while the rest of the source stays as written."""
    source = (
        '<!doctype html><html lang="en"><head><title>T</title></head>'
        '<body><main><script type="module">window.ran = 1;</script>'
        "<p>Text.</p></main></body></html>"
    )
    if not explicit_html:
        source = source.replace('<html lang="en">', "").replace("</html>", "")
    delivered = compose_document(
        source,
        1,
        None,
        executable="sha256:fixture",
        resources={},
        registry={},
        delivery=Delivery(
            address=ADDRESS,
            import_map={"imports": {"/runtime/": ROOT + "/runtime/"}},
            page_root=PAGE_ROOT,
            html_attributes={"data-lf-contained": "", "inert": ""},
        ),
    )

    assert delivered.startswith("﻿<!doctype html>")
    served = SourceDocument(delivered.removeprefix("﻿"))
    find_result_7 = served.tree.find("html")
    assert find_result_7 is not None
    assert "data-lf-contained" in find_result_7.attrs
    assert "inert" in find_result_7.attrs
    assert served.authoring.title == "T" and "<p>Text.</p>" in delivered


def test_a_delivered_document_carries_its_declared_marks_in_the_source():
    """The theme and the workspace Layout read what an element's registry entry
    declares, and a stylesheet cannot read the registry, so the document arrives with
    each declaration painted on the element: the first paint lays out a board's room and
    a package's pane before any script runs. An occurrence's own `data-width`,
    `data-bound` or `data-height` says it for that occurrence. A mark is its tag's, so a selector idiom declares
    none. A reading role also gives its element an ARIA role, named by its `label`, so
    a pane or a group needs no module to say what it is, and an element that writes
    its own name keeps it. Markup inside a template is inert, and everything else in
    the source stays as written."""

    registry = {
        "lf-zone": {
            "reading-role": "pane",
        },
        "lf-set": {
            "reading-role": "group",
        },
        "lf-board": {
            "space": "wide",
        },
        "lf-label": {
            "inline": True,
        },
        "lf-feed": {
            "bound": "end",
        },
        "lf-plot": {
            "height": 400,
        },
        "table": {
            "description": "A table.",
            "example": "<table></table>",
        },
    }
    source = (
        "<!doctype html><html><head><title>T</title></head><body>"
        '<header id="banner" data-width="wide">Banner</header><main data-width="available">'
        '<aside class="lf-callout warn" id="note">Paused.</aside>'
        '<aside class="lf-callout" id="chart-note" data-width="wide">Chart.</aside>'
        '<lf-zone id="queue" label="Queue"><div><lf-label>new</lf-label></div></lf-zone>'
        '<lf-set id="kit" label="Kit" aria-label="Field kit"><p>Maps.</p></lf-set>'
        '<lf-set id="headed"><hgroup><p>Step 1</p><h3>Cache choice</h3></hgroup><p>Redis.</p></lf-set>'
        '<lf-set id="bare"><p>No heading.</p></lf-set>'
        '<lf-board id="board" data-width="available"></lf-board>'
        '<lf-feed id="feed" class="selected"></lf-feed><section id="wide" data-width="wide"></section>'
        '<table id="native"></table>'
        '<pre data-bound="start">log</pre>'
        '<lf-plot id="plot"></lf-plot><lf-plot id="tall" data-height="240"></lf-plot>'
        "<template><lf-zone id=later label=Later><p>x</p></lf-zone></template>"
        "</main></body></html>"
    )
    delivered = compose_document(
        source,
        1,
        None,
        executable="sha256:fixture",
        resources={},
        registry=registry,
        delivery=Delivery(address=ADDRESS),
    )

    served = SourceDocument(delivered.removeprefix("﻿"))
    body = served.tree.find("body")
    assert body is not None
    marks = {
        (element.tag, element.attrs.get("id")): {
            name: value
            for name, value in element.attrs.items()
            if name.startswith("data-lf-")
        }
        for element in body.find_all(True)
    }
    assert marks[("header", "banner")] == {"data-lf-space": "wide"}
    assert marks[("main", None)] == {"data-lf-panes": "some"}
    assert marks[("lf-zone", "queue")] == {"data-lf-reading-role": "pane"}
    assert marks[("lf-label", None)] == {"data-lf-inline": ""}
    assert marks[("lf-board", "board")] == {"data-lf-space": "available"}
    assert marks[("aside", "note")] == {}
    assert marks[("aside", "chart-note")] == {"data-lf-space": "wide"}
    assert marks[("lf-feed", "feed")] == {"data-lf-bound": "end"}
    assert marks[("table", "native")] == {}
    assert marks[("section", "wide")] == {"data-lf-space": "wide"}
    assert marks[("pre", None)] == {"data-lf-bound": "start"}
    assert marks[("lf-plot", "plot")] == {"data-lf-height": "400"}
    assert marks[("lf-plot", "tall")] == {"data-lf-height": "240"}
    assert marks[("lf-zone", "later")] == {}
    assert marks[("lf-set", "kit")] == {"data-lf-reading-role": "group"}
    assert marks[("lf-set", "headed")] == {"data-lf-reading-role": "group"}
    assert marks[("lf-set", "bare")] == {"data-lf-reading-role": "group"}
    assert {
        element.attrs.get("id"): (
            element.attrs.get("role"),
            element.attrs["aria-label"],
        )
        for element in body.find_all(True)
        if element.tag in {"lf-zone", "lf-set"} and "aria-label" in element.attrs
    } == {
        "queue": ("region", "Queue"),
        "kit": ("group", "Field kit"),
        "headed": ("group", "Cache choice"),
    }
    for mark in (
        ' data-lf-space="wide"',
        ' data-lf-panes="some"',
        ' data-lf-space="wide"',
        ' data-lf-reading-role="pane" role="region" aria-label="Queue"',
        ' data-lf-reading-role="group" role="group"',
        ' data-lf-reading-role="group" role="group" aria-label="Cache choice"',
        ' data-lf-reading-role="group" role="group"',
        ' data-lf-inline=""',
        ' data-lf-space="available"',
        ' data-lf-bound="end"',
        ' data-lf-space="wide"',
        ' data-lf-bound="start"',
        ' data-lf-height="400"',
        ' data-lf-height="240"',
    ):
        delivered = delivered.replace(mark, "", 1)
    assert (
        source.removeprefix("<!doctype html><html><head>").split("</head>")[1]
        in delivered
    )


def test_markdown_prepaint_has_task_checkboxes_bare_links_and_literal_html():
    from html import escape

    source = "- [x] Done\n- [ ] Todo\n\nhttps://example.com\n\n<div>\n**bold**\n</div>"
    delivered = mark_declared(
        f"<lf-editable><pre>{escape(source)}</pre></lf-editable>",
        {
            "lf-editable": {
                "content": "markdown",
            }
        },
    )
    body = SourceDocument(delivered).tree.select_one(".lf-markdown-body")
    assert body is not None
    checks = body.find_all("input")
    assert len(checks) == 2 and all("disabled" in check.attrs for check in checks)
    assert "checked" in checks[0].attrs and "checked" not in checks[1].attrs
    select_one_result_6 = body.select_one("a")
    assert select_one_result_6 is not None
    assert select_one_result_6.attrs["href"] == "https://example.com"
    select_one_result_7 = body.select_one("strong")
    assert select_one_result_7 is not None
    assert select_one_result_7.text == "bold"
    assert not body.find_all("div")


@pytest.mark.parametrize(
    ("body", "painted"),
    [
        # The `<code>` naming the text's language, as on any code block.
        ('<code class="language-markdown">**Fixed** a crash</code>', "Fixed a crash"),
        # A template's contents, which the browser keeps out of `textContent`.
        ("**Fixed**<template>**inert**</template> a crash", "Fixed a crash"),
        # A soft break, which a Markdown file reads as a space, not a line.
        ("**Fixed** a\ncrash", "Fixed a\ncrash"),
    ],
)
def test_a_markdown_body_first_paints_the_text_its_module_reads(body, painted):
    """The first paint of a Markdown body reads its `<pre>` as the module will, the
    browser's `textContent`, and as a Markdown file, so the page doesn't change words
    or size as the module draws over it."""
    delivered = mark_declared(
        f'<lf-editable id="notes"><pre>{body}</pre></lf-editable>',
        {"lf-editable": {"content": "markdown"}},
    )
    rendering = SourceDocument(delivered).tree.select_one(".lf-markdown-body")
    assert rendering is not None
    assert rendering.text.strip() == painted
    assert [strong.text for strong in rendering.find_all("strong")] == ["Fixed"]
    assert not rendering.find_all("br")


def test_source_fallback_marks_derive_from_open_registry_content_declarations():
    """A new data widget gets the same pre-upgrade reading primitive without a tag list."""
    source = '<lf-new-source id="source"><pre>raw source</pre></lf-new-source><lf-literal id="literal">literal source</lf-literal>'
    registry = {
        "lf-new-source": {
            "content": "data",
            "awaits": {"value": "choose"},
        },
        "lf-literal": {
            "content": "data",
            "verbatim": True,
        },
    }
    delivered = mark_declared(source, registry)
    soup = SourceDocument(delivered).tree
    find_result_9 = soup.find(id="source")
    assert find_result_9 is not None
    assert soup is not None
    assert find_result_9.attrs["data-lf-content"] == "data"
    find_result_10 = soup.find(id="source")
    assert find_result_10 is not None
    assert find_result_10.attrs["data-lf-awaits"] == ""
    find_result_11 = soup.find(id="literal")
    assert find_result_11 is not None
    assert "data-lf-awaits" not in find_result_11.attrs
    find_result_12 = soup.find(id="source")
    assert find_result_12 is not None
    assert "data-lf-verbatim" not in find_result_12.attrs
    find_result_13 = soup.find(id="literal")
    assert find_result_13 is not None
    assert find_result_13.attrs["data-lf-content"] == "data"
    find_result_14 = soup.find(id="literal")
    assert find_result_14 is not None
    assert "data-lf-verbatim" in find_result_14.attrs


def test_an_authored_override_holds_only_where_it_means_something():
    """A room or a bound sizes a block in the page's flow; on `main` or `body` it would
    size the page itself, a column that stops centring or a page held to one screen. A
    stated height reserves room for a module's drawing; on a table, which no module
    marks drawn, it would clip the words for good. Each override is inert there."""
    source = (
        '<body data-bound="end"><main class="layout-column" data-width="wide" '
        'data-bound="end">'
        '<lf-chart id="chart" data-height="240"></lf-chart>'
        '<table id="table" data-height="80" data-width="wide"><tr><td>A</td></tr>'
        '</table><ul id="feed" data-bound="end"><li>A</li></ul></main></body>'
    )
    delivered = mark_declared(
        source,
        {
            "lf-chart": {
                "height": 400,
            }
        },
    )
    soup = SourceDocument(delivered).tree
    find_result_15 = soup.find(id="chart")
    assert find_result_15 is not None
    assert soup is not None
    assert find_result_15.attrs["data-lf-height"] == "240"
    find_result_16 = soup.find(id="table")
    assert find_result_16 is not None
    assert find_result_16.attrs["data-lf-space"] == "wide"
    find_result_17 = soup.find(id="table")
    assert find_result_17 is not None
    assert "data-lf-height" not in find_result_17.attrs
    find_result_18 = soup.find(id="feed")
    assert find_result_18 is not None
    assert find_result_18.attrs["data-lf-bound"] == "end"
    for page in (soup.find("main"), soup.find("body")):
        assert page is not None
        assert not {"data-lf-space", "data-lf-bound"} & set(page.attrs), page.attrs


def test_a_native_flow_is_painted_as_a_flow_widget_is():
    """A section, article or disclosure is a flow, as a widget declaring `flow` is,
    unless a Layout class or a width of its own makes it a block; a plain wrapper and
    what a template holds are none."""
    source = (
        '<main class="layout-column">'
        '<section id="section"></section><article id="article"></article>'
        '<details id="details"></details><lf-tab id="tab"></lf-tab>'
        '<section id="laid" class="note\n  layout-tiles"></section>'
        '<section id="wide" data-width="wide"></section><div id="div"></div>'
        '<template><section id="held"></section></template>'
        "</main>"
    )
    delivered = mark_declared(source, {"lf-tab": {"flow": True}})
    flows = {
        element.attrs["id"]
        for element in SourceDocument(delivered).tree.find_all(id=True)
        if "data-lf-flow" in element.attrs
    }
    assert flows == {"section", "article", "details", "tab"}


def test_a_flow_is_painted_with_the_reach_of_the_blocks_breaking_out_of_it():
    """A flow's box grows round each block breaking out of it, its own or one in a flow
    standing in it, so its rings enclose the block. A block a plain wrapper or a boxed
    widget keeps inside it breaks out of nothing, and a block taking the room on both
    sides outreaches one growing only after the prose."""
    source = (
        '<main class="layout-column">'
        '<section id="own"><p>A</p><table data-width="wide"></table></section>'
        '<section id="outer"><details id="inner"><div data-width="available"></div>'
        "</details></section>"
        '<section id="both"><div data-width="wide"></div>'
        '<div class="layout-sidebar"></div></section>'
        '<section id="wrapped"><div><section id="kept"><div data-width="wide"></div>'
        "</section></div></section>"
        '<section id="boxed"><lf-tabs><lf-tab id="tab"><div data-width="wide"></div>'
        "</lf-tab></lf-tabs></section>"
        '<section id="laid" class="layout-sidebar"><div data-width="wide"></div>'
        "</section>"
        '<section id="deep"><lf-tabs><lf-tab><section id="deep-inner">'
        '<div data-width="wide"></div></section></lf-tab></lf-tabs></section>'
        '<section id="deep-wrapped"><div><section><section>'
        '<div data-width="wide"></div></section></section></div></section>'
        '<section id="plain"><p>A</p></section>'
        "</main>"
    )
    delivered = mark_declared(
        source,
        {"lf-tabs": {"flow": {"when": {"flow": ["page"]}}}, "lf-tab": {"flow": True}},
    )
    reach = {
        element.attrs["id"]: element.attrs.get("data-lf-reach")
        for element in SourceDocument(delivered).tree.find_all(id=True)
    }
    assert reach == {
        "own": "wide",
        "outer": "available",
        "inner": "available",
        "both": "available",
        "wrapped": None,
        "kept": "wide",
        "boxed": None,
        "tab": "wide",
        "laid": None,
        "deep": None,
        "deep-inner": "wide",
        "deep-wrapped": None,
        "plain": None,
    }


def test_a_box_is_painted_with_which_of_its_children_are_panes():
    """A workspace frames a box that holds only panes as a grid of them and gives every
    box holding one a height to share, so delivery says which of a box's children are
    panes: a script beside them doesn't count, and a pane deeper down is its own box's."""
    source = (
        '<main class="layout-workspace"><div id="grid">'
        '<lf-pane id="a" label="A"><p>A</p></lf-pane>'
        '<lf-pane id="b" label="B"><p>B</p></lf-pane><script></script></div>'
        '<div id="mixed"><lf-pane id="c" label="C"><p>C</p></lf-pane>'
        '<div id="row"><lf-pane id="d" label="D"><p>D</p></lf-pane></div></div>'
        '<div id="none"><p>E</p></div></main>'
    )
    delivered = mark_declared(source, {"lf-pane": {"reading-role": "pane"}})
    panes = {
        element.attrs["id"]: element.attrs.get("data-lf-panes")
        for element in SourceDocument(delivered).tree.find_all(id=True)
    }
    assert panes == {
        "grid": "only",
        "a": None,
        "b": None,
        "mixed": "some",
        "c": None,
        "row": "only",
        "d": None,
        "none": None,
    }


def test_exhibit_paint_follows_the_occurrence_condition():
    registry = {
        "lf-sample": {
            "exhibit": {"when": {"interactive": [False]}},
        }
    }
    source = '<lf-sample id="quote"></lf-sample><lf-sample id="working" interactive></lf-sample>'
    tree = SourceDocument(mark_declared(source, registry)).tree
    find_result_19 = tree.find(id="quote")
    assert find_result_19 is not None
    assert "data-lf-exhibit" in find_result_19.attrs
    find_result_20 = tree.find(id="working")
    assert find_result_20 is not None
    assert "data-lf-exhibit" not in find_result_20.attrs


def test_stylesheet_cors_mark_preserves_an_unquoted_trailing_slash():
    import turbohtml

    from leaf.serving.revision_delivery import rebase_document

    delivered = rebase_document(
        '<link rel=stylesheet href="/theme.css" title=a/>', lambda path: path
    )
    link = turbohtml.parse(delivered).find("link")
    assert link is not None
    assert link.attr("title") == "a/"


def test_a_revision_takes_its_place_in_the_log_from_the_event_naming_its_bundle(
    page_dir,
):
    """A save a read activates appends an `activation` naming its bundle, after every
    event before it, however old a revision a message names; a save a reply publishes
    takes the reply's place, the end of the wait it answers."""
    from click.testing import CliRunner
    from interact_support import append_command, response_reference

    from leaf.commands import cli as cli_model
    from leaf.log import event_log as event_log_model
    from leaf.records.revisioning import activate_source

    index = page_dir / "index.html"
    said = ["Ship dark."]

    def save(words):
        index.write_text(index.read_text().replace(said[-1], words, 1))
        said.append(words)

    def place(revision):
        [named] = [
            event
            for event in event_log_model.read_events(page_dir)
            if event.get("publication") and event["revision"] == revision
        ]
        return named["seq"]

    first = activate_source(page_dir).revision
    save("Ship dark, behind a flag.")
    unread = activate_source(page_dir).revision
    asked = append_command(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": first,
            "text": "Which flag?",
            "anchor": {"section": "plan"},
        },
    )
    assert place(unread) < asked["seq"]
    save("Ship dark, behind the rollout flag.")
    assert place(activate_source(page_dir).revision) > asked["seq"]

    save("Ship dark, behind the rollout flag, off by default.")
    replied = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "reply",
            "--done",
            response_reference(page_dir, asked),
            "--text",
            "The rollout flag, off by default.",
        ],
        catch_exceptions=False,
    )
    assert replied.exit_code == 0, replied.output
    [reply] = [
        event
        for event in event_log_model.read_events(page_dir)
        if event["kind"] == "reply"
    ]
    assert place(reply["revision"]) == reply["seq"]


def test_source_template_wraps_body_and_moves_executable_head_scripts():
    """Runtime-backed delivery wraps authored body markup and executable head scripts in
    `<template id="lf-source">` so no page script runs before the body mounts; data
    blocks, templates, `nomodule` scripts, and Leaf's own stay in `<head>` as written."""
    source = (
        "<!doctype html><html><head>"
        "<script>window.early = 1</script>"
        '<script type="module">import "/page/a.js"</script>'
        '<script data-lf-runtime type="module" src="/runtime/leaf.js"></script>'
        '<script nomodule src="/page/old.js"></script>'
        '<script type="application/json" id="cfg">{"a":1}</script>'
        '</head><body class="custom">'
        '<main><p>Hello</p><script>document.title = "x"</script>'
        '<script type="module" src="/page/b.js"></script>'
        '<script type="application/json">{}</script>'
        "<template><script>inside()</script></template></main>"
        "</body></html>"
    )
    served = wrap_source_template(source)
    doc = SourceDocument(served).tree
    head = doc.find("head")
    body = doc.find("body")
    assert head is not None and body is not None
    assert body.attrs.get("class") == ["custom"]
    # Only runtime, nomodule, and JSON data scripts remain in <head>.
    head_scripts = head.find_all("script")
    assert len(head_scripts) == 3
    assert any("data-lf-runtime" in s.attrs for s in head_scripts)
    assert any("nomodule" in s.attrs for s in head_scripts)
    assert any(s.attrs.get("id") == "cfg" for s in head_scripts)
    # <body> holds only <template id="lf-source"> containing head scripts first, then body.
    assert [tag for child in body.children if (tag := getattr(child, "tag", None))] == [
        "template"
    ]
    tmpl = body.find("template", id="lf-source")
    assert tmpl is not None
    assert "<script>window.early = 1</script>" in served
    assert '<script type="module">import "/page/a.js"</script>' in served
    assert served.index("window.early = 1") < served.index("<main><p>Hello</p>")
    assert "<template><script>inside()</script></template>" in served


def test_compose_document_with_runtime_uses_source_template_and_keeps_layout():
    """Runtime-backed `compose_document` skips server-side `mark_declared`, keeps
    `data-lf-layout` on `<html>`, injects runtime head nodes ahead of authored head
    elements, and wraps executable head scripts + body in `<template id="lf-source">`."""
    source = (
        "<!doctype html><html><head>"
        "<script>window.early = 1</script>"
        "<title>Demo</title>"
        "</head><body>"
        '<main class="layout-column"><lf-board id="b"></lf-board></main>'
        "</body></html>"
    )
    resources = {
        "/runtime/base/document-inputs.js": Resource(
            b"// inputs", "application/javascript"
        ),
        "/runtime/prepaint.js": Resource(b"// prepaint", "application/javascript"),
        "/runtime/chrome.css": Resource(b"", "text/css"),
        "/chrome.css": Resource(b"", "text/css"),
        "/runtime/marks.css": Resource(b"", "text/css"),
        "/runtime/annotations/annotation-overlay/annotation-chrome.css": Resource(
            b"", "text/css"
        ),
        "/runtime/annotations/annotation-overlay/annotation-theme.css": Resource(
            b"", "text/css"
        ),
    }
    delivered = compose_document(
        source,
        1,
        None,
        executable="sha256:fixture",
        resources=resources,
        registry={"lf-board": {"space": "wide"}},
        delivery=Delivery(
            address=ADDRESS,
            import_map={"imports": {"/runtime/": ROOT + "/runtime/"}},
            runtime="<script data-lf-runtime></script>",
            page_root=PAGE_ROOT,
        ),
    )
    doc = SourceDocument(delivered.removeprefix("\ufeff")).tree
    html_el = doc.find("html")
    assert html_el is not None
    assert html_el.attrs.get("data-lf-layout") == "column"
    assert 'data-lf-space="wide"' not in delivered
    body = doc.find("body")
    assert body is not None
    assert [tag for child in body.children if (tag := getattr(child, "tag", None))] == [
        "template"
    ]
    assert "data:text/javascript;charset=utf-8," in delivered
    assert delivered.index('<template id="lf-source">') < delivered.index(
        "data:text/javascript"
    )


def test_widget_aliases_forward_default_and_named_exports(tmp_path):
    """Widget aliases re-export both named and default exports from the captured module."""
    from leaf.source.revision_artifact import RevisionArtifact

    artifact = RevisionArtifact(
        html=b"<!doctype html><html><head></head><body></body></html>",
        manifest=json.dumps(
            {
                "entries": [],
                "implementations": {"lf-local": {"path": "/page/widgets/lf-local.js"}},
                "declarations": {},
                "executable": "sha256:test",
            }
        ).encode(),
        resources={
            "/page/widgets/lf-local.js": Resource(
                b"export default function Widget() {}\n", "application/javascript"
            )
        },
        page_dir=tmp_path,
    )
    res = delivered_resource(artifact, "/widgets/lf-local.js", ADDRESS)
    assert res is not None
    text = res.data.decode()
    assert f'export * from "{ROOT}/page/widgets/lf-local.js";' in text
    assert f'export {{ default }} from "{ROOT}/page/widgets/lf-local.js";' in text


def test_declared_marks_shared_cases_parity():
    """Python `mark_declared` matches every case in `tests/declared_marks_cases.json`,
    shared with the browser's `readings/declared-marks.ts` painter."""
    from pathlib import Path

    cases = json.loads(
        (Path(__file__).parents[1] / "declared_marks_cases.json").read_text("utf-8")
    )["cases"]
    for fixture in cases:
        marked = mark_declared(
            f"<!doctype html><html><head></head><body>{fixture['html']}</body></html>",
            fixture["registry"],
        )
        body = SourceDocument(marked).tree.find("body")
        assert body is not None
        for element_id, expected in fixture["expected"].items():
            element = body.find(id=element_id)
            assert element is not None, f"missing #{element_id} in {fixture['name']}"
            actual = {
                name: value
                for name, value in element.attrs.items()
                if name.startswith("data-lf-")
                or (name in {"role", "aria-label"} and name in expected)
            }
            assert actual == expected, (
                f"{fixture['name']} #{element_id}: {actual!r} != {expected!r}"
            )


def test_capture_records_external_public_runtime_scripts_for_offline_export(tmp_path):
    """External `<script type="module" src="/runtime/...">` entries stay in `artifact.entries`
    without copying runtime bytes into the page's captured `resources`, so offline export
    closes their relative imports (`./canvas.js`) through one entry walk."""
    from leaf.pages.exporting import AssetInliner, _module_urls
    from leaf.source.revision_artifact import RevisionArtifact, capture_artifact

    html = (
        "<!doctype html><html><head>"
        '<script type="module" src="/runtime/lib/text-width.js"></script>'
        "</head><body><main><h1>Width</h1></main></body></html>"
    )
    doc = SourceDocument(html)
    artifact = capture_artifact(tmp_path, doc, {})
    assert "/runtime/lib/text-width.js" in artifact.entries
    assert "/runtime/lib/text-width.js" not in artifact.resources

    # Adding the runtime files as `exporting` does lets `_module_urls` close `./canvas.js`.
    enriched = RevisionArtifact(
        html=artifact.html,
        manifest=artifact.manifest,
        resources={
            **artifact.resources,
            "/leaf.js": Resource(b"export {};\n", "application/javascript"),
            "/runtime/lib/text-width.js": Resource(
                b'import "./canvas.js";\nexport const w = 1;\n',
                "application/javascript",
            ),
            "/runtime/lib/canvas.js": Resource(
                b"export const c = 2;\n", "application/javascript"
            ),
        },
        page_dir=tmp_path,
    )
    inliner = AssetInliner(lambda p: enriched.resources[p])
    urls = _module_urls(enriched, doc, inliner)
    assert "/runtime/lib/text-width.js" in urls
    assert "/runtime/lib/canvas.js" in urls


def test_declared_markdown_plain_text_script_prepaints_and_rewrites_to_pre():
    """`<script type="text/plain">` on a `content: markdown` widget prepaints identically
    to `<pre>`, strips one optional leading newline, and rewrites the script to `<pre>`
    so first paint and every browser reader see one canonical `<pre>`."""
    source = (
        '<lf-editable id="note"><script type="text/plain">\n'
        "**Keep** `a < b & c`.\n\n- One\n- Two</script></lf-editable>"
    )
    marked = mark_declared(source, {"lf-editable": {"content": "markdown"}})
    document = SourceDocument(marked)
    [host] = document.tree.find_all("lf-editable")
    assert host.select_one("script") is None
    pre = host.select_one("pre")
    assert pre is not None
    assert pre.text == "**Keep** `a < b & c`.\n\n- One\n- Two"
    body = host.select_one(".lf-markdown-body")
    assert body is not None
    assert body.attrs["data-lf-source-words"] == pre.text
    assert "data-lf-prepaint" in body.attrs
    strong = body.select_one("strong")
    code = body.select_one("code")
    assert strong is not None and strong.text == "Keep"
    assert code is not None and code.text == "a < b & c"
    assert len(body.find_all("li")) == 2


@pytest.mark.parametrize("address", [ADDRESS, lambda _path: None])
def test_delivery_rewrites_plain_text_data_body_to_pre_in_served_and_fallback_documents(
    address,
):
    """Every delivery (`mark_declared` for script-free export fallbacks, and
    `rewrite_plain_text_bodies` for runtime-backed served pages) rewrites a
    `content: data` or `content: markdown` widget's `<script type="text/plain">`
    into `<pre>` holding escaped text and preserving intentional leading blank lines."""
    from leaf.serving.revision_delivery import unwrap_source_template

    source = (
        "<!doctype html><html><head><title>Delivery</title></head><body><main>"
        '<lf-code id="c"><script type="text/plain">\n\nif a < b & c > d:\n    pass</script></lf-code>'
        '<lf-draft id="d"><script type="text/plain">\n**Readable** fallback</script></lf-draft>'
        "<script>window.ran = true</script>"
        "</main></body></html>"
    )
    registry = {
        "lf-code": {"content": "data"},
        "lf-draft": {"content": "markdown"},
    }
    delivered = compose_document(
        source,
        1,
        None,
        executable="sha256:test",
        resources={},
        registry=registry,
        delivery=Delivery(address=address),
    )
    parsed = SourceDocument(delivered)
    [code] = parsed.tree.find_all("lf-code")
    assert code.select_one("script") is None
    pre = code.select_one("pre")
    assert pre is not None
    assert pre.text == "\nif a < b & c > d:\n    pass"
    [draft] = parsed.tree.find_all("lf-draft")
    assert draft.select_one("script") is None
    draft_pre = draft.select_one("pre")
    draft_strong = draft.select_one(".lf-markdown-body strong")
    assert draft_pre is not None and draft_pre.text == "**Readable** fallback"
    assert draft_strong is not None and draft_strong.text == "Readable"

    # Runtime-backed delivery also rewrites plain-text bodies inside `<template id="lf-source">`.
    if address is ADDRESS:
        runtime_resources = {
            "/runtime/base/document-inputs.js": Resource(
                b"// inputs", "application/javascript"
            ),
            "/runtime/prepaint.js": Resource(b"// prepaint", "application/javascript"),
            "/runtime/chrome.css": Resource(b"", "text/css"),
            "/chrome.css": Resource(b"", "text/css"),
            "/runtime/marks.css": Resource(b"", "text/css"),
            "/runtime/annotations/annotation-overlay/annotation-chrome.css": Resource(
                b"", "text/css"
            ),
            "/runtime/annotations/annotation-overlay/annotation-theme.css": Resource(
                b"", "text/css"
            ),
        }
        served = compose_document(
            source,
            1,
            None,
            executable="sha256:test",
            resources=runtime_resources,
            registry=registry,
            delivery=Delivery(
                address=ADDRESS,
                import_map={"imports": {"/runtime/": ROOT + "/runtime/"}},
                runtime="<script data-lf-runtime></script>",
                page_root=PAGE_ROOT,
            ),
        )
        unwrapped = SourceDocument(
            unwrap_source_template(served.removeprefix("\ufeff"))
        )
        [rt_code] = unwrapped.tree.find_all("lf-code")
        assert rt_code.select_one("script") is None
        rt_pre = rt_code.select_one("pre")
        assert rt_pre is not None and rt_pre.text == "\nif a < b & c > d:\n    pass"
        [rt_draft] = unwrapped.tree.find_all("lf-draft")
        assert rt_draft.select_one("script") is None
        rt_draft_pre = rt_draft.select_one("pre")
        assert rt_draft_pre is not None and rt_draft_pre.text == "**Readable** fallback"


def test_plain_text_widget_body_stays_inert_and_keeps_executable_digest_stable(
    tmp_path,
):
    """Inline `<script type="text/plain">` widget bodies stay untouched by
    `wrap_source_template` and do not enter `artifact.executable`, so editing a widget's
    body or switching between `<pre>` and `<script type="text/plain">` live-patches in
    place without forcing a document reload."""
    raw = (
        "<!doctype html><html><head><title>Live</title></head><body><main>"
        '<lf-code id="c"><script type="text/plain">\nx < 1\n</script></lf-code>'
        "</main></body></html>"
    )
    wrapped = wrap_source_template(raw)
    assert '<script type="text/plain">\nx < 1\n</script>' in wrapped

    page_dir = tmp_path / "page"
    page_dir.mkdir()
    registry = {"lf-code": {"content": "data"}, "$layer": {"generation": "test"}}

    def capture(body_markup: str):
        html = (
            "<!doctype html><html><head><title>Live</title></head>"
            f"<body><main>{body_markup}</main></body></html>"
        )
        return capture_artifact(page_dir, SourceDocument(html), registry)

    with_pre = capture('<lf-code id="c"><pre>\nx &lt; 1\n</pre></lf-code>')
    with_script_1 = capture(
        '<lf-code id="c"><script type="text/plain">\nx < 1\n</script></lf-code>'
    )
    with_script_2 = capture(
        '<lf-code id="c"><script type="text/plain">\nx < 2\n</script></lf-code>'
    )
    with_json_data = capture(
        '<lf-code id="c"><script type="text/plain">\nx < 2\n</script></lf-code>'
        '<script type="application/json">{"boot": 1}</script>'
    )
    assert with_pre.executable == with_script_1.executable == with_script_2.executable
    assert with_json_data.executable != with_script_2.executable
