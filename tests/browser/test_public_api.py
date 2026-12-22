"""Public package capabilities and check-only output observations cross the real loader."""

import json

import pytest
from in_page import landing, public_api, widget_preparation
from interact_support import WIDGET_FIXTURES, add_test_widget
from model_folds import leaf_page
from playwright.sync_api import expect
from render_harness import open_page

from leaf.pages.render_check.version import _render_page
from leaf.source.render_probes import (
    RENDER_VIEWPORT,
    SERVED_TIMEOUT_MS,
    rendered,
    wait_until_ready,
)
from leaf.source.revision_artifact import read_artifact


def test_a_package_reads_the_public_api_and_nothing_behind_it(browser, serve, subtests):
    """On one package page: a name the public API doesn't export fails at the browser's
    module boundary, formatted words follow rendered blocks and whitespace, and an
    independent header adds its measured height to the room a landing leaves."""
    page = open_page(browser, serve(leaf_page("Public API", "<p>A package page.</p>")))
    with subtests.test("import boundary"):
        problem = page.evaluate("""async () => {
          const module = new Blob([
            `import { setRuntimeRootStyle } from ${JSON.stringify(new URL('/runtime/widget-api.js', location.href).href)};`
          ], {type: 'text/javascript'});
          const url = URL.createObjectURL(module);
          try { await import(url); return null; }
          catch (error) { return {name: error.name, message: error.message}; }
          finally { URL.revokeObjectURL(url); }
        }""")
        assert problem["name"] == "SyntaxError"
        assert "setRuntimeRootStyle" in problem["message"]
    with subtests.test("formatted words"):
        readings = public_api.formatted_lines(
            page,
            {
                "divs": "<div>Step one</div><div>Step two</div>",
                "indented": "<div>Step one</div>\n  <div>Step two</div>",
                "pre": "<p>Apply:</p><pre>a: 1\n  b: 2</pre>",
                "preWrap": '<div style="white-space:pre-wrap">a: 1\n  b: 2</div>',
                "preLine": '<div style="white-space:pre-line">a:  1  \n  b: 2</div>',
                "table": "<table><tr><td>a</td><td>b</td></tr>"
                "<tr><td>c</td><td>d</td></tr></table>",
                "list": "<ul><li>Outer<ul><li>Inner</li></ul></li><li>Next</li></ul>",
                "inline": '<div>Use <span data-lf-gen="1" data-lf-said>cpu</span>.</div>',
                "br": "Line one<br>Line two",
                "island": "<div>Intro <span data-lf-markdown-words><strong>bold</strong>"
                " tail</span> rest</div>",
                "inlineDiv": '<div style="display:inline">Alpha</div>'
                '<div style="display:inline">beta</div>',
                "blockSpan": '<span style="display:block">Alpha</span>'
                '<span style="display:block">beta</span>',
                "ruby": "<p>Use <ruby>漢<rt>kan</rt></ruby> here.</p>",
                "chrome": '<p>Apply <b>these settings</b><span class="lf-ui">'
                "1 comment</span>.</p>",
            },
        )
        assert {name: value["lines"] for name, value in readings.items()} == {
            name: value["shown"] for name, value in readings.items()
        }
    with subtests.test("landing room"):
        # The room a landing leaves at the window's top (`landing.band`), which
        # `landingInsets` states for the root.
        initial = landing.band(page)["top"]
        page.evaluate("""() => {
          const make = (id, height) => {
            const header = document.createElement('div');
            header.id = id;
            header.style.cssText = `position:fixed; height:${height}px`;
            header.toggleAttribute('data-lf-root-header', true);
            document.querySelector('main').append(header);
          };
          make('package-header-one', 19);
          make('package-header-two', 31);
        }""")

        def added():
            rendered(page)
            return landing.band(page)["top"] - initial

        assert added() == pytest.approx(50)
        page.locator("#package-header-one").evaluate("el => el.style.height = '43px'")
        assert added() == pytest.approx(74)
        page.locator("#package-header-two").evaluate(
            "el => {window.detachedHeader=el; el.remove()}"
        )
        assert added() == pytest.approx(43)
        page.evaluate("document.querySelector('main').append(window.detachedHeader)")
        assert added() == pytest.approx(74)
        page.locator("#package-header-one").evaluate(
            "el => el.removeAttribute('data-lf-root-header')"
        )
        assert added() == pytest.approx(31)
        page.locator("#package-header-two").evaluate(
            "el => el.removeAttribute('data-lf-root-header')"
        )
        assert added() == pytest.approx(0)


