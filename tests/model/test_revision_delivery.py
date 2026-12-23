"""Captured dependency addresses are independent of the document's public URL."""

import errno
import json
import os
from urllib.parse import urljoin, urlsplit

import pytest
import tinycss2
from interact_support import PAGE, leaf, package_path, page_packages

from leaf.base.files import list_revisions, revision_path
from leaf.base.schema import ASSETS, KERNEL_FILES
from leaf.pages.exporting import AssetInliner, ReadableAssets
from leaf.records import revisioning as revisioning_model
from leaf.serving.revision_delivery import (
    Delivery,
    DeliveryAddress,
    compose_document,
    deliver_resource,
    delivered_resource,
    json_script,
    rebase_css,
    rebase_document,
    standing_copy,
    unwrap_source_template,
    wrap_source_template,
)
from leaf.source.capture_refusals import ArtifactError
from leaf.source.layer import composed_sheets
from leaf.source.package import read_package
from leaf.source.revision_artifact import (
    Resource,
    capture_artifact,
    capture_local_resource,
    read_artifact,
    resource_dependencies,
)
from leaf.source.runtime_selection import executing
from leaf.source.structure import SourceDocument
from leaf.source.styles import css_drops, read_css, rewrite_css
from leaf_dev.page_fixtures import package_selection_args

PAGE_ROOT = "/p/user"
ROOT = PAGE_ROOT + "/revisions/r1-0123456789abcdef"
ADDRESS = DeliveryAddress(PAGE_ROOT, ROOT)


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


@pytest.mark.parametrize(
    "sheet",
    [
        r"p { background: u\72l(img.png) }",
        r"p { background: image\-set('img.png' 1x) }",
        r"@\69mport 'img.png.css';",
        "p { background: url(' img.png') }",
        "p { background: url('img.png' cross-origin(anonymous)) }",
    ],
)
def test_a_url_a_browser_loads_is_re_addressed_however_the_sheet_spells_it(sheet):
    """A browser decodes an escape in `url` or `@import` and trims the space in a quoted
    URL, then loads the file, so delivery re-addresses each, and export finds the same
    file to embed."""
    asked = []
    rewritten = rewrite_css(
        read_css(sheet), lambda url: asked.append(url) or "/v1/a.png"
    )

    assert [url.strip() for url in asked] in (["img.png"], ["img.png.css"])
    assert "/v1/a.png" in rewritten


@pytest.mark.parametrize(
    "sheet",
    [
        "@supports (background: url(x.png)) { main { color: red } }",
        "@layer foo(x) { main { mask: url(x.png); color: red } }",
    ],
)
def test_a_sheet_the_capture_accepts_is_delivered_without_an_unavailable_url(sheet):
    """An unavailable URL in no declaration, and a layer whose name a browser ignores,
    leave the sheet deliverable."""
    assert read_css(sheet).references == ("x.png",)
    assert "color: red" in rewrite_css(read_css(sheet), lambda url: None)


def test_an_unavailable_url_drops_its_declaration_beside_one_the_browser_drops():
    """A sheet the capture accepts may hold a declaration the browser ignores; omitting
    an unavailable URL beside it keeps the rest of the rule instead of failing."""
    rewritten = rewrite_css(
        read_css('main { broken; background: url("x.png"); color: red }'),
        lambda url: None,
    )

    assert "color: red" in rewritten
    assert "x.png" not in rewritten


@pytest.fixture
def parsed(monkeypatch):
    """The text of each stylesheet `tinycss2` parses."""
    texts = []
    parse = tinycss2.parse_stylesheet

    def recording(css, *args, **kwargs):
        texts.append(css)
        return parse(css, *args, **kwargs)

    monkeypatch.setattr(tinycss2, "parse_stylesheet", recording)
    return texts


def test_one_parse_checks_a_page_sheet_and_re_addresses_it(parsed):
    """The files a page's stylesheet loads and its text at any address come from one
    parse, and the text keeps the author's comments."""
    sheet = "/* keep-comment-unique-9317 */ main { background: url(./a-9317.png); }"
    assert read_css(sheet).references == ("./a-9317.png",)
    for name in ("one", "two"):
        rewritten = rewrite_css(read_css(sheet), lambda url, name=name: f"/{name}.png")
        assert rewritten == sheet.replace("url(./a-9317.png)", f'url("/{name}.png")')
    assert parsed == [sheet]


