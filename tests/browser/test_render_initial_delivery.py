"""Authored reading and native interaction precede progressive widget rendering."""

import re

import pytest
from click.testing import CliRunner
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    leaf_page,
    open_latest,
    open_page,
    resized,
    stamp_page,
    told,
)

from leaf.commands import cli
from leaf.source.render_checks import asked_again, wait_until_ready


def _source():
    return leaf_page(
        "First presentation",
        '<h1>Report</h1><p><a id="early-link" href="#evidence">Read the evidence</a></p>'
        '<lf-toc id="contents" open></lf-toc>'
        '<section id="evidence"><h2>Evidence</h2><p id="prose">Read the counts.</p>'
        '</section><lf-activity id="feed"></lf-activity>'
        '<p><lf-tally id="left" for="queue" next></lf-tally></p>'
        '<section id="queue"><lf-group id="decision" label="Ship it?"><h2 id="decision-h">Ship it?</h2>'
        '<lf-options id="choice"><lf-option id="yes">Ship it</lf-option>'
        "</lf-options></lf-group></section>",
    )


def test_reading_precedes_modules_and_widgets_restore_their_view(browser, serve):
    """Reading does not wait for modules; saved disclosure and live counts follow."""
    url = live_url(serve(_source()))
    page = open_page(browser, url)
    # A phone's width keeps the contents an in-flow disclosure; a wide column fixes
    # it as the reading map, which has no toggle (toc.css).
    resized(page, 390, 844)
    page.locator("#feed .lf-activity-news").click()
    expect(page.locator("#feed .lf-activity-row")).to_have_count(1)
    boot = []
    page.route("**/widgets/lf-*.js", lambda route: boot.append(route))
    try:
        with page.expect_request("**/widgets/lf-*.js"):
            page.reload(wait_until="commit")
        expect(page.locator("main")).to_be_visible()
        expect(page.locator("#early-link")).to_be_visible()
        assert boot, "widget modules must remain held while authored text is readable"
        for route in boot:
            route.continue_()
        boot.clear()
        page.unroute("**/widgets/lf-*.js")
        wait_until_ready(page)

        expect(page.locator("main")).to_be_visible()
        expect(page.locator("#left .lf-tally-words")).to_have_text("1 left to answer")
        expect(page.locator("#left .lf-tally-next")).to_be_enabled()
        expect(page.locator("#feed .lf-activity-row")).to_be_visible()
        expect(page.locator("#feed .lf-activity-news")).to_have_attribute(
            "aria-expanded", "true"
        )
        # The reload returns focus to the control the user last pressed.
        expect(page.locator("#feed .lf-activity-news")).to_be_focused()
        summary = page.locator("#contents summary")
        summary.press("Enter")
        expect(page.locator("#contents details")).not_to_have_attribute("open", "")
        summary.press("Enter")
        expect(page.locator('#contents a[href="#evidence"]')).to_be_visible()
        page.locator("#feed .lf-activity-news").click()
        expect(page.locator("#feed .lf-activity-row")).to_be_hidden()
    finally:
        for route in boot:
            route.continue_()
        page.unroute_all(behavior="wait")


@pytest.mark.parametrize("failed_file", ["registry.json", "widgets/lf-tabs.js"])
def test_a_required_startup_failure_releases_every_authored_tab(
    browser, serve, failed_file
):
    page = browser.new_page()
    held = []
    page.route("**/" + failed_file, lambda route: held.append(route))
    try:
        source = _source().replace(
            "</main>",
            '<lf-tabs id="fallback-views">'
            '<lf-tab id="first-panel" label="First"><p>First authored panel.</p></lf-tab>'
            '<lf-tab id="second-panel" label="Second"><p>Second authored panel.</p></lf-tab>'
            "</lf-tabs></main>",
        )
        with page.expect_request("**/" + failed_file):
            page.goto(asked_again(serve(source)), wait_until="commit")
        expect(page.locator("main")).to_be_visible()
        assert held, "the required widget must still be waiting"
        held.pop().abort()
        expect(page.locator("#prose")).to_be_visible()
        expect(page.locator("#first-panel")).to_be_visible()
        expect(page.locator("#second-panel")).to_be_visible()
        expect(
            page.get_by_text("Leaf couldn't start. Waiting for Leaf to update.")
        ).to_be_visible()
        expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
        page.keyboard.press("Tab")
        expect(page.locator("#early-link")).to_be_focused()
        consume_browser_errors(page, failed_file, "net::ERR_FAILED", "Failed to fetch")
    finally:
        for route in held:
            route.continue_()
        page.unroute_all(behavior="wait")