OUTPUT_PROOF_MODULE = (WIDGET_FIXTURES / "output-proof.js").read_text()


def output_proof(value):
    """An `lf-output-proof` whose second output is `value`."""
    return (
        f"<lf-output-proof id=\"proof\" output='{json.dumps(value)}'>"
        "Output example.</lf-output-proof>"
    )


def output_package(path, value):
    """A package whose `lf-output-proof` declares a count output, with an example whose
    second output is `value`."""
    tag = "lf-output-proof"
    add_test_widget(path, tag, upgrade=True)
    registry_path = path / "registry.json"
    registry = json.loads(registry_path.read_text())
    registry["$data"] = {
        "contracts": {
            "count": {
                "description": "A measured count.",
                "schema": {
                    "type": "object",
                    "properties": {"count": {"type": "integer"}},
                    "required": ["count"],
                    "additionalProperties": False,
                },
            }
        }
    }
    registry[tag]["outputs"] = {"count": {"contract": "count"}}
    registry[tag]["attributes"]["properties"]["output"] = {"type": "string"}
    registry[tag]["example"] = output_proof(value)
    registry_path.write_text(json.dumps(registry))
    (path / "widgets/lf-output-proof.js").write_text(OUTPUT_PROOF_MODULE)


def test_page_render_attributes_invalid_output_to_the_overriding_implementation(
    tmp_path, browser, serve
):
    package = tmp_path / "output-package"
    output_package(package, {"count": 2})
    url = serve(
        leaf_page("Page output", output_proof({"count": "wrong"})),
        packages=(package,),
        page_files={"widgets/lf-output-proof.js": OUTPUT_PROOF_MODULE},
    )
    artifact = read_artifact(serve.page_dir, 1)
    pages = []
    findings, _, complete = _render_page(
        browser.unwatched,
        url,
        RENDER_VIEWPORT,
        SERVED_TIMEOUT_MS,
        pages,
        page_declarations=artifact.page_declarations,
    )
    assert complete
    failures = [f for f in findings if f.code == "invalid-output"]
    assert len(failures) == 1
    assert failures[0].severity == "error"
    assert failures[0].values["owner"] == "page"
    assert failures[0].values["module"] == "/page/widgets/lf-output-proof.js"
    assert "$.count" in failures[0].values["error"]


def test_render_check_preserves_an_authored_classic_script_named_leaf(browser, serve):
    url = serve(
        leaf_page(
            "Authored script",
            "<p>A page with its own script.</p>",
            head='<script defer src="/page/leaf.js"></script>',
        ),
        page_files={"leaf.js": "window.authoredScriptRan = true;"},
    )
    pages = []

    def read_script(page, registry):
        assert page.evaluate("window.authoredScriptRan") is True

    findings, _, complete = _render_page(
        browser.unwatched,
        url,
        RENDER_VIEWPORT,
        SERVED_TIMEOUT_MS,
        pages,
        then=read_script,
    )
    assert complete
    assert not [f for f in findings if f.severity == "error"]