def test_a_layer_is_composed_and_delivered_from_one_parse_of_each_sheet(
    tmp_path, parsed
):
    """A package's sheet can stand in several of the layer's, in the files it imports
    too. Leaf parses each file once, and re-addresses every URL wherever its rule lands
    without parsing what it composed."""
    kernel, package = tmp_path / "kernel", tmp_path / "package"
    sheets = {
        kernel / "base.css": "html { color: blue; }",
        package / "defaults.css": (
            '@import "./styles/part.css" layer(part);\n'
            ".a { background: url(/vendor/a.png) }"
        ),
        package / "styles/part.css": (
            "@media print { .b { mask: image-set('/vendor/b.png' 1x, url(\"/vendor/c.png\") 2x) "
            "/* url(/vendor/no.png) */; content: 'url(/vendor/no.png)' } }"
        ),
    }
    for path, css in sheets.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(css)

    composed = composed_sheets(
        [read_package(kernel, KERNEL_FILES, ()), read_package(package)]
    )
    for name in ("theme.css", "shadow.css"):
        delivered = rebase_css(composed[name], f"/{name}", ADDRESS)
        for url in ("a", "b", "c"):
            assert f'"{ROOT}/vendor/{url}.png"' in delivered
        assert '"url(/vendor/no.png)"' in delivered
    assert sorted(filter(None, parsed)) == sorted(sheets.values())


def test_a_finding_names_the_rule_a_comment_follows():
    """A rule the sheet's end cuts short is named at its own line, whatever comment
    stands after it."""
    sheet = "a { color: red }\nmain\n\n/* a comment */"
    [finding] = css_drops(sheet, "sheet.css")
    assert finding.values["row"] == 2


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

    AssetInliner(reader).css(read_css(sheet), "/page/style.css")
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


def test_a_page_makes_versions_on_a_disk_without_hard_links(page_dir, monkeypatch):
    """An exFAT disk or a network share may have no hard links. A page kept there
    still goes live and is revised, each version holding its own files."""

    def refuse(source, target):
        raise PermissionError(errno.EPERM, "Operation not permitted")

    monkeypatch.setattr(os, "link", refuse)
    kept = page_dir / "page" / "kept.css"
    kept.parent.mkdir(exist_ok=True)
    kept.write_text("main { margin: 0; }")
    for text in ("Ship dark.", "Ship it dark."):
        (page_dir / "index.html").write_text(PAGE.replace("Ship dark.", text))
        activated = revisioning_model.activate_source(page_dir)
        assert activated.error is None, activated.error
        assert activated.revision is not None
        artifact = read_artifact(page_dir, activated.revision)
        assert text.encode() in artifact.html
        assert artifact.resources["/page/kept.css"].data == b"main { margin: 0; }"
    assert list_revisions(page_dir) == [1, 2]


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

    provider = "/vendor/floating-ui.esm.js"
    own = b"export const computePosition = () => 'the package\\'s own';"
    package = page_dir.parent / "positioning"
    (package / "vendor").mkdir(parents=True)
    (package / provider[1:]).write_bytes(own)
    selection = (*page_packages(), package_path(package))
    initialized = leaf("page", "init", page_dir, *package_selection_args(selection))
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


def test_a_media_source_without_an_address_is_left_out():
    """A delivery that has no address for a recording, as an export's readable
    fallback, leaves out each `source` naming it: a source left without its URL is a
    failed candidate Firefox reports. The media element and its other content stay."""
    media = "/media/0123456789abcdef.mp3"
    source = PAGE.replace(
        "</main>",
        f'<audio controls><source src="{media}" type="audio/mpeg">'
        "<p>No audio</p></audio>"
        f'<picture><source srcset="{media}"><img src="{media}" alt="Shot"></picture>'
        "</main>",
    )
    tree = SourceDocument(rebase_document(source, lambda _path: None)).tree
    audio = tree.find("audio")
    assert audio and audio.find("p") and audio.find("source") is None
    assert tree.find("source") is None
    image = tree.find("img")
    assert image and "src" not in image.attrs and image.attrs["alt"] == "Shot"
    served = SourceDocument(rebase_document(source, ADDRESS)).tree.find("source")
    assert served and served.attrs["src"] == PAGE_ROOT + media


def test_a_declared_shadow_root_is_delivered_open():
    """Leaf reads and draws inside a declared shadow root only where it is open, so
    delivery opens one its author wrote closed, and addresses what it holds as it does
    an open root's. A template whose mode names neither stays an inert template."""
    media = "/media/0123456789abcdef.png"
    source = PAGE.replace(
        "</main>",
        '<div id="porch"><template shadowrootmode="closed">'
        f'<img src="{media}" alt="Shot"></template></div>'
        '<div><template shadowrootmode="ajar"></template></div></main>',
    )
    tree = SourceDocument(rebase_document(source, ADDRESS)).tree
    porch = tree.find("div", id="porch")
    assert porch and porch.shadow_root
    assert porch.shadow_root.mode == "open"
    image = porch.shadow_root.find("img")
    assert image and image.attrs["src"] == PAGE_ROOT + media
    assert tree.find("template", shadowrootmode="ajar")