def test_page_scripts_run_once_after_the_root_draws_while_the_registry_loads(
    browser, serve
):
    """Leaf draws the page from its source before a page script runs, so typed state is
    the markup's however long the registry takes, each script runs once, and a revision
    keeps the nodes a script holds."""
    page = browser.new_page()
    held = []
    page.route("**/registry.json", lambda route: held.append(route))
    script = """<script>
      window.captureProbeRuns = (window.captureProbeRuns || 0) + 1;
      window.captureOption = document.getElementById('yes');
    </script>"""
    source = _source().replace("</body>", script + "</body>")
    try:
        address = live_url(serve(source))
        # Once the runtime's modules have run, whose listener reports the fault.
        page.goto(address, wait_until="domcontentloaded")
        page.evaluate(
            """window.dispatchEvent(new ErrorEvent('error', {
              message: 'Nonfatal authored capture probe',
              error: new Error('Nonfatal authored capture probe')
            }))"""
        )
        expect(page.locator("html")).to_have_attribute(
            "data-lf-startup-error", re.compile("Nonfatal authored capture probe")
        )
        expect(page.locator("html")).to_have_attribute("data-lf-interactive", "")
        expect(page.locator("main")).to_be_visible()
        assert held, "typed capture must still await its registry"
        assert page.evaluate("window.captureProbeRuns") is None
        for route in held:
            route.continue_()
        held.clear()
        page.unroute("**/registry.json")
        expect(page.locator("body")).to_have_attribute("data-lf-upgraded", "1")
        page.wait_for_function("window.captureProbeRuns === 1")
        expect(page.locator("main")).to_be_visible()
        assert (
            page.evaluate(
                """async () => (await window.__lfCheckApi()).readApplication()
              .document.authored.get('choice').state.choose.value"""
            )
            == []
        )

        stamp_page(
            serve.page_dir,
            source.replace("Read the counts.", "Read the revised counts."),
            "Revise surrounding prose",
        )
        expect(page.locator("#prose")).to_have_text("Read the revised counts.")
        assert page.evaluate(
            "window.captureProbeRuns === 1 && "
            "window.captureOption === document.getElementById('yes')"
        )
        consume_browser_errors(page, "Nonfatal authored capture probe")
    finally:
        for route in held:
            route.continue_()
        page.unroute_all(behavior="wait")


PROGRESSIVE_WIDGET = """import { Component, Effect, Html, Mount, Schema, Stream } from '/vendor/effect-ui.js';
import { defineWidget, drawAuthored, widgetProps } from '/runtime/effect-widget.js';
import { keepsText } from '/runtime/lib/keeps.js';

const AttachProof = Mount.make(
  'test/ProgressiveProof',
  { args: { label: Schema.String } },
  (node, initial, changes) =>
    Effect.suspend(() => {
      const host = node.closest('lf-progressive-proof');
      let button = host?.shadowRoot?.querySelector('.proof-control') ?? null;
      if (host && !host.shadowRoot) {
        const root = host.attachShadow({ mode: 'open' });
        button = document.createElement('button');
        button.className = 'proof-control';
        root.append(button, document.createElement('slot'));
      }
      keepsText(button, initial.label);
      return Stream.runForEach(Stream.drop(changes, 1), ({ label }) =>
        Effect.sync(() => keepsText(button, label)),
      ).pipe(Effect.as(Component.noop));
    }),
);

const ProgressiveProof = Html.component({
  name: 'ProgressiveProof',
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.div
      .style({ display: 'contents' })
      .onMount(AttachProof({ label: h.props.attrs?.label ?? '' }))
      .children(drawAuthored(h, h.props.children ?? [])),
});

export default defineWidget('lf-progressive-proof', ProgressiveProof);"""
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
    """Upgrade keeps native focus, and what was typed in a control with no id or
    opened in a disclosure with none; explicit revision activation preserves edits."""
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
    held = []
    page.route("**/widgets/lf-progressive-proof.js", lambda route: held.append(route))
    try:
        page.goto(url, wait_until="commit")
        expect(page.locator("h1")).to_be_visible()
        expect(page.locator("#proof .proof-control")).to_have_count(0)
        page.locator("#early-details summary").click()
        page.locator("#early-tick").check()
        page.locator("textarea:not([id])").fill("Unnamed words")
        page.locator("details.unnamed summary").click()
        page.locator("#early-draft").fill("Typed before upgrade")
        page.locator("#early-draft").evaluate(
            "e => {e.setSelectionRange(2,7);window.earlyInput=e;}"
        )
        assert held, "the widget must remain unupgraded during native input"
        for route in held:
            route.continue_()
        held.clear()
        page.unroute("**/widgets/lf-progressive-proof.js")
        wait_until_ready(page)

        expect(page.locator("#proof .proof-control")).to_have_text("first")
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
    finally:
        for route in held:
            route.continue_()
        page.unroute_all(behavior="wait")