@pytest.mark.parametrize("override", ["output", "contract"])
def test_page_output_declaration_keeps_its_owner_beside_the_package_implementation(
    tmp_path, browser, serve, override
):
    package = tmp_path / "output-package"
    output_package(package, {"count": 2})
    registry = json.loads((package / "registry.json").read_text())
    contract = "small-count" if override == "output" else "count"
    registry["$data"]["contracts"][contract] = {
        "description": "The page accepts only small counts.",
        "schema": {
            "type": "object",
            "properties": {"count": {"type": "integer", "maximum": 1}},
        },
    }
    registry["lf-output-proof"]["outputs"]["count"]["contract"] = contract
    if override == "contract":
        registry = {"$data": registry["$data"]}
    url = serve(
        leaf_page("Page output contract", output_proof({"count": 2})),
        packages=(package,),
        page_files={"registry.json": json.dumps(registry)},
    )
    artifact = read_artifact(serve.page_dir, 1)
    pages = []
    findings, _, complete = _render_page(
        browser.unwatched,
        url,
        RENDER_VIEWPORT,
        SERVED_TIMEOUT_MS,
        pages,
        page_declarations=artifact.page_declarations,
    )
    assert complete
    failures = [f for f in findings if f.code == "invalid-output"]
    assert len(failures) == 1
    assert failures[0].values["owner"] == "package"
    assert failures[0].values["declaration_owner"] == (
        "page" if override == "output" else "package"
    )
    assert failures[0].values["contract_owner"] == "page"
    assert failures[0].values["module"] == "/widgets/lf-output-proof.js"
    assert "package implementation" in str(failures[0])
    assert "page contract" in str(failures[0])


def test_a_widget_s_pending_task_holds_the_page_until_its_drawing_is_in(
    tmp_path, browser, serve
):
    """A widget that draws without Leaf's helpers says it has drawing under way with a
    `pending-task` event. The page holds the widget's presentation on it, and presents
    once the drawing is in."""
    package = tmp_path / "pending-package"
    tag = "lf-pending-proof"
    add_test_widget(package, tag, upgrade=True)
    (package / "widgets" / f"{tag}.js").write_text(
        (WIDGET_FIXTURES / "pending-proof.js").read_text()
    )
    url = serve(
        leaf_page("Pending", f'<{tag} id="proof">Drawing.</{tag}>'),
        packages=(package,),
    )
    page = browser.new_page()
    page.goto(url)
    page.wait_for_function("() => typeof window.releaseDrawing === 'function'")
    assert widget_preparation.drawings_pending(page, "proof"), (
        "the page must hold the widget's drawing"
    )
    page.evaluate("releaseDrawing()")
    wait_until_ready(page)
    assert page.locator("#proof").text_content() == "Drawn."
    assert not widget_preparation.drawings_pending(page, "proof")


# A widget that moves its authored children into its declared shadow tree as it mounts.
SHADOW_STAGE = {
    "lf-shadow-stage": {
        "description": "A widget that stages its authored children in a shadow tree.",
        "attributes": {"properties": {}, "required": ["id"]},
        "content": "markup",
        "shadow": True,
        "example": '<lf-shadow-stage id="example"><p>Words.</p></lf-shadow-stage>',
    }
}
SHADOW_STAGE_MODULE = (WIDGET_FIXTURES / "authored-shadow-stage.js").read_text()


def test_shadow_root_tabs_reveal_switches_panel_and_tab(browser, serve):
    """Revealing a hidden tab panel inside a widget's shadow tree hides the previous
    panel and selects the revealed tab."""
    url = serve(
        leaf_page(
            "Shadow tabs",
            "<h1>Shadow</h1>"
            '<lf-shadow-stage id="host"><lf-tabs id="inner-tabs">'
            '<lf-tab id="shadow-a" label="Alpha"><p>Alpha body</p></lf-tab>'
            '<lf-tab id="shadow-b" label="Beta"><p id="shadow-target">Beta body</p>'
            "</lf-tab></lf-tabs></lf-shadow-stage>",
        ),
        layer_registry=SHADOW_STAGE,
        layer_widgets={"lf-shadow-stage.js": SHADOW_STAGE_MODULE},
    )
    page = open_page(browser, url)
    page.wait_for_function(
        "() => document.querySelector('#host').shadowRoot?.querySelector('#shadow-b')"
    )
    shadow_a = page.locator("#shadow-a")
    shadow_b = page.locator("#shadow-b")
    expect(shadow_a).to_be_visible()
    expect(shadow_b).to_have_attribute("hidden", "")
    expect(shadow_b).to_be_hidden()
    public_api.reveal(page.locator("#shadow-target"))
    expect(shadow_b).to_be_visible()
    expect(shadow_a).to_have_attribute("hidden", "")
    expect(shadow_a).to_be_hidden()
    expect(
        page.locator('#inner-tabs [role="tab"]').filter(has_text="Beta")
    ).to_have_attribute("aria-selected", "true")
