"""Tests scheduled by the measured cost of their boundary."""

from click.testing import CliRunner
from interact_support import WIDGET_FIXTURES
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import leaf_page, open_latest, stamp_page, told

from leaf.commands import cli
from leaf.source.render_probes import wait_until_ready

PROGRESSIVE_WIDGET = (WIDGET_FIXTURES / "progressive-proof.js").read_text()
PROGRESSIVE_REGISTRY = {
    "lf-progressive-proof": {
        "description": "A progressive widget retaining native authored children.",
        "attributes": {
            "properties": {
                "label": {"type": "string"},
            },
            "required": ["id"],
        },
        "content": "markup",
        "shadow": True,
    }
}


def test_native_input_survives_progressive_render_revision_and_export(
    browser, serve, tmp_path
):
    """Native edits and unnamed controls survive live revisions; export keeps the stamped baseline."""
    source = leaf_page(
        "Progressive rendering",
        "<h1>Readable first</h1><p><label>Unnamed <textarea></textarea></label></p>"
        "<details class='unnamed'><summary>Unnamed notes</summary><p>Opened early</p></details>"
        '<lf-progressive-proof id="proof" label="first">'
        '<p id="prose">Authored evidence.</p>'
        '<details id="early-details"><summary>Early options</summary><p>Native reading</p></details>'
        '<label>Early draft <input id="early-draft" value="authored"></label>'
        '<label><input id="early-tick" type="checkbox"> Early choice</label>'
        '<pre id="leading-code">\n\nAuthored code</pre>'
        '<label>Authored area <textarea id="authored-area">\n\nAuthored area</textarea></label>'
        '<details id="authored-default"><summary>Authored default</summary><p>Default reading</p></details>'
        "</lf-progressive-proof>",
    )
    url = live_url(
        serve(
            source,
            layer_registry=PROGRESSIVE_REGISTRY,
            layer_widgets={"lf-progressive-proof.js": PROGRESSIVE_WIDGET},
        )
    )
    page = browser.new_page()
    page.goto(url, wait_until="commit")
    wait_until_ready(page)
    expect(page.locator("#proof .proof-control")).to_have_text("first")
    page.locator("#early-details summary").click()
    page.locator("#early-tick").check()
    page.locator("textarea:not([id])").fill("Unnamed words")
    page.locator("details.unnamed summary").click()
    page.locator("#early-draft").fill("Typed before upgrade")
    page.locator("#early-draft").evaluate(
        "e => {e.setSelectionRange(2,7);window.earlyInput=e;}"
    )

    expect(page.locator("#early-details")).to_have_attribute("open", "")
    assert page.locator("#early-draft").evaluate(
        "e => e.value==='Typed before upgrade' && e.selectionStart===2 && "
        "e.selectionEnd===7 && document.activeElement===e"
    )
    expect(page.locator("#early-tick")).to_be_checked()
    expect(page.locator("textarea:not([id])")).to_have_value("Unnamed words")
    expect(page.locator("details.unnamed")).to_have_attribute("open", "")
    assert page.locator("#leading-code").text_content() == "\nAuthored code"
    expect(page.locator("#authored-area")).to_have_value("\nAuthored area")

    # The first revision replaces the owner: no intervening patch may refresh
    # the authored baseline and hide a preboot edit copied into that baseline.
    revised = (
        source.replace('label="first"', 'label="revised"')
        .replace(
            '<details id="authored-default">',
            '<details id="authored-default" open>',
        )
        .replace("\n\nAuthored area", "\n\nRevised area")
    )
    stamp_page(serve.page_dir, revised, "Revise widget inputs and defaults")
    told(page)
    open_latest(page)
    expect(page.locator("#proof .proof-control")).to_have_text("revised")
    expect(page.locator("#early-details")).to_have_attribute("open", "")
    expect(page.locator("#authored-default")).to_have_attribute("open", "")
    expect(page.locator("#early-draft")).to_have_value("Typed before upgrade")
    expect(page.locator("#early-tick")).to_be_checked()
    assert page.locator("#leading-code").text_content() == "\nAuthored code"
    expect(page.locator("#authored-area")).to_have_value("\nRevised area")

    page.locator("#early-draft").click()
    page.locator("#early-draft").evaluate("e => e.setSelectionRange(2,7)")

    # A revision of the widget's children draws the widget anew, since its module
    # built from them, and the words typed in it and the caret come with it after
    # explicit Open latest activation.
    revised = revised.replace("Authored evidence.", "Revised evidence.")
    stamp_page(serve.page_dir, revised, "Revise the slotted evidence")
    told(page)
    open_latest(page)
    expect(page.locator("#prose")).to_have_text("Revised evidence.")
    expect(page.locator("#proof .proof-control")).to_have_text("revised")
    assert page.locator("#early-draft").evaluate(
        "e => e.value==='Typed before upgrade' && e.selectionStart===2 && e.selectionEnd===7"
    )

    # Export keeps the stamped document over a newer working copy, and takes
    # the same ordinary render path without carrying this tab's native edits.
    (serve.page_dir / "index.html").write_text(
        revised.replace('label="revised"', 'label="unstamped"')
    )
    export = tmp_path / "proof.html"
    result = CliRunner().invoke(
        cli.cli,
        ["page", "export", str(serve.page_dir), "--out", str(export), "--runtime"],
    )
    assert result.exit_code == 0, result.output
    offline = browser.new_page()
    offline.goto(export.as_uri())
    wait_until_ready(offline)
    expect(offline.locator("#proof .proof-control")).to_have_text("revised")
    expect(offline.locator("#prose")).to_have_text("Revised evidence.")
    expect(offline.locator("#early-draft")).to_have_value("authored")
    expect(offline.locator("#early-tick")).not_to_be_checked()