def test_captured_document_entries_resolve_at_every_public_address(tmp_path):
    """Every reference a document makes to a page file, including a `<link>` of any
    relation and each attribute that opens a document, is delivered at the address where
    the revision serves the file. A preload or a link left at its authored address would
    ask the server's root for a file that only the revision serves."""
    authored = tmp_path / "page"
    authored.mkdir()
    (authored / "font.woff2").write_bytes(b"wOF2")
    (authored / "app.js").write_text('import "./helper.js";')
    (authored / "helper.js").write_text('document.body.dataset.helper = "ready";')
    (authored / "style.css").write_text(
        'main { background-image: url("./image.svg"); }'
    )
    (authored / "image.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    (authored / "image-2.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    (authored / "notes.txt").write_text("Notes")
    opened = {
        "a": "href",
        "area": "href",
        "iframe": "src",
        "object": "data",
        "form": "action",
        "button": "formaction",
    }
    source = PAGE.replace(
        "</head>",
        '<link rel="preload" href="/page/font.woff2" as="font" crossorigin>'
        '<link rel="modulepreload" href="/page/helper.js">'
        '<link rel="icon" href="page/image.svg">'
        '<script type="module" src="./page/app.js"></script>'
        '<link rel="stylesheet" href="page/style.css"></head>',
    ).replace(
        "</main>",
        '<svg><image href="./page/image.svg"></image></svg>'
        '<img srcset="./page/image.svg 1x, ./page/image-2.svg 2x" alt="Leaf">'
        + "".join(
            f'<{tag} class="opens" {name}="page/notes.txt?raw=1#last">'
            + ("" if tag == "area" else f"</{tag}>")
            for tag, name in opened.items()
        )
        + "</main>",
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
        *(link["attrs"]["href"] for link in delivered.authoring.links),
        find_result_6.attrs["href"],
        *(candidate.split()[0] for candidate in srcset.split(",")),
    ]
    opening = delivered.tree.select(".opens")
    assert len(opening) == len(opened)
    entries += [element.attrs[opened[element.tag]] for element in opening]
    for address in ("/p/user/", "/p/user/versions/v1.html", ROOT + ".html"):
        for entry in entries:
            assert isinstance(entry, str)
            request = urlsplit(urljoin("https://leaf.example" + address, entry)).path
            assert request.startswith(ROOT + "/")
            logical = request.removeprefix(ROOT)
            assert logical in artifact.resources
            assert deliver_resource(artifact.resources[logical], logical, ADDRESS)


@pytest.mark.parametrize(
    "markup",
    [
        '<svg><image href="/page/missing.svg"></image></svg>',
        '<a href="page/missing.svg">The drawing</a>',
    ],
)
def test_capture_refuses_a_missing_page_file(tmp_path, markup):
    source = PAGE.replace("</main>", markup + "</main>")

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
    one, and each composes its own vocabulary, and its own layer identity, over the
    page's selection. The capture names only what the page owns, so the source is
    one revision under either and an open tab keeps its document; the page's own
    declarations still replace it."""

    def capture(description, identity="serving"):
        registry = {
            "$layer": {"packages": [], "identity": identity},
            "lf-note": {"description": description},
        }
        return capture_artifact(tmp_path, SourceDocument(PAGE), registry)

    serving = capture("A note.")
    newer = capture("A note, reworded.", identity="newer")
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

    assert delivered.startswith("<!doctype html>")
    served = SourceDocument(delivered)
    find_result_7 = served.tree.find("html")
    assert find_result_7 is not None
    assert "data-lf-contained" in find_result_7.attrs
    assert "inert" in find_result_7.attrs
    assert served.title == "T" and "<p>Text.</p>" in delivered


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
    from interact_support import append_command, response_reference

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
            if event.get("activation") and event["revision"] == revision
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
            "anchor": {"element": "plan"},
        },
    )
    assert place(unread) < asked["seq"]
    save("Ship dark, behind the rollout flag.")
    assert place(activate_source(page_dir).revision) > asked["seq"]

    save("Ship dark, behind the rollout flag, off by default.")
    replied = leaf(
        "thread",
        "reply",
        "--done",
        response_reference(page_dir, asked),
        "--text",
        "The rollout flag, off by default.",
        catch_exceptions=False,
    )
    assert replied.exit_code == 0, replied.output
    [reply] = [
        event
        for event in event_log_model.read_events(page_dir)
        if event["kind"] == "reply"
    ]
    assert place(reply["revision"]) == reply["seq"]


def test_a_standing_copy_runs_nothing_and_takes_no_input():
    """A host that shows the page before its runtime loads delivers the body a second
    time, after the template: its scripts would run twice, and what a reader typed into
    it would go with it. A set of views shows its first, and a link to another site has
    its arrow, as the runtime will draw them."""
    body = (
        '<main id="m"><p>Hello</p><script>document.title = "x"</script>'
        '<input id="town"><button type="submit">Go</button>'
        '<p contenteditable="true">Notes <a href="https://example.com/">out</a> '
        '<a href="/in">in</a></p>'
        '<lf-tabs id="t"><lf-tab id="a">A</lf-tab><lf-tab id="b">B</lf-tab></lf-tabs>'
        "</main>"
    )
    source = f"<!doctype html><html><head></head><body>{body}</body></html>"
    registry = {"lf-tabs": {"views": {"members": "lf-tab"}}}
    document = SourceDocument(source)
    served = wrap_source_template(
        document, standing_copy(document, registry, "/leaf.js")
    )
    head, _, copy = served.partition("</template>")
    assert head == (
        f'<!doctype html><html><head></head><body><template id="lf-source">{body}'
    )
    assert unwrap_source_template(served) == source
    assert copy == (
        "<noscript><style>[data-lf-view][hidden] { display: block !important; }"
        "</style></noscript>"
        '<main id="m"><p>Hello</p><input disabled id="town">'
        '<button disabled type="submit">Go</button>'
        '<p inert contenteditable="true">Notes '
        '<a data-lf-external href="https://example.com/">out</a> '
        '<a href="/in">in</a></p>'
        '<lf-tabs data-lf-views="" data-lf-standing id="t"><lf-tab data-lf-view id="a">A'
        '</lf-tab><lf-tab data-lf-view hidden id="b">B</lf-tab></lf-tabs></main>'
        '<script type="module" async src="/leaf.js" data-lf-runtime></script></body></html>'
    )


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
    served = wrap_source_template(SourceDocument(source))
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
    """Runtime-backed `compose_document` leaves declared marks to the browser runtime,
    keeps `data-lf-layout` on `<html>`, injects runtime head nodes ahead of authored head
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
    doc = SourceDocument(delivered).tree
    html_el = doc.find("html")
    assert html_el is not None
    assert html_el.attrs.get("data-lf-layout") == "column"
    assert 'data-lf-space="wide"' not in delivered
    viewport = doc.find("meta", attrs={"name": "viewport"})
    assert viewport is not None and "data-lf-runtime" in viewport.attrs
    body = doc.find("body")
    assert body is not None
    assert [tag for child in body.children if (tag := getattr(child, "tag", None))] == [
        "template"
    ]
    assert "<script>window.early = 1</script>" in delivered
    assert delivered.index('<template id="lf-source">') < delivered.index(
        "<script>window.early = 1</script>"
    )


def test_widget_aliases_forward_default_and_named_exports(page_dir):
    """Widget aliases re-export both named and default exports from the captured module."""
    from leaf.source.vocabulary import read_page_registry

    widget = page_dir / "page/widgets/lf-options.js"
    widget.parent.mkdir(parents=True)
    widget.write_text("export default function Widget() {}\n")
    registry = read_page_registry(page_dir).registry
    artifact = capture_artifact(page_dir, SourceDocument(PAGE), registry)
    res = delivered_resource(artifact, "/widgets/lf-options.js", ADDRESS)
    assert res is not None
    text = res.data.decode()
    assert f'export * from "{ROOT}/page/widgets/lf-options.js";' in text
    assert f'export {{ default }} from "{ROOT}/page/widgets/lf-options.js";' in text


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
    artifact = capture_artifact(tmp_path, doc, {"$layer": {"packages": []}})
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


@pytest.mark.parametrize("address", [ADDRESS, lambda _path: None])
def test_delivery_rewrites_plain_text_data_body_to_pre_in_served_and_fallback_documents(
    address,
):
    """Every delivery rewrites a `content: data` or `content: markdown` widget's
    `<script type="text/plain">` into `<pre>` holding escaped text and preserving
    intentional leading blank lines."""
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
    assert draft_pre is not None and draft_pre.text == "**Readable** fallback"

    # Runtime-backed delivery also rewrites plain-text bodies inside `<template id="lf-source">`.
    if address is ADDRESS:
        runtime_resources = {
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
        unwrapped = SourceDocument(unwrap_source_template(served))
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
    wrapped = wrap_source_template(SourceDocument(raw))
    assert '<script type="text/plain">\nx < 1\n</script>' in wrapped

    page_dir = tmp_path / "page"
    page_dir.mkdir()
    registry = {"lf-code": {"content": "data"}, "$layer": {"packages": []}}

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
